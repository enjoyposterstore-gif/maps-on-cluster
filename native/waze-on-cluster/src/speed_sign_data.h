// SPDX-License-Identifier: GPL-3.0-or-later
/* What tools/speed_signs.py draws for the speed limit sign (speed_sign.h):
 * the digits and words the reader compares with, and our own sign's glyphs. */
#ifndef WOC_SPEED_SIGN_DATA_H
#define WOC_SPEED_SIGN_DATA_H

#include <stdint.h>

namespace woc {

const unsigned kSignFonts = 3, kDigitW = 14, kDigitH = 20, kWordW = 40, kWordH = 10;

/* Each digit's ink stretched to kDigitW x kDigitH, and its own width in
 * percent of its height; each word's (SPEED, LIMIT) to kWordW x kWordH. */
extern const uint8_t kDigitShapes[kSignFonts][10][kDigitW * kDigitH];
extern const uint8_t kDigitAspect[kSignFonts][10];
extern const uint8_t kWordShapes[kSignFonts][2][kWordW * kWordH];

/* The digits 0-9, then SPEED and LIMIT, as drawn on our sign: coverage
 * 0-255, row after row from off in kSignBits. */
struct SignGlyph {
    uint8_t w, h;
    uint16_t off;
};
extern const SignGlyph kSignGlyphs[12];
extern const uint8_t kSignBits[];

}  // namespace woc

#endif
