# Generates the extension icons: a red ring of rounded segments with
# NOTE: the current icons come from store/icon-source.png (Naeem’s design).
# Running this script overwrites them with the generated icon.
# transcript "text lines" in the middle. Run: python3 store/make-icon.py
import math
from PIL import Image, ImageDraw

RED = (226, 30, 48, 255)

def arc_segment(d, c, r, width, a0, a1, steps=40):
    # thick arc with round caps, drawn as a chain of circles
    for i in range(steps + 1):
        a = math.radians(a0 + (a1 - a0) * i / steps)
        x, y = c + r * math.cos(a), c + r * math.sin(a)
        d.ellipse([x - width / 2, y - width / 2, x + width / 2, y + width / 2], fill=RED)

def icon(size, ring=True):
    S = 1024
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    c = S / 2
    if ring:
        n = 8
        span = 360 / n
        def oval(x, y, a, ra, rb):
            # ellipse at (x, y): ra along the radius, rb across it
            ux, uy = math.cos(a), math.sin(a)
            vx, vy = -uy, ux
            d.polygon([(x + ra * math.cos(t) * ux + rb * math.sin(t) * vx,
                        y + ra * math.cos(t) * uy + rb * math.sin(t) * vy)
                       for t in (2 * math.pi * i / 120 for i in range(120))], fill=RED)

        # Oval segments; the circle mask below trims a little off their outer side,
        # so the icon's edge is one smooth circle while the pieces stay rounded.
        for k in range(n):
            a = math.radians(-90 + k * span)
            r = S * 0.405
            oval(c + r * math.cos(a), c + r * math.sin(a), a, S * 0.1, S * 0.097)
        # oval dots in the gaps between the segments, pointing to the center
        for k in range(n):
            a = math.radians(-90 + span / 2 + k * span)
            r = S * 0.31
            oval(c + r * math.cos(a), c + r * math.sin(a), a, S * 0.05, S * 0.034)
        lines, h, x0, step = [0.28, 0.28, 0.18], S * 0.058, c - S * 0.14, S * 0.1
    else:  # 16px: solid circle so it stays readable
        d.ellipse([0, 0, S - 1, S - 1], fill=RED)
        lines, h, x0, step = [0.56, 0.56, 0.36], S * 0.11, c - S * 0.28, S * 0.2
    color = RED if ring else (255, 255, 255, 255)
    for i, f in enumerate(lines):
        y = c + (i - 1) * step - h / 2
        d.rounded_rectangle([x0, y, x0 + S * f, y + h], radius=h / 2, fill=color)
    if ring:
        # "Select a circle, invert, delete": keep only what's inside a perfect circle,
        # so the outer edge of the icon is one smooth circle.
        R = S * 0.47
        mask = Image.new('L', (S, S), 0)
        ImageDraw.Draw(mask).ellipse([c - R, c - R, c + R, c + R], fill=255)
        alpha = Image.composite(im.getchannel('A'), Image.new('L', (S, S), 0), mask)
        im.putalpha(alpha)
    return im.resize((size, size), Image.LANCZOS)

if __name__ == '__main__':
    for s in (32, 48, 128):
        icon(s).save(f'extension/icons/icon{s}.png')
    icon(16, ring=False).save('extension/icons/icon16.png')
    store = Image.new('RGBA', (128, 128), (0, 0, 0, 0))
    store.paste(icon(96), (16, 16))
    store.save('store/assets/store-icon-128.png')
