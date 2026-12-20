"""Draws the test brand's images: Sabeel Cafe, a made-up cafe used only to try Promoable.
Run: python3 make-assets.py  (needs Pillow). Writes logo.png, background.jpg, cover.png, gift.png,
card-back.png (card flip), card-bg.png (under the scratch cover) and one picture per prize (prize-*.png) here."""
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

def card_back():
    w, h = 500, 700
    im = Image.new('RGB', (w, h), COFFEE); d = ImageDraw.Draw(im)
    d.rounded_rectangle((24, 24, w - 24, h - 24), radius=28, outline=SAFFRON, width=8)
    for i in range(14):                         # a diamond pattern of beans
        for j in range(10):
            if (i + j) % 2 == 0:
                bean(d, 60 + j * 42, 70 + i * 42, 12, 0.6, (160, 92, 56), COFFEE)
    d.ellipse((w // 2 - 120, h // 2 - 120, w // 2 + 120, h // 2 + 120), fill=CREAM, outline=SAFFRON, width=10)
    bean(d, w // 2, h // 2 - 14, 64, 0.5, COFFEE, CREAM)
    f = ImageFont.truetype(FONT, 40); t = 'Sabeel'
    tw = d.textlength(t, font=f); d.text(((w - tw) / 2, h // 2 + 58), t, font=f, fill=COFFEE)
    im.save(os.path.join(HERE, 'card-back.png'), optimize=True)

def card_bg():
    w, h = 900, 600
    im = Image.new('RGB', (w, h), CREAM); d = ImageDraw.Draw(im)
    for r in range(40, 700, 60):                  # soft rings, like a cup seen from above
        d.ellipse((w // 2 - r, h // 2 - r, w // 2 + r, h // 2 + r), outline=(246, 228, 204), width=14)
    for i in range(18):
        bean(d, 40 + (i * 211) % (w - 80), 40 + (i * 137) % (h - 80), 18, i * 0.8, (240, 220, 190), (232, 208, 176))
    im.save(os.path.join(HERE, 'card-bg.png'), optimize=True)

def prize_karak(s=400):
    im = Image.new('RGBA', (s, s), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.ellipse((20, 20, s - 20, s - 20), fill=CREAM, outline=SAFFRON, width=10)
    # a glass of karak: a tapered glass, milky tea, a saucer and steam
    d.ellipse((90, 300, 310, 345), fill=(230, 214, 192))
    d.polygon([(125, 140), (275, 140), (258, 318), (142, 318)], fill=(250, 250, 250), outline=(200, 190, 178))
    d.polygon([(131, 180), (269, 180), (258, 312), (142, 312)], fill=(196, 132, 78))
    d.line([(131, 180), (269, 180)], fill=(222, 170, 110), width=8)
    for k, x in enumerate([160, 200, 240]):
        pts = [(x + 12 * math.sin(t / 6 + k), 125 - t * 2.2) for t in range(0, 30)]
        d.line(pts, fill=(200, 170, 150), width=7, joint='curve')
    im.save(os.path.join(HERE, 'prize-karak.png'), optimize=True)

def prize_pastry(s=400):
    im = Image.new('RGBA', (s, s), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.ellipse((20, 20, s - 20, s - 20), fill=CREAM, outline=SAFFRON, width=10)
    # a croissant: overlapping crescent segments
    segs = [(-2, 52, 70), (-1, 64, 86), (0, 74, 100), (1, 64, 86), (2, 52, 70)]
    for i, rw, rh in segs:
        cx, cy = 200 + i * 52, 200 + abs(i) * 22
        d.ellipse((cx - rw / 2 - 6, cy - rh / 2, cx + rw / 2 + 6, cy + rh / 2), fill=(214, 142, 62), outline=(150, 86, 36), width=5)
    for i, rw, rh in segs:
        cx, cy = 200 + i * 52, 200 + abs(i) * 22
        d.arc((cx - rw / 2, cy - rh / 2 + 10, cx + rw / 2, cy + rh / 2 - 6), 200, 340, fill=(240, 186, 100), width=6)
    im.save(os.path.join(HERE, 'prize-pastry.png'), optimize=True)

def prize_discount(s=400):
    im = Image.new('RGBA', (s, s), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.ellipse((20, 20, s - 20, s - 20), fill=CREAM, outline=SAFFRON, width=10)
    # a price tag with 20%
    d.polygon([(70, 200), (130, 110), (330, 110), (330, 290), (130, 290)], fill=MINT)
    d.ellipse((100, 188, 124, 212), fill=CREAM)
    f = ImageFont.truetype(FONT, 74); t = '20%'
    tw = d.textlength(t, font=f); d.text((140 + (190 - tw) / 2, 128), t, font=f, fill=CREAM)
    f2 = ImageFont.truetype(FONT, 36); t2 = 'OFF'
    tw2 = d.textlength(t2, font=f2); d.text((140 + (190 - tw2) / 2, 222), t2, font=f2, fill=SAFFRON)
    im.save(os.path.join(HERE, 'prize-discount.png'), optimize=True)

logo(); background(); cover(); gift(); card_back(); card_bg(); prize_karak(); prize_pastry(); prize_discount()
for n in ['logo.png', 'background.jpg', 'cover.png', 'gift.png', 'card-back.png', 'card-bg.png', 'prize-karak.png', 'prize-pastry.png', 'prize-discount.png']:
    print(n, os.path.getsize(os.path.join(HERE, n)) // 1024, 'KB')
