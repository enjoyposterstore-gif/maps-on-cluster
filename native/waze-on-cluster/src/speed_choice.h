// SPDX-License-Identifier: GPL-3.0-or-later
/* Where the speed limit sign on the cluster comes from (speed_sign.h reads
 * and draws it). No number comes from the phone, so there are two ways:
 *
 *   Screen: read off the map on the centre screen, whatever map app shows
 *           the sign there, and drawn by us;
 *   Phone:  the phone is asked to draw its own on the cluster's map
 *           (Apple Maps does or does not; PATCH.md "The speed limit sign");
 *   Auto:   the centre screen's while it has one; after kAskMs of the
 *           cluster's map with none there, the phone is asked too.
 *
 * Asking changes the phone's page, so Auto asks once and leaves it so for
 * as long as the phone stays connected. While the phone is asked, the
 * cluster's own picture is read: a sign on it is the phone's, and ours
 * steps aside. A phone that draws none for kProofMs while the centre screen
 * has one all that time does not draw it: Auto takes the question back and
 * does not ask again in that connection. */
#ifndef WOC_SPEED_CHOICE_H
#define WOC_SPEED_CHOICE_H

#include <stdint.h>

#include <string>

namespace woc {

class SpeedChoice {
public:
    enum Mode { Off, Auto, Screen, Phone };
    static const int64_t kAskMs = 8000, kProofMs = 45000;

    static const char *name(Mode m);
    static bool parse(const std::string &name, Mode *out);

    struct Now {
        bool map = false;       /* the phone's map is on the cluster */
        bool carplay = false;   /* CarPlay's cluster stream is connected */
        int screen = 0;         /* the limit read off the centre screen; 0: none */
        int cluster = 0;        /* and off the cluster's own picture */
    };
    void tick(Mode m, const Now &n, int64_t now_ms);

    /* The centre screen's picture is wanted. */
    bool grab() const { return grab_; }
    /* The phone is asked to draw its sign; the cluster's picture is then
     * read for it. */
    bool ask() const { return ask_; }
    /* The limit on our own sign; 0: none drawn. */
    int sign() const { return sign_; }
    /* For the app: off, screen (ours, read off the centre screen), phone
     * (the phone draws it), none (no sign anywhere now), no_map. */
    const char *source() const { return source_; }

private:
    void set_ask(bool on);

    Mode mode_ = Off;
    bool grab_ = false, ask_ = false, refused_ = false, connected_ = false;
    int sign_ = 0;
    int64_t empty_ms_ = -1, alone_ms_ = -1;   /* since when: no sign with the map there; ours alone while asking */
    const char *source_ = "off";
};

}  // namespace woc

#endif
