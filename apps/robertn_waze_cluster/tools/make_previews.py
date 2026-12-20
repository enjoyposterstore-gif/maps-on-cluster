# SPDX-License-Identifier: GPL-3.0-or-later
"""Draw the app's native preview resources. Requires Pillow with libimagequant,
or the imagequant package beside it.

  python3 tools/make_previews.py [name ...]    all of them, or these
"""
import sys
from math import cos, radians, sin
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, features

OUT = Path(__file__).resolve().parents[1] / 'package/rhmiData/variantGroups/Common/images'
# The HMI overlays the description on the bottom 220 pixels of a 957 × 639 pane.
W, H, S = 957, 419, 3
WHITE, RED, DIM = '#eff3f6', '#ff533a', '#a7afb9'
PANEL, ROAD = '#14151a', '#555660'


def box(x, y, w, h):
    return tuple(round(i * S) for i in (x, y, x + w, y + h))


def rect(x, y, w, h, r=12, colour=WHITE, fill=PANEL, width=5):
    draw.rounded_rectangle(box(x, y, w, h), r*S, fill, colour, width*S)


def line(*xy, colour=WHITE, width=6):
    draw.line([round(x*S) for x in xy], colour, width*S, joint='curve')


def circle(x, y, r, colour=WHITE, fill=None, width=5):
    draw.ellipse(box(x-r, y-r, 2*r, 2*r), fill, colour, width*S)


def car(x, y, h=60):
    points = [(x, y-h/2), (x+h*.42, y+h/2), (x, y+h*.32), (x-h*.42, y+h/2)]
    draw.polygon([(round(a*S), round(b*S)) for a, b in points], RED, WHITE, width=3*S)


def route(x, y, width, height, light=False):
    left, top = x-width//2, y-height//2
    road = '#afb2b7' if light else ROAD
    rect(left, top, width, height, 12, DIM, '#ebeae6' if light else PANEL, 3)
    for k in (-1, 1):
        line(x+k*width*.26, top+5, x+k*width*.15, top+height-5, colour=road, width=4)
        line(left+5, y+k*height*.24, left+width-5, y+k*height*.13, colour=road, width=4)
    line(x, y+height*.46, x, y-height*.12, x+width*.29, y-height*.25, x+width*.29, top+4, colour=RED)
    car(x, y+height*.12, min(height*.42, 66))


def cluster(y, width=568, enabled=True):
    height = width*.39
    rect(478-width/2, y-height/2, width, height, 40, WHITE, PANEL, 7)
    for sign in (-1, 1):
        x, r = 478+sign*width*.328, width*.105
        draw.arc(box(x-r, y-r, 2*r, 2*r), 135, 405, DIM, 5*S)
        for a in range(135, 406, 27):
            dx, dy = r*cos(radians(a)), r*sin(radians(a))
            line(x+dx, y+dy, x+.82*dx, y+.82*dy, width=3)
        line(x, y, x+sign*r*.4, y-r*.55, colour=RED)
        circle(x, y, 6, WHITE, WHITE)
    if enabled:
        route(478, y, int(width*.35), int(height*.76))


def sign(x, y, h=150):
    """A US speed limit sign reading 65, h high."""
    w, k = h*.8, h/150
    rect(x-w/2, y-h/2, w, h, 12*k, '#14151a', WHITE, 4)
    rect(x-w/2-5*k, y-h/2-5*k, w+10*k, h+10*k, 16*k, WHITE, None, max(3, round(5*k)))
    for i, half in enumerate((33, 25)):
        line(x-half*k, y+(i*19-53)*k, x+half*k, y+(i*19-53)*k, colour='#14151a', width=max(3, round(9*k)))
    stroke = max(4, round(12*k))
    r, left, right, base = 17*k, x-24*k, x+25*k, y+58*k
    draw.ellipse(box(left-r, base-2*r, 2*r, 2*r), None, '#14151a', stroke*S)
    draw.arc(box(left-r, base-3.9*r, 2.5*r, 5.2*r), 172, 285, '#14151a', stroke*S)
    draw.arc(box(right-r-2*k, base-2.15*r, 2.1*r, 2.15*r), -105, 140, '#14151a', stroke*S)
    line(right+14*k, base-3.65*r, right-11*k, base-3.65*r, right-13*k, base-1.75*r, colour='#14151a', width=stroke)


def saloon(x, y, w=150):
    """A car from behind, w wide."""
    k = w/150
    draw.polygon([(round((x+a*k)*S), round((y+b*k)*S)) for a, b in
                  ((-44, -50), (44, -50), (60, -12), (-60, -12))], PANEL, WHITE, width=5*S)
    for side in (-1, 1):
        rect(x+side*57*k-13*k, y+32*k, 26*k, 26*k, 6*k, WHITE, WHITE, 3)
    rect(x-75*k, y-14*k, 150*k, 58*k, 17*k, WHITE, PANEL, 5)
    for side in (-1, 1):
        line(x+side*63*k, y+6*k, x+side*36*k, y+10*k, colour=RED, width=max(5, round(9*k)))
    line(x-20*k, y+27*k, x+20*k, y+27*k, colour=DIM, width=4)


def arrow(x, y, dx, dy):
    line(x, y, x+dx, y+dy, colour=RED, width=9)
    u, v = dx*.18, dy*.18
    line(x+dx-u+v, y+dy-v-u, x+dx, y+dy, x+dx-u-v, y+dy-v+u, colour=RED, width=9)


def card(x, y, compact=False, colour=RED):
    rect(x-125, y-32, 250, 64 if compact else 85, 10, colour)
    line(x-95, y+15, x-95, y-5, x-71, y-5, width=5)
    line(x-83, y-17, x-71, y-5, x-83, y+7, width=5)
    line(x-44, y-3, x+42, y-3)
    circle(x+86, y-3, 14, colour, None, 3)
    line(x+86, y-12, x+86, y-3, x+93, y, width=3)
    if not compact:
        line(x-94, y+27, x+98, y+27, colour=DIM, width=4)


def draw_preview(name):
    if name == 'cluster':
        cluster(210)
    elif name == 'car':
        cluster(210, enabled=False)
        saloon(478, 212, 148)
    elif name == 'speed':
        route(400, 210, 386, 314)
        sign(640, 210, 190)
    elif name == 'speed-screen':
        rect(150, 98, 350, 224, 16, WHITE, PANEL, 7)
        route(264, 210, 190, 178)
        sign(425, 210, 96)
        arrow(531, 210, 76, 0)
        sign(722, 210, 190)
    elif name == 'speed-phone':
        rect(250, 71, 142, 278, 18, WHITE, PANEL, 7)
        line(298, 96, 344, 96, colour=DIM)
        car(321, 209, 68)
        arrow(431, 210, 90, 0)
        sign(650, 210, 190)
    elif name == 'speed-map':
        # a place on the map, and the sign of its road
        circle(300, 172, 62, WHITE, PANEL, 9)
        draw.polygon([(round(a*S), round(b*S)) for a, b in ((246, 204), (354, 204), (300, 318))], WHITE)
        circle(300, 172, 24, RED, RED)
        arrow(431, 210, 90, 0)
        sign(650, 210, 190)
    elif name == 'video':
        cluster(210, enabled=False)
        rect(478-92, 210-58, 184, 116, 14, WHITE, PANEL, 5)
        draw.polygon([(round(a*S), round(b*S)) for a, b in ((456, 178), (456, 242), (512, 210))], RED)
    elif name == 'video-key':
        # the steering wheel, one of its buttons lit, and the video it turns on
        circle(330, 210, 138, WHITE, None, 13)
        circle(330, 210, 44, WHITE, PANEL, 7)
        line(196, 210, 286, 210, width=11)
        line(374, 210, 464, 210, width=11)
        line(330, 254, 330, 344, width=11)
        rect(395, 190, 42, 40, 9, RED, RED, 3)
        arrow(520, 210, 76, 0)
        rect(640, 152, 184, 116, 14, WHITE, PANEL, 5)
        draw.polygon([(round(a*S), round(b*S)) for a, b in ((710, 178), (710, 242), (766, 210))], RED)
    elif name == 'off':
        cluster(210, enabled=False)
        line(311, 358, 645, 62, colour=RED, width=12)
    elif name == 'profile':
        circle(422, 149, 56, width=8)
        draw.arc(box(309, 239, 226, 190), 185, 355, WHITE, 8*S)
        for i in range(3):
            y = 139+i*56
            line(533, y, 673, y, colour=DIM)
            circle((575, 637, 598)[i], y, 13, RED, PANEL, 6)
    elif name in ('turn-box', 'example'):
        if name == 'example':
            card(478, 182)
            for dx in (-1, 1):
                line(478+dx*177, 108, 478+dx*218, 108, 478+dx*218, 295, 478+dx*177, 295, colour=DIM)
        else:
            rect(355, 88, 246, 246, 25, WHITE, PANEL, 8)
            line(453, 280, 453, 182, 539, 182, width=12)
            line(503, 146, 539, 182, 503, 218, width=12)
            line(325, 360, 631, 60, colour=RED, width=12)
    elif name == 'card-carplay':
        rect(139, 73, 139, 274, 18, WHITE, PANEL, 7)
        line(184, 96, 235, 96, colour=DIM)
        car(209, 210, 71)
        arrow(309, 210, 63, 0)
        route(617, 210, 416, 274)
        card(592, 121, colour=WHITE)
    elif name.startswith('card-'):
        route(478, 210, 386, 314)
        if name == 'card-bottom':
            card(478, 320, True)
        if name == 'card-top':
            card(478, 102)
        elif name == 'card-off':
            card(478, 102, colour=DIM)
            line(339, 172, 617, 47, colour=RED, width=11)
    elif name in ('phone-patch', 'phone-unpatch'):
        rect(213, 71, 142, 278, 18, WHITE, PANEL, 7)
        line(261, 96, 307, 96, colour=DIM)
        car(284, 209, 68)
        arrow(385, 210, 90, 0)
        route(628, 210, 250, 175)
        if name == 'phone-unpatch':
            line(500, 324, 756, 96, colour=RED, width=11)
    elif name in ('day', 'night', 'auto'):
        if name == 'auto':
            route(345, 210, 244, 191, True)
            route(611, 210, 244, 191)
        else:
            route(478, 210, 388, 266, name == 'day')
    elif name == 'same-view':
        for x in (314, 642):
            route(x, 210, 282, 200)
    elif name == 'logs':
        rect(369, 60, 218, 298, 16, WHITE, PANEL, 7)
        for y in (111, 145, 179):
            line(407, y, 549, y, colour=DIM)
        arrow(478, 213, 0, 99)
    elif name == 'restart':
        draw.arc(box(356, 88, 244, 244), -52, 270, WHITE, 11*S)
        line(416, 50, 479, 88, 416, 126, colour=RED, width=11)


def shrink(picture):
    """Its 192-colour palette, by libimagequant."""
    if features.check('libimagequant'):
        return picture.quantize(192, method=Image.Quantize.LIBIMAGEQUANT)
    import imagequant
    return imagequant.quantize_pil_image(picture, max_colors=192)


NAMES = ('cluster off profile turn-box card-off card-bottom card-top card-carplay example logs '
         'phone-patch phone-unpatch day night auto same-view restart '
         'speed speed-screen speed-phone speed-map car video video-key').split()

# Supersample the strokes. A small palette keeps the shipped PNGs compact.
for name in sys.argv[1:] or NAMES:
    assert name in NAMES, name
    layer = Image.new('RGBA', (W*S, H*S))
    draw = ImageDraw.Draw(layer)
    draw_preview(name)
    icon = layer.resize((W, H), Image.Resampling.LANCZOS)
    glow = Image.new('RGBA', (W, H), '#db291f')
    glow.putalpha(icon.getchannel('A').filter(ImageFilter.GaussianBlur(19)).point(lambda a: a//3))
    canvas = Image.new('RGBA', (W, 639))
    canvas.alpha_composite(glow)
    canvas.alpha_composite(icon)
    shrink(canvas).save(OUT / f'preview-{name}.png', optimize=True)
