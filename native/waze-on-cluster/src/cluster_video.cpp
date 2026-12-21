// SPDX-License-Identifier: GPL-3.0-or-later
#include "cluster_video.h"

#include <errno.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <cmath>
#include <cstring>

#include "log.h"

namespace woc {

const unsigned ClusterVideo::kW;
const unsigned ClusterVideo::kH;
const unsigned ClusterVideo::kPicW;
const unsigned ClusterVideo::kPicH;
const int64_t ClusterVideo::kRepeatMs;
const int64_t ClusterVideo::kPauseMs;

VideoRect fit_video(unsigned sw, unsigned sh, unsigned W, unsigned H)
{
    VideoRect r;
    if (!sw || !sh || !W || !H)
        return r;
    const double s = std::min((double)W / sw, (double)H / sh);
    r.w = std::min(W, (unsigned)std::floor(sw * s + 1e-9)) & ~1u;
    r.h = std::min(H, (unsigned)std::floor(sh * s + 1e-9)) & ~1u;
    r.x = ((W - r.w) / 2) & ~1u;
    r.y = ((H - r.h) / 2) & ~1u;
    return r;
}

namespace {

/* One plane, sw x sh (rows sstride apart), scaled bilinearly to dw x dh at
 * dst (rows dstride apart); a plane of the same size is copied. */
void scale_plane(const uint8_t *src, unsigned sw, unsigned sh, size_t sstride, uint8_t *dst, unsigned dw, unsigned dh, size_t dstride)
{
    if (!sw || !sh || !dw || !dh)
        return;
    if (sw == dw && sh == dh) {
        for (unsigned y = 0; y < dh; y++)
            std::memcpy(dst + y * dstride, src + y * sstride, dw);
        return;
    }
    std::vector<unsigned> x0(dw), x1(dw), wx(dw);
    for (unsigned x = 0; x < dw; x++) {
        double f = (x + 0.5) * sw / dw - 0.5;
        if (f < 0) f = 0;
        const unsigned i = std::min((unsigned)f, sw - 1);
        x0[x] = i;
        x1[x] = std::min(i + 1, sw - 1);
        wx[x] = (unsigned)((f - i) * 256.0 + 0.5);
        if (wx[x] > 256) wx[x] = 256;
    }
    for (unsigned y = 0; y < dh; y++) {
        double f = (y + 0.5) * sh / dh - 0.5;
        if (f < 0) f = 0;
        const unsigned j = std::min((unsigned)f, sh - 1), j1 = std::min(j + 1, sh - 1);
        unsigned wy = (unsigned)((f - j) * 256.0 + 0.5);
        if (wy > 256) wy = 256;
        const uint8_t *a = src + j * sstride, *b = src + j1 * sstride;
        uint8_t *o = dst + y * dstride;
        for (unsigned x = 0; x < dw; x++) {
            const unsigned top = a[x0[x]] * (256 - wx[x]) + a[x1[x]] * wx[x];
            const unsigned bot = b[x0[x]] * (256 - wx[x]) + b[x1[x]] * wx[x];
            o[x] = (uint8_t)((top * (256 - wy) + bot * wy + 32768) >> 16);
        }
    }
}

int64_t mtime_ms(const struct stat &st)
{
    return (int64_t)st.st_mtim.tv_sec * 1000 + st.st_mtim.tv_nsec / 1000000;
}

}  // namespace

void i420_to_atlas(const uint8_t *src, unsigned sw, unsigned sh, unsigned W, unsigned H, const VideoRect &r, uint8_t *atlas)
{
    std::memset(atlas, 16, (size_t)W * H);
    std::memset(atlas + (size_t)W * H, 128, (size_t)W * H / 2);
    if (!r.w || !r.h || sw < 2 || sh < 2)
        return;
    scale_plane(src, sw, sh, sw, atlas + (size_t)r.y * W + r.x, r.w, r.h, W);
    const uint8_t *u = src + (size_t)sw * sh, *v = u + (size_t)(sw / 2) * (sh / 2);
    uint8_t *uv = atlas + (size_t)W * H + (size_t)(r.y / 2) * W + r.x / 2;
    scale_plane(u, sw / 2, sh / 2, sw / 2, uv, r.w / 2, r.h / 2, W);
    scale_plane(v, sw / 2, sh / 2, sw / 2, uv + W / 2, r.w / 2, r.h / 2, W);
}

MgvfReader::~MgvfReader()
{
    if (fd_ >= 0)
        close(fd_);
}

MgvfReader::Result MgvfReader::poll(std::vector<uint8_t> *i420, unsigned *w, unsigned *h, std::string *why)
{
    struct stat st;
    if (stat(path_.c_str(), &st) != 0) {
        if (fd_ >= 0)
            close(fd_);
        fd_ = -1;
        taken_ = false;
        *why = path_ + ": no frames (no YouTube video playing on the centre screen)";
        return Missing;
    }
    if (fd_ >= 0 && (uint64_t)st.st_ino != ino_) {
        close(fd_);
        fd_ = -1;
        taken_ = false;
    }
    if (fd_ < 0) {
        fd_ = open(path_.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
        if (fd_ < 0) {
            *why = path_ + ": " + std::strerror(errno);
            return errno == ENOENT ? Missing : Bad;
        }
        ino_ = (uint64_t)st.st_ino;
    }
    MgvfHead hd;
    if (pread(fd_, &hd, sizeof hd, 0) != (ssize_t)sizeof hd || hd.magic != kMgvfMagic) {
        *why = path_ + ": not a video frame file (MGVF)";
        return Bad;
    }
    if (hd.w < 16 || hd.h < 16 || hd.w > 2048 || hd.h > 2048 || (hd.w & 1) || (hd.h & 1) || !hd.nslot || hd.nslot > 8 ||
        hd.slot >= hd.nslot) {
        *why = path_ + ": a frame file with a size or slots it cannot have";
        return Bad;
    }
    if (taken_ && hd.seq == seq_ && hd.w == w_ && hd.h == h_)
        return None;
    const size_t size = (size_t)hd.w * hd.h * 3 / 2;
    const off_t at = (off_t)(sizeof hd + (size_t)hd.slot * size);
    struct stat fst;
    if (fstat(fd_, &fst) != 0 || fst.st_size < at + (off_t)size) {
        *why = path_ + ": its newest frame is past its end";
        return Bad;
    }
    i420->resize(size);
    if (pread(fd_, i420->data(), size, at) != (ssize_t)size) {
        *why = path_ + ": its newest frame could not be read";
        return Bad;
    }
    taken_ = true;
    seq_ = hd.seq;
    w_ = hd.w;
    h_ = hd.h;
    *w = hd.w;
    *h = hd.h;
    return Frame;
}

bool video_gate_open(const std::string &path, int64_t now_ms)
{
    struct stat st;
    if (stat(path.c_str(), &st) != 0)
        return false;
    const int64_t age = now_ms - mtime_ms(st);
    if (age > kGateMs || age < -kGateMs)
        return false;
    const int fd = open(path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0)
        return false;
    char c = 0;
    const bool one = read(fd, &c, 1) == 1 && c == '1';
    close(fd);
    return one;
}

ClusterVideo::ClusterVideo(const std::string &socket) : socket_(socket) {}

void ClusterVideo::want(bool on)
{
    if (on == want_)
        return;
    want_ = on;
    if (on && !client_) {
        client_.reset(new cr::Client("woc-video", socket_));
        client_->on_layer = [this](uint32_t ref, const std::string &state, const std::string &reason) {
            if (ref != layer_)
                return;
            if (state != state_)
                log_info("video: %s%s%s", state.c_str(), reason.empty() ? "" : " - ", reason.c_str());
            state_ = state;
        };
        client_->on_error = [](const std::string &op, uint32_t, const std::string &reason) {
            log_warn("video: %s refused: %s", op.c_str(), reason.c_str());
        };
    }
    if (!on && layer_) {
        client_->drop(layer_);
        layer_ = 0;
        state_.clear();
        log_info("video: off, the map back");
    }
    fresh_ = fresh_ || on;   /* shown again: the last picture goes first */
}

void ClusterVideo::picture(const uint8_t *i420, unsigned w, unsigned h)
{
    atlas_.resize((size_t)kPicW * kPicH * 3 / 2);
    i420_to_atlas(i420, w, h, kPicW, kPicH, fit_video(w, h, kPicW, kPicH), atlas_.data());
    fresh_ = true;
    pic_ms_ = now_ms_;
}

void ClusterVideo::make()
{
    cr::LayerOptions lo;
    lo.target = "map";
    lo.klass = "overlay";
    lo.z = 1000;
    lo.exclusive = true;   /* the map, its sign and the car's picture hidden under it */
    lo.contend = true;     /* in place of BMW's own map too */
    lo.x = 0;
    lo.y = 0;
    lo.w = kW;
    lo.h = kH;
    cr::VideoOptions vo;
    vo.w = kPicW;
    vo.h = kPicH;
    vo.fps = 30;
    layer_ = client_->video(lo, vo);
    log_info("video: on the cluster");
}

void ClusterVideo::send(int64_t now_ms)
{
    if (client_->frame(layer_, atlas_.data(), atlas_.size(), ++id_)) {
        fresh_ = false;
        sent_ms_ = now_ms;
    }
}

void ClusterVideo::poll(int64_t now_ms)
{
    now_ms_ = now_ms;
    if (!client_)
        return;
    client_->poll(now_ms);
    if (!want_ || atlas_.empty())
        return;
    if (paused()) {
        if (layer_) {
            client_->drop(layer_);
            layer_ = 0;
            state_.clear();
            log_info("video: paused, the map back");
        }
        return;
    }
    if (!layer_) {
        fresh_ = true;   /* the layer is new: its first picture */
        make();
    }
    if (!layer_)
        return;
    if (fresh_)
        send(now_ms);
    else if (now_ms - sent_ms_ >= kRepeatMs && client_->repeat(layer_, id_))
        sent_ms_ = now_ms;
}

bool ClusterVideo::shown() const
{
    return client_ && client_->connected() && layer_ && state_ == "shown";
}

const char *ClusterVideo::state() const
{
    if (!want_)
        return "off";
    if (atlas_.empty())
        return "waiting";
    if (paused())
        return "paused";
    return shown() ? "showing" : "starting";
}

}  // namespace woc
