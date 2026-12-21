// SPDX-License-Identifier: GPL-3.0-or-later
/* Host test of the video gate the map service keeps (video_gate.h): open
 * only while the app says the video is wanted and the car is in P, and said
 * so within kAskMs; the file woc-video reads written while open, refreshed
 * once a second, and gone at once when it shuts. */
#include <sys/stat.h>
#include <sys/time.h>
#include <unistd.h>

#include <cstdio>
#include <cstring>
#include <string>

#include "../src/cluster_video.h"
#include "../src/video_gate.h"

using namespace woc;

static int failures;
static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

static bool there(const std::string &p)
{
    return access(p.c_str(), F_OK) == 0;
}

static int64_t wall_ms()
{
    timeval tv;
    gettimeofday(&tv, nullptr);
    return (int64_t)tv.tv_sec * 1000 + tv.tv_usec / 1000;
}

int main()
{
    const std::string p = "/tmp/woc-gate-test-" + std::to_string(getpid());
    {
        FILE *f = std::fopen(p.c_str(), "w");
        std::fputs("1\n", f);
        std::fclose(f);
    }
    VideoGate g(p);
    ok("a gate file left from before is removed at the start", !there(p));
    int64_t now = 10000;
    g.tick(now);
    ok("nothing asked: shut, no file", !g.open(now) && !there(p) && !std::strcmp(g.why(now), "off"));
    g.ask(true, true, now);
    g.tick(now);
    ok("wanted and in P: open, the file says 1, woc-video sees it open", g.open(now) && there(p) && video_gate_open(p, wall_ms()) && !std::strcmp(g.why(now), "open"));
    struct stat a, b;
    stat(p.c_str(), &a);
    usleep(20000);
    g.tick(now + 500);
    stat(p.c_str(), &b);
    ok("not rewritten within a second", a.st_mtim.tv_nsec == b.st_mtim.tv_nsec && a.st_mtim.tv_sec == b.st_mtim.tv_sec);
    g.tick(now + 1100);
    stat(p.c_str(), &b);
    ok("rewritten after a second", a.st_mtim.tv_nsec != b.st_mtim.tv_nsec || a.st_mtim.tv_sec != b.st_mtim.tv_sec);
    g.tick(now + 2400);
    ok("the app's word 2.4 s old: still open", g.open(now + 2400) && there(p));
    g.tick(now + 2600);
    ok("the app silent past 2.5 s: shut, the file gone", !g.open(now + 2600) && !there(p) && !std::strcmp(g.why(now + 2600), "no_app"));
    now += 3000;
    g.ask(true, true, now);
    g.tick(now);
    ok("asked again: open", g.open(now) && there(p));
    g.ask(true, false, now + 100);
    g.tick(now + 100);
    ok("out of P: shut at once, the file gone", !g.open(now + 100) && !there(p) && !std::strcmp(g.why(now + 100), "not_parked"));
    g.ask(true, true, now + 200);
    g.tick(now + 200);
    g.ask(false, true, now + 300);
    g.tick(now + 300);
    ok("not wanted: shut, the file gone", !g.open(now + 300) && !there(p) && !std::strcmp(g.why(now + 300), "off"));
    {
        VideoGate bad("/nonexistent/folder/gate");
        bad.ask(true, true, 1000);
        bad.tick(1000);
        ok("a folder that is not there: open in itself, nothing written, no crash", bad.open(1000));
    }
    /* the switch by the steering wheel button, for the YouTube app (which side the centre screen takes) */
    {
        const std::string sp = p + "-switch";
        auto text = [&]() {
            std::string t;
            FILE *f = std::fopen(sp.c_str(), "r");
            if (f) {
                char buf[64];
                if (std::fgets(buf, sizeof buf, f)) t = buf;
                std::fclose(f);
            }
            return t;
        };
        FILE *old = std::fopen(sp.c_str(), "w");
        std::fputs("video 9\n", old);
        std::fclose(old);
        VideoSwitch sw(sp);
        ok("one left from before this start is gone", !there(sp));
        ok("a word that is neither side: nothing written", !sw.say("carplay") && !there(sp));
        ok("the video on the cluster: said, counted", sw.say("video") && text() == "video 1\n");
        ok("the map back: said, counted on", sw.say("map") && text() == "map 2\n");
        struct stat st;
        stat(sp.c_str(), &st);
        ok("readable by every user (the YouTube app is another)", (st.st_mode & 0777) == 0644);
        VideoSwitch bad("/nonexistent/folder/switch");
        ok("a folder that is not there: no crash", !bad.say("map"));
        unlink(sp.c_str());
    }
    unlink(p.c_str());
    std::printf("%s\n", failures ? "FAILED" : "all passed");
    return failures ? 1 : 0;
}
