# Maps on cluster G20

A fork of [robertnisipeanu/idrive-apps](https://github.com/robertnisipeanu/idrive-apps)
by Robert Nisipeanu, changed on 19 December 2026 for a BMW 3 Series (G20)
with iDrive 7 and no head-up display. Installed from the
[mgu Store](https://github.com/robertnisipeanu/mgu-store).

What is different from the original:

- **A speed limit sign** over the cluster map: read from the map on the
  centre screen, or, with no map there, the limit of the road the car's GPS
  puts it on, from a map of California's limits made from OpenStreetMap.
- **YouTube's video** in the middle of the cluster in place of the map,
  only while the car is in P, switched from the app or by a steering wheel
  button you choose.
- **Your car's picture** in the middle of the cluster while no phone map is
  there.
- **Restart cluster map**, a button for when the map does not come up.
- **The arrival time** on a 12-hour clock without AM/PM.
- **CarPlay only:** no Android Auto, no map on the head-up display, no
  iDrive 8.
- **The check of CarPlay's program** runs once, not at every start.
- **Cluster renderer** is the original's 0.10.0, unchanged.

Every change, the original's updates and what was taken from them:
[FORK.md](FORK.md) (in Russian).

The first commit here is the original's tree at `ecc91f4`, so
`git diff <first commit>` shows every change. Its GitHub Actions are left out.

Not affiliated with or endorsed by BMW AG, Apple, Google or Waze. It patches
programs in the head unit's memory. Use it at your own risk.

## Maps on cluster

Shows your iPhone's navigation map on the instrument cluster: Waze, Apple
Maps or Google Maps through CarPlay.

![The map on the cluster](docs/hud/cluster-map.jpg)

**Install:** remove the original **Maps on cluster** app and tool in the
Store first, then add this repository as a source (GitHub, Releases) and
install **Maps on cluster G20**. Restart the head unit when the Store asks,
and in the car's settings set **Instrument cluster > Central display area**
to **Map view**.

Settings, what to do if the map doesn't show, and how to send logs:
[Maps on cluster](apps/robertn_waze_cluster/README.md).

## For developers

| Path | |
|---|---|
| [`native/cluster-render`](native/cluster-render) | the cluster renderer: one service that draws every app's layers on the instrument cluster and the HUD, on iDrive 7 and iDrive 8 |
| [`native/waze-on-cluster`](native/waze-on-cluster) | the CarPlay map (Waze, Apple Maps or Google Maps) on the instrument cluster, drawn through cluster-render |
| [`apps/robertn_waze_cluster`](apps/robertn_waze_cluster) | the iDrive app for it: where the map shows, the patches' status and buttons, Logs |
| [`release`](release) | builds and publishes the Store catalog |
| `tools` | `oap_pack.js`, `oap_link.js`: pack the app |

Installing the app installs what it requires first: `mgu-deploy` from
mgu-store, then `cluster-render` and `waze-on-cluster` from here. The
`waze-on-cluster` install hook writes the CarPlay patch; one head-unit start
activates it. The
Store removes them in the reverse order: the app, then the tool, then the
renderer.

### Build

```sh
make -C native/cluster-render test test-x86 target    # host tests; the unit's toolchain and binary (Docker)
make -C native/waze-on-cluster test test-x86 target
node apps/robertn_waze_cluster/tools/test_control.js
node apps/robertn_waze_cluster/tools/test_page.js
node apps/robertn_waze_cluster/tools/test_i18n.js
node apps/robertn_waze_cluster/tools/test_car.js
node apps/robertn_waze_cluster/tools/test_background.js
node release/test/release_test.js
node release/release.js check                         # reproducible artifacts
```

Each folder's README has the details; [`release/README.md`](release/README.md)
covers versions, the catalog and publishing. Before opening a pull request,
read [`CONTRIBUTING.md`](CONTRIBUTING.md): the release sets versions.

### License

GPL-3.0-or-later ([`LICENSE`](LICENSE)), unless a file's SPDX header says
otherwise. What apps compile in or copy from cluster-render, its `include/`,
`client/`, `kit/`, `js/cluster_render_client.js` and `PROTOCOL.md`, is
MPL-2.0 ([`LICENSES/MPL-2.0.txt`](LICENSES/MPL-2.0.txt)). Third-party files
keep their own licenses: the RAMSES and vsomeip interfaces in cluster-render
(MPL-2.0), the Intel Media SDK headers in waze-on-cluster (MIT), the turn
card's Roboto glyphs in waze-on-cluster (Apache-2.0,
[`native/waze-on-cluster/LICENSES/Apache-2.0.txt`](native/waze-on-cluster/LICENSES/Apache-2.0.txt),
installed with the tool), Project Nayuki's QR code generator in
robertn_waze_cluster (MIT). The speed limits map installed with
waze-on-cluster (`limits-ca.bin`, built by
[`tools/limits`](tools/limits), not kept in this repository) is made from
OpenStreetMap data, © OpenStreetMap contributors, under the Open Database
License
([`native/waze-on-cluster/LICENSES/ODbL-1.0.txt`](native/waze-on-cluster/LICENSES/ODbL-1.0.txt)).
