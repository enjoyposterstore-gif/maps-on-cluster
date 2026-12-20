# Maps on cluster

Shows your phone's navigation map on the instrument cluster of a BMW with
iDrive 7, with a speed limit sign over it, and your car's picture while no
phone map is there. This fork has no map on the head-up display and does
not support iDrive 8; for either, use
[the original](https://github.com/robertnisipeanu/idrive-apps).

- **CarPlay:** Waze, Apple Maps, Google Maps or Yandex Maps.
- **Android Auto** on iDrive 7 supports Google Maps.

Whether your car and its software are supported can differ for CarPlay and
Android Auto. The app's **Status** for each tells you.

![The map on the cluster](../../docs/hud/cluster-map.jpg)

## Install

The Store updates and removes a component only through the source that
installed it, so the original has to go first. Do this parked.

1. In the [mgu Store](https://github.com/robertnisipeanu/mgu-store), remove
   the original **Maps on cluster** app, then the **Maps on cluster** tool,
   and restart the head unit. **Cluster renderer** can stay: it is the same
   one, and other apps may need it.
2. Add this repository as a source (GitHub, Releases) and install
   **Maps on cluster G20** from it. The Store installs everything it needs
   with it.
3. Restart the head unit when the Store asks.
4. In the car's settings, set **Instrument cluster > Central display area**
   to **Map view**.
5. Connect your phone and start navigation.

## What happens automatically on iDrive 7

- Installing the app turns the map on for CarPlay and for Android Auto,
  each where your car supports it. You don't need to press anything.
- If a **Status** isn't `Patched` after the restart, see
  [If the map doesn't show](#if-the-map-doesnt-show).
- Updates keep it on.
- The map shows whenever your phone sends it. The app doesn't need to be
  open.

### Do I need to press Patch or Remove patch?

No. Leave them alone unless something is wrong.

- Press **Patch** when that phone type's **Status** says `Not patched`,
  `Removed`, `Update needed`, `Removed — head unit kept restarting` or
  `Removed — Android Auto crashed`. For any other Status, see
  [If the map doesn't show](#if-the-map-doesnt-show).
- **Remove patch** turns the map off for that phone type. Use it only if
  you want the map off, or to troubleshoot. It stays off, also after
  updates, until you press **Patch**.
- CarPlay and Android Auto are separate. If you only use CarPlay, leave
  Android Auto's buttons alone, and the other way round. Neither one
  affects the other.

## Settings

The app uses the head unit's display language. Highlight a setting to see
what it does on the right. **Show on**, **Turn card**, **Speed limit sign**
and **Cluster map colours** show the current choice under the heading. Press the controller
to open the list, turn it to preview a choice, then press to select it.
You can also tap a choice.

See the [iDrive 7 screenshots and controller recording](https://github.com/robertnisipeanu/idrive-apps/pull/303).

**General**

- **Show on:** where the map shows: **Cluster** (the default) or **Off**.
  The change is immediate. **Off** shows BMW's own content.
- **Own settings for this driver:** ticked, the current driver profile
  keeps its own choice of Cluster or Off.
  Show on is greyed for a moment while the page loads the current driver's
  settings. Once any driver has own settings, it is also greyed for a
  moment after a driver change and while this checkbox's change is saved,
  and if the driver profile can't be read, it stays greyed and the page
  says `Driver profile can't be read`.
- **Map layouts: Applies at next phone connection:** an app you installed
  brought a map layout of its own; reconnect your phone to use it.
- **Hide BMW's turn box:** ticked (the default), BMW's turn-by-turn box on
  the cluster is hidden while the map shows.
- **Turn card** puts the next manoeuvre, arrival time and time left **At
  the top** (the CarPlay default) or **Below the arrow**. The arrival time
  follows iDrive's 12-hour or 24-hour clock. Choose **Off** to hide this
  card. Android Auto draws its own, so ours shows over it only once you
  choose a place.
- On supported CarPlay setups, **From map app (CarPlay)** gives the phone
  a wider area and lets the app draw its own directions. Each app decides
  what to show. The card can cover more of the map, Waze may omit it and
  Yandex may put the arrow to the left. Pick any of the other three choices
  to return to the centred layout. The Android Auto setting is preserved.
- **Show an example** previews our card on the cluster for 10 seconds.
  This button is hidden when the map app draws the card.
- While our turn card is on and the navigation guides with the map on the
  cluster, the cluster's central display area set to Off or Assisted
  Driving View leaves the card without manoeuvres; a line under these then
  says what to set: `Instrument cluster › Central display area: Map view or
  Route preview`.
- **Speed limit sign** puts a US speed limit sign at the right of the map,
  under the turn card. No phone sends the number itself, so there are two ways:
  - **From the centre screen** reads the sign your map app shows there
    and draws it on the cluster. It works while that map is open on the
    centre screen, and takes a US sign with the words SPEED LIMIT. It has
    been checked on pictures of Apple Maps; Google Maps and Waze are
    untested.
  - **Drawn by Apple Maps** asks the phone to draw its own sign on the
    cluster map. It doesn't need the centre screen. Apple documents the
    request, not which iOS versions answer it.
  - **Automatic** (the default) reads the centre screen, and asks Apple
    Maps once the cluster map has been there for a few seconds with no sign
    on the centre screen.
  - **Off** shows no sign, and the centre screen is not read.
- **Speed limit:** the limit now and whose sign it is on, to see which way
  works with your phone.
- **Show my car when there is no map:** ticked (the default), your car's
  picture is in the middle of the cluster while no phone map is there.
  BMW's own map and route come back while BMW's navigation guides.
- **Logs:** opens the Logs page (see below).

**CarPlay** and **Android Auto**

- **Status:** whether the map is on for that phone type.
- **Patch** and **Remove patch:** see
  [above](#do-i-need-to-press-patch-or-remove-patch).
- **Cluster map colours** (CarPlay only): **Dark** (the default) keeps the
  cluster map dark, as BMW has it; **Light** keeps it light; **Auto**
  follows the car's day and night.
- **Same Apple Maps view on both screens** (CarPlay only): the cluster
  shows Apple Maps as the head unit's screen does. It takes effect when the
  iPhone next connects; until then the row says **(from next connection)**.
  If CarPlay keeps disconnecting with it, it turns itself off and says so
  under the row.
- **CarPlay Wi-Fi** (CarPlay only): the Wi-Fi band your iPhone uses.
- **Zoom** (Android Auto only): a slider; to the left shows more map, to
  the right bigger text.
- **Hide phone's turn card** (Android Auto only): hides Google Maps' own
  turn card at the top of the map.

**Restart head unit** shows when a change needs a restart. Press it to
apply the change. Android Auto's changes all wait for it: set what you
want first, then restart once.

## If the map doesn't show

| If you see | Do this |
|---|---|
| `Status: Not patched` | Press **Patch**. |
| `Status: Update needed` | Press **Patch**. |
| `Status: Patched after restart` or `Removed after restart` | Restart the head unit. If **Restart head unit** shows on the app's page, press it. |
| `Status: Removed — head unit kept restarting` | The patch was removed because the head unit kept restarting. Press **Patch** to try again. If it happens again, [report it](#logs-and-reporting-a-problem). |
| `Status: Removed — Android Auto crashed` | The patch was removed because Android Auto crashed with it. Press **Patch** to try again. If it happens again, [report it](#logs-and-reporting-a-problem). |
| `Status: Removed` | You removed the patch. Press **Patch** to apply it again. |
| `Status: Not supported on this head unit` | Your head unit doesn't support the map. |
| `Status: Not supported — no cluster display` | Your car is coded without a cluster display. |
| `Status: Built in` | Your car's cluster shows the CarPlay or Android Auto map by itself. Nothing to patch. |
| `Status: Not supported — this cluster` | The map is made for another cluster than your car's. |
| `Status: Not supported — this CarPlay version` or `this Android Auto version` | The map can't be added to your car's version of CarPlay or Android Auto. A car software update may change that. [Report it](#logs-and-reporting-a-problem) with your logs. |
| `Status: Unavailable` | If it stays once the head unit has fully started, [report it](#logs-and-reporting-a-problem). |
| `Status: Failed — press Patch to try again` | Press **Patch**. If it fails again, [report it](#logs-and-reporting-a-problem). |
| `Status: Failed`, `Partly patched` or `Changed by another tool` | [Report it](#logs-and-reporting-a-problem). |
| `Cluster map: Off` | Check **Show on**: **Off** keeps the map off the cluster. Check that CarPlay's or Android Auto's Status is `Patched`. |
| `Cluster map: Waiting for the phone` | Connect your phone. |
| `Cluster map: Waiting for the phone's map` | Start navigation on your phone. |
| `Cluster map: Frozen` or `Stream lost` | Reconnect your phone: unplug it, or turn its Wi-Fi off and on. This can happen after you change the cluster's Central display area. |
| The map never shows on the cluster | Set **Instrument cluster > Central display area** to **Map view**. With Route preview or Assisted Driving View the cluster's own content takes the centre. |
| `Cluster map: Error` or `Unavailable` | [Report it](#logs-and-reporting-a-problem). |
| `Speed limit: No sign found` | Open the map on the centre screen. The sign shows only where the map app knows the limit and draws a US sign with the words SPEED LIMIT. |
| `Speed limit: Waiting for the map` | The sign goes over the phone's map: see `Cluster map` above. |
| CarPlay audio cuts out and `CarPlay Wi-Fi: 2.4 GHz` | On your iPhone, turn Wi-Fi off and on. |

## Logs and reporting a problem

1. Open **Logs** on the app's page.
2. Press **Save logs**.
3. Turn on the car's Wi-Fi hotspot and connect your phone to it.
4. Scan the QR code on the right or open the **Address** on the left.
   Download the newest file. The list shows the time in UTC and the size
   of each saved file, newest first.
5. Open an issue at
   [github.com/robertnisipeanu/idrive-apps/issues](https://github.com/robertnisipeanu/idrive-apps/issues):
   say what you saw, what you expected, your car model, and attach the file.

The file holds the map's logs and the head unit's recent messages. Your
car's VIN, network and device names and addresses are removed from it.

If you are asked for a capture: press **Start capture**, reconnect your
phone, wait until the problem shows, then press **Save logs**. The capture
stops by itself after 5 minutes.

## Remove

In the Store, remove the **Maps on cluster** app, then the **Maps on
cluster** tool. The original CarPlay and Android Auto come back at the next
head-unit restart.

## For developers

The map service and the patches are in
[waze-on-cluster](../../native/waze-on-cluster).

### Languages

The app is in the head unit's display language, every one the iDrive 7 HMI
offers: English (UK, US), German, Dutch (also Flemish), Danish, Swedish,
Norwegian, Finnish, Polish, Czech, Slovak, Slovenian, Hungarian, Romanian,
French (France, Canada), Italian, Turkish, Spanish (Spain, Latin America),
Portuguese (Portugal, Brazil), Greek, Russian, Ukrainian, Indonesian,
Vietnamese, Japanese, Korean, Simplified Chinese (also Cantonese
simplified), Traditional Chinese (also Cantonese traditional), Arabic,
Hebrew and Thai. A word a language has no translation for is English.

A language is one file, `locales/<code>.json`: the HMI's languages it is
for (`CommonTypes.Language`), its RHMI text files (named as the oap-sdk
names those languages) and its words, each keyed by the English (`{0}`,
`{1}` stand for the values):

```json
{ "hmiLanguages": ["DEUTSCH"], "rhmiTexts": ["de_DE"],
  "words": { "Status: {0}": "Status: {0}", "Save logs": "Logs speichern" } }
```

`node tools/build.js` writes them into the app (`src/locales.js`) and into
the RHMI text files, which hold the tile's name and the Logs page's title.
`node tools/test_i18n.js` checks that every language has every word with
the same `{n}`, and every HMI language its text file.

### iDrive 7 settings previews

Each focusable setting has an entry in `src/previews.js`. Keep the choices
in the same order as the native value list. The header and the initial
highlight show the saved choice with its own caption and picture. Keep the
three-choice and four-choice Turn card lists in sync. Only the latter
includes the CarPlay map app, and the head unit shows one list at a time.
The Logs page uses the download address to generate its QR code on demand.

- Translate captions in `locales/` and run `node tools/gen_locales.js`.
  The words this fork adds are in Russian only so far, English elsewhere.
  The preview has room for three lines. `node tools/test_i18n.js` checks
  the captions and the single-line choice labels in every language.
  It estimates widths by default. Set `BMW_FONT` to a local copy of
  `BMWTALG.ttf` to measure glyphs in that font. Check wrapping on the
  head unit too, especially where it uses fallback fonts.
- The SDK loads `preview-*.png` from
  `package/rhmiData/variantGroups/Common/images/`. Each illustration
  uses the top 419 pixels of a 957 × 639 transparent canvas so the caption
  stays clear. Run `python3 tools/make_previews.py` to redraw the set, or
  some of it by name (Pillow with libimagequant, or the `imagequant`
  package).
- `node tools/test_page.js` checks coverage, focus changes, image dimensions
  and QR replacement.

### Build and test

```sh
node tools/test_control.js           # the socket client against fake sockets
node tools/test_page.js              # the page against a fake SDK and HMI
node tools/test_profiles.js          # the driver profiles against fake sockets and SessionManager
node tools/test_i18n.js              # every language: its words, placeholders, RHMI text files
node tools/build.js                  # robertn_waze_cluster@<version>.src.tgz
node tools/build.js --sdk <donor>    # also robertn_waze_cluster@<version>.tgz
```

The app ships as a source package (`mgu-app.json`; `"build": "unit"` in the
catalog). The repository carries no oap-sdk, which is BMW's: the head unit's
deploy tool links the app against the unit's own oap-sdk. To build the OAP
tgz locally, pass a donor bundle with `--sdk` (or `MGU_SDK_DONOR`), for
example the one `mgu-deploy.sh sdk-donor` takes from the unit. The tests
need no donor.

`node tools/fakes.js <render.sock> <patch.sock>` runs both fakes by hand;
Enter starts or stops a fake CarPlay stream.

| Path | |
|---|---|
| `src/robertn_waze_cluster.js` | the app |
| `src/i18n.js`, `src/locales.js` | the words in the display language; the languages, written from `locales/` |
| `locales/<code>.json` | a language's words (Languages) |
| `src/waze_cluster_control.js` | the render and patch socket clients and the status logic |
| `src/logs_control.js` | the logs socket client |
| `src/profile_sync.js` | the driver profile in use and its own map settings |
| `src/qr.js`, `src/qrcodegen.js` | the QR code PNG; Project Nayuki's generator (MIT, `LICENSE-qrcodegen.txt`) |
| `src/previews.js` | illustrations and captions for settings, choices and Logs |
| `tools/` | build, fakes, tests, artwork and text measurement |
| `package/` | the package tree (manifest, RHMI UI, config, CHANGELOG) |

### License

GPL-3.0-or-later (`LICENSE`). Third-party files keep their own licenses.
