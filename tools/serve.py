"""Local server for the Pangya Closet viewer, with a realtime Spout output.

    python tools\\serve.py [--port 8765] [--spout-port 8767] [--name "Pangya Closet"]

- HTTP on 127.0.0.1:<port> serves the project folder (same as `python -m http.server`),
  plus GET /api/spout which tells the viewer whether the Spout output is available, and
  POST /api/restart which starts a fresh copy of this server and stops this one (the viewer's
  "Redémarrer le serveur" button).
- WebSocket on 127.0.0.1:<spout-port> receives frames from the viewer and publishes them as a
  Spout sender (visible in Resolume, TouchDesigner, OBS with the Spout plugin, etc.).

Frame message (binary): uint32 width, uint32 height (little endian), then width*height*4 bytes
of RGBA read back from WebGL. Rows are bottom row first, unless bit 31 of the height is set:
then they are top row first (the viewer flips the picture on the GPU) and Spout does not flip
them. Bit 30 of the height: a uint32 frame number follows the height; the viewer sends on
several sockets at once (same ?session= in the URL) and a frame older than the last one is
dropped. Only the latest frame is kept: if Spout is slower than the viewer, older frames are
dropped.

Needs `SpoutGL` (pip install SpoutGL) and `websockets` for the Spout output. Without them the
HTTP server still runs and the viewer hides its Spout controls.
"""

import argparse
import asyncio
import json
import os
import struct
import subprocess
import sys
import threading
import time
from functools import partial
from urllib.parse import parse_qs, urlsplit
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

try:
    import SpoutGL
    from SpoutGL.enums import GL_RGBA
    import websockets
    SPOUT_ERROR = None
except ImportError as e:  # the viewer still works, without the Spout output
    SpoutGL = None
    SPOUT_ERROR = str(e)


class SpoutWorker(threading.Thread):
    """Owns the Spout sender: its OpenGL context must stay on a single thread."""

    def __init__(self, name):
        super().__init__(daemon=True)
        self.name_ = name
        self.cond = threading.Condition()
        self.frame = None
        self.clients = 0
        self.sent = 0
        self.received = 0
        self.skipped = 0
        self.stopping = False
        self.latency_ms = 0.0  # frame received -> handed to Spout, smoothed
        self.fps = 0.0
        self._t_last = None
        self.released = threading.Event()

    def push(self, frame):
        with self.cond:
            if self.frame is not None:
                self.skipped += 1
            self.frame = frame + (time.perf_counter(),)  # replaces a frame not sent yet
            self.received += 1
            self.cond.notify()

    def release(self, timeout=3):
        """Free the sender name now, so a restarted server gets the same name (not "<name>_1")."""
        with self.cond:
            self.stopping = True
            self.cond.notify()
        self.released.wait(timeout)

    def run(self):
        try:
            self._run()
        finally:
            self.released.set()

    def _run(self):
        sender = SpoutGL.SpoutSender()
        sender.setSenderName(self.name_)
        if not sender.createOpenGL():
            print("Spout: no OpenGL context, output disabled")
            return
        # a sender only exists once it has sent a frame: publish a transparent picture right away
        # so the source is listed (Resolume, TouchDesigner…) before the viewer starts sending
        sender.sendImage(bytes(1920 * 1080 * 4), 1920, 1080, GL_RGBA, True, 0)
        while True:
            with self.cond:
                while self.frame is None and not self.stopping:
                    self.cond.wait()
                if self.stopping:
                    sender.releaseSender()
                    sender.closeOpenGL()
                    return
                w, h, pixels, flip, t_recv = self.frame
                self.frame = None
            # bottom row first (older viewers): invert=True gives an upright image in Spout
            sender.sendImage(pixels, w, h, GL_RGBA, flip, 0)
            now = time.perf_counter()
            self.latency_ms = self.latency_ms * 0.9 + (now - t_recv) * 100
            if self._t_last:
                self.fps = self.fps * 0.9 + 0.1 / max(now - self._t_last, 1e-6)
            self._t_last = now
            self.sent += 1


class Handler(SimpleHTTPRequestHandler):
    spout_info = {}
    worker = None
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map,
                      ".webmanifest": "application/manifest+json"}

    def do_GET(self):
        if self.path.split("?")[0] == "/api/spout":
            info = dict(self.spout_info)
            if self.worker:
                wk = self.worker
                info.update(clients=wk.clients, received=wk.received, sent=wk.sent, skipped=wk.skipped,
                            latency_ms=round(wk.latency_ms, 1), fps=round(wk.fps, 1))
            body = json.dumps(info).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("cache-control", "no-store")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def do_POST(self):
        if self.path.split("?")[0] != "/api/restart":
            self.send_error(404)
            return
        # only the viewer served here may ask (a page from another site must not restart us)
        origin = self.headers.get("Origin")
        host = self.headers.get("Host", "")
        if origin and origin not in ("http://" + host, "http://localhost:%s" % host.rsplit(":", 1)[-1],
                                     "http://127.0.0.1:%s" % host.rsplit(":", 1)[-1]):
            self.send_error(403)
            return
        body = b'{"restarting": true}'
        self.send_response(202)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
        self.wfile.flush()
        threading.Timer(0.3, restart).start()

    def end_headers(self):
        # the viewer fetches manifest/data with no-store; keep the dev experience of http.server
        self.send_header("cache-control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass


def restart():
    """Start a new server with the same arguments, then stop this one.

    The new process waits for the ports to be released (see bind_retry)."""
    print("Restarting the server…")
    if Handler.worker:
        Handler.worker.release()
    flags = 0
    if os.name == "nt":
        flags = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
    subprocess.Popen([sys.executable, os.path.abspath(__file__)] + sys.argv[1:], cwd=ROOT,
                     creationflags=flags, close_fds=True,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    os._exit(0)


def bind_retry(make, seconds=10):
    """Call make() until the port is free: after a restart the old process may still hold it."""
    end = time.time() + seconds
    while True:
        try:
            return make()
        except OSError:
            if time.time() > end:
                raise
            time.sleep(0.2)


async def spout_server(port, worker):
    header = struct.Struct("<II")

    active = {}  # socket -> session
    last = {"session": None, "seq": 0}

    async def handle(ws):
        # one viewer at a time: a newer one replaces the older ones (no mixed frames). A viewer opens
        # several sockets with the same ?session= and numbers its frames across them.
        try:
            path = ws.request.path
        except AttributeError:  # websockets < 13
            path = getattr(ws, "path", "")
        session = parse_qs(urlsplit(path).query).get("session", [str(id(ws))])[0]
        for old, s in list(active.items()):
            if s != session:
                await old.close(4000, "replaced by another viewer")
        if last["session"] != session:
            last.update(session=session, seq=0)
        active[ws] = session
        worker.clients += 1
        print("Spout: viewer connected (%d)" % worker.clients)
        try:
            async for msg in ws:
                if not isinstance(msg, (bytes, bytearray)) or len(msg) < header.size:
                    continue
                w, h = header.unpack_from(msg)
                flip = not h & 0x80000000  # bit 31: rows already top row first
                size = header.size
                if h & 0x40000000:  # bit 30: a frame number follows
                    size += 4
                    if len(msg) < size:
                        continue
                    seq = struct.unpack_from("<I", msg, 8)[0]
                    if seq <= last["seq"]:  # overtaken by a newer frame on another socket
                        worker.skipped += 1
                        continue
                    last["seq"] = seq
                h &= 0x3FFFFFFF
                if w <= 0 or h <= 0 or w > 8192 or h > 8192 or len(msg) != size + w * h * 4:
                    continue
                worker.push((w, h, memoryview(msg)[size:], flip))
        except websockets.ConnectionClosed:
            pass
        finally:
            active.pop(ws, None)
            worker.clients -= 1
            print("Spout: viewer disconnected (%d)" % worker.clients)

    end = time.time() + 10
    while True:
        try:
            # no keepalive pings: on a loaded machine a late pong closed the output for nothing
            server = await websockets.serve(handle, "127.0.0.1", port, max_size=8192 * 8192 * 4 + 12,
                                            max_queue=1, compression=None, ping_interval=None)
            break
        except OSError:
            if time.time() > end:
                raise
            await asyncio.sleep(0.2)
    Handler.spout_info["ready"] = True  # the viewer waits for this after a restart
    async with server:
        await asyncio.Future()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--spout-port", type=int, default=8767)
    ap.add_argument("--name", default="Pangya Closet", help="Spout sender name")
    args = ap.parse_args()

    if SpoutGL:
        Handler.spout_info = {"spout": True, "port": args.spout_port, "name": args.name}
    else:
        Handler.spout_info = {"spout": False, "error": SPOUT_ERROR}

    httpd = bind_retry(lambda: ThreadingHTTPServer(("127.0.0.1", args.port), partial(Handler, directory=ROOT)))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    print("Pangya Closet -> http://localhost:%d/viewer/" % args.port)

    if not SpoutGL:
        print("Spout output disabled (%s). Install it with: pip install SpoutGL websockets" % SPOUT_ERROR)
        threading.Event().wait()
        return
    worker = SpoutWorker(args.name)
    worker.start()
    Handler.worker = worker
    print('Spout sender "%s" <- ws://127.0.0.1:%d' % (args.name, args.spout_port))
    try:
        asyncio.run(spout_server(args.spout_port, worker))
    except KeyboardInterrupt:
        pass
    except OSError as e:  # port taken: keep serving the viewer, without Spout
        print("Spout output disabled: cannot listen on port %d (%s). Use --spout-port." % (args.spout_port, e))
        Handler.spout_info = {"spout": False, "error": str(e)}
        threading.Event().wait()


if __name__ == "__main__":
    main()
