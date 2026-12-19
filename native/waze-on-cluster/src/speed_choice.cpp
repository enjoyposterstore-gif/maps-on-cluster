// SPDX-License-Identifier: GPL-3.0-or-later
#include "speed_choice.h"

namespace woc {

const int64_t SpeedChoice::kAskMs;
const int64_t SpeedChoice::kProofMs;

namespace {
const char *const kNames[] = {"off", "auto", "screen", "phone"};
}

const char *SpeedChoice::name(Mode m)
{
    return kNames[m];
}

bool SpeedChoice::parse(const std::string &name, Mode *out)
{
    for (int i = Off; i <= Phone; i++)
        if (name == kNames[i]) {
            *out = (Mode)i;
            return true;
        }
    return false;
}

void SpeedChoice::set_ask(bool on)
{
    ask_ = on;
    empty_ms_ = alone_ms_ = -1;
}

void SpeedChoice::tick(Mode m, const Now &n, int64_t now_ms)
{
    if (m != mode_ || n.carplay != connected_) {
        mode_ = m;
        connected_ = n.carplay;
        refused_ = false;
        set_ask(m == Phone && n.carplay);
    }
    grab_ = n.map && (m == Auto || m == Screen);
    const int screen = grab_ ? n.screen : 0, cluster = n.map && ask_ ? n.cluster : 0;
    if (m == Auto && n.carplay && n.map) {
        if (!ask_ && !refused_) {
            if (screen)
                empty_ms_ = -1;
            else if (empty_ms_ < 0)
                empty_ms_ = now_ms;
            else if (now_ms - empty_ms_ >= kAskMs)
                set_ask(true);
        } else if (ask_) {
            if (!screen || cluster)
                alone_ms_ = -1;
            else if (alone_ms_ < 0)
                alone_ms_ = now_ms;
            else if (now_ms - alone_ms_ >= kProofMs) {
                set_ask(false);
                refused_ = true;
            }
        }
    }
    sign_ = cluster ? 0 : screen;
    source_ = m == Off ? "off" : !n.map ? "no_map" : cluster ? "phone" : sign_ ? "screen" : "none";
}

}  // namespace woc
