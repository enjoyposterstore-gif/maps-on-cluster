#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""The speed limit sign's pictures (src/speed_sign.h), drawn ahead of time so
the car needs no font file or rasteriser.

    python3 tools/speed_signs.py data <Inter.ttf> <Roboto.ttf> <Overpass.ttf> > src/speed_sign_data.cpp
    python3 tools/speed_signs.py test <PublicSans.ttf> <OpenSans.ttf> > test/data/speed_signs.bin

`data`: what the reader compares the digits and the words SPEED and LIMIT
with, from three open fonts (Inter, Roboto, Overpass; all SIL Open Font
License 1.1, LICENSES/OFL-1.1.txt), and the glyphs our own sign is drawn
with, from Overpass, whose letters are those of US road signs.

`test`: signs drawn with two other fonts (Public Sans and Open Sans, the same
license), for test/speed_sign_test.cpp, so the test does not compare the
reader's letters with themselves."""
import struct
import sys

from PIL import Image, ImageDraw, ImageFont

DIGIT_W, DIGIT_H = 14, 20     # kDigitW, kDigitH
WORD_W, WORD_H = 40, 10       # kWordW, kWordH
WORDS = ['SPEED', 'LIMIT']
BIG = 160                     # drawn this high, then averaged down
SIGN_DIGIT_PX, SIGN_WORD_PX = 40, 14


def face(path, px, weight=None):
    f = ImageFont.truetype(path, px)
    if weight is not None:
        axes = f.get_variation_axes()
        vals = []
        for a in axes:
            name = a['name'].decode() if isinstance(a['name'], bytes) else a['name']
            vals.append(weight if name.lower().startswith('weight') else a['default'])
        f.set_variation_by_axes(vals)
    return f


def ink(font, text):
    """The text's ink alone, cropped, as an L picture."""
    box = font.getbbox(text)
    im = Image.new('L', (box[2] - box[0] + 8, box[3] - box[1] + 8))
    ImageDraw.Draw(im).text((4 - box[0], 4 - box[1]), text, fill=255, font=font)
    return im.crop(im.getbbox())


def boxed(im, w, h):
    return im.resize((w, h), Image.BOX)


def rows(data, per):
    return ''.join('    ' + ''.join(f'{b},' for b in data[i:i + per]) + '\n' for i in range(0, len(data), per))


def data(paths):
    w = sys.stdout.write
    w('// SPDX-License-Identifier: GPL-3.0-or-later AND OFL-1.1\n'
      '/* Written by tools/speed_signs.py from Inter, Roboto and Overpass (SIL Open\n'
      ' * Font License 1.1, LICENSES/OFL-1.1.txt). Do not edit. */\n'
      '#include "speed_sign_data.h"\n\nnamespace woc {\n\n')
    fonts = [face(p, BIG, 700) for p in paths]
    digits, aspects = [], []
    for f in fonts:
        for d in '0123456789':
            im = ink(f, d)
            aspects.append(round(im.width * 100 / im.height))
            digits.append(list(boxed(im, DIGIT_W, DIGIT_H).tobytes()))
    w(f'const uint8_t kDigitShapes[kSignFonts][10][kDigitW * kDigitH] = {{\n')
    for i in range(len(fonts)):
        w('{\n')
        for d in range(10):
            w('    {\n' + rows(digits[i * 10 + d], DIGIT_W) + '    },\n')
        w('},\n')
    w('};\n\nconst uint8_t kDigitAspect[kSignFonts][10] = {\n')
    for i in range(len(fonts)):
        w('    {' + ', '.join(str(a) for a in aspects[i * 10:i * 10 + 10]) + '},\n')
    w('};\n\nconst uint8_t kWordShapes[kSignFonts][2][kWordW * kWordH] = {\n')
    for f in fonts:
        w('{\n')
        for t in WORDS:
            w('    {\n' + rows(list(boxed(ink(f, t), WORD_W, WORD_H).tobytes()), WORD_W) + '    },\n')
        w('},\n')
    w('};\n\n')
    # our own sign's glyphs: 8-bit coverage, one picture a digit and a word
    blob, table = bytearray(), []
    for text, px in [(d, SIGN_DIGIT_PX) for d in '0123456789'] + [(t, SIGN_WORD_PX) for t in WORDS]:
        im = ink(face(paths[2], px, 800 if text.isdigit() else 700), text)
        table.append((im.width, im.height, len(blob)))
        blob += im.tobytes()
    w('const SignGlyph kSignGlyphs[12] = {\n' + ''.join(f'    {{{a}, {b}, {o}}},\n' for a, b, o in table) + '};\n\n')
    w(f'const uint8_t kSignBits[{len(blob)}] = {{\n' + rows(list(blob), 24) + '};\n\n}  // namespace woc\n')


def sign(text, font, scale, dark, style):
    """One sign on its own, as a phone draws it: white (dark: grey) plate,
    border line, SPEED, LIMIT and the number."""
    s = 8   # drawn 8 times as big, then averaged
    W, H = round(80 * scale) * s, round(105 * scale) * s
    paper, black = (46, 236) if dark else (250, 24)
    im = Image.new('LA', (W, H), (0, 0))
    d = ImageDraw.Draw(im)
    k = scale * s
    d.rounded_rectangle((0, 0, W - 1, H - 1), radius=11 * k, fill=(paper, 255))
    if style == 'apple':
        d.rounded_rectangle((4 * k, 4 * k, W - 1 - 4 * k, H - 1 - 4 * k), radius=8 * k, outline=(black, 255), width=round(2.4 * k))
    caps, digits = (14, 30) if style == 'apple' else (10, 36)
    top = 15 if style == 'apple' else 12

    def put(t, cap, y):
        f = face(font, round(cap * k * 1.45), 700)
        m = ink(f, t)
        # no wider than on a real sign (SPEED 74 % of it)
        m = m.resize((min(round(m.width * cap * k / m.height), round(59 * k)), round(cap * k)), Image.LANCZOS)
        im.paste(Image.new('LA', m.size, (black, 255)), (round((W - m.width) / 2), round(y * k)), m)
        return y + cap
    y = put('SPEED', caps, top)
    y = put('LIMIT', caps, y + 6)
    if text:
        put(text, digits, y + 10)
    return im.resize((W // s, H // s), Image.BOX)


def test(paths):
    """The signs one after another: "WOCS", the count, then each as width,
    height (u16), the limit on it (u16, 0: none) and its luma (0: not on the
    sign)."""
    out = []
    for n, font in enumerate(paths):
        for limit in range(5, 90, 5) if n == 0 else (5, 15, 35, 70, 85):
            out.append((limit, sign(str(limit), font, 1.0, limit % 2 == 0 and limit % 20 == 0, 'apple')))
        for scale in (0.72, 0.85, 1.3, 1.6):
            for dark in (False, True):
                out.append((35, sign('35', font, scale, dark, 'apple')))
        out.append((65, sign('65', font, 1.0, False, 'google')))
        out.append((25, sign('25', font, 0.9, True, 'google')))
        out.append((0, sign('', font, 1.0, False, 'apple')))      # no number
        out.append((0, sign('38', font, 1.0, False, 'apple')))    # not a US limit
        out.append((0, sign('95', font, 1.0, False, 'apple')))
    b = sys.stdout.buffer
    b.write(b'WOCS' + struct.pack('<H', len(out)))
    for limit, im in out:
        px = im.tobytes()
        luma = bytes(max(1, px[i]) if px[i + 1] >= 128 else 0 for i in range(0, len(px), 2))
        b.write(struct.pack('<HHH', im.width, im.height, limit) + luma)


if __name__ == '__main__':
    if len(sys.argv) == 5 and sys.argv[1] == 'data':
        data(sys.argv[2:])
    elif len(sys.argv) == 4 and sys.argv[1] == 'test':
        test(sys.argv[2:])
    else:
        sys.exit(__doc__)
