// SPDX-License-Identifier: GPL-3.0-or-later
/* Host test for the speed limit read off the centre screen (screen_speed.h),
 * with a stand-in for the unit's winston-grabber: a script that writes the
 * test's own frames to the FIFO it is given. Argument: a folder to work in. */
#include <signal.h>
#include <sys/stat.h>
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <functional>
#include <sstream>
#include <string>
#include <vector>

#include "../src/screen_speed.h"
#include "../src/speed_sign.h"
#include "log.h"

using namespace woc;
using cld::now_ms;

static int failures;
static void ok(const std::string &name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name.c_str());
    if (!cond) failures++;
}

static bool within(int ms, const std::function<bool()> &f)
{
    for (const int64_t end = now_ms() + ms; now_ms() < end; usleep(10 * 1000))
        if (f()) return true;
    return f();
}

static const unsigned W = 320, H = 180;

/* The centre screen with our own sign on it (0: none), BGRA; its red and
 * blue apart, so a reader that takes one colour for another is found out. */
static void screen(const std::string &path, int limit)
{
    std::vector<uint8_t> px((size_t)W * H * 4), sign;
    for (size_t i = 0; i < px.size(); i += 4) px[i] = 90, px[i + 1] = 60, px[i + 2] = 40, px[i + 3] = 255;
    if (limit) {
        render_speed_sign(limit, &sign);
        for (unsigned y = 0; y < kSpeedSignH; y++)
            for (unsigned x = 0; x < kSpeedSignW; x++) {
                const uint8_t *s = &sign[((size_t)y * kSpeedSignW + x) * 4];
                uint8_t *d = &px[((size_t)(y + 40) * W + x + 200) * 4];
                for (int c = 0; c < 3; c++) d[c] = (uint8_t)((s[2 - c] * s[3] + d[c] * (255 - s[3])) / 255);
            }
    }
    const std::string tmp = path + ".tmp";
    std::ofstream(tmp, std::ios::binary).write((const char *)px.data(), (std::streamsize)px.size());
    rename(tmp.c_str(), path.c_str());
}

static std::string read_all(const std::string &path)
{
    std::ifstream f(path);
    std::stringstream s;
    s << f.rdbuf();
    return s.str();
}

int main(int argc, char **argv)
{
    const std::string dir = argc > 1 ? argv[1] : "/tmp";
    mkdir(dir.c_str(), 0755);
    const std::string frame = dir + "/frame.bgra", args = dir + "/args", pid = dir + "/pid", grabber = dir + "/grabber", quit = dir + "/quit";
    for (const std::string &f : {frame, args, pid, quit}) unlink(f.c_str());
    std::ofstream(grabber) << "#!/bin/sh\n"
                              "echo \"$XDG_RUNTIME_DIR $*\" >> " + args + "\n"
                              "echo $$ > " + pid + "\n"
                              "for fifo; do :; done\n"
                              "while [ ! -e " + quit + " ]; do cat " + frame + " > \"$fifo\"; sleep 0.05; done\n"
                              "rm " + quit + "\n";
    chmod(grabber.c_str(), 0755);
    const auto running = [&pid] { const int p = std::atoi(read_all(pid).c_str()); return p > 0 && kill(p, 0) == 0; };

    ScreenSpeedConfig c;
    c.grabber = grabber;
    c.fifo = dir + "/screen.fifo";
    c.wayland_dir = "/run/w";
    c.w = W;
    c.h = H;
    c.retry_ms = 200;
    screen(frame, 35);
    {
        ScreenSpeed s(c);
        usleep(400 * 1000);
        ok("not wanted: the grabber is not started", read_all(args).empty() && !s.limit(now_ms()));
        s.want(true);
        ok("wanted: the limit on the screen", within(5000, [&] { return s.limit(now_ms()) == 35; }));
        ok("the grabber asked for the centre screen, raw frames to the pipe, in the wayland folder",
           read_all(args) == "/run/w --screen=center --geometry=320x180 --fps=2 --num-frames=0 --pipeline=rgb,file " + c.fifo + "\n");
        screen(frame, 60);
        ok("the sign changes", within(5000, [&] { return s.limit(now_ms()) == 60; }));
        ok("its state for the diagnostics", s.state().find("centre screen: grabbing") == 0 && s.state().find("limit 60") != std::string::npos);
        const std::string first = read_all(pid);
        std::ofstream(quit) << "1";
        ok("a grabber that ended is started again", within(8000, [&] { return read_all(pid) != first && running(); }) && within(5000, [&] { return s.limit(now_ms()) == 60; }));
        s.want(false);
        ok("not wanted any more: nothing said at once", !s.limit(now_ms()));
        ok("and the grabber is stopped", within(3000, [&] { return !running(); }));
        screen(frame, 0);
        s.want(true);
        within(1500, [&] { return running(); });
        usleep(500 * 1000);
        ok("wanted again with no sign there: none, not the one before", running() && !s.limit(now_ms()));
    }
    ok("ended with the service", within(3000, [&] { return !running(); }));
    {
        c.grabber = dir + "/none";
        ScreenSpeed s(c);
        s.want(true);
        usleep(500 * 1000);
        ok("no grabber on the unit: no limit, no harm", !s.limit(now_ms()) && s.state().find("centre screen: idle") == 0);
    }
    std::printf("%s\n", failures ? "FAILED" : "all passed");
    return failures ? 1 : 0;
}
