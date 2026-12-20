#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Test of build_limits.py on a small OpenStreetMap file: which roads go into
the limits file and with which limit, in which direction, and the file read
back. It also writes the sample native/waze-on-cluster/test/data/
limits_sample.bin, which the service's C++ test reads (the same format on
both sides).

    PYTHONPATH=<pyosmium> python3 tools/limits/test_build_limits.py
"""
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_limits as bl  # noqa: E402

FAILS = []


def ok(name, cond):
    print('%-4s %s' % ('ok' if cond else 'FAIL', name))
    if not cond:
        FAILS.append(name)


# a grid of streets near 34.05, -118.25; node ids by place
NODES = {
    1: (34.0500, -118.2500), 2: (34.0540, -118.2500),   # north-south, 35 mph
    3: (34.0520, -118.2530), 4: (34.0520, -118.2470),   # east-west, 50 (km/h -> 30 mph)
    5: (34.0500, -118.2450), 6: (34.0540, -118.2450),   # one-way north, 40 mph
    7: (34.0500, -118.2440), 8: (34.0540, -118.2440),   # oneway=-1: one-way south, 45 mph
    9: (34.0500, -118.2420), 10: (34.0540, -118.2420),  # forward 55 / backward 35
    11: (34.0500, -118.2400), 12: (34.0540, -118.2400),  # residential, no limit: the fallback 25
    13: (34.0500, -118.2380), 14: (34.0540, -118.2380),  # tertiary, no limit: left out
    15: (34.0500, -118.2360), 16: (34.0540, -118.2360),  # footway with a limit: left out
    17: (34.0500, -118.2340), 18: (34.0540, -118.2340),  # motorway 65 mph: one-way by default
    19: (34.0500, -118.2320), 20: (34.0540, -118.2320),  # "none" / "signals": left out
    21: (34.0500, -118.2300), 22: (34.0540, -118.2300),  # roundabout, 25 mph: one-way
}
WAYS = [
    (101, [1, 2], {'highway': 'residential', 'maxspeed': '35 mph'}),
    (102, [3, 4], {'highway': 'primary', 'maxspeed': '50'}),
    (103, [5, 6], {'highway': 'secondary', 'maxspeed': '40 mph', 'oneway': 'yes'}),
    (104, [7, 8], {'highway': 'secondary', 'maxspeed': '45 mph', 'oneway': '-1'}),
    (105, [9, 10], {'highway': 'primary', 'maxspeed:forward': '55 mph', 'maxspeed:backward': '35 mph'}),
    (106, [11, 12], {'highway': 'residential'}),
    (107, [13, 14], {'highway': 'tertiary'}),
    (108, [15, 16], {'highway': 'footway', 'maxspeed': '10 mph'}),
    (109, [17, 18], {'highway': 'motorway', 'maxspeed': '65 mph'}),
    (110, [19, 20], {'highway': 'primary', 'maxspeed': 'signals'}),
    (111, [21, 22], {'highway': 'tertiary', 'junction': 'roundabout', 'maxspeed': '25 mph'}),
]


def osm_xml():
    out = ['<?xml version="1.0" encoding="UTF-8"?>', '<osm version="0.6" generator="test">']
    for i, (lat, lon) in sorted(NODES.items()):
        out.append('<node id="%d" version="1" lat="%.7f" lon="%.7f"/>' % (i, lat, lon))
    for wid, nds, tags in WAYS:
        out.append('<way id="%d" version="1">' % wid)
        out += ['<nd ref="%d"/>' % n for n in nds]
        out += ['<tag k="%s" v="%s"/>' % kv for kv in tags.items()]
        out.append('</way>')
    out.append('</osm>')
    return '\n'.join(out)


def main():
    # the limit values
    ok('35 mph', bl.parse_speed('35 mph') == 35)
    ok('35mph', bl.parse_speed('35mph') == 35)
    ok('a bare number is km/h, to the nearest 5 mph', bl.parse_speed('50') == 30 and bl.parse_speed('100') == 60)
    ok('km/h said', bl.parse_speed('80 km/h') == 50)
    ok('none, signals, walk, two values: nothing', all(bl.parse_speed(v) is None for v in ('none', 'signals', 'walk', '25 mph;35 mph', '', 'US:urban')))

    with tempfile.TemporaryDirectory() as d:
        src = os.path.join(d, 'sample.osm')
        with open(src, 'w') as f:
            f.write(osm_xml())
        out = os.path.join(d, 'sample.bin')
        stats = bl.build(src, out, index='flex_mem')
        with open(out, 'rb') as f:
            data = f.read()
    roads = bl.decode(data)
    by = {}
    for r in roads:
        by.setdefault(round(r['pts'][0][1], 4), []).append(r)

    def one(lon):
        # a road over a tile's edge is stored as a piece in each tile: one
        # entry for each different road
        seen, out = set(), []
        for r in by.get(round(lon, 4), []):
            k = (r['mph'], r['oneway'], r['fallback'], r['pts'][0][0] < r['pts'][-1][0])
            if k not in seen:
                seen.add(k)
                out.append(r)
        return out

    ok('the file starts with its magic', data[:8] == b'WOCLIM1\0')
    ok('35 mph street: one two-way road', [(r['mph'], r['oneway'], r['fallback']) for r in one(-118.25)] == [(35, False, False)])
    ok('50 km/h avenue: 30 mph', [r['mph'] for r in one(-118.253)] == [30])
    n = one(-118.245)
    ok('one-way north: kept as one-way, northward', [(r['mph'], r['oneway']) for r in n] == [(40, True)] and n[0]['pts'][0][0] < n[0]['pts'][-1][0])
    s = one(-118.244)
    ok('oneway=-1: one-way south', [(r['mph'], r['oneway']) for r in s] == [(45, True)] and s[0]['pts'][0][0] > s[0]['pts'][-1][0])
    fb = sorted((r['mph'], r['pts'][0][0] < r['pts'][-1][0]) for r in one(-118.242))
    ok('forward 55, backward 35: two one-way roads', fb == [(35, False), (55, True)])
    ok('residential without a limit: the fallback 25', [(r['mph'], r['fallback']) for r in one(-118.24)] == [(25, True)])
    ok('tertiary without a limit: left out', not one(-118.238))
    ok('a footway: left out', not one(-118.236))
    ok('a motorway is one-way by default', [(r['mph'], r['oneway']) for r in one(-118.234)] == [(65, True)])
    ok('signals: left out', not one(-118.232))
    ok('a roundabout is one-way', [(r['mph'], r['oneway']) for r in one(-118.23)] == [(25, True)])
    ok('the counts: 9 roads, 1 with the fallback, pieces in several tiles', stats['roads'] == 9 and stats['fallback'] == 1 and stats['tiles'] >= 2)

    # the sample the C++ test reads: the same roads
    sample = os.path.join(HERE, '..', '..', 'native', 'waze-on-cluster', 'test', 'data', 'limits_sample.bin')
    with open(sample, 'wb') as f:
        f.write(data)
    print('wrote', os.path.relpath(sample), len(data), 'bytes')
    print('FAILED' if FAILS else 'all passed')
    return 1 if FAILS else 0


if __name__ == '__main__':
    sys.exit(main())
