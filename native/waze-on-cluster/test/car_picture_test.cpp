// SPDX-License-Identifier: GPL-3.0-or-later
/* Host test for the car's picture (car_picture.h) against the shared
 * renderer's service on fake display backends: the picture file read (a PAM),
 * a wrong one refused; the layer centred on the map, under the phone's map,
 * taking the place from BMW's own map while it is wanted and letting it go
 * after; nothing while it is not wanted from the start, and while another app
 * hosts the map; back by itself after the renderer restarts. */
#include <poll.h>
#include <unistd.h>

#include <cstdio>
#include <memory>
#include <signal.h>
#include <string>
#include <vector>

#include "src/service.h"
#include "test/fake_graph.h"
#include "test/fake_port.h"
#include "../src/car_picture.h"

using namespace woc;

static int failures;
static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

static std::string write_file(const std::string &name, const std::string &text)
{
    const std::string path = "/tmp/woc-car-test-" + std::to_string(getpid()) + "-" + name;
    if (FILE *f = std::fopen(path.c_str(), "wb")) {
        std::fwrite(text.data(), 1, text.size(), f);
        std::fclose(f);
    }
    return path;
}

static std::string pam(unsigned w, unsigned h, size_t bytes)
{
    std::string s = "P7\nWIDTH " + std::to_string(w) + "\nHEIGHT " + std::to_string(h) + "\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n";
    for (size_t i = 0; i < bytes; i++) s += (char)(i * 7 + i / 4);
    return s;
}

struct Rig {
    std::string path = "/tmp/woc-car-test-" + std::to_string(getpid()) + ".sock";
    crs::FakeGpu gpu;
    crs::FakePort port;
    crs::ServiceConfig sc;
    std::unique_ptr<crs::Service> svc;
    int64_t now = 200000;
    CarPicture *car = nullptr;
    cr::Client *other = nullptr;

    Rig()
    {
        crs::TargetSpec m, p;
        m.name = "map"; m.slot = 0x100; m.scene_id = 0x010004f0; m.width = 1088; m.height = 480; m.linger_ms = 1500;
        m.take_over_stock = true;
        p.name = "panel"; p.slot = 0x203; p.scene_id = 0x010004f8; p.width = 1920; p.height = 720; p.linger_ms = 3000;
        sc.targets = {m, p};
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
                const bool pending = car->wants_write() || (other && other->wants_write());
                car->poll(now);
                if (other) other->poll(now);
                if (round > 0 && n <= 0 && !pending) break;
            }
        }
    }
    const crs::Layer *layer()
    {
        for (const crs::Layer *l : svc->compositor().layers())
            if (std::string(l->kind()) == "image") return l;
        return nullptr;
    }
};

int main()
{
    signal(SIGPIPE, SIG_IGN);
    setvbuf(stdout, nullptr, _IONBF, 0);
    const std::string good = write_file("good.pam", pam(520, 300, 520 * 300 * 4));
    std::vector<uint8_t> px;
    unsigned w = 0, h = 0;
    std::string err;
    ok("a picture: read, its size and pixels", load_pam(good, &px, &w, &h, &err) && w == 520 && h == 300 && px.size() == 520 * 300 * 4 && px[4] == (uint8_t)(4 * 7 + 1));
    ok("a picture missing is refused, said why", !load_pam("/nonexistent/car.pam", &px, &w, &h, &err) && !err.empty());
    err.clear();
    const std::string bad = write_file("short.pam", pam(520, 300, 100));
    ok("one cut short is refused", !load_pam(bad, &px, &w, &h, &err) && !err.empty());
    const std::string big = write_file("big.pam", pam(1100, 300, 1100 * 300 * 4));
    ok("one wider than the map is refused", !load_pam(big, &px, &w, &h, &err) && !err.empty());
    const std::string no = write_file("no.pam", "hello");
    ok("a file that is no picture is refused", !load_pam(no, &px, &w, &h, &err) && !err.empty());
    load_pam(good, &px, &w, &h, &err);

    {
        Rig r;
        CarPicture car(r.path, good);
        r.car = &car;
        r.pump(500);
        ok("not wanted: nothing drawn and the place is not asked for", r.port.requests == 0 && !car.shown());
        car.want(true);
        r.pump(2500);
        const crs::Layer *l = r.layer();
        ok("wanted: under the map's layers, in the map's middle",
           l && l->params.visible && l->params.klass == crs::Klass::Ambient && l->params.rect.x == 284 && l->params.rect.w == 520 && l->params.rect.h == 300);
        ok("wanted: it takes the place from BMW's own map and leaves BMW's turn box alone", l && l->params.contend && !l->params.guide_hold && r.port.requests >= 1);
        bool pixels = false;
        if (crs::FakeGraph *g = r.gpu.graph("map"))
            for (const auto &kv : g->shown.buffers) pixels = pixels || kv.second.px == px;
        ok("wanted: its pixels on the cluster, and it says so", pixels && car.shown());
        const int releases = r.port.releases;
        car.want(false);
        r.pump(2500);
        ok("not wanted any more: the place let go", r.port.releases > releases && !car.shown());
        car.want(true);
        r.pump(2500);
        ok("wanted again: back", car.shown());
        r.svc.reset();
        r.pump(200);
        ok("the renderer gone: not shown", !car.shown());
        r.start();
        r.pump(15000);
        ok("the renderer back: the picture back by itself", car.shown());
        {
            cr::Client theme("a-theme", r.path);
            r.other = &theme;
            cr::LayerOptions lo;
            lo.target = "panel";
            cr::EffectOptions eo;
            eo.fs = "precision mediump float; varying vec2 v_uv; void main() { gl_FragColor = vec4(1.0); }";
            theme.effect(lo, eo);
            cr::Host host;
            host.target = "map";
            host.into = "panel";
            host.x = 400;
            host.w = 1088;
            host.h = 480;
            theme.host(host);
            r.pump(3000);
            const crs::Layer *m = r.layer();
            ok("another app hosts the map: the picture steps aside", !m || !m->params.visible);
            r.other = nullptr;
        }
        r.pump(4000);
        ok("and is back when that ends", car.shown());
    }
    {
        Rig r;
        CarPicture car(r.path, no);
        r.car = &car;
        car.want(true);
        r.pump(1000);
        ok("no readable picture: nothing asked for, the reason kept", r.port.requests == 0 && !car.shown() && !car.error().empty());
    }
    for (const std::string &f : {good, bad, big, no}) unlink(f.c_str());
    std::printf("%s\n", failures ? "FAILED" : "all passed");
    return failures ? 1 : 0;
}
