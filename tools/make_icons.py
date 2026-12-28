"""Draw the app icons for web/manifest.webmanifest from Lightshaders' mark (web/brand/lightshaders-mark.svg, the
favicon: three bars, the middle one lit; each path's class is "on" (accent) or "off" (--mark-off)).

    python -s tools/make_icons.py

Writes web/icons/: icon-192.png and icon-512.png (the red mark on transparent, like the favicon in light mode),
icon-maskable-192.png and icon-maskable-512.png (on the dark --bg, the mark in the dark colours inside the central 80 %
circle that every mask shape keeps), apple-touch-icon.png (180 px, on the dark --bg: iOS doesn't take transparency or
SVG). And app/icons/: icon.ico (the app and its windows), tray-on.png and tray-off.png (by the clock: lit, and all grey when
nothing is known of the lights). The mark is strokes (round ends and joins): its paths are absolute M/L/C only; curves are flattened, drawn as
thick lines at 4x with round ends, then scaled down. Standard library plus PIL."""

import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SVG = ROOT / "web" / "brand" / "lightshaders-mark.svg"
OUT = ROOT / "web" / "icons"
APP = ROOT / "app" / "icons"
SS = 4                                    # supersampling
LIGHT_ACCENT = (0xE0, 0x18, 0x2D, 255)    # tokens.css --accent (light)
DARK_ACCENT = (0xFF, 0x4D, 0x57, 255)     # tokens.css --accent (dark)
DARK_BG = (0x0B, 0x0B, 0x0C, 255)         # tokens.css --bg (dark)
LIGHT_OFF = (0xA9, 0xAB, 0xB2, 255)       # tokens.css --mark-off (light)
DARK_OFF = (0x4A, 0x4C, 0x53, 255)        # tokens.css --mark-off (dark)
TRAY_OFF = (0x8A, 0x8C, 0x93, 255)        # the taskbar may be light or dark: a grey that shows on both
TRAY_ON = (0xF0, 0x33, 0x42, 255)         # and a red between the two accents


def strokes():
    """-> [(polyline, "on" | "off"), ...] in the SVG's own units, the stroke width, and the viewBox (x, y, w, h)."""
    root = ET.parse(SVG).getroot()
    box = [float(v) for v in root.get("viewBox").split()]
    width = float(root.get("stroke-width", "2"))
    lines = []
    for el in root.iter("{http://www.w3.org/2000/svg}path"):
        role = "off" if el.get("class") == "off" else "on"
        toks = re.findall(r"[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?", el.get("d"))
        cur, x, y, i, cmd = [], 0.0, 0.0, 0, None
        while i < len(toks):
            if toks[i].isalpha():
                cmd = toks[i]
                i += 1
                if cmd.islower():
                    raise ValueError(f"relative path command {cmd!r}: not handled")
            nums = lambda n: [float(t) for t in toks[i:i + n]]   # noqa: E731
            if cmd == "M":
                if len(cur) > 1:
                    lines.append((cur, role))
                x, y = nums(2); i += 2; cur = [(x, y)]; cmd = "L"
            elif cmd == "L":
                x, y = nums(2); i += 2; cur.append((x, y))
            elif cmd == "C":
                x1, y1, x2, y2, x3, y3 = nums(6); i += 6
                for k in range(1, 33):
                    t = k / 32
                    a, b, c, d = (1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3
                    cur.append((a * x + b * x1 + c * x2 + d * x3, a * y + b * y1 + c * y2 + d * y3))
                x, y = x3, y3
            else:
                raise ValueError(f"path command {cmd!r}: not handled")
        if len(cur) > 1:
            lines.append((cur, role))
    return lines, width, box


def draw(size, scale, colours, background):
    """The mark at `scale` of the icon's width, centred on its viewBox."""
    lines, width, (bx, by, bw, bh) = strokes()
    big = size * SS
    img = Image.new("RGBA", (big, big), background or (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    k = big * scale / max(bw, bh)
    ox, oy = (big - bw * k) / 2 - bx * k, (big - bh * k) / 2 - by * k
    w = max(1, round(width * k))
    r = w / 2
    for line, role in lines:
        colour = colours[role]
        pts = [(ox + px * k, oy + py * k) for px, py in line]
        for a, b in zip(pts, pts[1:]):                      # each piece, with a round joint at every point (and both ends)
            d.line((a, b), fill=colour, width=w)
        for px, py in pts:
            d.ellipse((px - r, py - r, px + r, py + r), fill=colour)
    return img.resize((size, size), Image.LANCZOS)


def main():
    OUT.mkdir(exist_ok=True)
    light = {"on": LIGHT_ACCENT, "off": LIGHT_OFF}
    dark = {"on": DARK_ACCENT, "off": DARK_OFF}
    made = {
        "icon-192.png": draw(192, 1.0, light, None),
        "icon-512.png": draw(512, 1.0, light, None),
        "icon-maskable-192.png": draw(192, 0.66, dark, DARK_BG),   # the bars stay inside the 80 % safe circle
        "icon-maskable-512.png": draw(512, 0.66, dark, DARK_BG),
        "apple-touch-icon.png": draw(180, 0.72, dark, DARK_BG),
    }
    for name, img in made.items():
        img.save(OUT / name, optimize=True)
        print(f"wrote web/icons/{name} ({img.size[0]} px)")
    APP.mkdir(parents=True, exist_ok=True)
    sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
    own = [draw(n, 1.0, {"on": TRAY_ON, "off": TRAY_OFF}, None) for n in sizes]     # each size drawn, not one shrunk
    own[-1].save(APP / "icon.ico", format="ICO", sizes=[(n, n) for n in sizes], append_images=own[:-1])
    own[sizes.index(32)].save(APP / "tray-on.png", optimize=True)
    draw(32, 1.0, {"on": TRAY_OFF, "off": TRAY_OFF}, None).save(APP / "tray-off.png", optimize=True)
    print("wrote app/icons/icon.ico, tray-on.png and tray-off.png")


if __name__ == "__main__":
    sys.exit(main())
