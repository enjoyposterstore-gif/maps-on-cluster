// SPDX-License-Identifier: GPL-3.0-or-later
/* The gate for YouTube's video on the cluster (cluster_video.h), kept by the
 * map service from what the app says ({"cmd":"video","on":..,"parked":..},
 * once a second while it wants the video): open while the app said within
 * kAskMs that the video is wanted and the car is in P. While open, the file
 * woc-video reads says 1 and is written again every kWriteMs, so it goes
 * stale (cluster_video.h kGateMs) if this service stops; once shut, the
 * file goes at once. */
#ifndef WOC_VIDEO_GATE_H
#define WOC_VIDEO_GATE_H

#include <stdint.h>

#include <string>

namespace woc {

class VideoGate {
public:
    static const int64_t kAskMs = 2500, kWriteMs = 1000;

    explicit VideoGate(const std::string &path);
    void ask(bool on, bool parked, int64_t now_ms);
    void tick(int64_t now_ms);
    bool open(int64_t now_ms) const;
    /* For the app: off, not_parked, no_app (no word from it lately), open. */
    const char *why(int64_t now_ms) const;

private:
    std::string path_;
    bool on_ = false, parked_ = false, written_ = false;
    int64_t asked_ms_ = -1, wrote_ms_ = -1;
};

/* Which side the steering wheel button just switched the cluster to, for
 * the YouTube app (the centre screen takes the other one): a file of one
 * line, "video <n>" or "map <n>", n counting the switches since this start.
 * Written at a switch by that button only, never when the video left by
 * itself (out of P, paused); readable by every user. */
class VideoSwitch {
public:
    explicit VideoSwitch(const std::string &path);
    /* to: "video" or "map". False: another word, or the file not written. */
    bool say(const std::string &to);

private:
    std::string path_;
    unsigned n_ = 0;
};

}  // namespace woc

#endif
