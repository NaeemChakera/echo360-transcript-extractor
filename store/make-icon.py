# Generates the extension icons: a red ring of rounded segments with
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
        # Oval segments centered just inside the edge; the circle mask below
        # cuts their outer half off, leaving a flat circular rim and an oval inner edge.
        for k in range(n):
            a = math.radians(-90 + k * span)
            cx, cy = c + S * 0.455 * math.cos(a), c + S * 0.455 * math.sin(a)
            ux, uy = math.cos(a), math.sin(a)      # radial direction
            vx, vy = -uy, ux                        # tangential direction
            ra, rb = S * 0.12, S * 0.098          # radial / tangential radii
            pts = []
            for i in range(120):
                t = 2 * math.pi * i / 120
                pts.append((cx + ra * math.cos(t) * ux + rb * math.sin(t) * vx,
                            cy + ra * math.cos(t) * uy + rb * math.sin(t) * vy))
            d.polygon(pts, fill=RED)
        # dots sitting in the gaps between the ovals
        for k in range(n):
            a = math.radians(-90 + span / 2 + k * span)
            x, y = c + S * 0.31 * math.cos(a), c + S * 0.31 * math.sin(a)
            r = S * 0.032
            d.ellipse([x - r, y - r, x + r, y + r], fill=RED)
        # inner solid ring framing the transcript lines
        ri, wi = S * 0.225, S * 0.042
        d.ellipse([c - ri, c - ri, c + ri, c + ri], outline=RED, width=int(wi))
        lines, h, x0, step = [0.24, 0.24, 0.15], S * 0.05, c - S * 0.12, S * 0.085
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
