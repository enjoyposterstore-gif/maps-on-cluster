// SPDX-License-Identifier: GPL-3.0-or-later
#include "car_picture.h"

#include <cstdio>
#include <cstring>
#include <fstream>
#include <sstream>

#include "log.h"

namespace woc {

bool load_pam(const std::string &path, std::vector<uint8_t> *rgba, unsigned *w, unsigned *h, std::string *err)
{
    std::ifstream f(path, std::ios::binary);
    std::string line;
    if (!f || !std::getline(f, line)) {
        *err = path + ": cannot read it";
        return false;
    }
    unsigned width = 0, height = 0, depth = 0, maxval = 0;
    bool ended = false;
    const bool magic = line == "P7";
    for (int n = 0; magic && n < 32 && !ended && std::getline(f, line); n++) {
        std::istringstream in(line);
        std::string key;
        in >> key;
        if (key == "ENDHDR") ended = true;
        else if (key == "WIDTH") in >> width;
        else if (key == "HEIGHT") in >> height;
        else if (key == "DEPTH") in >> depth;
        else if (key == "MAXVAL") in >> maxval;
    }
    if (!ended || depth != 4 || maxval != 255 || !width || !height || width > kMapW || height > kMapH) {
        *err = path + ": not a PAM picture (P7, RGB_ALPHA) of at most " + std::to_string(kMapW) + "x" + std::to_string(kMapH);
        return false;
    }
    std::vector<uint8_t> px((size_t)width * height * 4);
    if (!f.read((char *)px.data(), (std::streamsize)px.size())) {
        *err = path + ": cut short";
        return false;
    }
    rgba->swap(px);
    *w = width;
    *h = height;
    return true;
}

CarPicture::CarPicture(const std::string &socket, const std::string &file) : socket_(socket), file_(file) {}

void CarPicture::want(bool on)
{
    if (on == want_)
        return;
    want_ = on;
    if (on && !loaded_) {
        loaded_ = true;
        if (load_pam(file_, &px_, &w_, &h_, &error_)) {
            /* connected from the first time on: the layer stays, hidden, so
             * the picture is sent once */
            client_.reset(new cr::Client("waze-on-cluster", socket_));
            client_->on_layer = [this](uint32_t ref, const std::string &state, const std::string &reason) {
                if (ref != layer_)
                    return;
                if (state != state_)
                    log_info("car picture: %s%s%s", state.c_str(), reason.empty() ? "" : " - ", reason.c_str());
                state_ = state;
            };
            client_->on_host = [this](const cr::Host &h) {
                if (h.target != "map")
                    return;
                hosted_ = !h.into.empty();
                place();
            };
            client_->on_ready = [this] {
                hosted_ = false;   /* the hosts come again on this connection */
                place();
            };
            client_->on_error = [](const std::string &op, uint32_t, const std::string &reason) {
                log_warn("car picture: %s refused: %s", op.c_str(), reason.c_str());
            };
        } else {
            log_warn("car picture: %s", error_.c_str());
        }
    }
    if (client_)
        place();
}

void CarPicture::place()
{
    const bool visible = want_ && !hosted_;
    if (layer_) {
        if (visible != lo_.visible) {
            lo_.visible = visible;
            client_->set(layer_, lo_);
        }
        return;
    }
    if (!visible)
        return;
    lo_ = cr::LayerOptions();
    lo_.target = "map";
    lo_.klass = "ambient";
    lo_.contend = true;       /* in place of BMW's own map */
    lo_.guide_hold = false;   /* BMW's turn box is the map's business */
    lo_.w = w_;
    lo_.h = h_;
    lo_.x = ((int)kMapW - (int)w_) / 2;
    const int y = (int)kCarMiddleY - (int)h_ / 2, low = (int)kMapH - (int)h_;
    lo_.y = y < 0 ? 0 : y > low ? low : y;
    cr::ImageOptions io;
    io.w = w_;
    io.h = h_;
    io.fps = 1;
    layer_ = client_->image(lo_, io);
    if (layer_)
        client_->pixels(layer_, {}, px_.data(), px_.size());
    px_ = std::vector<uint8_t>();   /* the client keeps its own, for a reconnect */
}

bool CarPicture::shown() const
{
    return client_ && client_->connected() && layer_ && lo_.visible && state_ == "shown";
}

void CarPicture::poll(int64_t now_ms)
{
    if (client_)
        client_->poll(now_ms);
}

}  // namespace woc
