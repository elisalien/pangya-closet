"""Turn public-domain (CC0) tattoo clip art into the low-res tattoo stamps of viewer/tattoos/.

Sources: freesvg.org (OpenClipart mirror, every file CC0 1.0), listed in SOURCES with their page.
Download their PNG previews into one folder (named <slug>.png), then:

    python tools/tattoo_stamps.py <folder with the PNGs>

Per motif: white is keyed out (colour to alpha), the motif is cropped to its ink, bands are
made seamless (the crop followed by its mirror image, so they wrap around a limb), then it is
brought down to a few dozen texels (Lanczos) and given the look of ink under the skin: a soft
spread of the ink, a little less than full density, a light grain, blacks gone slightly blue
and colours a little faded. Single-colour motifs are written in white (density in the alpha):
the viewer gives them the chosen ink colour. Writes viewer/tattoos/<name>.png and CREDITS.md.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'viewer' / 'tattoos'
PAGE = 'https://freesvg.org/'

# name: (source slug, 'mono' | 'colour', longest side in texels, options)
#   crop: (x0, y0, x1, y1) as fractions of the image, before trimming to the ink
#   band: make it seamless left to right (crop + mirror); strand: keep one of n bands of ink
#   flip: mirror the result; bold: thicken thin lines by that many source pixels first
SOURCES = {
    'ai': ('kanji-love-character-in-black-calligraphy', 'mono', 44, {'crop': (0, 0, 1, 0.7)}),
    'rose': ('red-rose-with-green-leaves-bold-outline', 'colour', 60, {}),
    'swallow': ('flying-swallow-with-red-throat', 'colour', 64, {'flip': True}),
    'heartArrow': ('red-heart-pierced-by-arrow-with-ribbon-banner', 'colour', 64, {}),
    'anchor': ('anchor6', 'mono', 52, {}),
    'koi': ('red-and-white-koi-fish', 'colour', 72, {}),
    'mandala': ('black-and-white-floral-mandala-with-star-center', 'mono', 60, {'bold': 3}),
    'wings': ('feather-wings', 'mono', 128, {}),
    'phoenix': ('tribal-phoenix-tattoo-black-spread-wings', 'mono', 112, {}),
    'butterfly': ('black-tribal-butterfly-tattoo-design', 'mono', 84, {}),
    'wingedHeart': ('black-tribal-winged-heart-ornament', 'mono', 84, {'bold': 5}),
    'spider': ('black-tribal-spider-stencil', 'mono', 52, {'bold': 3}),
    'sun': ('tribal-sun-tattoo-design-outline', 'mono', 56, {'bold': 7}),
    'moon': ('tribal-crescent-moon-tattoo-design', 'mono', 56, {'bold': 3}),
    'tribalStar': ('tribal-design-tattoo-decal', 'mono', 56, {}),
    'tribalBand': ('tribal-tattoo-shapes', 'mono', 144, {'crop': (0, 0.05, 1, 0.38), 'band': True, 'bold': 7}),
    'tribalBand2': ('tribal-tattoo-shapes', 'mono', 144, {'crop': (0, 0.38, 1, 0.75), 'band': True, 'bold': 7}),
    'barbed': ('two-strands-of-black-barbed-wire', 'mono', 96, {'strand': (0, 2), 'band': True, 'bold': 9}),
    'celtic': ('celtic-knotwork-border', 'mono', 144, {'crop': (0.2, 0, 0.8, 1), 'band': True, 'bold': 3}),
}


def to_alpha(im):
    """colour to alpha against white: (rgb in 0..1, alpha) with rgb unpremultiplied"""
    a = np.asarray(im.convert('RGBA'), dtype=np.float32) / 255
    rgb = a[..., :3] * a[..., 3:] + (1 - a[..., 3:])  # flatten on white
    al = np.clip((1 - rgb).max(axis=2) * 1.15, 0, 1)
    al[al < 0.04] = 0
    col = np.where(al[..., None] > 0, (rgb - (1 - al[..., None])) / np.maximum(al[..., None], 1e-3), 1)
    return np.clip(col, 0, 1), al


def trim(col, al, pad=2):
    ys, xs = np.nonzero(al > 0.05)
    y0, y1, x0, x1 = max(ys.min() - pad, 0), ys.max() + pad + 1, max(xs.min() - pad, 0), xs.max() + pad + 1
    return col[y0:y1, x0:x1], al[y0:y1, x0:x1]


def strand(col, al, k, n):
    """the k-th of n horizontal bands of ink (rows split at the empty gaps), levelled"""
    rows = np.nonzero(al.max(axis=1) > 0.05)[0]
    gaps = np.nonzero(np.diff(rows) > 3)[0]
    parts = np.split(rows, gaps + 1)
    r = parts[min(k, len(parts) - 1)]
    col, al = col[r[0]:r[-1] + 1], al[r[0]:r[-1] + 1]
    # level the strand: centre of ink per column, fitted with a line, then shear it flat
    xs = np.nonzero(al.max(axis=0) > 0.05)[0]
    cy = np.array([(np.arange(al.shape[0]) * al[:, x]).sum() / al[:, x].sum() for x in xs])
    slope = np.polyfit(xs, cy, 1)[0]
    h, w = al.shape
    pad = int(abs(slope) * w) + 2
    out_a, out_c = np.zeros((h + 2 * pad, w), np.float32), np.ones((h + 2 * pad, w, 3), np.float32)
    for x in range(w):
        dy = pad - int(round(slope * x))
        out_a[dy:dy + h, x] = al[:, x]
        out_c[dy:dy + h, x] = col[:, x]
    return trim(out_c, out_a, 0)


def ink(col, al, mode, size, band, seed):
    h, w = al.shape
    k = size / max(w, h) if not band else size / (2 * w)
    tw, th = max(2, round(w * k)), max(2, round(h * k))
    # downscale premultiplied (no white fringes), then unpremultiply
    pre = np.dstack([col * al[..., None], al])
    img = Image.fromarray((pre * 255).astype(np.uint8), 'RGBA').resize((tw, th), Image.LANCZOS)
    a = np.asarray(img, dtype=np.float32) / 255
    al = a[..., 3]
    col = np.clip(a[..., :3] / np.maximum(al[..., None], 1e-3), 0, 1)
    if band:
        col, al = np.concatenate([col, col[:, ::-1]], 1), np.concatenate([al, al[:, ::-1]], 1)
    # ink spread under the skin: a soft halo, the lines a touch softer
    ai = Image.fromarray((al * 255).astype(np.uint8), 'L')
    spread = np.asarray(ai.filter(ImageFilter.GaussianBlur(0.6)), dtype=np.float32) / 255
    al = np.maximum(al * 0.85 + spread * 0.15, spread * 0.55)
    # healed tattoo: never quite full density, a light grain
    rng = np.random.default_rng(seed)
    al = np.clip(al * 0.93 * (0.92 + 0.08 * rng.random(al.shape)), 0, 1)
    if mode == 'mono':
        col = np.ones_like(col)
    else:
        lum = (col * [0.3, 0.59, 0.11]).sum(axis=2, keepdims=True)
        col = lum + (col - lum) * 0.85  # faded a little
        dark = np.clip(1 - lum / 0.25, 0, 1)
        col = col * (1 - dark) + dark * np.array([0.1, 0.12, 0.15])  # black ink goes blue-black
        col = 0.06 + col * 0.92
    rgba = np.dstack([np.clip(col, 0, 1), al])
    return Image.fromarray((rgba * 255).round().astype(np.uint8), 'RGBA')


def main(src):
    OUT.mkdir(parents=True, exist_ok=True)
    credits = ['# Tattoo stamps', '', 'Low-res redraws (tools/tattoo_stamps.py) of public-domain clip art,',
               'all under CC0 1.0 (OpenClipart, via freesvg.org):', '']
    for i, (name, (slug, mode, size, opt)) in enumerate(SOURCES.items()):
        im = Image.open(Path(src) / f'{slug}.png')
        if 'crop' in opt:
            x0, y0, x1, y1 = opt['crop']
            W, H = im.size
            im = im.crop((round(x0 * W), round(y0 * H), round(x1 * W), round(y1 * H)))
        col, al = to_alpha(im)
        col, al = strand(col, al, *opt['strand']) if 'strand' in opt else trim(col, al)
        if opt.get('bold'):
            n = opt['bold'] | 1
            al = np.asarray(Image.fromarray((al * 255).astype(np.uint8), 'L').filter(ImageFilter.MaxFilter(n)), dtype=np.float32) / 255
            col = np.ones_like(col) if mode == 'mono' else col
        if opt.get('flip'):
            col, al = col[:, ::-1], al[:, ::-1]
        out = ink(col, al, mode, size, opt.get('band'), i + 1)
        out.save(OUT / f'{name}.png', optimize=True)
        credits.append(f'- `{name}.png`: [{slug}]({PAGE}{slug})')
        print(name, out.size)
    (OUT / 'CREDITS.md').write_text('\n'.join(credits) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main(sys.argv[1])
