// SPDX-License-Identifier: GPL-3.0-or-later
/* Host test for YouTube's video in the middle of the cluster
 * (cluster_video.h): the picture fitted into the map's place (bars round
 * it), I420 turned into the renderer's 4:2:0 atlas, the frame file the
 * YouTube app's decoder writes read (only newer frames, a missing or wrong
 * file said), the gate the map service opens only while the app says the
 * car is parked, and the layer on the shared renderer's fake display: over
 * the map and hiding it while wanted, kept from stalling while the video is
 * paused, gone when not wanted, back by itself after the renderer restarts. */
#include <poll.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <unistd.h>

#include <cstdio>
#include <cstring>
#include <memory>
#include <signal.h>
#include <string>
#include <vector>

#include "src/service.h"
#include "src/video_layer.h"
#include "test/fake_graph.h"
#include "test/fake_port.h"
#include "../src/cluster_video.h"

using namespace woc;

static int failures;
static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

static std::string tmp(const std::string &name)
{
    return "/tmp/woc-video-test-" + std::to_string(getpid()) + "-" + name;
}

/* An I420 frame: Y = (x + y) & 255, U = 100, V = 200. */
static std::vector<uint8_t> frame(unsigned w, unsigned h, uint8_t shift = 0)
{
    std::vector<uint8_t> f((size_t)w * h * 3 / 2);
    for (unsigned y = 0; y < h; y++)
        for (unsigned x = 0; x < w; x++) f[(size_t)y * w + x] = (uint8_t)(x + y + shift);
    std::memset(f.data() + (size_t)w * h, 100, (size_t)w * h / 4);
    std::memset(f.data() + (size_t)w * h * 5 / 4, 200, (size_t)w * h / 4);
    return f;
}

/* The MGVF file as the YouTube app's decoder writes it: a header, then
 * nslot frames; the newest is in `slot`. */
static void write_mgvf(const std::string &path, unsigned w, unsigned h, uint32_t seq, uint32_t slot,
                       const std::vector<std::vector<uint8_t>> &slots, uint32_t magic = kMgvfMagic)
{
    MgvfHead hd;
    std::memset(&hd, 0, sizeof hd);
    hd.magic = magic;
    hd.version = 1;
    hd.w = w;
    hd.h = h;
    hd.seq = seq;
    hd.slot = slot;
    hd.nslot = (uint32_t)slots.size();
    FILE *f = std::fopen(path.c_str(), "wb");
    std::fwrite(&hd, sizeof hd, 1, f);
    for (const auto &s : slots) std::fwrite(s.data(), 1, s.size(), f);
    std::fclose(f);
}

struct Rig {
    std::string path = tmp("render.sock");
    crs::FakeGpu gpu;
    crs::FakePort port;
    crs::ServiceConfig sc;
    std::unique_ptr<crs::Service> svc;
    int64_t now = 300000;
    ClusterVideo *video = nullptr;

    Rig()
    {
        crs::TargetSpec m;
        m.name = "map"; m.slot = 0x100; m.scene_id = 0x010004f0; m.width = 1088; m.height = 480; m.linger_ms = 1500;
        m.take_over_stock = true;
        sc.targets = {m};
        sc.socket_path = path;
        sc.backend = "fake";
        start();
    }
    void start()
    {
        svc.reset(new crs::Service(&gpu, &port, sc));
        port.m = &svc->slots();
        port.pending.clear();
        std::string err;
        if (!svc->start(&err)) std::printf("start: %s\n", err.c_str());
    }
    void pump(int64_t ms)
    {
        for (int64_t t = 0; t < ms; t += 10) {
            now += 10;
            for (int round = 0; round < 200; round++) {
                std::vector<pollfd> fds;
                size_t first = 0;
                if (svc) first = svc->poll_fds(&fds);
                const int n = ::poll(fds.data(), fds.size(), 0);
                if (svc) {
                    port.tick(now);
                    svc->after_poll(fds, first, now);
                }
                const bool pending = video->wants_write();
                video->poll(now);
                if (round > 0 && n <= 0 && !pending) break;
            }
        }
    }
    const crs::Layer *layer()
    {
        for (const crs::Layer *l : svc->compositor().layers())
            if (std::string(l->kind()) == "video") return l;
        return nullptr;
    }
};

int main()
{
    signal(SIGPIPE, SIG_IGN);
    setvbuf(stdout, nullptr, _IONBF, 0);

    /* fitting */
    {
        const VideoRect a = fit_video(854, 480, 1088, 480);
        ok("854x480 fits as it is, in the middle", a.w == 854 && a.h == 480 && a.y == 0 && a.x == 116);
        const VideoRect b = fit_video(1280, 720, 1088, 480);
        ok("1280x720 scaled to the height, even sizes", b.h == 480 && b.w == 852 && b.x == 118 && b.y == 0);
        const VideoRect c = fit_video(720, 1280, 1088, 480);
        ok("an upright video: narrow, in the middle", c.h == 480 && c.w == 270 && c.x == 408);
        const VideoRect d = fit_video(2000, 400, 1088, 480);
        ok("a very wide one: scaled to the width, bars above and below", d.w == 1088 && d.h % 2 == 0 && d.y == (480 - d.h) / 2 && d.y % 2 == 0);
        const VideoRect e = fit_video(0, 0, 1088, 480);
        ok("no picture: nothing", e.w == 0 && e.h == 0);
    }
    /* the atlas */
    {
        const unsigned W = 1088, H = 480;
        std::vector<uint8_t> f = frame(854, 480), atlas(W * H * 3 / 2, 7);
        const VideoRect r = fit_video(854, 480, W, H);
        i420_to_atlas(f.data(), 854, 480, W, H, r, atlas.data());
        ok("the bars are black: Y 16 left and right", atlas[0] == 16 && atlas[W - 1] == 16 && atlas[(size_t)200 * W + 115] == 16);
        ok("the picture 1:1 where it fits as it is", atlas[116] == 0 && atlas[(size_t)10 * W + 116 + 5] == 15 && atlas[(size_t)479 * W + 116 + 853] == (uint8_t)(853 + 479));
        const uint8_t *uv = atlas.data() + (size_t)W * H;
        ok("the chroma rows: U on the left half, V on the right half", uv[58 + 10] == 100 && uv[W / 2 + 58 + 10] == 200);
        ok("the chroma bars are grey (128)", uv[0] == 128 && uv[W / 2] == 128 && uv[(size_t)100 * W + W / 2 - 1] == 128);
        std::vector<uint8_t> g = frame(1280, 720), b(W * H * 3 / 2);
        const VideoRect r2 = fit_video(1280, 720, W, H);
        i420_to_atlas(g.data(), 1280, 720, W, H, r2, b.data());
        ok("scaled: U and V still 100 and 200 inside", b[(size_t)W * H + 59 + 100] == 100 && b[(size_t)W * H + W / 2 + 59 + 100] == 200);
        ok("scaled: Y follows the picture (left edge dark, rising)", b[(size_t)100 * W + r2.x] < b[(size_t)100 * W + r2.x + 50]);
    }
    /* the frame file */
    {
        const std::string p = tmp("frames");
        MgvfReader rd(p);
        std::vector<uint8_t> out;
        unsigned w = 0, h = 0;
        std::string why;
        ok("no file: missing, said", rd.poll(&out, &w, &h, &why) == MgvfReader::Missing && !why.empty());
        write_mgvf(p, 64, 32, 5, 1, {frame(64, 32, 0), frame(64, 32, 9), frame(64, 32, 0)});
        ok("a frame: the newest slot's", rd.poll(&out, &w, &h, &why) == MgvfReader::Frame && w == 64 && h == 32 && out.size() == 64 * 32 * 3 / 2 && out[0] == 9);
        ok("the same again: nothing new", rd.poll(&out, &w, &h, &why) == MgvfReader::None);
        write_mgvf(p, 64, 32, 6, 2, {frame(64, 32, 0), frame(64, 32, 9), frame(64, 32, 33)});
        ok("the next: taken", rd.poll(&out, &w, &h, &why) == MgvfReader::Frame && out[0] == 33);
        write_mgvf(p, 32, 16, 7, 0, {frame(32, 16, 3), frame(32, 16, 0), frame(32, 16, 0)});
        ok("another size: taken with it", rd.poll(&out, &w, &h, &why) == MgvfReader::Frame && w == 32 && h == 16 && out[0] == 3);
        write_mgvf(p, 32, 16, 8, 0, {frame(32, 16, 3)}, 0x12345678);
        ok("another file: refused, said", rd.poll(&out, &w, &h, &why) == MgvfReader::Bad && !why.empty());
        {
            write_mgvf(p, 64, 32, 9, 2, {frame(64, 32, 0), frame(64, 32, 0), frame(64, 32, 0)});
            if (truncate(p.c_str(), 64 + 64 * 32 * 3 / 2 * 2) != 0) std::printf("truncate failed\n");
            ok("a slot past the file's end: refused", rd.poll(&out, &w, &h, &why) == MgvfReader::Bad);
        }
        unlink(p.c_str());
        ok("the file gone: missing again", rd.poll(&out, &w, &h, &why) == MgvfReader::Missing);
    }
    /* the gate */
    {
        const std::string g = tmp("gate");
        ok("no gate file: closed", !video_gate_open(g, 1000000));
        FILE *f = std::fopen(g.c_str(), "w");
        std::fputs("1\n", f);
        std::fclose(f);
        struct stat st;
        stat(g.c_str(), &st);
        const int64_t mtime_ms = (int64_t)st.st_mtime * 1000;
        ok("a fresh gate file: open", video_gate_open(g, mtime_ms + 1000));
        ok("one older than 3 s: closed", !video_gate_open(g, mtime_ms + 4000));
        f = std::fopen(g.c_str(), "w");
        std::fputs("0\n", f);
        std::fclose(f);
        stat(g.c_str(), &st);
        ok("a fresh one saying 0: closed", !video_gate_open(g, (int64_t)st.st_mtime * 1000 + 500));
        unlink(g.c_str());
    }
    /* the layer */
    {
        Rig r;
        ClusterVideo v(r.path);
        r.video = &v;
        std::vector<uint8_t> f = frame(854, 480);
        v.picture(f.data(), 854, 480);
        r.pump(500);
        ok("not wanted: no layer, the place not asked for", !r.layer() && r.port.requests == 0 && !strcmp(v.state(), "off"));
        /* frames keep coming: a playing video stays */
        auto play = [&](int ms) {
            for (int t = 0; t < ms; t += 200) {
                std::vector<uint8_t> g = frame(854, 480, 40 + (t / 200) % 100);
                v.picture(g.data(), 854, 480);
                r.pump(200);
            }
        };
        v.want(true);
        play(2500);
        const crs::Layer *l = r.layer();
        ok("wanted: a video layer over the map, the whole place, hiding what is under it",
           l && l->params.visible && l->params.klass == crs::Klass::Overlay && l->params.exclusive && l->params.rect.w == 1088 && l->params.rect.h == 480);
        /* the link to the cluster carries about 5500 KB a second for every layer together: a 1088x480
         * frame (783 KB) comes to 7 a second, a 544x240 one to 28 but soft; 672x296 (298 KB) to 18 */
        ok("the frames are smaller than the place and of its shape, stretched over it", ClusterVideo::kPicW == 672 && ClusterVideo::kPicH == 296 &&
           l && static_cast<const crs::VideoLayer *>(l)->frame_bytes() == (size_t)ClusterVideo::kPicW * ClusterVideo::kPicH * 3 / 2);
        ok("wanted: it takes the place from BMW's own map", l && l->params.contend && r.port.requests >= 1);
        ok("wanted: shown, and it says so", v.shown() && !strcmp(v.state(), "showing"));
        play(6000);
        ok("a playing video: still shown", v.shown() && !strcmp(v.state(), "showing"));
        r.pump(ClusterVideo::kPauseMs - 500);
        ok("no new frame for less than the pause time: still shown", v.shown());
        r.pump(1500);
        ok("the video paused (no new frames): the layer gone, the map back, and it says so", !r.layer() && !v.shown() && !strcmp(v.state(), "paused"));
        r.pump(12000);
        ok("paused for long: still the map", !r.layer() && !strcmp(v.state(), "paused"));
        play(3000);
        ok("playing again: the video back by itself", v.shown() && !strcmp(v.state(), "showing"));
        const int releases = r.port.releases;
        v.want(false);
        r.pump(2500);
        ok("not wanted any more: the layer gone, the place let go", !r.layer() && r.port.releases > releases && !v.shown() && !strcmp(v.state(), "off"));
        v.want(true);
        r.pump(2500);
        ok("wanted again with the video still paused: the map", !v.shown() && !strcmp(v.state(), "paused"));
        play(3000);
        ok("wanted again and playing: shown", v.shown());
        r.svc.reset();
        r.pump(200);
        ok("the renderer gone: not shown", !v.shown());
        r.start();
        play(15000);
        ok("the renderer back: the video back by itself", v.shown());
    }
    {
        Rig r;
        ClusterVideo v(r.path);
        r.video = &v;
        v.want(true);
        r.pump(1500);
        ok("wanted with no picture yet: nothing drawn, waiting", !r.layer() && !strcmp(v.state(), "waiting"));
    }
    std::printf("%s\n", failures ? "FAILED" : "all passed");
    return failures ? 1 : 0;
}
