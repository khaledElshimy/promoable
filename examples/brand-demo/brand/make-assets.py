"""Draws the test brand's images: Sabeel Cafe, a made-up cafe used only to try Promoable.
Run: python3 make-assets.py  (needs Pillow). Writes logo.png, background.jpg, cover.png, gift.png here."""
import math, os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
COFFEE, SAFFRON, CREAM, MINT = (138, 75, 42), (233, 180, 76), (255, 246, 234), (47, 122, 104)
FONT = '/System/Library/Fonts/Supplemental/Georgia Bold.ttf'

def bean(d, cx, cy, r, ang, fill, line):
    pts = [(cx + r * 0.62 * math.cos(t) * math.cos(ang) - r * math.sin(t) * math.sin(ang),
            cy + r * 0.62 * math.cos(t) * math.sin(ang) + r * math.sin(t) * math.cos(ang)) for t in [i * math.pi / 18 for i in range(36)]]
    d.polygon(pts, fill=fill)
    # the bean's middle line, along its long side
    d.line([(cx + r * math.sin(ang) * 0.85, cy - r * math.cos(ang) * 0.85), (cx - r * math.sin(ang) * 0.85, cy + r * math.cos(ang) * 0.85)], fill=line, width=max(2, int(r / 6)))

def logo():
    w, h = 720, 220
    im = Image.new('RGBA', (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.ellipse((10, 10, 200, 200), fill=COFFEE)
    bean(d, 105, 105, 62, 0.5, SAFFRON, COFFEE)
    f = ImageFont.truetype(FONT, 92); d.text((228, 18), 'Sabeel', font=f, fill=COFFEE)
    f2 = ImageFont.truetype(FONT, 40); d.text((232, 128), 'CAFE  ·  TEST BRAND', font=f2, fill=MINT)
    im.save(os.path.join(HERE, 'logo.png'), optimize=True)

def background():
    w, h = 1200, 1800
    im = Image.new('RGB', (w, h), CREAM); d = ImageDraw.Draw(im)
    for y in range(-100, h + 200, 220):            # soft arches, like a cafe front
        for x in range(-60, w + 200, 240):
            off = 120 if (y // 220) % 2 else 0
            d.arc((x + off, y, x + off + 180, y + 260), 180, 360, fill=(240, 222, 196), width=10)
    for i in range(60):
        bean(d, (i * 197) % w, (i * 331) % h, 22, i * 0.7, (233, 214, 186), (226, 205, 175))
    im.save(os.path.join(HERE, 'background.jpg'), quality=78, optimize=True)

def cover():
    w, h = 900, 600
    im = Image.new('RGB', (w, h), COFFEE); d = ImageDraw.Draw(im)
    for i in range(0, w + h, 60):
        d.line([(i, 0), (i - h, h)], fill=(150, 86, 52), width=22)
    for i in range(36):
        bean(d, 40 + (i * 157) % (w - 40), 40 + (i * 89) % (h - 40), 26, i * 0.9, SAFFRON, COFFEE)
    im.save(os.path.join(HERE, 'cover.png'), optimize=True)

def gift():
    s = 600
    im = Image.new('RGB', (s, s), MINT); d = ImageDraw.Draw(im)
    for i in range(0, s, 50):
        d.rectangle((i, 0, i + 24, s), fill=(56, 138, 118))
    d.rectangle((s // 2 - 40, 0, s // 2 + 40, s), fill=SAFFRON)
    d.rectangle((0, s // 2 - 40, s, s // 2 + 40), fill=SAFFRON)
    d.ellipse((s // 2 - 90, s // 2 - 90, s // 2 + 90, s // 2 + 90), fill=COFFEE)
    bean(d, s // 2, s // 2, 60, 0.5, SAFFRON, COFFEE)
    im.save(os.path.join(HERE, 'gift.png'), optimize=True)

logo(); background(); cover(); gift()
for n in ['logo.png', 'background.jpg', 'cover.png', 'gift.png']:
    print(n, os.path.getsize(os.path.join(HERE, n)) // 1024, 'KB')
