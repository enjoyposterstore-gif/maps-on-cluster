// SPDX-License-Identifier: GPL-3.0-or-later
#include "speed_choice.h"

namespace woc {

namespace {
const char *const kNames[] = {"off", "auto", "screen", "phone", "map"};
}

const char *SpeedChoice::name(Mode m)
{
    return kNames[m];
}

bool SpeedChoice::parse(const std::string &name, Mode *out)
{
    for (int i = Off; i <= Map; i++)
        if (name == kNames[i]) {
            *out = (Mode)i;
            return true;
        }
    return false;
}

void SpeedChoice::tick(Mode m, const Now &n, int64_t)
{
    if (m != mode_ || n.carplay != connected_) {
        mode_ = m;
        connected_ = n.carplay;
        ask_ = m == Phone && n.carplay;
    }
    grab_ = n.map && (m == Auto || m == Screen);
    const int screen = grab_ ? n.screen : 0, cluster = n.map && ask_ ? n.cluster : 0;
    const int data = n.map && (m == Auto || m == Map) ? n.data : 0;
    sign_ = cluster ? 0 : screen ? screen : data;
    source_ = m == Off ? "off" : !n.map ? "no_map" : cluster ? "phone" : screen ? "screen" : data ? "data" : "none";
}

}  // namespace woc
