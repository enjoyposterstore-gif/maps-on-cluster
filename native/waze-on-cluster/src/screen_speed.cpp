// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 JustAnotherPU (the capture: waze-hud's screen_grab.cpp)
#include "screen_speed.h"

#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <spawn.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <cerrno>
#include <cstdio>
#include <cstring>
#include <vector>

#include "log.h"

extern char **environ;

using cld::now_ms;

namespace woc {

ScreenSpeed::ScreenSpeed(const ScreenSpeedConfig &c) : c_(c)
{
    th_ = std::thread(&ScreenSpeed::run, this);
}

ScreenSpeed::~ScreenSpeed()
{
    stop_ = true;
    th_.join();
}

void ScreenSpeed::want(bool on)
{
    if (want_.exchange(on) == on)
        return;
    std::lock_guard<std::mutex> l(mu_);
    reader_.forget();
}

int ScreenSpeed::limit(int64_t now) const
{
    std::lock_guard<std::mutex> l(mu_);
    return want_ ? reader_.limit(now) : 0;
}

std::string ScreenSpeed::state() const
{
    const int64_t now = now_ms();
    std::lock_guard<std::mutex> l(mu_);
    char buf[160];
    std::snprintf(buf, sizeof buf, "centre screen: %s, limit %d, %u frames, %u starts, the last %lld ms ago",
                  grabbing_ ? "grabbing" : "idle", reader_.limit(now), frames_, starts_,
                  at_ms_ ? (long long)(now - at_ms_) : -1LL);
    return buf;
}

/* The grabber writes to a FIFO (its file plugin writes nothing to a pipe
 * given as /dev/stdout, tried on the unit by waze-hud's author). We hold it
 * open read-write, so the open never blocks and a dead grabber is found by
 * waitpid, not EOF. */
bool ScreenSpeed::spawn(int *fd)
{
    if (access(c_.grabber.c_str(), X_OK) != 0)
        return false;
    unlink(c_.fifo.c_str());
    if (mkfifo(c_.fifo.c_str(), 0600) != 0)
        return false;
    const int rfd = open(c_.fifo.c_str(), O_RDWR | O_CLOEXEC);
    if (rfd < 0)
        return false;
    std::vector<std::string> args = {c_.grabber, "--screen=" + c_.screen,
                                     "--geometry=" + std::to_string(c_.w) + "x" + std::to_string(c_.h),
                                     "--fps=" + std::to_string(c_.fps), "--num-frames=0", "--pipeline=rgb,file", c_.fifo};
    std::string xdg = "XDG_RUNTIME_DIR=" + c_.wayland_dir;
    std::vector<char *> argv, envp;
    for (std::string &a : args) argv.push_back(&a[0]);
    argv.push_back(nullptr);
    for (char **e = environ; *e; e++)
        if (std::strncmp(*e, "XDG_RUNTIME_DIR=", 16) != 0) envp.push_back(*e);
    envp.push_back(&xdg[0]);
    envp.push_back(nullptr);
    /* posix_spawn, not fork: nothing unsafe runs between the fork and the
     * exec in a threaded process. The child gets an empty signal mask (the
     * service blocks SIGTERM, which would make the grabber unkillable) and a
     * process group of its own, ended whole. */
    posix_spawn_file_actions_t fa;
    posix_spawnattr_t at;
    posix_spawn_file_actions_init(&fa);
    posix_spawnattr_init(&at);
    for (int i = 0; i < 3; i++)   /* it prints a line a frame */
        posix_spawn_file_actions_addopen(&fa, i, "/dev/null", O_RDWR, 0);
    sigset_t none;
    sigemptyset(&none);
    posix_spawnattr_setsigmask(&at, &none);
    posix_spawnattr_setpgroup(&at, 0);
    posix_spawnattr_setflags(&at, POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_SETPGROUP);
    pid_t pid = -1;
    const int err = posix_spawn(&pid, argv[0], &fa, &at, argv.data(), envp.data());
    posix_spawn_file_actions_destroy(&fa);
    posix_spawnattr_destroy(&at);
    if (err) {
        close(rfd);
        errno = err;
        return false;
    }
    *fd = rfd;
    pid_ = pid;
    std::lock_guard<std::mutex> l(mu_);
    grabbing_ = true;
    starts_++;
    return true;
}

/* The grabber ended, by us when it has not: at most 1 s, then SIGKILL. */
void ScreenSpeed::reap()
{
    const pid_t pid = pid_;
    pid_ = -1;
    {
        std::lock_guard<std::mutex> l(mu_);
        grabbing_ = false;
    }
    if (pid <= 0)
        return;
    kill(-pid, SIGTERM);
    for (int i = 0; i < 100; i++) {
        if (waitpid(pid, nullptr, WNOHANG) != 0)
            return;
        usleep(10 * 1000);
    }
    kill(-pid, SIGKILL);
    waitpid(pid, nullptr, 0);
}

void ScreenSpeed::run()
{
    const size_t frame = (size_t)c_.w * c_.h * 4;
    std::vector<uint8_t> buf, luma;
    SpeedReader reader;   /* reads without the lock; its copy is what limit() sees */
    int fd = -1, backoff = c_.retry_ms;
    size_t got = 0;
    int64_t retry_ms = 0;
    bool told = false, failed = false;
    const auto again = [&](const char *why) {
        retry_ms = now_ms() + backoff;
        if (!failed)
            log_warn("speed limit: the centre screen's grabber %s; again in %d s, then less often", why, backoff / 1000);
        failed = true;
        backoff = std::min(backoff * 2, std::max(60000, c_.retry_ms));
    };
    while (!stop_) {
        if (!want_) {
            if (fd >= 0) {
                close(fd);
                fd = -1;
                reap();
            }
            retry_ms = 0;
            usleep(100 * 1000);
            continue;
        }
        if (fd < 0) {
            if (now_ms() < retry_ms) {
                usleep(50 * 1000);
                continue;
            }
            if (!spawn(&fd)) {
                again(strerror(errno));
                continue;
            }
            buf.resize(frame);
            luma.resize(frame / 4);
            reader.forget();
            got = 0;
            if (!told)
                log_info("speed limit: reading the centre screen (%s, %ux%u, %u a second)", c_.grabber.c_str(), c_.w, c_.h, c_.fps);
            told = true;
        }
        pollfd pfd = {fd, POLLIN, 0};
        if (poll(&pfd, 1, 200) <= 0) {
            if (waitpid(pid_, nullptr, WNOHANG) == pid_) {
                pid_ = -1;
                close(fd);
                fd = -1;
                reap();
                again("ended");
            }
            continue;
        }
        const ssize_t n = read(fd, buf.data() + got, frame - got);
        if (n <= 0) {
            if (n < 0 && errno == EINTR)
                continue;
            close(fd);
            fd = -1;
            reap();
            again("could not be read");
            continue;
        }
        got += (size_t)n;
        if (got < frame)
            continue;
        got = 0;
        backoff = c_.retry_ms;
        failed = false;
        /* BGRA (as waze-hud's author found it on the unit) to luma, BT.601 */
        for (size_t j = 0, i = 0; j < luma.size(); j++, i += 4)
            luma[j] = (uint8_t)((buf[i + 2] * 77 + buf[i + 1] * 150 + buf[i] * 29) >> 8);
        const int64_t now = now_ms();
        reader.picture(luma.data(), c_.w, c_.h, now);
        std::lock_guard<std::mutex> l(mu_);
        if (want_)
            reader_ = reader;
        at_ms_ = now;
        frames_++;
    }
    if (fd >= 0)
        close(fd);
    reap();
}

}  // namespace woc
