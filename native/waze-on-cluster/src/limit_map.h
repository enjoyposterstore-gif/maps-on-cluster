// SPDX-License-Identifier: GPL-3.0-or-later
/* The speed limits from a map file on the head unit, for the cluster's sign
 * where the centre screen shows none (speed_choice.h).
 *
 * The file is made off the car from OpenStreetMap (tools/limits/
 * build_limits.py) and read whole at the first fix. Little-endian:
 *
 *   header, 32 bytes: "WOCLIM1\0", u32 version 1, u32 tiles, u32 tile size
 *                     (millionths of a degree, 10000), u32 unit (millionths
 *                     of a degree a step, 2), u32 0, u32 0
 *   index, a tile 16 bytes, sorted by row then column: i32 row
 *                     (floor(lat * 1e6 / tile)), i32 column (the same of
 *                     lon), u32 offset of its body from the file's start,
 *                     u32 its length
 *   a tile's body:    u16 roads; a road: u8 limit (mph), u8 flags (1 one-way:
 *                     only in the order of its points; 2 fallback: no limit
 *                     posted in the map, the law's for its kind of road),
 *                     u16 points (2 or more), then each point as i16 north
 *                     and i16 east steps from the tile's south-west corner
 *
 * A road is in every tile one of its points is in, with the point before and
 * after it, so a lookup reads the tile the car is in and its neighbours.
 * Segments are cut so no point is further than an i16 of steps from its
 * tile's corner.
 *
 * find(): the nearest road within kMaxDistM whose way agrees with the
 * heading (one-way roads one way, the others either way) within
 * kMaxAngleDeg; a heading below 0 is unknown and takes any road.
 *
 * LimitTrack turns the fixes the app sends (about one a second) into the
 * limit on the sign: the heading from the way the car moved (kept while it
 * stands), a new limit once two fixes in a row agree on it, the shown limit
 * held through kHoldMs of fixes on no road, and none once no fix came for
 * kStaleMs. */
#ifndef WOC_LIMIT_MAP_H
#define WOC_LIMIT_MAP_H

#include <stdint.h>

#include <string>
#include <utility>
#include <vector>

namespace woc {

struct LimitHit {
    int mph = 0;            /* 0: no road */
    bool fallback = false;  /* the law's limit for its kind of road, none posted in the map */
    double dist_m = 0;
};

/* A road for encode_limits() (tests; the real file comes from the builder). */
struct LimitWay {
    int mph = 0;
    bool oneway = false;
    bool fallback = false;
    std::vector<std::pair<double, double>> pts;   /* lat, lon */
};
std::string encode_limits(const std::vector<LimitWay> &ways);

class LimitMap {
public:
    static const int kTileE6 = 10000, kUnitE6 = 2;
    static constexpr double kMaxDistM = 25.0, kMaxAngleDeg = 40.0;

    LimitMap() {}
    ~LimitMap();
    LimitMap(const LimitMap &) = delete;
    LimitMap &operator=(const LimitMap &) = delete;

    /* Maps the file read-only, every tile checked first; another one
     * loaded before goes. */
    bool load(const std::string &path, std::string *err);
    bool loaded() const { return data_ != nullptr; }
    size_t tiles() const { return tiles_; }
    LimitHit find(double lat, double lon, double heading_deg) const;

private:
    void unload();

    const char *data_ = nullptr;
    size_t size_ = 0;
    size_t tiles_ = 0;
};

class LimitTrack {
public:
    static const int64_t kHoldMs = 4000, kStaleMs = 3000;
    static constexpr double kMoveM = 8.0;

    explicit LimitTrack(const LimitMap *map) : map_(map) {}
    void fix(double lat, double lon, double kmh, int64_t now_ms);
    /* The limit on the sign now; 0: none. */
    int limit(int64_t now_ms) const;
    bool fallback() const { return fallback_; }
    /* Degrees from north, clockwise; below 0 while not known. */
    double heading() const { return heading_; }
    /* For the app: no_data (no map file), no_gps (no fresh fix), off_road,
     * road. */
    const char *state(int64_t now_ms) const;

private:
    const LimitMap *map_;
    double heading_ = -1;
    double anchor_lat_ = 0, anchor_lon_ = 0;
    bool anchored_ = false;
    int candidate_ = 0, count_ = 0, shown_ = 0;
    bool fallback_ = false, cand_fallback_ = false;
    int64_t last_fix_ms_ = -1, last_hit_ms_ = -1;
};

}  // namespace woc

#endif
