// SPDX-License-Identifier: GPL-3.0-or-later
/* YouTube's video in the middle of the cluster, in the map's place, while
 * the car is parked (README.md "Video on the cluster").
 *
 * The YouTube app's decoder (ridetube's ytdec) writes its frames to a file
 * the renderer of the centre screen reads: /dev/shm/mgu-video-ridetube,
 * MGVF (a 64-byte header, then nslot I420 frames of w x h; the newest is
 * slot `slot`, seq counts them). woc-video, a process of its own running as
 * the file's owner (nobody), reads the newest frame, fits it into the map's
 * 1088x480 with black bars, turns it into the renderer's 4:2:0 atlas and
 * sends it as a video layer of the cluster renderer's `map`: over the map,
 * hiding it, and in place of BMW's own map when no phone's map is there.
 *
 * It does so only while the map service's gate file is fresh: the service
 * writes it once a second while the app says the video is wanted and the
 * car is in P (main.cpp); anything else, the service stopping included,
 * lets it go stale within kGateMs and the map is back. */
#ifndef WOC_CLUSTER_VIDEO_H
#define WOC_CLUSTER_VIDEO_H

#include <stdint.h>

#include <memory>
#include <string>
#include <vector>

#include "cluster_render/client.h"

namespace woc {

struct MgvfHead {
    uint32_t magic, version, w, h, seq, slot, nslot, matrix, full, pad[7];
};
static_assert(sizeof(MgvfHead) == 64, "MGVF header is 64 bytes");
const uint32_t kMgvfMagic = 0x4656474du;   /* "MGVF" */

/* Where the picture goes in a W x H place: as large as fits, the sides
 * even, in the middle. */
struct VideoRect {
    unsigned x = 0, y = 0, w = 0, h = 0;
};
VideoRect fit_video(unsigned sw, unsigned sh, unsigned W, unsigned H);

/* src: sw x sh I420. atlas: W x H, the renderer's 4:2:0 video frame (Y,
 * then each chroma row as U then V side by side), black round r. */
void i420_to_atlas(const uint8_t *src, unsigned sw, unsigned sh, unsigned W, unsigned H, const VideoRect &r, uint8_t *atlas);

class MgvfReader {
public:
    enum Result { None, Frame, Missing, Bad };
    explicit MgvfReader(const std::string &path) : path_(path) {}
    ~MgvfReader();
    /* Frame: a newer frame than the last one taken, in *i420 (w x h).
     * None: nothing newer. Missing / Bad: no file, or one that is not
     * such a file (*why says). */
    Result poll(std::vector<uint8_t> *i420, unsigned *w, unsigned *h, std::string *why);

private:
    std::string path_;
    int fd_ = -1;
    uint64_t ino_ = 0;
    bool taken_ = false;
    uint32_t seq_ = 0, w_ = 0, h_ = 0;
};

/* The gate is open while the file's mtime is within kGateMs of now_ms
 * (wall clock, ms) and it says 1. */
const int64_t kGateMs = 3000;
bool video_gate_open(const std::string &path, int64_t now_ms);

class ClusterVideo {
public:
    static const unsigned kW = 1088, kH = 480;
    /* The frames sent, stretched over the place by the renderer: the link to
     * the cluster carries about 5500 KB a second for all layers together
     * (cluster-render README "Upload budget"): 7 frames of 1088x480 a second,
     * 28 of 544x240 (smooth, but soft when stretched twofold) and 18 of
     * these, of the place's shape. */
    static const unsigned kPicW = 672, kPicH = 296;
    /* a repeat of the last frame this often while no new one comes (a
     * paused video), so the renderer never stalls the layer */
    static const int64_t kRepeatMs = 2000;
    /* no new frame for this long: the video is paused (or has ended) and
     * the map is back until the next frame */
    static const int64_t kPauseMs = 2000;

    explicit ClusterVideo(const std::string &socket);
    void want(bool on);
    /* A new frame (I420, w x h). */
    void picture(const uint8_t *i420, unsigned w, unsigned h);
    bool shown() const;
    /* off, waiting (wanted, no frame yet), paused (no new frame lately: the
     * map is shown), starting, showing */
    const char *state() const;

    int fd() const { return client_ ? client_->fd() : -1; }
    bool wants_write() const { return client_ && client_->wants_write(); }
    void poll(int64_t now_ms);

private:
    void make();
    void send(int64_t now_ms);

    std::string socket_;
    bool want_ = false, fresh_ = false;
    std::vector<uint8_t> atlas_;
    std::unique_ptr<cr::Client> client_;
    uint32_t layer_ = 0;
    uint64_t id_ = 0;
    int64_t sent_ms_ = -1, now_ms_ = 0, pic_ms_ = 0;
    bool paused() const { return !atlas_.empty() && now_ms_ - pic_ms_ > kPauseMs; }
    std::string state_;
};

}  // namespace woc

#endif
