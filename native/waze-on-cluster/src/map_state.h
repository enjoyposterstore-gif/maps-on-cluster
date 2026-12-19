// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* Whether the map shows on the cluster, as the app chose it: cluster, which
 * patchd saves in map_state_file (key = value lines). A valid value replaces
 * the configuration's; one out of range, another key or a line that does not
 * read is left out with a warning, as is a file that cannot be read. The
 * HUD's keys that versions with the map on the HUD saved are passed over. */
#ifndef WOC_MAP_STATE_H
#define WOC_MAP_STATE_H

#include <string>

#include "config.h"

namespace woc {

/* The keys read from map_state_file. */
extern const char *const kMapStateKeys[1];

void load_map_state(cld::Config *cfg, const std::string &path);

}  // namespace woc

#endif
