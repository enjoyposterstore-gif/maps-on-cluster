// SPDX-License-Identifier: GPL-3.0-or-later
/* Host test for the speed limit sign (speed_sign.h): every US limit read off
 * signs drawn with two fonts the reader does not have (test/data/
 * speed_signs.bin, tools/speed_signs.py), light and dark, of several sizes,
 * anywhere on a centre screen with a map's lines and road shields on it;
 * nothing read off the map alone, a sign with no number, a number no US sign
 * has or one without the words; a limit taken at the second picture and kept
 * for a while after the last; our own sign's picture.
 *
 *   speed_sign_test <speed_signs.bin> [<luma.pgm> <limit>]...
 *
 * With pictures (binary PGM), only what is read off each is checked. */
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "../src/speed_sign.h"

using namespace woc;

static int failures;
static void ok(const std::string &name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name.c_str());
    if (!cond) failures++;
}

struct Sign { unsigned w, h; int limit; std::vector<uint8_t> px; };

static std::vector<uint8_t> slurp(const char *path)
{
    std::vector<uint8_t> b;
    if (FILE *f = std::fopen(path, "rb")) {
        uint8_t buf[65536];
        for (size_t n; (n = std::fread(buf, 1, sizeof buf, f)) > 0;) b.insert(b.end(), buf, buf + n);
        std::fclose(f);
    }
    return b;
}

static std::vector<Sign> load_signs(const char *path)
{
    const std::vector<uint8_t> b = slurp(path);
    std::vector<Sign> out;
    if (b.size() < 6 || std::memcmp(b.data(), "WOCS", 4) != 0) return out;
    size_t o = 6;
    for (unsigned i = b[4] | b[5] << 8; i; i--) {
        Sign s;
        s.w = b[o] | b[o + 1] << 8;
        s.h = b[o + 2] | b[o + 3] << 8;
        s.limit = b[o + 4] | b[o + 5] << 8;
        s.px.assign(b.begin() + o + 6, b.begin() + o + 6 + s.w * s.h);
        o += 6 + s.w * s.h;
        out.push_back(s);
    }
    return out;
}

const unsigned W = 1920, H = 720;

/* A centre screen: a map's ground and roads, a panel of text-like bars, a
 * few blocks, light or dark. */
static std::vector<uint8_t> screen(bool dark, unsigned seed)
{
    std::vector<uint8_t> y(W * H, dark ? 44 : 226);
    std::srand(seed);
    for (int r = 0; r < 90; r++) {
        const int x0 = std::rand() % W, y0 = std::rand() % H, dx = std::rand() % 41 - 20, dy = std::rand() % 41 - 20;
        const int width = 1 + std::rand() % 9;
        const uint8_t c = (uint8_t)(std::rand() % 256);
        for (int t = 0; t < 400; t++)
            for (int k = 0; k < width; k++) {
                const int x = x0 + dx * t / 8 + (std::abs(dx) < std::abs(dy) ? k : 0), yy = y0 + dy * t / 8 + (std::abs(dx) < std::abs(dy) ? 0 : k);
                if (x >= 0 && yy >= 0 && x < (int)W && yy < (int)H) y[(size_t)yy * W + x] = c;
            }
    }
    for (int r = 0; r < 300; r++) {   /* letters' size of blobs */
        const unsigned x = std::rand() % (W - 20), yy = std::rand() % (H - 40), w = 2 + std::rand() % 16, h = 8 + std::rand() % 30;
        for (unsigned j = 0; j < h; j++) std::memset(&y[(size_t)(yy + j) * W + x], dark ? 240 : 20, w);
    }
    return y;
}

static void put(std::vector<uint8_t> *y, unsigned w, const Sign &s, unsigned x, unsigned yy)
{
    for (unsigned j = 0; j < s.h; j++)
        for (unsigned i = 0; i < s.w; i++)
            if (s.px[j * s.w + i]) (*y)[(size_t)(yy + j) * w + x + i] = s.px[j * s.w + i];
}

static int read(const std::vector<uint8_t> &y, unsigned w = W, unsigned h = H, SpeedSign *at = nullptr)
{
    SpeedSign s;
    const bool found = find_speed_sign(y.data(), w, h, 0, 0, w, h, &s);
    if (at) *at = s;
    return found ? s.limit : 0;
}

static int read_files(int argc, char **argv)
{
    for (int i = 2; i + 1 < argc; i += 2) {
        const std::vector<uint8_t> b = slurp(argv[i]);
        unsigned w = 0, h = 0;
        int at = 0;
        if (b.empty() || std::sscanf((const char *)b.data(), "P5 %u %u 255%n", &w, &h, &at) != 2 || b.size() < at + 1 + (size_t)w * h) {
            ok(std::string(argv[i]) + ": a PGM", false);
            continue;
        }
        const std::vector<uint8_t> y(b.begin() + at + 1, b.begin() + at + 1 + (size_t)w * h);
        SpeedSign s;
        const int got = read(y, w, h, &s);
        ok(std::string(argv[i]) + ": " + argv[i + 1] + ", read " + std::to_string(got) + " at " + std::to_string(s.x) + "," + std::to_string(s.y),
           got == std::atoi(argv[i + 1]));
    }
    return failures ? 1 : 0;
}

int main(int argc, char **argv)
{
    const std::vector<Sign> signs = load_signs(argc > 1 ? argv[1] : "test/data/speed_signs.bin");
    ok("the test's signs are there", signs.size() > 30);
    if (failures) return 1;
    if (argc > 2) return read_files(argc, argv);

    unsigned seed = 1;
    for (const Sign &s : signs) {
        const bool dark = s.px[s.w * (s.h / 2) + 8] < 128;
        std::vector<uint8_t> y = screen(dark, ++seed);
        const unsigned x = 10 + seed * 97 % (W - s.w - 20), yy = 10 + seed * 53 % (H - s.h - 20);
        put(&y, W, s, x, yy);
        SpeedSign at;
        const int got = read(y, W, H, &at);
        char name[160];
        std::snprintf(name, sizeof name, "%s sign %ux%u with %d: read %d", dark ? "dark" : "light", s.w, s.h, s.limit, got);
        ok(name, got == s.limit && (!got || (at.x >= x && at.y >= yy && at.x + at.w <= x + s.w && at.y + at.h <= yy + s.h)));
    }
    int wrong = 0;
    for (unsigned i = 0; i < 12; i++) wrong += read(screen(i % 2 == 0, 100 + i)) != 0;
    ok("nothing read off a map with no sign", wrong == 0);

    /* the number alone, as on a road's shield: the words painted over */
    Sign bare = signs[6];
    ok("the sign taken for the number alone is 35", bare.limit == 35);
    const uint8_t paper = bare.px[bare.w * (bare.h / 2) + 8];
    for (unsigned j = 9; j < 52; j++) std::memset(&bare.px[j * bare.w + 9], paper, bare.w - 18);
    std::vector<uint8_t> y(W * H, 226);
    put(&y, W, bare, 400, 300);
    ok("a number without the words is no limit", read(y) == 0);

    /* at the very edge of the picture, and cut by it */
    y.assign(W * H, 226);
    put(&y, W, signs[6], W - signs[6].w, 0);
    ok("a sign in the corner is read", read(y) == 35);
    ok("only in the part asked for", !find_speed_sign(y.data(), W, H, 0, 0, W / 2, H, nullptr));
    ok("a part past the picture's end is cut to it", [&] { SpeedSign s; return find_speed_sign(y.data(), W, H, W / 2, 0, W + 500, H + 500, &s) && s.limit == 35; }());
    ok("an empty part has none", !find_speed_sign(y.data(), W, H, 100, 100, 100, 100, nullptr));

    /* the reader: from picture to picture */
    std::vector<uint8_t> with35(W * H, 226), with45(W * H, 226), none(W * H, 226);
    put(&with35, W, signs[6], 1800, 40);
    put(&with45, W, signs[8], 1800, 40);
    SpeedReader r;
    ok("the reader: no limit at first", r.limit(0) == 0);
    r.picture(with35.data(), W, H, 1000);
    ok("the reader: not at the first picture", r.limit(1000) == 0);
    r.picture(with35.data(), W, H, 1500);
    ok("the reader: 35 at the second", r.limit(1500) == 35);
    r.picture(with45.data(), W, H, 2000);
    ok("the reader: one picture of 45 changes nothing", r.limit(2000) == 35);
    r.picture(with45.data(), W, H, 2500);
    ok("the reader: the second one does", r.limit(2500) == 45);
    r.picture(none.data(), W, H, 3000);
    ok("the reader: kept while the sign is covered", r.limit(3000) == 45 && r.limit(2500 + SpeedReader::kHoldMs - 1) == 45);
    ok("the reader: gone after a while", r.limit(2500 + SpeedReader::kHoldMs) == 0);
    r.picture(with45.data(), W, H, 20000);
    ok("the reader: after a gap two pictures again", r.limit(20000) == 0);
    std::vector<uint8_t> moved(W * H, 226);
    put(&moved, W, signs[8], 60, 500);
    r.picture(moved.data(), W, H, 20500);
    ok("the reader: the sign moved elsewhere is found", r.limit(20500) == 45);
    r.forget();
    ok("the reader: forgotten", r.limit(20500) == 0);

    /* our own sign, read by our own reader */
    int good = 0;
    std::vector<uint8_t> px;
    for (int limit = 5; limit <= 85; limit += 5) {
        render_speed_sign(limit, &px);
        if (px.size() != kSpeedSignW * kSpeedSignH * 4) break;
        std::vector<uint8_t> g(200 * 200, 120);
        for (unsigned j = 0; j < kSpeedSignH; j++)
            for (unsigned i = 0; i < kSpeedSignW; i++) {
                const uint8_t *p = &px[(j * kSpeedSignW + i) * 4];
                uint8_t &d = g[(j + 50) * 200 + i + 50];
                d = (uint8_t)((p[1] * p[3] + d * (255 - p[3])) / 255);
            }
        good += read(g, 200, 200) == limit;
    }
    ok("our own sign reads as every US limit (" + std::to_string(good) + " of 17)", good == 17);
    ok("our own sign's corners are clear, its middle is not", px.size() && px[3] == 0 && px[(kSpeedSignH / 2 * kSpeedSignW + 8) * 4 + 3] == 255);

    const auto t0 = std::chrono::steady_clock::now();
    const std::vector<uint8_t> busy = screen(false, 7);
    for (int i = 0; i < 10; i++) read(busy);
    std::printf("     a whole screen in %.1f ms\n", std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count() / 10);
    std::printf("%s\n", failures ? "FAILED" : "all passed");
    return failures ? 1 : 0;
}
