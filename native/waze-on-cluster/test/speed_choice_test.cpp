// SPDX-License-Identifier: GPL-3.0-or-later
/* Host test for where the speed limit sign comes from (speed_choice.h) and
 * the app's saved choices (extras_setting.h). */
#include <unistd.h>

#include <cstdio>
#include <cstring>
#include <fstream>
#include <sstream>
#include <string>

#include "../src/extras_setting.h"
#include "../src/speed_choice.h"

using namespace woc;

static int failures;
static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

struct Run {
    SpeedChoice c;
    SpeedChoice::Mode mode;
    SpeedChoice::Now n;
    int64_t now = 1000;
    explicit Run(SpeedChoice::Mode m) : mode(m) { n.map = n.carplay = true; }
    /* ms of time with the same picture; how often the question to the phone changed */
    int go(int64_t ms)
    {
        int changes = 0;
        for (int64_t end = now + ms; now < end; now += 250) {
            const bool was = c.ask();
            c.tick(mode, n, now);
            changes += was != c.ask();
        }
        return changes;
    }
    bool is(const char *source) const { return !std::strcmp(c.source(), source); }
};

int main()
{
    {
        Run r(SpeedChoice::Off);
        r.n.screen = 35;
        r.go(60000);
        ok("off: nothing read, asked or drawn", !r.c.grab() && !r.c.ask() && !r.c.sign() && r.is("off"));
    }
    {
        Run r(SpeedChoice::Screen);
        r.go(60000);
        ok("screen: the centre screen read, the phone never asked", r.c.grab() && !r.c.ask() && !r.c.sign() && r.is("none"));
        r.n.screen = 35;
        r.go(250);
        ok("screen: its limit on our sign", r.c.sign() == 35 && r.is("screen"));
        r.n.map = false;
        r.go(250);
        ok("screen: no map on the cluster: nothing read or drawn", !r.c.grab() && !r.c.sign() && r.is("no_map"));
        r.n.map = true;
        r.n.carplay = false;
        r.go(250);
        ok("screen: over Android Auto's map too", r.c.sign() == 35);
    }
    {
        Run r(SpeedChoice::Phone);
        r.n.map = false;
        r.go(250);
        ok("phone: asked before the map is there, the centre screen not read", r.c.ask() && !r.c.grab());
        r.n.map = true;
        r.n.screen = 35;
        r.go(120000);
        ok("phone: still asked, no sign of ours", r.c.ask() && !r.c.sign() && r.is("none"));
        r.n.cluster = 40;
        r.go(250);
        ok("phone: its sign seen on the cluster", r.is("phone"));
        r.n.carplay = false;
        r.go(250);
        ok("phone: nobody to ask without CarPlay", !r.c.ask());
    }
    {
        Run r(SpeedChoice::Auto);
        r.n.screen = 45;
        ok("auto: the centre screen has it: ours, the phone never asked", r.go(60000) == 0 && r.c.grab() && r.c.sign() == 45 && r.is("screen"));
        r.n.data = 35;
        r.go(250);
        ok("auto: the centre screen wins over the map data", r.c.sign() == 45 && r.is("screen"));
        r.n.screen = 0;
        r.go(250);
        ok("auto: none on the centre screen: the map data's", r.c.sign() == 35 && r.is("data") && r.c.grab());
        ok("auto: and the phone is never asked (it draws none in this car)", r.go(600000) == 0 && !r.c.ask());
        r.n.data = 0;
        r.go(250);
        ok("auto: neither: no sign", !r.c.sign() && r.is("none"));
        r.n.data = 25;
        r.n.map = false;
        r.go(250);
        ok("auto: no map on the cluster: nothing drawn", !r.c.sign() && r.is("no_map") && !r.c.grab());
    }
    {
        Run r(SpeedChoice::Phone);
        r.go(250);
        ok("phone: asked", r.c.ask());
        r.mode = SpeedChoice::Auto;
        r.go(250);
        ok("another choice in the app ends the question", !r.c.ask());
    }
    {
        Run r(SpeedChoice::Map);
        r.n.screen = 45;
        r.go(250);
        ok("map: the centre screen not read, nothing without map data", !r.c.grab() && !r.c.sign() && r.is("none"));
        r.n.data = 55;
        ok("map: the map data's on our sign, the phone never asked", r.go(60000) == 0 && r.c.sign() == 55 && r.is("data"));
        r.n.map = false;
        r.go(250);
        ok("map: no map on the cluster: nothing drawn", !r.c.sign() && r.is("no_map"));
    }
    for (const char *m : {"off", "auto", "screen", "phone", "map"}) {
        SpeedChoice::Mode x;
        ok(m, SpeedChoice::parse(m, &x) && !std::strcmp(SpeedChoice::name(x), m));
    }
    SpeedChoice::Mode x;
    ok("another name is no mode", !SpeedChoice::parse("Auto", &x) && !SpeedChoice::parse("", &x));

    const std::string path = "/tmp/woc-extras-" + std::to_string(getpid()) + ".conf";
    const auto text = [&path] { std::ifstream f(path); std::stringstream s; s << f.rdbuf(); return s.str(); };
    {
        ExtrasSetting s("screen", "0", path);
        ok("saved: none: the configuration's", s.speed() == SpeedChoice::Screen && !s.car());
        ok("saved: a wrong value changes nothing", !s.set_speed("maybe") && !s.set_car("yes") && s.speed() == SpeedChoice::Screen && !s.car() && access(path.c_str(), F_OK) != 0);
        ok("saved: both written", s.set_speed("phone") && s.set_car("1") && text() == "speed_limit = phone\ncar_picture = 1\n");
    }
    {
        ExtrasSetting s("auto", "0", path);
        ok("saved: read back", s.speed() == SpeedChoice::Phone && s.car() && !std::strcmp(s.speed_name(), "phone"));
    }
    std::ofstream(path) << "speed_limit = nonsense\ncar_picture = 0\n";
    {
        ExtrasSetting s("auto", "1", path);
        ok("saved: a wrong line leaves the configuration's, the other read", s.speed() == SpeedChoice::Auto && !s.car());
    }
    unlink(path.c_str());
    {
        ExtrasSetting s("auto", "1", "/nonexistent/folder/x.conf");
        ok("saved: not writable: in effect all the same", s.set_speed("off") && s.speed() == SpeedChoice::Off);
    }
    std::printf("%s\n", failures ? "FAILED" : "all passed");
    return failures ? 1 : 0;
}
