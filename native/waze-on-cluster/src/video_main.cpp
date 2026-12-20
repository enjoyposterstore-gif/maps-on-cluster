// SPDX-License-Identifier: GPL-3.0-or-later
/* woc-video: YouTube's video in the middle of the cluster while the map
 * service's gate is open (cluster_video.h). Runs as nobody, the owner of the
 * YouTube app's frame file (woc-video.service).
 *
 *   woc-video [--frames FILE] [--gate FILE] [--state FILE] [--socket PATH]
 *
 * The gate is looked at four times a second; while it is open, the frame
 * file is read up to 30 times a second (nothing is read while it is shut).
 * The state file gets one line whenever it changes: off, waiting (open, no
 * frames: no YouTube video playing), starting, showing, or bad and why. */
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sys/signalfd.h>
#include <time.h>
#include <unistd.h>

#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

#include "cluster_video.h"
#include "log.h"

using namespace woc;

namespace {

int64_t clock_ms(clockid_t c)
{
    timespec ts;
    clock_gettime(c, &ts);
    return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

/* line and a newline into path, by rename */
void write_state(const std::string &path, const std::string &line)
{
    if (path.empty())
        return;
    const std::string part = path + ".part";
    FILE *f = std::fopen(part.c_str(), "w");
    if (!f)
        return;
    std::fprintf(f, "%s\n", line.c_str());
    const bool good = std::fclose(f) == 0;
    if (good)
        std::rename(part.c_str(), path.c_str());
    else
        unlink(part.c_str());
}

}  // namespace

int main(int argc, char **argv)
{
    cld::log_name = "woc-video";
    std::string frames = "/dev/shm/mgu-video-ridetube", gate = "/run/waze-on-cluster/video-gate";
    std::string state_file = "/run/waze-on-cluster-video/state", socket = "/dev/shm/cluster-render/render.sock";
    for (int i = 1; i < argc; i++) {
        const bool has = i + 1 < argc;
        if (!std::strcmp(argv[i], "--frames") && has) frames = argv[++i];
        else if (!std::strcmp(argv[i], "--gate") && has) gate = argv[++i];
        else if (!std::strcmp(argv[i], "--state") && has) state_file = argv[++i];
        else if (!std::strcmp(argv[i], "--socket") && has) socket = argv[++i];
        else {
            std::fprintf(stderr, "usage: woc-video [--frames FILE] [--gate FILE] [--state FILE] [--socket PATH]\n");
            return 2;
        }
    }
    sigset_t mask;
    sigemptyset(&mask);
    sigaddset(&mask, SIGTERM);
    sigaddset(&mask, SIGINT);
    sigprocmask(SIG_BLOCK, &mask, nullptr);
    signal(SIGPIPE, SIG_IGN);
    const int sig_fd = signalfd(-1, &mask, SFD_CLOEXEC);

    ClusterVideo video(socket);
    MgvfReader reader(frames);
    std::vector<uint8_t> i420;
    std::string last_state, why;
    bool open = false;
    int64_t gate_ms = -1000000, frame_ms = 0;
    log_info("frames from %s while %s is open", frames.c_str(), gate.c_str());
    write_state(state_file, "off");
    for (;;) {
        const int64_t now = clock_ms(CLOCK_MONOTONIC);
        if (now - gate_ms >= 250) {
            gate_ms = now;
            const bool o = video_gate_open(gate, clock_ms(CLOCK_REALTIME));
            if (o != open)
                log_info("the gate %s", o ? "opened: the video wanted, the car in P" : "shut: the map back");
            open = o;
            video.want(open);
            if (!open)
                why.clear();
        }
        if (open && now - frame_ms >= 33) {
            frame_ms = now;
            unsigned w = 0, h = 0;
            std::string w_why;
            const MgvfReader::Result r = reader.poll(&i420, &w, &h, &w_why);
            if (r == MgvfReader::Frame) {
                video.picture(i420.data(), w, h);
                why.clear();
            } else if (r == MgvfReader::Missing || r == MgvfReader::Bad) {
                if (w_why != why)
                    log_info("%s", w_why.c_str());
                why = w_why;
            }
        }
        std::string s = video.state();
        if (!why.empty() && s != "showing")
            s += " " + why;
        if (s != last_state) {
            write_state(state_file, s);
            last_state = s;
        }
        pollfd p[2] = {{sig_fd, POLLIN, 0}, {video.fd(), (short)(POLLIN | (video.wants_write() ? POLLOUT : 0)), 0}};
        const int n = ::poll(p, video.fd() >= 0 ? 2 : 1, open ? 10 : 250);
        if (n < 0 && errno != EINTR)
            break;
        if (p[0].revents & POLLIN)
            break;
        video.poll(clock_ms(CLOCK_MONOTONIC));
    }
    video.want(false);
    video.poll(clock_ms(CLOCK_MONOTONIC));
    write_state(state_file, "off");
    log_info("stopped");
    return 0;
}
