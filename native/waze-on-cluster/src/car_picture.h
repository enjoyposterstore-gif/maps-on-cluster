// SPDX-License-Identifier: GPL-3.0-or-later
/* The car's picture in the middle of the cluster while no phone's map is
 * there: one image layer on the cluster renderer's `map`, on a connection of
 * its own.
 *
 * Its class is ambient, below the map's content, so the phone's map covers
 * it: wanted from before the map goes until after the map is there, nothing
 * of BMW's shows between the two. It contends for the place as the map does,
 * so it is there instead of BMW's own map; while BMW's route guides, the
 * service does not want it (main.cpp) and BMW's map is back. BMW's turn box
 * is left alone. While another app hosts the map's place in its own scene
 * the picture is hidden: that app decides what is there.
 *
 * The picture is a file: PAM (P7), RGB_ALPHA, at most the map's 1088x480,
 * read once, at the first time it is wanted. */
#ifndef WOC_CAR_PICTURE_H
#define WOC_CAR_PICTURE_H

#include <stdint.h>

#include <memory>
#include <string>
#include <vector>

#include "cluster_render/client.h"

namespace woc {

bool load_pam(const std::string &path, std::vector<uint8_t> *rgba, unsigned *w, unsigned *h, std::string *err);

/* The map's size, and the row the picture's middle is on: the middle of what
 * the cluster shows of it (turn_card.h), whose frame covers its lowest rows. */
const unsigned kMapW = 1088, kMapH = 480, kCarMiddleY = 240;

class CarPicture {
public:
    CarPicture(const std::string &socket, const std::string &file);
    void want(bool on);
    /* On the cluster now, as far as the renderer says. */
    bool shown() const;
    /* Why there is no picture to show; empty with one, or before the first
     * time it was wanted. */
    const std::string &error() const { return error_; }

    int fd() const { return client_ ? client_->fd() : -1; }
    bool wants_write() const { return client_ && client_->wants_write(); }
    void poll(int64_t now_ms);

private:
    void place();

    std::string socket_, file_, error_;
    bool want_ = false, loaded_ = false, hosted_ = false;
    std::vector<uint8_t> px_;
    unsigned w_ = 0, h_ = 0;
    std::unique_ptr<cr::Client> client_;
    uint32_t layer_ = 0;
    cr::LayerOptions lo_;
    std::string state_;
};

}  // namespace woc

#endif
