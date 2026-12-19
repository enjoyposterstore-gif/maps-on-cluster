// SPDX-License-Identifier: GPL-3.0-or-later
/* The app's choices for the speed limit sign and the car's picture: the
 * configuration's speed_limit and car_picture until the app saves its own in
 * the state file, two lines `speed_limit = <mode>` and `car_picture = <0|1>`.
 * A value that is not one leaves the configuration's, with a warning. The
 * file is written whole and renamed into place; one that cannot be written
 * leaves the choice in effect until the service stops. */
#ifndef WOC_EXTRAS_SETTING_H
#define WOC_EXTRAS_SETTING_H

#include <string>

#include "speed_choice.h"

namespace woc {

class ExtrasSetting {
public:
    ExtrasSetting(const std::string &speed_conf, const std::string &car_conf, const std::string &state_path);
    SpeedChoice::Mode speed() const { return speed_; }
    const char *speed_name() const { return SpeedChoice::name(speed_); }
    bool car() const { return car_; }
    /* False, nothing changed, for a value that is not one. */
    bool set_speed(const std::string &mode);
    bool set_car(const std::string &on);

private:
    void save() const;
    std::string path_;
    SpeedChoice::Mode speed_ = SpeedChoice::Auto;
    bool car_ = true;
};

}  // namespace woc

#endif
