// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* The control socket: newline-delimited JSON between its owner (the app)
 * and the tool (README.md "Using it").
 *
 *   owner -> tool  {"cmd":"cluster","on":"0"|"1"}  the map on the cluster off or on
 *                  {"cmd":"guide","hide":0|1}  BMW's turn box hidden or not (guide_setting.h)
 *                  {"cmd":"turn_card","mode":"off"|"bottom"|"top"|"phone"}  the turn card (turn_card_setting.h)
 *                  {"cmd":"speed","mode":"off"|"auto"|"screen"|"phone"|"map"}  the speed limit sign (speed_choice.h)
 *                  {"cmd":"position","lat":...,"lon":...,"kmh":...}  the car's GPS fix, degrees, about once a
 *                  second, for the limits in the map file (limit_map.h)
 *                  {"cmd":"video","on":"0"|"1","parked":"0"|"1"}  YouTube's video on the cluster wanted, the
 *                  car in P: once a second while wanted (video_gate.h)
 *                  {"cmd":"switch","to":"video"|"map"}  the steering wheel button switched the cluster to
 *                  that side: written to the video-switch file for the YouTube app (video_gate.h)
 *                  {"cmd":"note","text":...}  a line of the app's own log (what the car gives it), written
 *                  into this journal as "app: ..."
 *                  {"cmd":"car","on":"0"|"1"}  the car's picture while no map is there (car_picture.h)
 *                  {"cmd":"maneuver","kind":...,"distance":...,"road":...,"exit":...}  what the card shows
 *                  (turn_card.h's kinds; "exit": a roundabout's, in degrees); kind "none": nothing
 *   tool -> owner  {"ev":"status",...,"hide_bmw_guidance":0|1,"guide_disabled":0|1,
 *                   "cluster":0|1,"turn_card":"off"|"bottom"|"top","carplay_card":0|1,
 *                   "speed_limit":"off"|"auto"|"screen"|"phone"|"map","speed":...,
 *                   "speed_source":"off"|"no_map"|"none"|"screen"|"phone"|"data",
 *                   "car_picture":0|1,"car_shown":0|1,"car_error":...,
 *                   "gps":"no_gps"|"no_data"|"off_road"|"road","limits":<tiles of the map file>,
 *                   "video":"not_running"|"off"|"waiting"|"starting"|"showing","video_reason":...,
 *                   "video_gate":"off"|"not_parked"|"no_app"|"open"}
 *                  carplay_card only when the phone's full layout is available; 1 turns the overlay off
 *                  {"ev":"log","line":...}
 *
 * One connection is the owner; a second one is told "busy" and closed. */
#ifndef WOC_CONTROL_H
#define WOC_CONTROL_H

#include <map>
#include <string>

namespace woc {

/* A flat JSON object of string and number values, as the protocol uses. */
bool parse_flat_json(const std::string &line, std::map<std::string, std::string> *out);
std::string json_escape(const std::string &s);

/* content and a newline in the file name beside fifo_path, in the render's
 * own RuntimeDirectory, by rename, mode 0644: status.json and probe.txt,
 * which the remote diagnostics read without taking the owner slot. */
void write_sibling_file(const std::string &fifo_path, const char *name, const std::string &content);

class Control {
public:
    struct Handler {
        virtual ~Handler() {}
        virtual void on_command(const std::map<std::string, std::string> &msg) = 0;
        virtual void on_owner_connected() = 0;
        virtual void on_owner_gone() = 0;
    };

    explicit Control(Handler *h) : handler_(h) {}
    ~Control();

    /* Listen: the systemd-passed socket if there is one, else create path. */
    bool listen(const std::string &path, unsigned mode, const std::string &group, std::string *err);

    /* For poll(): the listening socket and the owner connection (-1 if none). */
    int listen_fd() const { return listen_fd_; }
    int owner_fd() const { return owner_fd_; }

    void on_listen_readable();
    void on_owner_readable();
    void send(const std::string &json_line);

private:
    void drop_owner();

    Handler *handler_;
    int listen_fd_ = -1;
    int owner_fd_ = -1;
    bool own_path_ = false;
    std::string path_;
    std::string inbuf_;
};

}  // namespace woc

#endif
