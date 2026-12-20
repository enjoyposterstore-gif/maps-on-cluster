// SPDX-License-Identifier: GPL-3.0-or-later
#include "limit_map.h"

#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <cmath>
#include <cstring>
#include <map>

namespace woc {

const int LimitMap::kTileE6;
const int LimitMap::kUnitE6;
constexpr double LimitMap::kMaxDistM;
constexpr double LimitMap::kMaxAngleDeg;
const int64_t LimitTrack::kHoldMs;
const int64_t LimitTrack::kStaleMs;
constexpr double LimitTrack::kMoveM;

namespace {

const char kMagic[8] = {'W', 'O', 'C', 'L', 'I', 'M', '1', '\0'};
const size_t kHeader = 32, kEntry = 16;
const uint32_t kVersion = 1;
/* Points closer together than this (degrees, each way), so a point stays
 * within an i16 of steps from the corner of its neighbour's tile. */
const double kMaxSegDeg = 0.005;
/* Metres a degree of latitude, and of longitude at the equator. */
const double kMLat = 110574.0, kMLon = 111320.0;
/* Metres of distance an angle's degree weighs when roads are compared. */
const double kAngleM = 0.25;

uint32_t rd32(const unsigned char *p) { return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24; }
uint16_t rd16(const unsigned char *p) { return (uint16_t)(p[0] | p[1] << 8); }
void put32(std::string *s, uint32_t v) { for (int i = 0; i < 4; i++) s->push_back((char)(v >> (8 * i))); }
void put16(std::string *s, uint16_t v) { s->push_back((char)v); s->push_back((char)(v >> 8)); }

int64_t cell(double deg) { return (int64_t)std::floor(deg * 1e6 / LimitMap::kTileE6); }

double norm360(double a)
{
    a = std::fmod(a, 360.0);
    return a < 0 ? a + 360.0 : a;
}

/* 0-180 degrees between two headings */
double angle_between(double a, double b)
{
    const double d = std::fabs(norm360(a) - norm360(b));
    return d > 180.0 ? 360.0 - d : d;
}

/* The tile's body for each tile a road's points are in: the road's runs of
 * points in it, each with the point before and after. */
struct Piece {
    int mph, flags;
    std::vector<std::pair<double, double>> pts;
};

}  // namespace

std::string encode_limits(const std::vector<LimitWay> &ways)
{
    std::map<std::pair<int64_t, int64_t>, std::vector<Piece>> tiles;
    for (const LimitWay &w : ways) {
        if (w.pts.size() < 2 || w.mph <= 0 || w.mph > 255)
            continue;
        std::vector<std::pair<double, double>> pts;
        for (size_t i = 0; i < w.pts.size(); i++) {
            if (i) {
                const double dlat = w.pts[i].first - w.pts[i - 1].first, dlon = w.pts[i].second - w.pts[i - 1].second;
                const int n = (int)std::ceil(std::max(std::fabs(dlat), std::fabs(dlon)) / kMaxSegDeg);
                for (int k = 1; k < n; k++)
                    pts.push_back({w.pts[i - 1].first + dlat * k / n, w.pts[i - 1].second + dlon * k / n});
            }
            pts.push_back(w.pts[i]);
        }
        const int flags = (w.oneway ? 1 : 0) | (w.fallback ? 2 : 0);
        size_t i = 0;
        while (i < pts.size()) {
            const std::pair<int64_t, int64_t> t(cell(pts[i].first), cell(pts[i].second));
            size_t j = i;
            while (j + 1 < pts.size() && cell(pts[j + 1].first) == t.first && cell(pts[j + 1].second) == t.second)
                j++;
            Piece p{w.mph, flags, {}};
            for (size_t k = i ? i - 1 : 0; k <= std::min(j + 1, pts.size() - 1); k++)
                p.pts.push_back(pts[k]);
            if (p.pts.size() >= 2)
                tiles[t].push_back(p);
            i = j + 1;
        }
    }
    std::string head(kMagic, sizeof kMagic), index, bodies;
    put32(&head, kVersion);
    put32(&head, (uint32_t)tiles.size());
    put32(&head, LimitMap::kTileE6);
    put32(&head, LimitMap::kUnitE6);
    put32(&head, 0);
    put32(&head, 0);
    const size_t base = kHeader + tiles.size() * kEntry;
    for (const auto &t : tiles) {
        std::string body;
        put16(&body, (uint16_t)t.second.size());
        const double lat0 = (double)t.first.first * LimitMap::kTileE6, lon0 = (double)t.first.second * LimitMap::kTileE6;
        for (const Piece &p : t.second) {
            body.push_back((char)p.mph);
            body.push_back((char)p.flags);
            put16(&body, (uint16_t)p.pts.size());
            for (const auto &q : p.pts) {
                const long n = std::lround((q.first * 1e6 - lat0) / LimitMap::kUnitE6);
                const long e = std::lround((q.second * 1e6 - lon0) / LimitMap::kUnitE6);
                put16(&body, (uint16_t)(int16_t)std::max(-32768L, std::min(32767L, n)));
                put16(&body, (uint16_t)(int16_t)std::max(-32768L, std::min(32767L, e)));
            }
        }
        put32(&index, (uint32_t)(int32_t)t.first.first);
        put32(&index, (uint32_t)(int32_t)t.first.second);
        put32(&index, (uint32_t)(base + bodies.size()));
        put32(&index, (uint32_t)body.size());
        bodies += body;
    }
    return head + index + bodies;
}

LimitMap::~LimitMap()
{
    unload();
}

void LimitMap::unload()
{
    if (data_)
        munmap((void *)data_, size_);
    data_ = nullptr;
    size_ = 0;
    tiles_ = 0;
}

bool LimitMap::load(const std::string &path, std::string *err)
{
    unload();
    const int fd = open(path.c_str(), O_RDONLY | O_CLOEXEC);
    if (fd < 0) {
        *err = path + ": " + std::strerror(errno);
        return false;
    }
    struct stat st;
    void *m = MAP_FAILED;
    if (fstat(fd, &st) == 0 && st.st_size >= (off_t)kHeader)
        m = mmap(nullptr, (size_t)st.st_size, PROT_READ, MAP_SHARED, fd, 0);
    close(fd);
    if (m == MAP_FAILED) {
        *err = path + ": not readable as a limits file";
        return false;
    }
    const unsigned char *d = (const unsigned char *)m;
    const size_t size = (size_t)st.st_size;
    const size_t tiles = rd32(d + 12);
    bool good = !std::memcmp(d, kMagic, sizeof kMagic) && rd32(d + 8) == kVersion && rd32(d + 16) == (uint32_t)kTileE6 &&
                rd32(d + 20) == (uint32_t)kUnitE6 && tiles <= (size - kHeader) / kEntry;
    /* every tile's body within the file and its roads within the body, so
     * find() reads nothing outside it */
    int64_t last_row = INT64_MIN, last_col = INT64_MIN;
    for (size_t i = 0; good && i < tiles; i++) {
        const unsigned char *e = d + kHeader + i * kEntry;
        const int64_t row = (int32_t)rd32(e), col = (int32_t)rd32(e + 4);
        const size_t off = rd32(e + 8), len = rd32(e + 12);
        good = (row > last_row || (row == last_row && col > last_col)) && off >= kHeader + tiles * kEntry && len >= 2 &&
               off <= size && len <= size - off;
        last_row = row;
        last_col = col;
        size_t at = 2;
        for (size_t r = 0, roads = good ? rd16(d + off) : 0; good && r < roads; r++) {
            good = at + 4 <= len;
            const size_t pts = good ? rd16(d + off + at + 2) : 0;
            good = good && pts >= 2 && at + 4 + pts * 4 <= len;
            at += 4 + pts * 4;
        }
    }
    if (!good) {
        munmap(m, size);
        *err = path + ": not a limits file of this version, or cut short";
        return false;
    }
    data_ = (const char *)m;
    size_ = size;
    tiles_ = tiles;
    return true;
}

LimitHit LimitMap::find(double lat, double lon, double heading_deg) const
{
    LimitHit best;
    if (!data_)
        return best;
    const unsigned char *d = (const unsigned char *)data_;
    const double kx = kMLon * std::cos(lat * M_PI / 180.0);
    const int64_t row0 = cell(lat), col0 = cell(lon);
    double best_score = 1e18;
    for (int64_t row = row0 - 1; row <= row0 + 1; row++) {
        for (int64_t col = col0 - 1; col <= col0 + 1; col++) {
            /* the tile, by binary search in the sorted index */
            size_t lo = 0, hi = tiles_;
            while (lo < hi) {
                const size_t mid = (lo + hi) / 2;
                const unsigned char *e = d + kHeader + mid * kEntry;
                const int64_t r = (int32_t)rd32(e), c = (int32_t)rd32(e + 4);
                if (r < row || (r == row && c < col)) lo = mid + 1;
                else hi = mid;
            }
            if (lo >= tiles_)
                continue;
            const unsigned char *e = d + kHeader + lo * kEntry;
            if ((int32_t)rd32(e) != row || (int32_t)rd32(e + 4) != col)
                continue;
            const unsigned char *b = d + rd32(e + 8);
            /* the tile's corner in metres from the car */
            const double lat0 = (double)row * kTileE6 / 1e6, lon0 = (double)col * kTileE6 / 1e6;
            const double oy = (lat0 - lat) * kMLat, ox = (lon0 - lon) * kx;
            const double sy = kUnitE6 / 1e6 * kMLat, sx = kUnitE6 / 1e6 * kx;
            size_t at = 2;
            for (size_t n = 0, roads = rd16(b); n < roads; n++) {
                const int mph = b[at], flags = b[at + 1];
                const size_t pts = rd16(b + at + 2);
                const unsigned char *p = b + at + 4;
                at += 4 + pts * 4;
                double px = ox + (int16_t)rd16(p + 2) * sx, py = oy + (int16_t)rd16(p) * sy;
                for (size_t k = 1; k < pts; k++) {
                    const double qx = ox + (int16_t)rd16(p + k * 4 + 2) * sx, qy = oy + (int16_t)rd16(p + k * 4) * sy;
                    const double dx = qx - px, dy = qy - py, len2 = dx * dx + dy * dy;
                    double t = len2 > 0 ? -(px * dx + py * dy) / len2 : 0;
                    t = t < 0 ? 0 : t > 1 ? 1 : t;
                    const double cx = px + t * dx, cy = py + t * dy, dist = std::sqrt(cx * cx + cy * cy);
                    double angle = 0;
                    bool fits = dist <= kMaxDistM;
                    if (fits && heading_deg >= 0) {
                        if (len2 <= 0) {
                            fits = false;
                        } else {
                            angle = angle_between(heading_deg, std::atan2(dx, dy) * 180.0 / M_PI);
                            if (!(flags & 1))
                                angle = std::min(angle, 180.0 - angle);
                            fits = angle <= kMaxAngleDeg;
                        }
                    }
                    const double score = dist + angle * kAngleM;
                    if (fits && score < best_score) {
                        best_score = score;
                        best.mph = mph;
                        best.fallback = (flags & 2) != 0;
                        best.dist_m = dist;
                    }
                    px = qx;
                    py = qy;
                }
            }
        }
    }
    return best;
}

void LimitTrack::fix(double lat, double lon, double kmh, int64_t now_ms)
{
    last_fix_ms_ = now_ms;
    if (!anchored_) {
        anchored_ = true;
        anchor_lat_ = lat;
        anchor_lon_ = lon;
    } else if (kmh < 0 || kmh >= 3.0) {
        /* moving: the heading from the last place it was taken from;
         * standing, GPS jitter leaves it as it was */
        const double dy = (lat - anchor_lat_) * kMLat, dx = (lon - anchor_lon_) * kMLon * std::cos(lat * M_PI / 180.0);
        if (dx * dx + dy * dy >= kMoveM * kMoveM) {
            heading_ = norm360(std::atan2(dx, dy) * 180.0 / M_PI);
            anchor_lat_ = lat;
            anchor_lon_ = lon;
        }
    }
    if (!map_ || !map_->loaded())
        return;
    const LimitHit h = map_->find(lat, lon, heading_);
    if (h.mph) {
        last_hit_ms_ = now_ms;
        if (h.mph == candidate_ && h.fallback == cand_fallback_) {
            count_++;
        } else {
            candidate_ = h.mph;
            cand_fallback_ = h.fallback;
            count_ = 1;
        }
        if (count_ >= 2) {
            shown_ = candidate_;
            fallback_ = cand_fallback_;
        }
    } else {
        candidate_ = count_ = 0;
        if (last_hit_ms_ < 0 || now_ms - last_hit_ms_ > kHoldMs)
            shown_ = 0;
    }
}

int LimitTrack::limit(int64_t now_ms) const
{
    if (last_fix_ms_ < 0 || now_ms - last_fix_ms_ > kStaleMs)
        return 0;
    return shown_;
}

const char *LimitTrack::state(int64_t now_ms) const
{
    if (!map_ || !map_->loaded())
        return "no_data";
    if (last_fix_ms_ < 0 || now_ms - last_fix_ms_ > kStaleMs)
        return "no_gps";
    return limit(now_ms) ? "road" : "off_road";
}

}  // namespace woc
