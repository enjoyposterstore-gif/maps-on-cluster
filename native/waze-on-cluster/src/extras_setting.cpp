// SPDX-License-Identifier: GPL-3.0-or-later
#include "extras_setting.h"

#include <fcntl.h>
#include <unistd.h>

#include <cstdio>
#include <fstream>

#include "log.h"

namespace woc {

namespace {

const std::string kSpeed = "speed_limit = ", kCar = "car_picture = ";

bool on_off(const std::string &v, bool *out)
{
    if (v != "0" && v != "1")
        return false;
    *out = v == "1";
    return true;
}

}  // namespace

ExtrasSetting::ExtrasSetting(const std::string &speed_conf, const std::string &car_conf, const std::string &state_path)
    : path_(state_path)
{
    if (!SpeedChoice::parse(speed_conf, &speed_))
        log_warn("speed_limit must be off, auto, screen, map or phone, not \"%s\": auto", speed_conf.c_str());
    if (!on_off(car_conf, &car_))
        log_warn("car_picture must be 0 or 1, not \"%s\": 1", car_conf.c_str());
    std::ifstream f(path_);
    for (std::string line; std::getline(f, line);) {
        const bool speed = line.compare(0, kSpeed.size(), kSpeed) == 0, car = line.compare(0, kCar.size(), kCar) == 0;
        if ((speed && !SpeedChoice::parse(line.substr(kSpeed.size()), &speed_)) || (car && !on_off(line.substr(kCar.size()), &car_)))
            log_warn("%s: \"%s\" is ignored", path_.c_str(), line.c_str());
    }
}

bool ExtrasSetting::set_speed(const std::string &mode)
{
    if (!SpeedChoice::parse(mode, &speed_))
        return false;
    save();
    return true;
}

bool ExtrasSetting::set_car(const std::string &on)
{
    if (!on_off(on, &car_))
        return false;
    save();
    return true;
}

void ExtrasSetting::save() const
{
    const std::string text = kSpeed + speed_name() + "\n" + kCar + (car_ ? "1" : "0") + "\n", tmp = path_ + ".tmp";
    const int fd = open(tmp.c_str(), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    const bool whole = fd >= 0 && write(fd, text.data(), text.size()) == (ssize_t)text.size() && fsync(fd) == 0;
    if (fd >= 0)
        close(fd);
    if (!whole || rename(tmp.c_str(), path_.c_str()) != 0) {
        unlink(tmp.c_str());
        log_warn("cannot write %s; the choice lasts until the service stops", path_.c_str());
    }
}

}  // namespace woc
