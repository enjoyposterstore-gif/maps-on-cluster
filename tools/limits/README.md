# The speed limits map (`limits-ca.bin`)

The map service (`native/waze-on-cluster`) shows the speed limit of the road
the car is on without the centre screen: the app sends the car's GPS position
about once a second (`{"cmd":"position",...}`), and `src/limit_map.h` finds
the nearest road in this file whose direction agrees with the car's.

## Where it comes from

OpenStreetMap's `maxspeed` on California's roads, from Geofabrik's extract
(<https://download.geofabrik.de/north-america/us/california.html>):

- `maxspeed` in mph as posted; a bare number is km/h, rounded to the nearest
  5 mph; `none`, `signals`, `walk`, zones and two values in one tag are left
  out.
- `maxspeed:forward` / `maxspeed:backward` give each direction its own road;
  motorways and roundabouts are one-way unless tagged otherwise.
- A residential road or living street with no limit gets California's 25 mph
  for a residence district (Vehicle Code 22352), marked as such in the file.

How much of each kind of road has a posted limit in OpenStreetMap (2026-12,
by ways): motorways 92-97 %, trunk roads 72-84 %, primary 63-93 %, secondary
about 60 %, tertiary 36-40 %, residential 3-9 % (hence the 25 mph above).
Where the map has no limit, the cluster shows none.

## The file

`WOCLIM1\0`, a 32-byte header, an index of 0.01-degree tiles sorted by row and
column, and each tile's roads as runs of points in 2-microdegree steps from
the tile's corner, with the points either side of the tile so a road crossing
its edge is found from both sides. `src/limit_map.h` has the layout;
`build_limits.py` and the C++ reader are tested against the same sample
(`native/waze-on-cluster/test/data/limits_sample.bin`).

The 2026-12-20 build: 983,751 roads (649,127 with the 25 mph fallback),
109,515 tiles, 46 MB. A lookup takes about 10 microseconds on the server.

## Making it

```sh
python3 -m pip install --target pylib osmium      # pyosmium 4.4
curl -LO https://download.geofabrik.de/north-america/us/california-latest.osm.pbf
cd native/waze-on-cluster
PYTHONPATH=/path/to/pylib make build/target/limits-ca.bin OSM_PBF=/path/to/california-latest.osm.pbf
```

About 15 minutes and 2 GB of memory; the node index (2.7 GB) is a file beside
the output while it runs and is removed after. The package takes
`build/target/limits-ca.bin` (component.json); `make target` does not make it.

Tests: `python3 tools/limits/test_build_limits.py` (also writes the C++
test's sample) and `make run-limit_map` in `native/waze-on-cluster`.

## License

The file is a derivative database of OpenStreetMap, offered under the Open
Database License 1.0: "Contains information from OpenStreetMap, (c)
OpenStreetMap contributors". The notice and the license's text install beside
it as `LICENSE-ODbL-1.0.txt` (`native/waze-on-cluster/LICENSES/ODbL-1.0.txt`).
