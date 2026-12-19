// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 JustAnotherPU (the capture: waze-hud's screen_grab.h)
/* The speed limit on the centre screen: whatever map app shows its sign
 * there (speed_sign.h reads it).
 *
 * The unit's own winston-grabber (Wayland screencopy, as the screencast tool
 * uses) writes raw BGRA frames (`--pipeline=rgb,file`) to our FIFO, fps a
 * second; a thread turns each into luma and reads the sign. The grabber runs
 * only while wanted, and is started again after it exits: after retry_ms,
 * then twice as long each time, a minute at most. waze-hud's author measured
 * the same capture on the unit: 1920x720 at 2 frames a second costs about 2%
 * of a core, and it does not disturb the screencast. Nothing of the picture
 * is kept or sent anywhere. */
#ifndef WOC_SCREEN_SPEED_H
#define WOC_SCREEN_SPEED_H

#include <stdint.h>
#include <sys/types.h>

#include <atomic>
#include <mutex>
#include <string>
#include <thread>

#include "speed_sign.h"

namespace woc {

struct ScreenSpeedConfig {
    std::string grabber = "/usr/bin/winston-grabber";
    std::string screen = "center";
    std::string wayland_dir = "/run/wayland";
    std::string fifo = "/run/waze-on-cluster/screen.fifo";
    unsigned w = 1920, h = 720, fps = 2;
    int retry_ms = 3000;
};

class ScreenSpeed {
public:
    explicit ScreenSpeed(const ScreenSpeedConfig &c = ScreenSpeedConfig());
    ~ScreenSpeed();
    void want(bool on);
    /* The limit now, 0 with no sign there or while not wanted. */
    int limit(int64_t now_ms) const;
    /* A line for the diagnostics. */
    std::string state() const;

private:
    void run();
    bool spawn(int *fd);
    void reap();

    ScreenSpeedConfig c_;
    std::atomic<bool> want_{false}, stop_{false};
    pid_t pid_ = -1;   /* the thread's */
    mutable std::mutex mu_;
    SpeedReader reader_;
    bool grabbing_ = false;
    int64_t at_ms_ = 0;
    unsigned frames_ = 0, starts_ = 0;
    std::thread th_;
};

}  // namespace woc

#endif
