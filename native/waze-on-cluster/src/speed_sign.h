// SPDX-License-Identifier: GPL-3.0-or-later
/* The speed limit sign: read off a picture of the map, and drawn as our own.
 *
 * The phone sends no number: the limit is known only as the sign the map app
 * draws on its screen. find_speed_sign looks for the US sign in a picture's
 * luma: the words SPEED and LIMIT on two lines, and under them a number of
 * one or two digits about twice as high, dark on light or light on dark. It
 * takes the limits such signs have (5 to 85, in steps of 5) and nothing it
 * is not sure of. The words are what tells the sign from a road's number or
 * a time.
 *
 * SpeedReader follows the sign from picture to picture: a limit counts once
 * two pictures in a row have it, and stays for kHoldMs after the last one
 * that did (a pop-up over the map). It looks where the sign last was first,
 * and over the whole picture only when it is not there.
 *
 * Our sign is kSpeedSignW x kSpeedSignH, straight alpha: the US sign, white
 * with a black line round it. */
#ifndef WOC_SPEED_SIGN_H
#define WOC_SPEED_SIGN_H

#include <stdint.h>

#include <vector>

namespace woc {

struct SpeedSign {
    int limit = 0;
    /* the words and the number, in the picture */
    unsigned x = 0, y = 0, w = 0, h = 0;
};

/* The sign in the part x0..x1, y0..y1 of a luma picture w wide (its stride)
 * and h high; false with none. */
bool find_speed_sign(const uint8_t *luma, unsigned w, unsigned h, unsigned x0, unsigned y0, unsigned x1, unsigned y1,
                     SpeedSign *out);

class SpeedReader {
public:
    static const int64_t kHoldMs = 5000;

    void picture(const uint8_t *luma, unsigned w, unsigned h, int64_t now_ms);
    /* The limit on the sign now, 0 with none. */
    int limit(int64_t now_ms) const;
    void forget() { *this = SpeedReader(); }

private:
    int limit_ = 0, candidate_ = 0;
    int64_t seen_ms_ = 0;
    SpeedSign last_;
};

const unsigned kSpeedSignW = 60, kSpeedSignH = 76;
/* Where it goes in the 1088x480 map: at the right of the part the cluster
 * shows in full (x 306-782), just under the turn card at the top. */
const int kSpeedSignX = 716, kSpeedSignY = 84;

/* Our sign with limit on it, kSpeedSignW * kSpeedSignH * 4 bytes of RGBA. */
void render_speed_sign(int limit, std::vector<uint8_t> *rgba);

}  // namespace woc

#endif
