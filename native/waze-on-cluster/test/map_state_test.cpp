// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* Host test of the map's saved setting (map_state.h): no state file, the
 * configuration's; a valid value of the state file over the configuration's;
 * a value out of range, another key or a line that does not read left out,
 * the rest taken; the HUD's keys an earlier version saved passed over; a
 * state file that cannot be read, the configuration's; the shipped
 * waze-on-cluster.conf names the file patchd writes. */
#include <sys/stat.h>
#include <unistd.h>

#include <cstdio>
#include <fstream>
#include <string>

#include "config.h"
#include "map_state.h"

using namespace woc;

static int failures;

static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

static cld::Config conf()
{
    cld::Config c;
    c.define("cluster", "1");
    return c;
}

int main()
{
    const std::string path = "/tmp/woc-map-state-test-" + std::to_string(getpid()) + ".conf";
    unlink(path.c_str());
    cld::Config c = conf();
    load_map_state(&c, path);
    ok("no state file: the configuration's", c.str("cluster") == "1");
    std::ofstream(path) << "cluster = 0\n";
    c = conf();
    load_map_state(&c, path);
    ok("the state file's, over the configuration's", c.str("cluster") == "0");
    std::ofstream(path) << "target = panel\ngarbage\n\ncluster =0\ncluster = 2\ncluster = 1x\ncluster = \n";
    c = conf();
    c.define("target", "map");
    load_map_state(&c, path);
    ok("out of range, another key or a line that does not read: left out, the rest taken",
       c.str("cluster") == "0" && c.str("target") == "map");
    std::ofstream(path) << "hud = 1\nhud_width_pct = 85\nhud_offset_x = -40\nhud_offset_y = 800\nhud_keep_shown = 1\ncluster = 0\n";
    c = conf();
    load_map_state(&c, path);
    ok("the HUD's settings of an earlier version passed over", c.str("cluster") == "0" && !c.values().count("hud"));
    std::ofstream(path) << "cluster = 0\n";
    chmod(path.c_str(), 0);
    if (access(path.c_str(), R_OK) != 0) {   /* root reads it anyway */
        c = conf();
        load_map_state(&c, path);
        ok("a state file that cannot be read: the configuration's", c.str("cluster") == "1");
    }
    unlink(path.c_str());
    std::ifstream shipped("waze-on-cluster.conf");
    std::string line, file;
    while (std::getline(shipped, line))
        if (line.compare(0, 17, "map_state_file = ") == 0)
            file = line.substr(17);
    ok("shipped: map_state_file is the file patchd writes", file == "/var/opt/waze-on-cluster/map.state.conf");
    std::printf(failures ? "%d FAILED\n" : "all ok\n", failures);
    return failures ? 1 : 0;
}
