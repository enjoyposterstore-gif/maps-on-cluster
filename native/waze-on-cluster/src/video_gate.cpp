// SPDX-License-Identifier: GPL-3.0-or-later
#include "video_gate.h"

#include <unistd.h>

#include <cstdio>

namespace woc {

const int64_t VideoGate::kAskMs;
const int64_t VideoGate::kWriteMs;

VideoGate::VideoGate(const std::string &path) : path_(path)
{
    unlink(path_.c_str());   /* one left from before this start says nothing now */
}

void VideoGate::ask(bool on, bool parked, int64_t now_ms)
{
    on_ = on;
    parked_ = parked;
    asked_ms_ = now_ms;
}

bool VideoGate::open(int64_t now_ms) const
{
    return on_ && parked_ && asked_ms_ >= 0 && now_ms - asked_ms_ <= kAskMs;
}

const char *VideoGate::why(int64_t now_ms) const
{
    if (!on_)
        return "off";
    if (asked_ms_ < 0 || now_ms - asked_ms_ > kAskMs)
        return "no_app";
    return parked_ ? "open" : "not_parked";
}

void VideoGate::tick(int64_t now_ms)
{
    if (!open(now_ms)) {
        if (written_)
            unlink(path_.c_str());
        written_ = false;
        wrote_ms_ = -1;
        return;
    }
    if (wrote_ms_ >= 0 && now_ms - wrote_ms_ < kWriteMs)
        return;
    wrote_ms_ = now_ms;
    const std::string part = path_ + ".part";
    FILE *f = std::fopen(part.c_str(), "w");
    if (!f)
        return;
    std::fputs("1\n", f);
    if (std::fclose(f) == 0 && std::rename(part.c_str(), path_.c_str()) == 0)
        written_ = true;
    else
        unlink(part.c_str());
}

}  // namespace woc
