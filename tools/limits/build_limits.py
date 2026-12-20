#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Builds the speed limits file the service reads (native/waze-on-cluster/
src/limit_map.h has the format) from an OpenStreetMap extract.

    PYTHONPATH=<pyosmium> python3 tools/limits/build_limits.py \\
        california-latest.osm.pbf limits-ca.bin [--index sparse_file_array,<file>]

What goes in:
- every road (highway=motorway ... residential, living_street, unclassified,
  service, road and the links) with a posted limit: maxspeed, or
  maxspeed:forward / maxspeed:backward. "35 mph" is mph; a bare number is
  km/h (OpenStreetMap's rule), turned into mph to the nearest 5. Values that
  are no number (none, signals, walk, a zone, two values) leave the road out.
- residential and living_street roads with no limit posted, with the
  fallback mark and 25 mph: California's limit in a residence district
  (Vehicle Code 22352) unless a sign says otherwise.
- one-way roads (oneway=yes/1/true, -1 the other way, motorways and
  roundabouts unless oneway=no) only the way they go; a road with other
  limits each way as two one-way roads.

The map data is (c) OpenStreetMap contributors, ODbL 1.0
(https://www.openstreetmap.org/copyright): the file made from it is a
Produced Work and says so (tools/limits/README.md).
"""
import argparse
import math
import re
import struct
import sys

MAGIC = b'WOCLIM1\0'
VERSION = 1
TILE_E6 = 10000
UNIT_E6 = 2
MAX_SEG_DEG = 0.005
FALLBACK_MPH = 25
ROADS = {
    'motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link',
    'tertiary', 'tertiary_link', 'unclassified', 'residential', 'living_street', 'service', 'road',
}
FALLBACK_ROADS = {'residential', 'living_street'}
ONEWAY_BY_DEFAULT = {'motorway', 'motorway_link'}


def parse_speed(v):
    """A maxspeed value in mph, or None when it is no single number."""
    if not v:
        return None
    m = re.fullmatch(r'\s*(\d+(?:\.\d+)?)\s*(mph|km/h|kmh|kph)?\s*', v, re.I)
    if not m:
        return None
    n = float(m.group(1))
    if m.group(2) and m.group(2).lower() == 'mph':
        mph = n
    else:
        mph = round(n / 1.609344 / 5.0) * 5
    mph = int(round(mph))
    return mph if 0 < mph < 256 else None


def oneway_of(tags, highway):
    """1 one-way in the order of the nodes, -1 against it, 0 both ways."""
    v = (tags.get('oneway') or '').lower()
    if v in ('yes', '1', 'true'):
        return 1
    if v == '-1':
        return -1
    if v in ('no', 'false', '0'):
        return 0
    if highway in ONEWAY_BY_DEFAULT or tags.get('junction') in ('roundabout', 'circular'):
        return 1
    return 0


def roads_of(tags, pts):
    """The roads a way makes: [(mph, oneway, fallback, points)]."""
    highway = tags.get('highway')
    if highway not in ROADS or len(pts) < 2 or tags.get('area') == 'yes':
        return []
    both = parse_speed(tags.get('maxspeed'))
    fwd = parse_speed(tags.get('maxspeed:forward')) or both
    bwd = parse_speed(tags.get('maxspeed:backward')) or both
    ow = oneway_of(tags, highway)
    posted = any(tags.get(k) for k in ('maxspeed', 'maxspeed:forward', 'maxspeed:backward'))
    if not fwd and not bwd:
        if not posted and highway in FALLBACK_ROADS:
            fwd = bwd = FALLBACK_MPH
            fallback = True
        else:
            return []
    else:
        fallback = False
    rev = list(reversed(pts))
    if ow == 1:
        return [(fwd, True, fallback, pts)] if fwd else []
    if ow == -1:
        return [(bwd, True, fallback, rev)] if bwd else []
    if fwd == bwd:
        return [(fwd, False, fallback, pts)]
    out = []
    if fwd:
        out.append((fwd, True, fallback, pts))
    if bwd:
        out.append((bwd, True, fallback, rev))
    return out


def cell(deg):
    return math.floor(deg * 1e6 / TILE_E6)


def densify(pts):
    out = [pts[0]]
    for (la0, lo0), (la1, lo1) in zip(pts, pts[1:]):
        n = math.ceil(max(abs(la1 - la0), abs(lo1 - lo0)) / MAX_SEG_DEG)
        for k in range(1, n):
            out.append((la0 + (la1 - la0) * k / n, lo0 + (lo1 - lo0) * k / n))
        out.append((la1, lo1))
    return out


class Encoder:
    """The tiles of the file: each road's runs of points in a tile, with the
    point before and after (limit_map.h)."""

    def __init__(self):
        self.tiles = {}
        self.roads = 0
        self.fallback = 0

    def add(self, mph, oneway, fallback, pts):
        pts = densify(pts)
        flags = (1 if oneway else 0) | (2 if fallback else 0)
        self.roads += 1
        self.fallback += 1 if fallback else 0
        i = 0
        while i < len(pts):
            t = (cell(pts[i][0]), cell(pts[i][1]))
            j = i
            while j + 1 < len(pts) and (cell(pts[j + 1][0]), cell(pts[j + 1][1])) == t:
                j += 1
            piece = pts[max(i - 1, 0):min(j + 1, len(pts) - 1) + 1]
            if len(piece) >= 2:
                self.tiles.setdefault(t, []).append((mph, flags, piece))
            i = j + 1

    def bytes(self):
        keys = sorted(self.tiles)
        base = 32 + 16 * len(keys)
        index, bodies = [], []
        at = base
        for k in keys:
            lat0, lon0 = k[0] * TILE_E6, k[1] * TILE_E6
            parts = [struct.pack('<H', len(self.tiles[k]))]
            for mph, flags, pts in self.tiles[k]:
                parts.append(struct.pack('<BBH', mph, flags, len(pts)))
                for la, lo in pts:
                    n = int(round((la * 1e6 - lat0) / UNIT_E6))
                    e = int(round((lo * 1e6 - lon0) / UNIT_E6))
                    parts.append(struct.pack('<hh', max(-32768, min(32767, n)), max(-32768, min(32767, e))))
            body = b''.join(parts)
            index.append(struct.pack('<iiII', k[0], k[1], at, len(body)))
            bodies.append(body)
            at += len(body)
        head = MAGIC + struct.pack('<IIIIII', VERSION, len(keys), TILE_E6, UNIT_E6, 0, 0)
        return head + b''.join(index) + b''.join(bodies)


def decode(data):
    """The roads of a file as stored, tile by tile: [{mph, oneway, fallback,
    pts}] (for tests and checks)."""
    if data[:8] != MAGIC:
        raise ValueError('not a limits file')
    version, tiles, tile, unit = struct.unpack_from('<IIII', data, 8)
    out = []
    for i in range(tiles):
        row, col, off, _ = struct.unpack_from('<iiII', data, 32 + 16 * i)
        (roads,) = struct.unpack_from('<H', data, off)
        at = off + 2
        for _ in range(roads):
            mph, flags, n = struct.unpack_from('<BBH', data, at)
            at += 4
            pts = []
            for _ in range(n):
                dn, de = struct.unpack_from('<hh', data, at)
                at += 4
                pts.append(((row * tile + dn * unit) / 1e6, (col * tile + de * unit) / 1e6))
            out.append({'mph': mph, 'oneway': bool(flags & 1), 'fallback': bool(flags & 2), 'pts': pts})
    return out


def build(src, out, index='flex_mem'):
    import osmium

    enc = Encoder()

    class Roads(osmium.SimpleHandler):
        def way(self, w):
            tags = {t.k: t.v for t in w.tags}
            if tags.get('highway') not in ROADS:
                return
            try:
                pts = [(n.lat, n.lon) for n in w.nodes]
            except osmium.InvalidLocationError:
                pts = [(n.lat, n.lon) for n in w.nodes if n.location.valid()]
            for mph, oneway, fallback, p in roads_of(tags, pts):
                enc.add(mph, oneway, fallback, p)

    Roads().apply_file(src, locations=True, idx=index)
    data = enc.bytes()
    with open(out, 'wb') as f:
        f.write(data)
    return {'roads': enc.roads, 'fallback': enc.fallback, 'tiles': len(enc.tiles), 'bytes': len(data)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('src')
    ap.add_argument('out')
    ap.add_argument('--index', default='flex_mem', help="pyosmium's node location index, e.g. sparse_file_array,<file>")
    a = ap.parse_args()
    s = build(a.src, a.out, a.index)
    print('%(roads)d roads (%(fallback)d with the fallback limit), %(tiles)d tiles, %(bytes)d bytes' % s)
    return 0


if __name__ == '__main__':
    sys.exit(main())
