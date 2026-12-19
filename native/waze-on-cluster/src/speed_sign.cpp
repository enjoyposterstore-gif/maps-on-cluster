// SPDX-License-Identifier: GPL-3.0-or-later
#include "speed_sign.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>

#include "speed_sign_data.h"

namespace woc {

namespace {

const uint8_t kMiddle = 128;   /* darker is dark, the rest light: the sign's two tones are far from it */

struct Box {
    int x0, y0, x1, y1;   /* x1, y1 past the end */
    int w() const { return x1 - x0; }
    int h() const { return y1 - y0; }
};

/* An area of one tone in one piece. */
struct Blob {
    Box box;
    unsigned px;
    bool dark;
};

/* The areas of each tone in the part p of the picture, whose height is that
 * of a sign's letters or digits: rows as runs of one tone, each joined to
 * those of its tone it touches in the row above. */
std::vector<Blob> blobs(const uint8_t *luma, unsigned stride, const Box &p, int min_h, int max_h)
{
    struct Run { int x0, x1; unsigned id; };
    std::vector<unsigned> up;   /* an id's parent */
    std::vector<Blob> all;
    std::vector<Run> above, row;
    const auto root = [&up](unsigned i) {
        while (up[i] != i) i = up[i] = up[up[i]];
        return i;
    };
    const auto dark_at = [](const std::vector<Run> &runs, size_t i, bool first_dark) { return (i % 2 == 0) == first_dark && i < runs.size(); };
    bool above_dark = false;
    for (int y = p.y0; y < p.y1; y++) {
        const uint8_t *l = luma + (size_t)y * stride;
        row.clear();
        const bool first_dark = l[p.x0] < kMiddle;
        bool dark = first_dark;
        int from = p.x0;
        for (int x = p.x0 + 1; x <= p.x1; x++)
            if (x == p.x1 || (l[x] < kMiddle) != dark) {
                row.push_back({from, x, 0});
                from = x;
                dark = !dark;
            }
        size_t a = 0;
        for (size_t i = 0; i < row.size(); i++) {
            Run &r = row[i];
            const bool d = dark_at(row, i, first_dark);
            unsigned id = ~0u;
            while (a < above.size() && above[a].x1 < r.x0) a++;   /* touching at a corner counts */
            for (size_t k = a; k < above.size() && above[k].x0 <= r.x1; k++) {
                if (dark_at(above, k, above_dark) != d) continue;
                const unsigned o = root(above[k].id);
                if (id == ~0u) { id = o; continue; }
                if (o == id) continue;
                const unsigned keep = std::min(id, o), drop = std::max(id, o);
                Blob &to = all[keep];
                const Blob &b = all[drop];
                to.box = {std::min(to.box.x0, b.box.x0), std::min(to.box.y0, b.box.y0), std::max(to.box.x1, b.box.x1), std::max(to.box.y1, b.box.y1)};
                to.px += b.px;
                up[drop] = keep;
                id = keep;
            }
            if (id == ~0u) {
                id = (unsigned)all.size();
                up.push_back(id);
                all.push_back({{r.x0, y, r.x1, y + 1}, 0, d});
            }
            Blob &b = all[id];
            b.box.x0 = std::min(b.box.x0, r.x0);
            b.box.x1 = std::max(b.box.x1, r.x1);
            b.box.y1 = y + 1;
            b.px += (unsigned)(r.x1 - r.x0);
            r.id = id;
        }
        above.swap(row);
        above_dark = first_dark;
    }
    std::vector<Blob> out;
    for (size_t i = 0; i < all.size(); i++)
        if (up[i] == i && all[i].box.h() >= min_h && all[i].box.h() <= max_h)
            out.push_back(all[i]);
    return out;
}

/* How alike the picture in b and a shape are, 1 for the same: the
 * correlation of the shape with b averaged down to the shape's size, ink as
 * high values. */
float alike(const uint8_t *luma, unsigned stride, const Box &b, bool dark, const uint8_t *shape, unsigned w, unsigned h, std::vector<float> *cells)
{
    if (cells->empty()) {
        cells->resize((size_t)w * h);
        const float sx = (float)b.w() / w, sy = (float)b.h() / h;
        for (unsigned j = 0; j < h; j++)
            for (unsigned i = 0; i < w; i++) {
                const float fx0 = b.x0 + i * sx, fx1 = fx0 + sx, fy0 = b.y0 + j * sy, fy1 = fy0 + sy;
                float sum = 0, area = 0;
                for (int y = (int)fy0; y < fy1 && y < b.y1; y++)
                    for (int x = (int)fx0; x < fx1 && x < b.x1; x++) {
                        const float a = (std::min(fx1, x + 1.0f) - std::max(fx0, (float)x)) * (std::min(fy1, y + 1.0f) - std::max(fy0, (float)y));
                        if (a <= 0) continue;
                        sum += a * luma[(size_t)y * stride + x];
                        area += a;
                    }
                const float v = area > 0 ? sum / area : 0;
                (*cells)[j * w + i] = dark ? 255 - v : v;
            }
    }
    const size_t n = (size_t)w * h;
    float ma = 0, mb = 0;
    for (size_t i = 0; i < n; i++) { ma += (*cells)[i]; mb += shape[i]; }
    ma /= n;
    mb /= n;
    float ab = 0, aa = 0, bb = 0;
    for (size_t i = 0; i < n; i++) {
        const float p = (*cells)[i] - ma, q = shape[i] - mb;
        ab += p * q;
        aa += p * p;
        bb += q * q;
    }
    return aa > 0 && bb > 0 ? ab / std::sqrt(aa * bb) : 0;
}

/* A digit counts when it is this alike and this far ahead of the next one: a
 * font further from ours is less alike, and then has to be further ahead. */
const float kAlike = 0.85f, kAhead = 0.03f, kLessAlike = 0.70f, kFarAhead = 0.12f, kWordAlike = 0.62f;

/* The digit in b, or -1 when no one is clearly it. */
int digit(const uint8_t *luma, unsigned stride, const Blob &b)
{
    const int aspect = b.box.w() * 100 / b.box.h();
    float best = 0, next = 0;
    int is = -1;
    std::vector<float> cells;
    for (int d = 0; d < 10; d++) {
        float top = 0;
        for (unsigned f = 0; f < kSignFonts; f++) {
            /* stretched to one size, a bar looks like a 1: the width counts too */
            if (aspect * 10 < kDigitAspect[f][d] * 7 || aspect * 10 > kDigitAspect[f][d] * 14) continue;
            top = std::max(top, alike(luma, stride, b.box, b.dark, kDigitShapes[f][d], kDigitW, kDigitH, &cells));
        }
        if (top > best) { next = best; best = top; is = d; }
        else next = std::max(next, top);
    }
    return (best >= kAlike && best - next >= kAhead) || (best >= kLessAlike && best - next >= kFarAhead) ? is : -1;
}

bool word(const uint8_t *luma, unsigned stride, const Box &b, bool dark, int which)
{
    std::vector<float> cells;
    float own = 0, other = 0;
    for (unsigned f = 0; f < kSignFonts; f++) {
        own = std::max(own, alike(luma, stride, b, dark, kWordShapes[f][which], kWordW, kWordH, &cells));
        other = std::max(other, alike(luma, stride, b, dark, kWordShapes[f][!which], kWordW, kWordH, &cells));
    }
    return own >= kWordAlike && own > other;
}

/* The line of letters right above y, of the tone, about num's middle: its
 * box, false with none. Letters are a fifth to two thirds of the number's
 * height; the line starts from the lowest one over the number's middle and
 * takes in those beside it, one after another. */
bool line_above(const std::vector<Blob> &all, const Box &num, bool dark, int y, Box *out)
{
    const int h = num.h(), mid2 = num.x0 + num.x1;
    std::vector<const Box *> near;
    const Box *low = nullptr;
    for (const Blob &b : all) {
        const Box &k = b.box;
        if (b.dark != dark || k.y1 > y + 1 || k.y1 <= y - h || k.h() * 5 < h || k.h() * 3 > h * 2 || k.x0 * 2 <= mid2 - h * 3 || k.x1 * 2 >= mid2 + h * 3)
            continue;
        near.push_back(&k);
        if (std::abs(k.x0 + k.x1 - mid2) <= h && (!low || k.y1 > low->y1)) low = &k;
    }
    if (!low) return false;
    const int slack = std::max(1, low->h() / 5), space = std::max(2, low->h() * 3 / 5);
    Box l = *low;
    int letters = 1;
    for (bool more = true; more;) {
        more = false;
        for (const Box *&k : near) {
            if (!k || k == low || std::abs(k->y0 - low->y0) > slack || std::abs(k->y1 - low->y1) > slack || k->x0 > l.x1 + space || k->x1 < l.x0 - space)
                continue;
            l = {std::min(l.x0, k->x0), std::min(l.y0, k->y0), std::max(l.x1, k->x1), std::max(l.y1, k->y1)};
            letters++;
            k = nullptr;
            more = true;
        }
    }
    /* five letters a word; small ones may touch. About the number's middle. */
    if (letters > 5 || l.w() < 2 * l.h() || l.w() > 7 * l.h() || std::abs(l.x0 + l.x1 - mid2) > l.w() / 2) return false;
    *out = l;
    return true;
}

}  // namespace

bool find_speed_sign(const uint8_t *luma, unsigned w, unsigned h, unsigned x0, unsigned y0, unsigned x1, unsigned y1, SpeedSign *out)
{
    const Box part = {(int)x0, (int)y0, (int)std::min(x1, w), (int)std::min(y1, h)};
    if (part.w() < 24 || part.h() < 32) return false;
    const int kMinDigit = 12, kMaxDigit = 80;
    const std::vector<Blob> all = blobs(luma, w, part, kMinDigit / 4, kMaxDigit);
    std::vector<const Blob *> tall;
    for (const Blob &b : all) {
        const Box &k = b.box;
        /* a digit's shape, and not a filled box */
        if (k.h() >= kMinDigit && k.w() * 8 >= k.h() && k.w() <= k.h() && b.px * 5 >= (unsigned)(k.w() * k.h())) tall.push_back(&b);
    }
    for (const Blob *a : tall) {
        /* the digits beside it: one to its right makes a two-digit number */
        const Blob *right = nullptr;
        bool lone = true;
        for (const Blob *b : tall) {
            const int ah = a->box.h(), slack = std::max(1, ah / 12);
            if (b == a || b->dark != a->dark || std::abs(b->box.y0 - a->box.y0) > slack || std::abs(b->box.y1 - a->box.y1) > slack) continue;
            const int gap = b->box.x0 - a->box.x1, before = a->box.x0 - b->box.x1;
            if (gap >= 0 && gap * 5 <= ah * 2) { right = b; lone = false; }
            if (before >= 0 && before * 5 <= ah * 2) lone = false;
        }
        if (!right && !lone) continue;
        const Box num = right ? Box{a->box.x0, std::min(a->box.y0, right->box.y0), right->box.x1, std::max(a->box.y1, right->box.y1)} : a->box;
        /* the words first: a map has many numbers */
        Box limit, speed;
        if (!line_above(all, num, a->dark, num.y0, &limit) || !line_above(all, num, a->dark, limit.y0, &speed)) continue;
        const int first = digit(luma, w, *a), second = right ? digit(luma, w, *right) : 0;
        if (first < 0 || second < 0) continue;
        const int n = right ? first * 10 + second : first;
        if (n < 5 || n > 85 || n % 5 || (right && first == 0)) continue;
        if (!word(luma, w, limit, a->dark, 1) || !word(luma, w, speed, a->dark, 0)) continue;
        if (out) {
            const int l = std::min(num.x0, std::min(limit.x0, speed.x0)), r = std::max(num.x1, std::max(limit.x1, speed.x1));
            out->limit = n;
            out->x = (unsigned)l;
            out->y = (unsigned)speed.y0;
            out->w = (unsigned)(r - l);
            out->h = (unsigned)(num.y1 - speed.y0);
        }
        return true;
    }
    return false;
}

const int64_t SpeedReader::kHoldMs;

void SpeedReader::picture(const uint8_t *luma, unsigned w, unsigned h, int64_t now_ms)
{
    SpeedSign s;
    bool found = false;
    if (last_.limit) {
        const unsigned m = last_.h / 2;
        found = find_speed_sign(luma, w, h, last_.x - std::min(last_.x, m), last_.y - std::min(last_.y, m), last_.x + last_.w + m, last_.y + last_.h + m, &s);
    }
    if (!found && !find_speed_sign(luma, w, h, 0, 0, w, h, &s)) {
        candidate_ = 0;
        return;
    }
    last_ = s;
    if (limit(now_ms) == s.limit || candidate_ == s.limit) {
        limit_ = s.limit;
        seen_ms_ = now_ms;
    }
    candidate_ = s.limit;
}

int SpeedReader::limit(int64_t now_ms) const
{
    return limit_ && now_ms - seen_ms_ < kHoldMs ? limit_ : 0;
}

namespace {

/* Coverage of a rounded rectangle inset by in from the sign's edge, at the
 * middle of pixel (x, y). */
float plate(int x, int y, float in, float r)
{
    const float hw = kSpeedSignW / 2.0f - in, hh = kSpeedSignH / 2.0f - in;
    const float dx = std::fabs(x + 0.5f - kSpeedSignW / 2.0f) - (hw - r), dy = std::fabs(y + 0.5f - kSpeedSignH / 2.0f) - (hh - r);
    const float ax = std::max(dx, 0.0f), ay = std::max(dy, 0.0f);
    const float d = r - std::sqrt(ax * ax + ay * ay) - std::min(std::max(dx, dy), 0.0f);
    return std::min(1.0f, std::max(0.0f, d + 0.5f));
}

const uint8_t kInk = 16;

void glyph(std::vector<uint8_t> *rgba, const SignGlyph &g, int x, int y)
{
    for (int j = 0; j < g.h; j++)
        for (int i = 0; i < g.w; i++) {
            const unsigned a = kSignBits[g.off + j * g.w + i];
            uint8_t *p = &(*rgba)[((size_t)(y + j) * kSpeedSignW + x + i) * 4];
            for (int c = 0; c < 3; c++) p[c] = (uint8_t)((kInk * a + p[c] * (255 - a)) / 255);
        }
}

}  // namespace

void render_speed_sign(int limit, std::vector<uint8_t> *rgba)
{
    rgba->assign((size_t)kSpeedSignW * kSpeedSignH * 4, 0);
    for (int y = 0; y < (int)kSpeedSignH; y++)
        for (int x = 0; x < (int)kSpeedSignW; x++) {
            const float line = plate(x, y, 2.5f, 6) - plate(x, y, 4.5f, 4.5f);
            uint8_t *p = &(*rgba)[((size_t)y * kSpeedSignW + x) * 4];
            p[0] = p[1] = p[2] = (uint8_t)std::lround(255 - (255 - kInk) * std::max(0.0f, line));
            p[3] = (uint8_t)std::lround(255 * plate(x, y, 0, 8));
        }
    const SignGlyph &speed = kSignGlyphs[10], &word = kSignGlyphs[11];
    glyph(rgba, speed, ((int)kSpeedSignW - speed.w) / 2, 9);
    glyph(rgba, word, ((int)kSpeedSignW - word.w) / 2, 22);
    const int tens = limit / 10 % 10, ones = limit % 10, gap = 2;
    const SignGlyph &b = kSignGlyphs[ones];
    int x = ((int)kSpeedSignW - (tens ? kSignGlyphs[tens].w + gap + b.w : b.w)) / 2;
    if (tens) {
        glyph(rgba, kSignGlyphs[tens], x, 38);
        x += kSignGlyphs[tens].w + gap;
    }
    glyph(rgba, b, x, 38);
}

}  // namespace woc
