"""Cursors for the desktop app: Y2K kawaii, pastel and round. Smooth jelly shapes (not pixel art):
chubby arrow with a sparkle, mitten hand, pill I-beam, toe-bean paw, arrow with bubbles.

One system for the six: every shape is a skeleton (points, segments, polygons) inflated by a
radius, so all corners are round; one dusty plum outline (STROKE px at 32 px) around pastel
fills, a soft shade on the lower right and a white gloss blob on the upper left.
A 1 px white sticker rim outside the outline keeps it readable on dark backgrounds.
Drawn at x16 (512 px) then reduced with Lanczos on premultiplied alpha (no fringe).

Writes app/web/cursors/<name>.png (32 x 32), <name>@2x.png (64 x 64) and _sheet.png (preview at
x4 on a light and a dark strip, red dot = hotspot, actual size below).
Hotspots: HOT below, to keep equal to the cur(...) calls in app/web/chrome.js.

Usage: python -I tools/build_cursors.py
"""
import os

from PIL import Image, ImageChops, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "app", "web", "cursors")

SIZE = 32      # cursor size in CSS px; all coordinates below are in these units
SS = 16        # supersampling
STROKE = 2.0   # outline width
R = 1.5        # default inflate radius of a skeleton (outer corner radius = R + STROKE)
SHADE = 1.0    # offset of the lower-right shade
RIM = 1.0      # white sticker rim outside the outline: keeps the plum outline readable on dark
RIM_ALPHA = 215

O = (93, 78, 122)     # outline: dusty plum, softer than black
W = (255, 255, 255)   # gloss
L = (205, 190, 255)   # lavender
D = (171, 151, 232)   # lavender shade
P = (255, 200, 222)   # pink
Q = (242, 166, 200)   # pink shade
B = (255, 170, 205)   # toe beans
K = (232, 223, 255)   # lavender milk (paw)
M = (190, 238, 222)   # mint
N = (148, 214, 192)   # mint shade
Y = (255, 236, 160)   # butter
Z = (245, 208, 120)   # butter shade
S = (191, 225, 255)   # sky
T = (150, 196, 245)   # sky shade

# hotspot of each cursor (x, y), same numbers as in app/web/chrome.js
HOT = {"arrow": (3, 1), "pointer": (13, 1), "text": (16, 16), "grab": (16, 16), "grabbing": (16, 16), "wait": (3, 1)}


# ---------- primitives: ("dot", (x, y), r) ("seg", a, b, r) ("poly", [pts], r) ("oval", (x, y), rx, ry)
def dot(x, y, r=R):
    return ("dot", [(x, y)], r)


def seg(a, b, r=R):
    return ("seg", [a, b], r)


def poly(pts, r=R):
    return ("poly", list(pts), r)


def oval(x, y, rx, ry):
    return ("oval", (x, y), rx, ry)


def mask(prims, grow=0.0, shift=(0.0, 0.0)):
    """Union of the primitives, each inflated by `grow` more, as an L image at x SS."""
    m = Image.new("L", (SIZE * SS, SIZE * SS), 0)
    d = ImageDraw.Draw(m)
    sx, sy = shift
    for p in prims:
        if p[0] == "oval":
            (x, y), rx, ry = p[1], p[2] + grow, p[3] + grow
            d.ellipse([(x + sx - rx) * SS, (y + sy - ry) * SS, (x + sx + rx) * SS, (y + sy + ry) * SS], fill=255)
            continue
        kind, pts, r = p
        r += grow
        pts = [((x + sx) * SS, (y + sy) * SS) for x, y in pts]
        if kind == "poly":
            d.polygon(pts, fill=255)
        if r <= 0:
            continue
        edges = list(zip(pts, pts[1:] + pts[:1])) if kind == "poly" else list(zip(pts, pts[1:]))
        for a, b in edges:
            d.line([a, b], fill=255, width=max(1, round(2 * r * SS)))
        for x, y in pts:
            d.ellipse([x - r * SS, y - r * SS, x + r * SS, y + r * SS], fill=255)
    return m


def part(body, fill, shade, gloss=(), decals=()):
    """One outlined jelly blob. decals: (prims, color) painted inside the body, without outline."""
    return {"body": body, "fill": fill, "shade": shade, "gloss": list(gloss), "decals": list(decals)}


def render(parts):
    img = Image.new("RGBA", (SIZE * SS, SIZE * SS), (0, 0, 0, 0))
    for p in parts:
        img.paste(W + (RIM_ALPHA,), mask=mask(p["body"], STROKE + RIM))
    for p in parts:   # all outlines before the fills, so two blobs that touch share one outline
        img.paste(O + (255,), mask=mask(p["body"], STROKE))
    for p in parts:
        inside = mask(p["body"])
        img.paste(p["fill"] + (255,), mask=inside)
        low = ImageChops.subtract(inside, mask(p["body"], shift=(-SHADE, -SHADE)))
        img.paste(p["shade"] + (255,), mask=low)
        for prims, color in p["decals"]:
            img.paste(color + (255,), mask=ImageChops.multiply(mask(prims), inside))
        if p["gloss"]:
            img.paste(W + (255,), mask=ImageChops.multiply(mask(p["gloss"]), inside))
    return img


def reduce(img, size):
    # premultiplied alpha: the transparent pixels do not bleed a dark or white fringe into the edge
    return img.convert("RGBa").resize((size, size), Image.LANCZOS).convert("RGBA")


# ---------- shapes
def arrow_part():
    body = [poly([(4.5, 4.5), (4.5, 19), (8.3, 16.2), (10.8, 21.6), (13.8, 20.2), (11.4, 14.9), (15.5, 14.9)])]
    gloss = [seg((5.3, 8), (5.3, 12.5), 0.75), dot(5.3, 15.2, 0.75)]
    return part(body, L, D, gloss)


def star(cx, cy, a=3.0, b=0.8, r=0.5):
    pts = [(cx, cy - a), (cx + b, cy - b), (cx + a, cy), (cx + b, cy + b), (cx, cy + a), (cx - b, cy + b), (cx - a, cy), (cx - b, cy - b)]
    return part([poly(pts, r)], Y, Z, [dot(cx - 0.5, cy - 0.6, 0.6)])


def bubble(cx, cy, r):
    return part([dot(cx, cy, r)], S, T, [dot(cx - r * 0.35, cy - r * 0.35, max(0.5, r * 0.28))])


def paw(body, toes, toe_bean, pad):
    beans = [dot(x, y, toe_bean) for x, y in toes]
    return [part([body] + [dot(x, y, 2.75) for x, y in toes], K, L, [dot(pad[0][0] - 0.8, pad[0][1] - 1.0, 0.7)],
                 [(pad_prims(pad) + beans, B)])]


def pad_prims(pad):
    (x, y), w = pad
    return [dot(x, y, 2.6 * w), dot(x - 2.4 * w, y + 2.3 * w, 2.2 * w), dot(x + 2.4 * w, y + 2.3 * w, 2.2 * w)]


def build():
    heart = [dot(15.6, 20.3, 1.15), dot(17.6, 20.3, 1.15), poly([(14.8, 21.0), (18.4, 21.0), (16.6, 23.0)], 0.3)]
    return {
        # default: chubby arrow and a butter sparkle
        "arrow": [arrow_part(), star(24.5, 24.5)],
        # links, buttons: mitten with the index up, a small heart in the palm
        "pointer": [part([seg((13.5, 5.5), (13.5, 16), 2.5),
                          poly([(12.5, 19), (20, 19), (19.5, 23), (13, 23)], 3.0),
                          seg((8.5, 16), (10.5, 18.5), 2.0)],
                         P, Q, [seg((12.4, 5.6), (12.4, 10.5), 0.75), dot(12.4, 13.2, 0.75)], [(heart, Q)])],
        # text: I-beam with pill caps
        "text": [part([seg((16, 6), (16, 26), 1.0), seg((12.5, 6), (19.5, 6), 1.0), seg((12.5, 26), (19.5, 26), 1.0)],
                      M, N, [seg((15.55, 9), (15.55, 13), 0.45)])],
        # 3D view (turn, drag): open paw with toe beans
        "grab": paw(dot(16, 19, 7.5), [(8, 13.5), (12.8, 9.5), (19.2, 9.5), (24, 13.5)], 1.5, ((16, 18.6), 1.0)),
        # while dragging: closed paw, toes tucked in
        "grabbing": paw(oval(16, 19, 7.8, 6.6), [(9.6, 14.2), (13.7, 12), (18.3, 12), (22.4, 14.2)], 0.9, ((16, 19), 0.85)),
        # busy: the arrow and two sky bubbles
        "wait": [arrow_part(), bubble(24, 23.5, 3.5), bubble(27, 13.5, 1.5)],
    }


def strip(cursors, bg, marks):
    cell, pad = SIZE * 4, 12
    im = Image.new("RGBA", (len(cursors) * (cell + pad) + pad, pad + cell + 8 + SIZE * 2 + pad), bg + (255,))
    d = ImageDraw.Draw(im)
    for i, (name, (one, two)) in enumerate(cursors.items()):
        x = pad + i * (cell + pad)
        im.alpha_composite(one.resize((cell, cell), Image.NEAREST), (x, pad))
        if marks:
            hx, hy = HOT[name]
            cx, cy = x + hx * 4 + 2, pad + hy * 4 + 2
            d.ellipse([cx - 2, cy - 2, cx + 1, cy + 1], fill=(255, 40, 60, 255))
        im.alpha_composite(one, (x, pad + cell + 8))            # actual size, x1
        im.alpha_composite(two, (x + SIZE + 8, pad + cell + 8))  # actual size, x2
    return im


def main():
    os.makedirs(OUT, exist_ok=True)
    cursors = {}
    for name, parts in build().items():
        big = render(parts)
        one, two = reduce(big, SIZE), reduce(big, SIZE * 2)
        one.save(os.path.join(OUT, name + ".png"))
        two.save(os.path.join(OUT, name + "@2x.png"))
        cursors[name] = (one, two)
    light, dark = strip(cursors, (238, 241, 247), True), strip(cursors, (30, 32, 44), False)
    sheet = Image.new("RGBA", (light.width, light.height + dark.height))
    sheet.paste(light, (0, 0))
    sheet.paste(dark, (0, light.height))
    sheet.save(os.path.join(OUT, "_sheet.png"))
    print("cursors:", ", ".join("%s %s" % (n, HOT[n]) for n in cursors))


if __name__ == "__main__":
    main()
