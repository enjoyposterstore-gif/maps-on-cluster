// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "map_state.h"

#include <unistd.h>

#include <algorithm>
#include <cstdlib>
#include <fstream>
#include <iterator>

#include "log.h"

namespace woc {

const char *const kMapStateKeys[1] = {"cluster"};

namespace {

std::string trim(const std::string &s)
{
    const size_t a = s.find_first_not_of(" \t\r"), b = s.find_last_not_of(" \t\r");
    return a == std::string::npos ? "" : s.substr(a, b - a + 1);
}

/* On (1) or off (0). */
bool valid(const std::string &value)
{
    return value == "0" || value == "1";
}

/* What versions with the map on the HUD saved: this one has none. */
bool hud_key(const std::string &key)
{
    return key == "hud" || key.compare(0, 4, "hud_") == 0;
}

}  // namespace

void load_map_state(cld::Config *cfg, const std::string &path)
{
    if (path.empty() || access(path.c_str(), F_OK) != 0)
        return;
    std::ifstream f(path);
    if (!f) {
        log_warn("%s: cannot read it: the map settings of the configuration instead", path.c_str());
        return;
    }
    std::string line, applied, err;
    while (std::getline(f, line)) {
        if (trim(line).empty())
            continue;
        const size_t eq = line.find('=');
        const std::string key = trim(line.substr(0, eq)), value = eq == std::string::npos ? "" : trim(line.substr(eq + 1));
        if (hud_key(key))
            continue;
        const bool known = std::find_if(std::begin(kMapStateKeys), std::end(kMapStateKeys),
                                        [&](const char *k) { return key == k; }) != std::end(kMapStateKeys);
        if (!known || !valid(value) || !cfg->set_pair(key + "=" + value, &err)) {
            log_warn("%s: \"%s\" left out", path.c_str(), trim(line).c_str());
            continue;
        }
        applied += (applied.empty() ? "" : ", ") + key + " " + value;
    }
    if (!applied.empty())
        log_info("map settings from %s: %s", path.c_str(), applied.c_str());
}

}  // namespace woc
