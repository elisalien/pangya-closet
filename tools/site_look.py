"""Turn a video exported by the app into a gallery look for the website.

    python tools/site_look.py <export.mp4|webm> <slot>        e.g. ... 1  ->  site/outfits/look-01.mp4 + .jpg
    python tools/site_look.py --latest <slot>                  newest pangya_*.mp4/webm in ~/Downloads
    python tools/site_look.py --key [--pingpong] <export> <slot>   green-background export -> look-XX.webm + .png, transparent

The clip is cropped to 4:5 around the centre (the export has no panel offset, so the character is
centred), scaled to 720x900, encoded as H.264 without sound, and its first frame is saved as the
poster. The app renders the clip from its first frame to its last, and on a looping animation those
two frames are the same pose: the last frame is dropped so the loop does not stutter (--keep-last
keeps it). Needs ffmpeg and ffprobe on the PATH.
"""
import argparse
import glob
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "site", "outfits")


def frame_count(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-count_frames",
                        "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", path],
                       capture_output=True, text=True, check=True)
    return int(r.stdout.strip().split(",")[0])


def latest_export():
    downloads = os.path.join(os.path.expanduser("~"), "Downloads")
    files = glob.glob(os.path.join(downloads, "pangya_*.mp4")) + glob.glob(os.path.join(downloads, "pangya_*.webm"))
    if not files:
        sys.exit("No pangya_*.mp4 or .webm in " + downloads)
    return max(files, key=os.path.getmtime)


# Green background of the app: pure (0, 254, 0). "Greenness" = G - max(R, B): about 255 on the
# background, under 50 on the character, even on teal hair or a green outfit. Pixels in between
# are edges mixed with the background: their alpha comes from the greenness and their real colour
# is recovered by taking the green back out (unmix), so no green fringe and no colour shift.
KEY_LO, KEY_HI = 60, 240


def key_frame(rgb):
    import numpy as np
    f = rgb.astype(np.float32)
    g = f[..., 1] - np.maximum(f[..., 0], f[..., 2])
    a = np.clip((KEY_HI - g) / (KEY_HI - KEY_LO), 0, 1)
    out = np.empty(rgb.shape[:2] + (4,), np.uint8)
    out[..., 0] = rgb[..., 0]
    out[..., 2] = rgb[..., 2]
    gf = (f[..., 1] - 254 * (1 - a)) / np.maximum(a, 1e-3)
    gf = np.minimum(gf, np.maximum(f[..., 0], f[..., 2]) + np.maximum(0, (KEY_LO - g)))  # edges: no spill
    out[..., 1] = np.where(a >= 1, rgb[..., 1], np.clip(gf, 0, 255)).astype(np.uint8)
    out[..., 3] = np.round(a * 255).astype(np.uint8)
    out[out[..., 3] == 0, :3] = 0
    return out


def key_box(src, keep):
    """4:5 crop (x, y, w, h) holding the character in every frame, a little margin around it."""
    import numpy as np
    W, H = 640, 382
    iw, ih = map(int, subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                                      "stream=width,height", "-of", "csv=p=0", src],
                                     capture_output=True, text=True, check=True).stdout.strip().split(",")[:2])
    H = round(W * ih / iw)
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", src, "-vf", f"scale={W}:{H},format=rgb24",
                          "-frames:v", str(keep), "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    fr = np.frombuffer(raw, np.uint8).reshape(-1, H, W, 3).astype(int)
    fg = (fr[..., 1] - np.maximum(fr[..., 0], fr[..., 2])) < KEY_HI
    ys, xs = np.where(fg.any(0))
    s = iw / W
    x0, x1, y0, y1 = xs.min() * s, (xs.max() + 1) * s, ys.min() * s, (ys.max() + 1) * s
    cx = np.mean([np.where(f)[1].mean() for f in fg if f.any()]) * s  # centre of the body, not of the box
    ch = min(ih, (y1 - y0) * 1.06)
    cw = ch * 4 / 5
    need = 2 * max(cx - x0, x1 - cx) * 1.04
    if need > cw:  # arms or hair reach far out: widen, then the height follows
        cw = min(iw, need)
        ch = min(ih, cw * 5 / 4)
        cw = ch * 4 / 5
    cw, ch = int(cw) // 2 * 2, int(ch) // 2 * 2
    x = int(min(max(cx - cw / 2, 0), iw - cw))
    y = int(min(max((y0 + y1) / 2 - ch / 2, 0), ih - ch))
    return x, y, cw, ch


def first_jump(src, keep):
    """Index of the first frame after a skip the recorder made in the first second (0 if none).
    The app's encoder can drop a few frames while it starts up: on the motion curve that shows
    as one step much larger than its neighbours."""
    import numpy as np
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", src, "-vf", "setpts=N/30/TB,scale=160:96,format=gray",
                          "-fps_mode", "passthrough", "-frames:v", "45", "-f", "rawvideo", "-"],
                         capture_output=True, check=True).stdout
    fr = np.frombuffer(raw, np.uint8).reshape(-1, 96 * 160).astype(np.float32)
    d = np.abs(np.diff(fr, axis=0)).mean(1)
    for i in range(2, len(d) - 2):
        around = np.median(np.r_[d[max(0, i - 4):i], d[i + 1:i + 5]])
        if d[i] > 3 * around and d[i] > 0.05:
            return i + 1
    return 0


def key_look(src, name, keep, w, h, pingpong, skip=-1, most=0):
    import numpy as np
    import tempfile
    x, y, cw, ch = key_box(src, keep)
    webm = os.path.join(OUT, name + ".webm")
    png = os.path.join(OUT, name + ".png")
    dec = subprocess.Popen(["ffmpeg", "-v", "error", "-i", src, "-vf",
                            f"setpts=N/30/TB,crop={cw}:{ch}:{x}:{y},scale={w}:{h}:flags=lanczos,format=rgb24",
                            "-fps_mode", "passthrough", "-frames:v", str(keep), "-f", "rawvideo", "-"],
                           stdout=subprocess.PIPE)
    size = w * h * 4
    with tempfile.TemporaryFile() as tmp:
        n = 0
        while True:
            buf = dec.stdout.read(w * h * 3)
            if len(buf) < w * h * 3:
                break
            tmp.write(key_frame(np.frombuffer(buf, np.uint8).reshape(h, w, 3)).tobytes())
            n += 1
        dec.wait()
        first = first_jump(src, keep) if skip < 0 else skip
        last = n if not most else min(n, first + most)
        # forward 0..n-1, then backward n-2..1: the loop meets itself without a jump
        order = list(range(first, last)) + (list(range(last - 2, first, -1)) if pingpong else [])
        enc = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgba",
                                "-s", f"{w}x{h}", "-r", "30", "-i", "-", "-an", "-c:v", "libvpx-vp9",
                                "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "36", "-row-mt", "1",
                                "-deadline", "good", "-cpu-used", "1", "-auto-alt-ref", "0", webm],
                               stdin=subprocess.PIPE)
        for i in order:
            tmp.seek(i * size)
            enc.stdin.write(tmp.read(size))
        enc.stdin.close()
        enc.wait()
        tmp.seek(first * size)
        from PIL import Image
        Image.frombytes("RGBA", (w, h), tmp.read(size)).save(png, optimize=True)
    print(f"{os.path.basename(src)} -> {os.path.relpath(webm, ROOT)} (frames {first}-{last - 1}, "
          f"{len(order)} in the loop, crop {cw}x{ch} "
          f"at {x},{y}, {os.path.getsize(webm) // 1024} KB) + {os.path.relpath(png, ROOT)}")


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser()
    ap.add_argument("src", nargs="?")
    ap.add_argument("slot", type=int)
    ap.add_argument("--latest", action="store_true", help="use the newest export in Downloads")
    ap.add_argument("--keep-last", action="store_true", help="keep the last frame")
    ap.add_argument("--size", default="720x900", help="output size, 4:5 (default 720x900)")
    ap.add_argument("--zoom", type=float, default=1.0, help="crop tighter around the centre (1.3 = 30%% closer)")
    ap.add_argument("--key", action="store_true",
                    help="export made on the green background (Fond vert, no ground shadow): remove the green, "
                         "frame the character, write look-XX.webm (transparent) + look-XX.png")
    ap.add_argument("--pingpong", action="store_true", help="with --key: play forward then backward, for a seamless loop")
    ap.add_argument("--skip", type=int, default=-1,
                    help="with --key: drop this many frames at the start (default: past the jump the recorder "
                         "leaves in the first second, when there is one)")
    ap.add_argument("--max", type=int, default=0, help="with --key: keep at most this many frames")
    a = ap.parse_args()
    src = latest_export() if a.latest else a.src
    if not src:
        ap.error("give a video or --latest")
    w, h = a.size.split("x")
    name = "look-%02d" % a.slot
    os.makedirs(OUT, exist_ok=True)
    mp4 = os.path.join(OUT, name + ".mp4")
    jpg = os.path.join(OUT, name + ".jpg")

    n = frame_count(src)
    keep = n if a.keep_last or n < 3 else n - 1
    if a.key:
        key_look(src, name, n if a.pingpong else keep, int(w), int(h), a.pingpong, a.skip, a.max)
        return
    z = max(1.0, a.zoom)
    # Renumber frames at a fixed 30 fps: an export rendered while the app was in the
    # background can carry wall-clock timestamps that make it play far too slowly.
    vf = (f"setpts=N/30/TB,crop='min(iw,ih*4/5)/{z}':'min(ih,iw*5/4)/{z}',"
          f"scale={w}:{h}:flags=lanczos,setsar=1")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-vf", vf, "-frames:v", str(keep),
                    "-fps_mode", "cfr", "-r", "30",
                    "-an", "-c:v", "libx264", "-crf", "23", "-preset", "slow", "-pix_fmt", "yuv420p",
                    "-movflags", "+faststart", mp4], check=True)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", mp4, "-frames:v", "1", "-q:v", "3", jpg], check=True)
    print(f"{os.path.basename(src)} -> {os.path.relpath(mp4, ROOT)} ({keep} frames, "
          f"{os.path.getsize(mp4) // 1024} KB) + {os.path.relpath(jpg, ROOT)}")


if __name__ == "__main__":
    main()
