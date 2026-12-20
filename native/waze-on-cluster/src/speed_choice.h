// SPDX-License-Identifier: GPL-3.0-or-later
/* Where the speed limit sign on the cluster comes from (speed_sign.h reads
 * and draws it). No number comes from the phone, so:
 *
 *   Screen: read off the map on the centre screen, whatever map app shows
 *           the sign there, and drawn by us;
 *   Map:    the limits in the map file on the head unit (limit_map.h), for
 *           the road the car's GPS puts it on, drawn by us;
 *   Auto:   the centre screen's while it has one, the map file's otherwise;
 *   Phone:  the phone is asked to draw its own on the cluster's map
 *           (PATCH.md "The speed limit sign"). In the G20 this fork is for,
 *           Apple Maps drew none (2026-12-20), so Auto no longer asks.
 *
 * While the phone is asked, the cluster's own picture is read: a sign on it
 * is the phone's, and ours steps aside. Our sign is drawn over the phone's
 * map only. */
#ifndef WOC_SPEED_CHOICE_H
#define WOC_SPEED_CHOICE_H

#include <stdint.h>

#include <string>

namespace woc {

class SpeedChoice {
public:
    enum Mode { Off, Auto, Screen, Phone, Map };

    static const char *name(Mode m);
    static bool parse(const std::string &name, Mode *out);

    struct Now {
        bool map = false;       /* the phone's map is on the cluster */
        bool carplay = false;   /* CarPlay's cluster stream is connected */
        int screen = 0;         /* the limit read off the centre screen; 0: none */
        int cluster = 0;        /* and off the cluster's own picture */
        int data = 0;           /* the map file's for the road the car is on; 0: none */
    };
    void tick(Mode m, const Now &n, int64_t now_ms);

    /* The centre screen's picture is wanted. */
    bool grab() const { return grab_; }
    /* The phone is asked to draw its sign; the cluster's picture is then
     * read for it. */
    bool ask() const { return ask_; }
    /* The limit on our own sign; 0: none drawn. */
    int sign() const { return sign_; }
    /* For the app: off, screen (ours, read off the centre screen), data
     * (ours, from the map file), phone (the phone draws it), none (no sign
     * anywhere now), no_map. */
    const char *source() const { return source_; }

private:
    Mode mode_ = Off;
    bool grab_ = false, ask_ = false, connected_ = false;
    int sign_ = 0;
    const char *source_ = "off";
};

}  // namespace woc

#endif
