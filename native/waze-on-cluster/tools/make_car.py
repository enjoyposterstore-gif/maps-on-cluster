#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""The car's picture for the middle of the cluster (src/car_picture.h): the car
unchanged, scaled, on a soft glow.

    python3 tools/make_car.py <car.png> pictures/car.pam

<car.png> is a side view with a transparent background. Beside the PAM it
writes <out>.png, the same picture, and <out>_on.png, on the cluster's black."""
import sys
from PIL import Image, ImageFilter, ImageChops
src, out = sys.argv[1], sys.argv[2]
W, H, CW = 520, 300, 470
car = Image.open(src).convert('RGBA')
car = car.crop(car.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox())
# premultiplied, so the transparent edge pixels' colour does not bleed in
def scale(im, size):
    r, g, b, a = im.split()
    pm = Image.merge('RGBA', [ImageChops.multiply(c, a) for c in (r, g, b)] + [a]).resize(size, Image.LANCZOS)
    r, g, b, a = pm.split()
    px = bytearray(pm.tobytes())
    for i in range(0, len(px), 4):
        al = px[i + 3]
        if al:
            for k in range(3): px[i + k] = min(255, px[i + k] * 255 // al)
    return Image.frombytes('RGBA', size, bytes(px))
ch = round(car.height * CW / car.width)
car = scale(car, (CW, ch))
x, y = (W - CW) // 2, 70
import math
glow = Image.new('RGBA', (W, H)); g = glow.load()
for j in range(H):
    for i in range(W):
        dx, dy = (i - W / 2) / (W / 2), (j - 128) / 126
        d = dx * dx + dy * dy
        a = max(0.0, 1 - d) ** 1.3 * 0.92
        # the floor: an ellipse of light under the wheels
        fx, fy = (i - W / 2) / (W / 2 * 0.98), (j - (y + ch - 6)) / 34
        f = max(0.0, 1 - fx * fx - fy * fy) ** 1.1
        t = min(1.0, a + f * 0.35)
        base = (84, 104, 134)
        lit = tuple(min(255, int(c + 70 * f)) for c in base)
        g[i, j] = (*lit, int(255 * t * 0.80))
# the shadow under the car
sh = Image.new('L', (W, H)); s = sh.load()
for j in range(H):
    for i in range(W):
        dx, dy = (i - W / 2) / (CW / 2 * 0.93), (j - (y + ch - 7)) / 9
        s[i, j] = int(215 * max(0.0, 1 - dx * dx - dy * dy) ** 0.6)
shadow = Image.merge('RGBA', [Image.new('L', (W, H), 4)] * 3 + [sh.filter(ImageFilter.GaussianBlur(3))])
pic = Image.alpha_composite(glow, shadow)
layer = Image.new('RGBA', (W, H)); layer.paste(car, (x, y))
pic = Image.alpha_composite(pic, layer)
with open(out, 'wb') as f:
    f.write(b'P7\nWIDTH %d\nHEIGHT %d\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n' % (W, H) + pic.tobytes())
pic.save(out + '.png')
black = Image.new('RGBA', (1088, 480), (6, 8, 12, 255)); black.alpha_composite(pic, (284, 96)); black.crop((200, 0, 890, 480)).save(out + '_on.png')
print(car.size, ch)
