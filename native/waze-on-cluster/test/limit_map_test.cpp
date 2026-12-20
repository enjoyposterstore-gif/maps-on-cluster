// SPDX-License-Identifier: GPL-3.0-or-later
/* Host test for the speed limits from the map (limit_map.h): the file read
 * and refused, the road the car is on found by distance and heading (two-way
 * and one-way roads, crossings, carriageways side by side, a tile's edge, a
 * long straight road), the fallback limit's mark, and the track that turns
 * GPS fixes into the limit shown (two fixes to change, held through short
 * misses, gone when the fixes stop). */
#include <unistd.h>

#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

#include "../src/limit_map.h"

using namespace woc;

static int failures;
static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

/* Around Los Angeles: metres to degrees there. */
static const double kLat0 = 34.0505, kLon0 = -118.2501;
static double north(double m) { return kLat0 + m / 110574.0; }
static double east(double m) { return kLon0 + m / (111320.0 * std::cos(kLat0 * M_PI / 180.0)); }

static LimitWay way(int mph, bool oneway, std::vector<std::pair<double, double>> pts, bool fallback = false)
{
    LimitWay w;
    w.mph = mph;
    w.oneway = oneway;
    w.fallback = fallback;
    w.pts = pts;
    return w;
}

static std::string write_file(const std::string &name, const std::string &bytes)
{
    const std::string path = "/tmp/woc-limit-test-" + std::to_string(getpid()) + "-" + name;
    if (FILE *f = std::fopen(path.c_str(), "wb")) {
        std::fwrite(bytes.data(), 1, bytes.size(), f);
        std::fclose(f);
    }
    return path;
}

static bool load(LimitMap *m, const std::vector<LimitWay> &ways, const char *name)
{
    std::string err;
    const std::string path = write_file(name, encode_limits(ways));
    const bool r = m->load(path, &err);
    if (!r)
        std::printf("     load: %s\n", err.c_str());
    unlink(path.c_str());
    return r;
}

int main()
{
    /* a two-way street north-south (35), an avenue east-west (45) crossing it
     * at the origin, and a freeway's two carriageways 12 m apart 300 m east:
     * northbound 65, southbound 55 */
    std::vector<LimitWay> ways = {
        way(35, false, {{north(-400), east(0)}, {north(400), east(0)}}),
        way(45, false, {{north(0), east(-400)}, {north(0), east(200)}}),
        way(65, true, {{north(-400), east(300)}, {north(400), east(300)}}),
        way(55, true, {{north(400), east(312)}, {north(-400), east(312)}}),
        way(25, false, {{north(200), east(-300)}, {north(300), east(-300)}}, true),
    };
    LimitMap m;
    ok("the file loads", load(&m, ways, "a.bin") && m.loaded() && m.tiles() > 0);

    ok("5 m beside the street, no heading: its 35", m.find(north(100), east(5), -1).mph == 35);
    ok("40 m from any road: nothing", m.find(north(100), east(-150), -1).mph == 0);
    ok("on the crossing heading east: the avenue's 45", m.find(north(2), east(2), 90).mph == 45);
    ok("on the crossing heading north: the street's 35", m.find(north(2), east(2), 0).mph == 35);
    ok("on the crossing heading south: the street's 35 (two-way)", m.find(north(2), east(2), 180).mph == 35);
    ok("heading west on the avenue: its 45 (two-way)", m.find(north(3), east(-100), 268).mph == 45);
    ok("northbound carriageway nearer the southbound one: 65", m.find(north(0), east(307), 2).mph == 65);
    ok("southbound carriageway: 55", m.find(north(0), east(306), 181).mph == 55);
    ok("against a one-way road's way: nothing", m.find(north(0), east(300), 270).mph == 0);
    {
        const LimitHit h = m.find(north(250), east(-302), 0);
        ok("a fallback limit is marked", h.mph == 25 && h.fallback);
        ok("a tagged limit is not", !m.find(north(100), east(1), 0).fallback);
    }
    ok("the distance is given", std::fabs(m.find(north(100), east(5), 0).dist_m - 5.0) < 0.5);

    {
        /* across a tile's edge: tiles are 0.01 degrees */
        LimitMap e;
        const double lat = 34.0, lon = -118.0;
        std::vector<LimitWay> w = {way(40, false, {{lat - 0.004, lon + 0.0002}, {lat + 0.004, lon + 0.0002}})};
        ok("a road over a tile's edge loads", load(&e, w, "edge.bin") && e.tiles() >= 2);
        ok("found from just below the edge", e.find(lat - 0.00005, lon + 0.0002, 0).mph == 40);
        ok("found from just above the edge", e.find(lat + 0.00005, lon + 0.0002, 0).mph == 40);
        ok("found from beside it across a meridian tile edge", e.find(lat + 0.001, lon - 0.00001, 0).mph == 40);
    }
    {
        /* a 30 km straight road with two points only */
        LimitMap l;
        std::vector<LimitWay> w = {way(70, false, {{35.0, -117.0}, {35.27, -117.0}})};
        ok("a long straight road loads", load(&l, w, "long.bin"));
        ok("found in its middle", l.find(35.135, -117.00003, 180).mph == 70);
    }
    {
        /* the file tools/limits/build_limits.py made from a small map
         * (tools/limits/test_build_limits.py): the same format both sides */
        LimitMap s;
        std::string err;
        ok("the builder's sample loads", s.load("test/data/limits_sample.bin", &err));
        if (!err.empty())
            std::printf("     %s\n", err.c_str());
        ok("sample: the 35 mph street", s.find(34.0525, -118.25003, 0).mph == 35);
        ok("sample: the 50 km/h avenue east of the crossing, as 30 mph", s.find(34.05202, -118.2485, 90).mph == 30);
        ok("sample: one-way north, northward", s.find(34.0520, -118.24502, 2).mph == 40);
        ok("sample: one-way north, southward: nothing", s.find(34.0520, -118.24502, 182).mph == 0);
        ok("sample: oneway=-1, southward", s.find(34.0520, -118.24398, 180).mph == 45);
        ok("sample: forward 55 northward, backward 35 southward",
           s.find(34.0520, -118.24202, 0).mph == 55 && s.find(34.0520, -118.24202, 180).mph == 35);
        const LimitHit fb = s.find(34.0520, -118.24002, 0);
        ok("sample: residential without a limit: the fallback 25", fb.mph == 25 && fb.fallback);
        ok("sample: tertiary without a limit: nothing", s.find(34.0520, -118.2380, 0).mph == 0);
        ok("sample: a motorway one-way by default", s.find(34.0520, -118.2340, 0).mph == 65 && s.find(34.0520, -118.2340, 180).mph == 0);
    }
    {
        LimitMap bad;
        std::string err;
        const std::string none = "/tmp/woc-limit-test-none.bin";
        ok("a missing file is refused, with a reason", !bad.load(none, &err) && !err.empty() && !bad.loaded());
        std::string bytes = encode_limits(ways);
        const std::string junk = write_file("junk.bin", "NOTLIMITS-and-some-more-bytes-to-pass-the-header-size");
        ok("another file is refused", !bad.load(junk, &err) && !bad.loaded());
        const std::string cut = write_file("cut.bin", bytes.substr(0, bytes.size() - 5));
        ok("a cut file is refused", !bad.load(cut, &err) && !bad.loaded());
        ok("nothing found without a file", bad.find(north(100), east(5), -1).mph == 0);
        unlink(junk.c_str());
        unlink(cut.c_str());
    }

    {
        /* the track: fixes once a second, driving north on the street at 36 km/h (10 m/s) */
        LimitTrack t(&m);
        int64_t now = 100000;
        ok("no fix yet: no limit, no GPS", t.limit(now) == 0 && !std::strcmp(t.state(now), "no_gps"));
        t.fix(north(-300), east(1), 36, now);
        ok("one fix is not enough", t.limit(now) == 0);
        now += 1000;
        t.fix(north(-290), east(1), 36, now);
        ok("the second fix on the same road shows it", t.limit(now) == 35 && !std::strcmp(t.state(now), "road"));
        ok("the heading comes from the way the car moved", std::fabs(t.heading() - 0.0) < 3.0);
        /* through the crossing, northward: stays the street's, not the avenue's */
        for (double m2 = -280; m2 <= 20; m2 += 10) {
            now += 1000;
            t.fix(north(m2), east(1), 36, now);
        }
        ok("through the crossing northward: still 35", t.limit(now) == 35);
        /* a single odd fix off the road does not take it away */
        now += 1000;
        t.fix(north(30), east(-150), 36, now);
        ok("a single fix off the road: held", t.limit(now) == 35);
        /* off any road for longer than the hold */
        for (int i = 0; i < 6; i++) {
            now += 1000;
            t.fix(north(40 + i * 10), east(-150), 36, now);
        }
        ok("off the roads past the hold: none", t.limit(now) == 0 && !std::strcmp(t.state(now), "off_road"));
        /* back on the street (the first fix there comes 150 m from the last,
         * so its heading is off: two more agree), then the fixes stop */
        now += 1000;
        t.fix(north(130), east(0), 36, now);
        now += 1000;
        t.fix(north(140), east(0), 36, now);
        ok("back on the street, one fix with a good heading: not yet", t.limit(now) == 0);
        now += 1000;
        t.fix(north(150), east(0), 36, now);
        ok("back on the street: 35", t.limit(now) == 35);
        ok("fixes stopped 2 s ago: still shown", t.limit(now + 2000) == 35);
        ok("fixes stopped 4 s ago: none, no GPS", t.limit(now + 4000) == 0 && !std::strcmp(t.state(now + 4000), "no_gps"));
    }
    {
        /* stopped at the crossing after driving east: the heading stays east */
        LimitTrack t(&m);
        int64_t now = 5000;
        for (double m2 = -100; m2 <= 0; m2 += 10) {
            t.fix(north(1), east(m2), 36, now);
            now += 1000;
        }
        for (int i = 0; i < 5; i++) {
            t.fix(north(1) + (i % 2) * 0.00001, east(1), 0, now);   /* GPS jitter while standing */
            now += 1000;
        }
        ok("standing at the crossing after driving east: the avenue's 45", t.limit(now - 1000) == 45);
        ok("standing keeps the heading east", std::fabs(t.heading() - 90.0) < 5.0);
    }
    {
        LimitTrack t(nullptr);
        t.fix(north(0), east(0), 30, 1000);
        t.fix(north(10), east(0), 30, 2000);
        ok("without map data: none, said so", t.limit(2000) == 0 && !std::strcmp(t.state(2000), "no_data"));
    }

    std::printf("%s\n", failures ? "FAILED" : "all passed");
    return failures ? 1 : 0;
}
