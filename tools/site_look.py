"""Turn a video exported by the app into a gallery look for the website.

    python tools/site_look.py <export.mp4|webm> <slot>        e.g. ... 1  ->  site/outfits/look-01.mp4 + .jpg
    python tools/site_look.py --latest <slot>                  newest pangya_*.mp4/webm in ~/Downloads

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
