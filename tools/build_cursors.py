"""Pixel-art cursors for the desktop app: soft pastel, Y2K web-art style (2000s homepages:
sparkles, toe-bean paws, pointing hand), drawn on a 16 px grid and scaled x2 without smoothing.

Writes app/web/cursors/<name>.png (32 x 32) and app/web/cursors/_sheet.png (preview at x4).
Hotspots are listed in app/preload.js.

Usage: python -I tools/build_cursors.py
"""
import os

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "app", "web", "cursors")

PAL = {
    "O": (93, 78, 122, 255),    # outline: dusty plum, softer than black
    "W": (255, 255, 255, 255),  # highlight
    "L": (205, 190, 255, 255),  # lavender
    "D": (171, 151, 232, 255),  # lavender shade
    "P": (255, 200, 222, 255),  # pink
    "Q": (242, 166, 200, 255),  # pink shade
    "M": (190, 238, 222, 255),  # mint
    "N": (148, 214, 192, 255),  # mint shade
    "Y": (255, 236, 160, 255),  # butter (sparkles)
    "S": (191, 225, 255, 255),  # sky
}

SPRITES = {
    # default arrow, with a small sparkle by its tail
    "arrow": [
        "O...............",
        "OO..............",
        "OWO.............",
        "OWLO............",
        "OWLLO...........",
        "OWLLLO..........",
        "OWLLLLO.........",
        "OWLLLLLO........",
        "OWLLLLDDO.......",
        "OWLLLDDDDO......",
        "OWLLDOOOOOO..Y..",
        "OWLDOLO.....YWY.",
        "OWDO.OLO.....Y..",
        "OWO..ODO........",
        "OO....ODO.......",
        "O......OO.......",
    ],
    # pointing hand (links, buttons)
    "pointer": [
        ".....OO.........",
        "....OWPO........",
        "....OWPO........",
        "....OWPO........",
        "....OWPOOO......",
        "....OWPOWPOOO...",
        ".OO.OWPOWPOWPOO.",
        "OWPOOWPPPPPPPPQO",
        "OWPPOWPPPPPPPPQO",
        ".OWPPWPPPPPPPPQO",
        "..OWPPPPPPPPPPQO",
        "..OWPPPPPPPPPQO.",
        "...OWPPPPPPPPQO.",
        "...OWPPPPPPPQO..",
        "....OWPPPPPQQO..",
        "....OOOOOOOOOO..",
    ],
    # text I-beam
    "text": [
        "................",
        "....OOO.OOO.....",
        "....OMMOMMO.....",
        ".....OOMOO......",
        "......OMO.......",
        "......OMO.......",
        "......OMO.......",
        "......ONO.......",
        "......ONO.......",
        "......OMO.......",
        "......OMO.......",
        "......OMO.......",
        ".....OOMOO......",
        "....OMMONMO.....",
        "....OOO.OOO.....",
        "................",
    ],
    # cat paw (3D view: turn, drag)
    "grab": [
        "...OO......OO...",
        "..OWWO....OWWO..",
        "..OWPO.OO.OWPO..",
        "...OO.OWWO.OO...",
        ".OO...OWPO...OO.",
        "OWWO...OO...OWWO",
        "OWPO.OOOOOO.OWPO",
        ".OO.OWWWWWWO.OO.",
        "...OWWPPPPWWO...",
        "..OWWPPPPPPWLO..",
        "..OWWPPPPPPWLO..",
        "..OWWWPPPPWLLO..",
        "...OWWWWWLLLO...",
        "....OOOOOOOO....",
        "................",
        "................",
    ],
    # paw held (while dragging)
    "grabbing": [
        "................",
        "................",
        "................",
        "....OO.OO.OO....",
        "...OWPOWPOWPO...",
        "...OWWOWWOWWO...",
        "..OOOOOOOOOOOO..",
        "..OWWWWWWWWWLO..",
        "..OWWPPPPPPWLO..",
        "..OWWPPPPPPWLO..",
        "..OWWWPPPPWLLO..",
        "...OWWWWWLLLO...",
        "....OOOOOOOO....",
        "................",
        "................",
        "................",
    ],
    # busy: arrow with a small sky-blue star
    "wait": [
        "O...............",
        "OO..............",
        "OWO.............",
        "OWLO............",
        "OWLLO...........",
        "OWLLLO..........",
        "OWLLLLO.........",
        "OWLLLLLO........",
        "OWLLLLDDO.......",
        "OWLLLDDDDO...O..",
        "OWLLDOOOOOO.OSO.",
        "OWLDOLO....OSWSO",
        "OWDO.OLO....OSO.",
        "OWO..ODO...OSOSO",
        "OO....ODO..OO.OO",
        "O......OO.......",
    ],
}


def draw(rows):
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    for y, row in enumerate(rows):
        for x, ch in enumerate(row[:16]):
            if ch in PAL:
                img.putpixel((x, y), PAL[ch])
    return img.resize((32, 32), Image.NEAREST)


def main():
    os.makedirs(OUT, exist_ok=True)
    sheet = Image.new("RGBA", (len(SPRITES) * 72 + 8, 80), (238, 241, 247, 255))
    for i, (name, rows) in enumerate(SPRITES.items()):
        img = draw(rows)
        img.save(os.path.join(OUT, name + ".png"))
        big = img.resize((64, 64), Image.NEAREST)
        sheet.alpha_composite(big, (8 + i * 72, 8))
    sheet.save(os.path.join(OUT, "_sheet.png"))
    print("cursors:", ", ".join(SPRITES))


if __name__ == "__main__":
    main()
