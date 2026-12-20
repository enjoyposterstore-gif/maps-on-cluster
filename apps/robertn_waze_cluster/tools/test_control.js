// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/**
 * Drives src/waze_cluster_control.js against tools/fakes.js.
 *
 *   node tools/test_control.js
 *
 * Covers: both sockets unreachable (the patch daemon not yet running);
 * CarPlay's Patch button / CarPlay's Remove patch button applying the one patch configuration; the map
 * following the stream with no command from the app, and an idle status
 * showing the stream's reason; a page opened while the
 * map is up reading its state, also when opened again;
 * the combined status line across patch and render state, ignoring extra
 * status fields and reading an unrecognised patch state as unknown; the
 * Patch button's prompt for a unit on an older safe area, and none from a daemon that
 * omits it; the status line a page renders on the link-up change, before the
 * first patch status arrives; the pending patch or removal (from the daemon,
 * or from its marker before the daemon runs) with Patch and Remove patch greyed; which
 * states offer Patch and Remove patch; a conflict the install left alone.
 * Markers from an earlier boot are done. While any operation runs every
 * operation is greyed and sends nothing; a refused command changes
 * nothing. A failed restart: its own line and reason, the limit greying the
 * button, CarPlay's state as it was. The map started again (Restart cluster
 * map): offered while its patch is in effect and the map is on the cluster,
 * also with the render gone, one command a press, a line for each step and
 * for what came of it, the head-unit restart offered when it did not help,
 * greyed with a patchd before it. The turn card over the map: a pick shown
 * at once and then as the render says, greyed while the map is off on the
 * cluster. The cluster map follows the patch in effect, kept through a
 * running or failed change. The capture's texts. The turn box switch: hidden by default, each toggle one guide command to the
 * render and the state as the render reports it, nothing known or sent
 * while closed or with a render that has no switch, nothing sent while the
 * cluster renderer holds the box shown. Where the map shows: the cluster or
 * Off. The speed limit sign: each way sent to the render and shown as it
 * says, the limit and where it comes from, greyed while the map is off and
 * for a render without it. The car's picture: flipped at the render, its
 * failure, greyed alike. CarPlay Wi-Fi: the band patchd reports, 5 GHz or 2.4 GHz, the
 * line under it on 2.4 GHz only, nothing while the band is unknown, from a
 * patchd before it, or with patchd gone. Cluster map colours: none from a
 * patchd without them and while patchd's hooks in carplay are off or not
 * known; auto, day or night set, shown at once and then as patchd answers,
 * patchd's again after a refusal, the colours shown or an unknown value
 * sending nothing. Same Apple Maps view on both screens: greyed alike,
 * ticked at once and then as patchd answers, marked (from next
 * connection) while the phone's connection has the other
 * setting, the line under it while patchd turned it off, gone once ticked.
 * The Logs page's client (src/logs_control.js): the socket absent before the
 * logs service runs, Save logs sending one save and the list, the address
 * and the status following the service, its errors, and closing.
 */
const assert = require('assert');
const fs = require('fs');
const { WazeClusterControl, SIZE, SPEED_MODES } = require('../src/waze_cluster_control.js');
const { LogsControl } = require('../src/logs_control.js');
const { FakeRender, FakePatch, FakeLogs, RENDER_PAGE, RENDER_FPS } = require('./fakes.js');

/* short: macOS limits a socket path to 104 bytes */
const RSOCK = `/tmp/woc-r-${process.pid}.sock`;
const PSOCK = `/tmp/woc-p-${process.pid}.sock`;
const PENDING = `/tmp/woc-pending-${process.pid}.json`;
const LSOCK = `/tmp/woc-l-${process.pid}.sock`;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/* Resolves once check() holds, polling every 10 ms. */
function until(what, check) {
    const deadline = Date.now() + 1000;
    return new Promise((resolve, reject) => {
        const poll = () => {
            if (check()) {
                resolve();
            } else if (Date.now() > deadline) {
                reject(new Error(`timed out waiting for ${what}`));
            } else {
                setTimeout(poll, 10);
            }
        };
        poll();
    });
}

function control() {
    return new WazeClusterControl({ renderPath: RSOCK, patchPath: PSOCK, pendingPath: PENDING, retryMs: 100 });
}

const tests = [];
function test(name, fn) {
    tests.push({ name, fn });
}

test('patch daemon unreachable: reported, not an error', async () => {
    /* Neither socket exists — the patch service has not come up yet. */
    const c = control();
    c.open();
    await until('patch absent', () => c.patch.link === 'absent');
    assert.strictEqual(c.statusText(), 'Status: Unavailable');
    assert.strictEqual(c.connectedPatch(), false);
    assert.strictEqual(c.connectedRender(), false);
    c.close();
});

test('explicit capture and early stop follow capture status without applying a patch', async (render, patch) => {
    const c=control();c.open();await until('connected',()=>c.connectedPatch());
    c.capture();await until('start sent',()=>patch.count('capture-start')===1);
    patch._broadcast({ev:'capture',capture:{state:'open'}});
    await until('capture ready',()=>c.captureButtonText()==='Stop capture');
    assert.strictEqual(c.captureText(), 'Capture: On');
    c.capture();await until('stop sent',()=>patch.count('capture-stop')===1);
    assert.strictEqual(patch.count('apply'),0);
    patch._broadcast({ev:'capture',capture:{state:'restore_failed',error:'daemon unavailable'}});
    await until('restore failure visible',()=>c.captureText()==='Capture: Failed');
    c.close();
});

test('the turn card\'s line: what to set in the car while the render names a cluster setting as the cause; none otherwise or from a render without it',
    async (render) => {
        const c = control();
        c.open();
        await until('render status', () => c.renderStatus);
        assert.strictEqual(c.turnCardHint(), '', 'no cause: no line');
        for (const cause of ['off', 'assisted_driving_view']) {
            render.turnCardBlocked = cause;
            render.announce(render.state, render.reason);
            await until(cause, () => c.turnCardHint() === 'Instrument cluster \u203a Central display area: Map view or Route preview');
        }
        render.turnCardBlocked = 'something_newer';
        render.announce(render.state, render.reason);
        await until('a cause the app does not know', () => c.renderStatus.turn_card_blocked === 'something_newer');
        assert.strictEqual(c.turnCardHint(), '');
        render.turnCardBlocked = null;
        render.announce(render.state, render.reason);
        await until('cleared', () => c.renderStatus.turn_card_blocked === undefined);
        assert.strictEqual(c.turnCardHint(), '');
        c.close();
    });

test('connected, original: not patched', async (render, patch) => {
    const c = control();
    c.open();
    await until('original', () => c.statusText() === 'Status: Not patched');
    assert.strictEqual(c.connectedPatch(), true);
    assert.strictEqual(c.connectedRender(), true);
    c.close();
});

test('CarPlay\'s Patch button applies the patch; patched line once done', async (render, patch) => {
    const c = control();
    c.open();
    await until('original', () => c.statusText() === 'Status: Not patched');
    c.enableMap();
    await until('applying', () => c.statusText() === 'Status: Patching…');
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'apply'), [{ cmd: 'apply', panel: 'high', mode: 'avb' }]);
    await until('patched', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    c.close();
});

test('A unit on the older mid-panel patch is prompted to CarPlay\'s Patch button', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.announce('patched', 'mid', null);
    await until('update patch', () => c.statusText() === 'Status: Update needed');
    c.enableMap();
    await until('apply high', () => patch.count('apply') === 1);
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'apply'), [{ cmd: 'apply', panel: 'high', mode: 'avb' }]);
    await until('patched', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    c.close();
});

test('the map follows the stream; the app sends the render nothing for it', async (render, patch) => {
    const c = control();
    const seen = [];
    c.on('change', () => seen.push(c.mapText()));
    c.open();
    await until('connected', () => c.connectedRender());
    patch.announce('patched', 'high', null);
    await until('patched idle', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    render.stream(true);
    await until('showing', () => c.mapText() === `Cluster map: Showing ${RENDER_PAGE} — ${RENDER_FPS}`);
    assert(seen.includes('Cluster map: Starting…'), `map lines rendered on change: ${JSON.stringify(seen)}`);
    render.stream(false);
    await until('stream stopped', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    render.announce('idle', 'Stream lost');
    await until('idle with the stream\'s reason', () => c.mapText() === 'Cluster map: Stream lost' && c.statusText() === 'Status: Patched');
    assert.deepStrictEqual(render.received, [], 'no command to the render');
    assert.strictEqual(c.show, undefined);
    assert.strictEqual(c.stop, undefined);
    /* The DLT capture window is the Capture button's alone. */
    assert(!patch.received.some((m) => m.cmd === 'capture-start'), 'the stream does not arm capture');
    assert.strictEqual(SIZE, '1088x480');
    c.close();
});

test('BMW\'s own route: the map hidden while it guides, back after; nothing sent, Show on kept', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender() && c.connectedPatch());
    patch.res = SIZE;
    patch.safe = null;
    patch.announce('patched', 'high', null);
    render.stream(true);
    await until('the cluster', () => /^Cluster map: Showing/.test(c.mapText()));
    render.bmwRoute = true;
    render.stream(true);
    await until('hidden', () => c.mapText() === 'Cluster map: Hidden while BMW navigation guides');
    assert.strictEqual(c.shownOn(), 'cluster', 'Show on as chosen');
    render.bmwRoute = false;
    render.stream(true);
    await until('back', () => /^Cluster map: Showing/.test(c.mapText()));
    assert.deepStrictEqual(render.received, [], 'nothing sent');
    c.close();
});

test('the turn box switch: hidden by default, toggled through the render, shown as the render says', async (render, patch) => {
    const c = control();
    c.open();
    await until('render status', () => c.hideGuidance() === true);
    c.toggleGuidance();
    await until('shown', () => c.hideGuidance() === false);
    assert.deepStrictEqual(render.received, [{ cmd: 'guide', hide: 0 }]);
    c.toggleGuidance();
    await until('hidden again', () => c.hideGuidance() === true);
    assert.deepStrictEqual(render.received[1], { cmd: 'guide', hide: 1 });
    c.close();
    assert.strictEqual(c.hideGuidance(), null, 'closed: not known');
    c.toggleGuidance();
    await sleep(50);
    assert.strictEqual(render.received.length, 2, 'nothing sent while closed');
});

test('the turn box held off by the cluster renderer: unavailable, nothing sent', async (render, patch) => {
    render.guideDisabled = 1;
    const c = control();
    c.open();
    await until('render status', () => c.renderStatus);
    assert.strictEqual(c.guidanceUnavailable(), true);
    c.toggleGuidance();
    await sleep(50);
    assert.deepStrictEqual(render.received, []);
    render.guideDisabled = 0;
    render.announce('idle', null);
    await until('available again', () => c.guidanceUnavailable() === false);
    c.close();
});

test('a render without the switch: not known, nothing sent', async (render, patch) => {
    render.hide = null;
    const c = control();
    c.open();
    await until('render status', () => c.renderStatus);
    assert.strictEqual(c.hideGuidance(), null);
    c.toggleGuidance();
    await sleep(50);
    assert.deepStrictEqual(render.received, []);
    c.close();
});

test('the cluster map: on while CarPlay runs its patch; Off without it and while one waits for the restart', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.patchStatus && c.connectedRender());
    assert.strictEqual(c.mapText(), 'Cluster map: Off', 'no patch');
    patch.announce('patched', 'high', null);
    await until('patched', () => c.statusText() === 'Status: Patched');
    assert.strictEqual(c.mapText(), 'Cluster map: Waiting for the phone');
    render.stream(true);
    await until('showing', () => c.mapText() === `Cluster map: Showing ${RENDER_PAGE} — ${RENDER_FPS}`);
    /* Patch waiting over the stock carplay: nothing draws the map until the restart. */
    patch.pending = 'apply';
    patch.announce('unknown', 'high', null, 'deferred');
    await until('pending', () => c.mapText() === 'Cluster map: Off');
    c.close();
});

test('the cluster map stays while a change of the patch in effect runs or fails', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.patchStatus && c.connectedRender());
    const send = (extra) => patch._broadcast(Object.assign(patch._status(), extra));
    send({ state: 'patched', panel: 'high' });
    await until('patched', () => c.statusText() === 'Status: Patched');
    assert.strictEqual(c.mapText(), 'Cluster map: Waiting for the phone');
    send({ state: 'busy', busy: 'carplay' });
    await until('busy', () => c.statusText() === 'Status: Patching…');
    assert.strictEqual(c.mapText(), 'Cluster map: Waiting for the phone', 'busy');
    send({ state: 'error', reason: 'remount rw: EBUSY' });
    await until('failed', () => c.statusText() === 'Status: Failed — press Patch to try again');
    assert.strictEqual(c.mapText(), 'Cluster map: Waiting for the phone', 'failed');
    /* a Patch the conflict refused: the conflict, in its own words */
    send({ state: 'error', reason: 'carplay was modified by something else', conflict: 'carplay was modified by something else' });
    await until('refused', () => c.statusText() === 'Status: Changed by another tool');
    /* a Patch whose plan failed its own check: refused for this build */
    send({ state: 'error', reason: 'not patchable: the edited image does not verify (sink)' });
    await until('not patchable', () => c.statusText() === 'Status: Not supported — this CarPlay version');
    send({ state: 'original' });
    await until('off', () => c.mapText() === 'Cluster map: Off');
    c.close();
});

test('where the map shows: the cluster by default; Off through the render, patchd saves each change', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender() && c.connectedPatch());
    patch.res = SIZE;
    patch.safe = null;
    patch.announce('patched', 'high', null);
    render.stream(true);
    await until('the cluster', () => c.shownOn() === 'cluster' && /^Cluster map: Showing/.test(c.mapText()));
    assert(c.canChooseShownOn());
    ['cluster', 'hud', 'both', 'neither'].forEach((choice) => c.showOn(choice));
    assert.deepStrictEqual(render.received, [], 'nothing sent: the choice as it is, no such choice');
    c.showOn('off');
    assert.deepStrictEqual([c.shownOn(), c.clusterOn()], ['off', false], 'Off at once, before the render answers');
    await until('off', () => render.cluster === 0 && c.renderStatus.cluster === 0 && c.mapText() === 'Cluster map: Off');
    await until('off saved', () => patch.map.cluster === 0);
    c.showOn('off');
    c.showOn('cluster');
    await until('the cluster from off', () => render.cluster === 1 && c.shownOn() === 'cluster' && /^Cluster map: Showing/.test(c.mapText()));
    await until('saved', () => patch.map.cluster === 1);
    assert.deepStrictEqual(render.received, [{ cmd: 'cluster', on: '0' }, { cmd: 'cluster', on: '1' }], 'one command a change');
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'cluster'), [{ cmd: 'cluster', on: 0 }, { cmd: 'cluster', on: 1 }]);
    /* a render off from its own configuration reads as Off, a choice still to make */
    render.cluster = 0; patch.map.cluster = 0;
    render.announce(render.state, render.reason);
    await until('off by itself', () => c.shownOn() === 'off' && c.canChooseShownOn());
    c.close();
    assert(!c.canChooseShownOn(), 'no choice while the render is not connected');
    assert.strictEqual(c.shownOn(), null);
});

test('the speed limit sign: Automatic as shipped; each way goes to the render, shown at once and then as it says; patchd told nothing', async (render, patch) => {
    const c = control();
    assert.deepStrictEqual([c.speedMode(), c.canSetSpeedMode(), c.speedText()], [null, false, 'Speed limit: Unavailable'], 'nothing known while closed');
    c.open();
    await until('connected', () => c.connectedPatch() && c.speedMode() === 'auto');
    assert(c.canSetSpeedMode());
    c.setSpeedMode('auto');
    c.setSpeedMode('both');
    assert.deepStrictEqual(render.received, [], 'the one it has, no such way: nothing sent');
    for (const mode of ['phone', 'screen', 'off', 'auto']) {
        assert(SPEED_MODES.includes(mode));
        c.setSpeedMode(mode);
        assert.strictEqual(c.speedMode(), mode, 'at once, before the render answers');
        await until(mode, () => c.renderStatus.speed_limit === mode && c._speedAsked === null);
    }
    assert.deepStrictEqual(render.received, ['phone', 'screen', 'off', 'auto'].map((mode) => ({ cmd: 'speed', mode })));
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd !== 'status'), [], 'the render keeps it');
    /* changed elsewhere: the render's */
    render.speedLimit = 'screen';
    render.announce(render.state, render.reason);
    await until('the render\'s', () => c.speedMode() === 'screen');
    c.close();
});

test('the speed limit and whose sign it is on; none found, no map and off said so', async (render) => {
    const c = control();
    c.open();
    await until('no map yet', () => c.speedText() === 'Speed limit: Waiting for the map');
    render.sign('none');
    await until('none', () => c.speedText() === 'Speed limit: No sign found');
    render.sign('screen', 65);
    await until('off the centre screen', () => c.speedText() === 'Speed limit: 65 mph, read from the centre screen');
    render.sign('phone', 35);
    await until('the phone\'s', () => c.speedText() === 'Speed limit: 35 mph, drawn by the phone');
    c.setSpeedMode('off');
    await until('off', () => c.speedText() === 'Speed limit: Off');
    c.close();
});

test('the speed limit from the map data: the way is one of the list, and its line says where the limit is from or why there is none', async (render) => {
    const c = control();
    c.open();
    await until('connected', () => c.speedMode() === 'auto');
    assert.strictEqual(SPEED_MODES.indexOf('map'), 4, 'after the ways an earlier page had, so their rows keep their places');
    c.setSpeedMode('map');
    await until('map', () => c.renderStatus.speed_limit === 'map' && c._speedAsked === null);
    assert.deepStrictEqual(render.received, [{ cmd: 'speed', mode: 'map' }]);
    render.gps = 'no_gps';
    render.sign('none');
    await until('no position', () => c.speedText() === 'Speed limit: No GPS position from the car');
    assert.strictEqual(c.speedText('No GPS: the car has no fix yet'), 'Speed limit: No GPS: the car has no fix yet', 'the app knows why');
    assert.strictEqual(c.speedText(''), 'Speed limit: No GPS position from the car');
    assert.strictEqual(c.speedNoGps(), true);
    render.gps = 'no_data';
    render.sign('none');
    await until('no map', () => c.speedText() === 'Speed limit: No speed limit map installed');
    render.gps = 'off_road';
    render.sign('none');
    await until('no limit here', () => c.speedText() === 'Speed limit: None known for this road');
    render.gps = 'road';
    render.sign('data', 35);
    await until('a limit', () => c.speedText() === 'Speed limit: 35 mph, from the map data');
    assert.strictEqual(c.speedText('No GPS: the car has no fix yet'), 'Speed limit: 35 mph, from the map data', 'only where the service says it has no position');
    assert.strictEqual(c.speedNoGps(), false);
    /* reading the screen says nothing of the position */
    c.setSpeedMode('screen');
    render.gps = 'no_gps';
    render.sign('none');
    await until('screen', () => c.renderStatus.speed_limit === 'screen' && c.speedText() === 'Speed limit: No sign found');
    /* a tool before the map data says no more than before */
    c.setSpeedMode('auto');
    render.gps = null;
    render.sign('none');
    await until('an older tool', () => c.renderStatus.speed_limit === 'auto' && c.renderStatus.gps === undefined);
    assert.strictEqual(c.speedText(), 'Speed limit: No sign found');
    c.close();
});

test('the render connection held for the car\'s data: up without the page, kept and read while the page is closed, let go when no longer held', async (render, patch) => {
    const c = control();
    c.holdRender(true);
    await until('connected with no page', () => c.render.connected() && c.renderStatus !== null);
    assert.strictEqual(c.isOpen(), false);
    assert.strictEqual(c.patch.link, 'down', 'patchd is the page\'s alone');
    c.render.send({ cmd: 'position', lat: 34.05, lon: -118.24, kmh: 40 });
    await until('sent', () => render.count('position') === 1);
    c.open();
    await until('the page', () => c.connectedPatch());
    assert.strictEqual(render.connections, 1, 'the one connection: the render takes one owner');
    c.close();
    await sleep(50);
    assert.strictEqual(c.render.connected(), true, 'still up');
    assert.notStrictEqual(c.renderStatus, null, 'and what the render shows still known');
    assert.strictEqual(c.patch.link, 'down');
    render.sign('data', 25);
    await until('read while closed', () => c.renderStatus.speed === 25);
    c.open();
    assert.strictEqual(c.speedText(), 'Speed limit: 25 mph, from the map data', 'at once when the page opens: no new connection to wait for');
    c.close();
    c.holdRender(false);
    await until('let go', () => !c.render.connected());
    assert.strictEqual(c.renderStatus, null);
    /* not held: the page's alone, as before */
    c.open();
    await until('again', () => c.render.connected());
    c.close();
    assert.strictEqual(c.render.link, 'down');
});

test('the speed limit sign: an asked way the render never took is dropped once it reconnects', async (render) => {
    const c = control();
    c.open();
    await until('connected', () => c.speedMode() === 'auto');
    const take = render._onCommand.bind(render);
    render._onCommand = (msg) => (msg.cmd === 'speed' ? render.received.push(msg) : take(msg));
    c.setSpeedMode('phone');
    assert.strictEqual(c.speedMode(), 'phone');
    render.dropClients();
    await until('gone', () => c.speedMode() === null);
    await until('the render\'s own', () => c.speedMode() === 'auto');
    c.close();
});

test('the car\'s picture: on as shipped, flipped at the render, which keeps it; a picture it cannot read', async (render, patch) => {
    const c = control();
    assert.deepStrictEqual([c.carPicture(), c.canSetCarPicture()], [null, false], 'nothing known while closed');
    c.open();
    await until('on', () => c.connectedPatch() && c.carPicture() === true && c.canSetCarPicture());
    c.toggleCarPicture();
    await until('off', () => c.carPicture() === false && render.carPicture === 0);
    c.toggleCarPicture();
    await until('on again', () => c.carPicture() === true && render.carPicture === 1);
    assert.deepStrictEqual(render.received, [{ cmd: 'car', on: '0' }, { cmd: 'car', on: '1' }]);
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd !== 'status'), [], 'the render keeps it');
    assert.strictEqual(c.carPictureFailed(), false);
    render.carError = 'not a car picture';
    render.announce(render.state, render.reason);
    await until('cannot be read', () => c.carPictureFailed());
    c.close();
});

test('the speed limit sign and the car\'s picture: greyed while the map is off on the cluster and for a render without them, nothing sent', async (render) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch() && c.canSetSpeedMode() && c.canSetCarPicture());
    c.showOn('off');
    await until('off', () => render.cluster === 0 && c.renderStatus.cluster === 0);
    assert.deepStrictEqual([c.canSetSpeedMode(), c.canSetCarPicture()], [false, false]);
    assert.deepStrictEqual([c.speedMode(), c.carPicture()], ['auto', true], 'still shown as they are');
    render.received.length = 0;
    c.setSpeedMode('phone');
    c.toggleCarPicture();
    render.cluster = 1;
    render.speedLimit = null;
    render.carPicture = null;
    render.announce(render.state, render.reason);
    await until('a render without them', () => c.clusterOn() === true && c.speedMode() === null && c.carPicture() === null);
    c.setSpeedMode('phone');
    c.toggleCarPicture();
    await sleep(50);
    assert.deepStrictEqual(render.received, []);
    c.close();
});

test('a page opened while the map is up reads it, again after closing', async (render, patch) => {
    patch.res = SIZE;
    patch.safe = null;
    patch.announce('patched', 'high', null);
    render.stream(true);
    await until('fake showing', () => render.state === 'showing');
    const c = control();
    c.open();
    await until('showing', () => c.mapText() === `Cluster map: Showing ${RENDER_PAGE} — ${RENDER_FPS}`);
    c.close();
    await until('closed', () => render._clients.size === 0);
    c.open();
    await until('showing again', () => c.mapText() === `Cluster map: Showing ${RENDER_PAGE} — ${RENDER_FPS}`);
    c.close();
});

test('Starting map while the render is mapping', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender());
    patch.announce('patched', 'high', null);
    render.announce('starting', null);
    await until('starting', () => c.mapText() === 'Cluster map: Starting…');
    c.close();
});

test('a frozen stream: the map line says so', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender());
    patch.announce('patched', 'high', null);
    render.announce('frozen', "the phone's cluster stream froze");
    await until('frozen', () => c.mapText() === 'Cluster map: Frozen');
    c.close();
});

test('CarPlay\'s Remove patch button reverts', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.announce('patched', 'high', null);
    await until('patched', () => c.statusText() === 'Status: Patched');
    c.disableMap();
    await until('reverting', () => c.statusText() === 'Status: Removing patch…');
    assert.strictEqual(patch.count('revert'), 1);
    await until('original', () => c.statusText() === 'Status: Not patched');
    c.close();
});

test('status line on the link-up change, before the first patch status', async (render, patch) => {
    const c = control();
    /* The page renders on every change. The link-up change fires with the last
     * patch status cleared and the new one not yet arrived. */
    const seen = [];
    c.on('change', () => seen.push(c.statusText()));
    c.open();
    await until('connected', () => c.connectedPatch());
    assert(seen.includes('Status: Connecting…') && !seen.some((l) => /enable|reboot/i.test(l)),
        `status lines rendered on change: ${JSON.stringify(seen)}`);
    c.close();
});

test('extra status fields are ignored; an unrecognised state is not shown as patched', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch() && c.connectedRender());
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', selfstart: 'patched', edits: [1, 2, 3, 4] });
    await until('patched', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    /* e.g. a binary patched before the self-start edit, reported under a new state name */
    patch._broadcast({ ev: 'status', state: 'partial', panel: 'high', mode: 'udp' });
    await until('needs enable', () => c.statusText() === 'Status: Partly patched');
    /* written but deferred to the next head-unit start: show the restart-needed
     * line with the daemon's reason, not "enable" */
    patch._broadcast({ ev: 'status', state: 'unknown', panel: 'high', mode: 'udp', carplay: 'deferred', reason: 'patch written; takes effect at the next head-unit start' });
    await until('restart needed', () => c.statusText() === 'Status: Patched after restart');
    /* patched onto another sink by an older app: the stream never reaches the
     * render, so CarPlay's Patch button is prompted instead of the render line */
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'udp' });
    await until('update capture', () => c.statusText() === 'Status: Update needed');
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: '720x320' });
    await until('update resolution', () => c.statusText() === 'Status: Update needed');
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: '1088x480' });
    await until('patched avb', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    c.close();
});

test('a safe area other than the daemon\'s default prompts CarPlay\'s Patch button, which writes the default', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch() && c.connectedRender());
    /* 1088x480 with the whole frame as the safe area: the guidance banner
     * lands under the gauges, so CarPlay's Patch button is prompted. */
    patch.res = '1088x480';
    patch.safe = '1088x480+0+0';
    patch.announce('patched', 'high', null);
    await until('update safe area', () => c.statusText() === 'Status: Update needed');
    c.enableMap();
    await until('applied', () => patch.count('apply') === 1 && !patch.busy);
    assert.strictEqual(patch.safe, null);
    await until('current', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    /* A daemon that omits safe (before the safe area) is taken as current. */
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: '1088x480' });
    await until('older daemon', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone' && c.patchStatus.safe === undefined);
    /* Any safe area the daemon reports is not its default (504x368 at 286,72 of
     * earlier releases, 0.10.6's, a custom one): its Patch button is prompted and
     * writes the default, which the daemon reports as none. */
    let applies = 1;
    for (const other of ['504x368+286+72', '476x306+306+72', '8x368+534+72']) {
        patch.safe = other;
        patch.announce('patched', 'high', null);
        await until(other + ' safe area', () => c.statusText() === 'Status: Update needed');
        c.enableMap();
        applies++;
        await until('applied again', () => patch.count('apply') === applies && !patch.busy);
        assert.strictEqual(patch.safe, null);
        await until('current again', () => c.statusText() === 'Status: Patched');
    }
    c.close();
});

test('a patch with the URLs the phone is asked for in an earlier release\'s form prompts CarPlay\'s Patch button, which writes them', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch() && c.connectedRender());
    patch.res = SIZE;
    patch.safe = null;
    patch.mapurl = 'outdated';
    patch.announce('patched', 'high', null);
    await until('update map URL', () => c.statusText() === 'Status: Update needed' && c.canEnable());
    c.enableMap();
    await until('applied', () => patch.count('apply') === 1 && !patch.busy);
    await until('current', () => c.statusText() === 'Status: Patched' && !c.canEnable());
    /* The map alone, a build without the edits, and one where they are stock, are current. */
    for (const m of ['map', null, 'off']) {
        patch.mapurl = m;
        patch.announce('patched', 'high', null);
        await until('current with ' + m, () => c.patchStatus.mapurl === m && c.statusText() === 'Status: Patched' && !c.canEnable());
    }
    c.close();
});

test('installed, before the head-unit start: the marker shows the pending patch, no buttons', async () => {
    /* The install wrote the patch; the daemon starts at the next head-unit
     * start, so only its marker says so. */
    fs.writeFileSync(PENDING, JSON.stringify({ action: 'apply', reason: 'patch written; takes effect at the next head-unit start' }) + '\n');
    const c = control();
    c.open();
    await until('patch absent', () => c.patch.link === 'absent');
    assert.strictEqual(c.statusText(), 'Status: Patched after restart');
    assert.strictEqual(c.canEnable(), false);
    assert.strictEqual(c.canDisable(), false);
    assert.strictEqual(c.restartNeeded(), false, 'no daemon to reboot through');
    fs.writeFileSync(PENDING, JSON.stringify({ action: 'revert' }) + '\n');
    assert.strictEqual(c.statusText(), 'Status: Removed after restart');
    fs.unlinkSync(PENDING);
    assert.strictEqual(c.statusText(), 'Status: Unavailable');
    c.close();
});

test('a pending apply from the daemon: its line, a restart, Patch greyed and Remove patch offered; a pending removal greys both', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.pending = 'apply';
    patch.announce('unknown', 'high', 'patch written; takes effect at the next head-unit start', 'deferred');
    await until('pending', () => c.statusText() === 'Status: Patched after restart');
    assert.strictEqual(c.canEnable(), false);
    assert.strictEqual(c.canDisable(), true);
    assert.strictEqual(c.restartNeeded(), true);
    patch.pending = 'revert';
    patch.announce('unknown', null, 'patch removed; the original carplay runs from the next head-unit start', 'deferred');
    await until('removal pending', () => c.statusText() === 'Status: Removed after restart');
    assert.strictEqual(c.canEnable(), false);
    assert.strictEqual(c.canDisable(), false);
    c.requestRestart();
    await until('restarting', () => c.restartText() === 'Restart: In progress');
    c.close();
});

test('CarPlay\'s Patch button only for original, unknown or outdated; CarPlay\'s Remove patch button only for a patch', async (render, patch) => {
    const c = control();
    c.open();
    await until('original', () => c.statusText() === 'Status: Not patched');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [true, false], 'original');
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: SIZE, safe: null });
    await until('patched', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [false, true], 'patched');
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'mid', mode: 'avb', res: null, safe: null });
    await until('outdated', () => c.statusText() === 'Status: Update needed');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [true, true], 'outdated patch');
    patch._broadcast({ ev: 'status', state: 'unknown', panel: 'high', reason: 'self-start edit missing (older patch); CarPlay\'s Patch button applies it' });
    await until('unknown', () => c.statusText() === 'Status: Partly patched');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [true, true], 'unknown');
    patch._broadcast({ ev: 'status', state: 'busy', reason: 'applying' });
    await until('busy', () => c.statusText() === 'Status: Patching…');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [false, false], 'busy');
    c.close();
});

test('a patch turned off with Remove patch reads Removed, and Patch is offered', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.removed = 'user';
    patch.announce('original', null, null);
    await until('removed', () => c.statusText() === 'Status: Removed');
    assert.strictEqual(c.canEnable(), true);
    patch.removed = undefined;
    patch.announce('original', null, null);
    await until('not patched', () => c.statusText() === 'Status: Not patched');
    c.close();
});

test('a conflict the install left alone is shown; CarPlay\'s Patch button stays the user\'s choice except where no Patch gets past it, which shows also while patched', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.conflict = 'carplay.service starts /bin/sh (/etc/systemd/system/carplay.service.d/60-other.conf)';
    patch.announce('original', null, null);
    await until('conflict', () => c.statusText() === 'Status: Changed by another tool');
    assert.strictEqual(c.canEnable(), true);
    for (const [conflict, text] of [
        ['not patchable: self-start: onSuggestUi call not found', 'Status: Not supported — this CarPlay version'],
        ['not supported on this car (KI_KOMBI_VARIANT 0: no cluster display is coded)', 'Status: Not supported — no cluster display'],
        ['not supported on this cluster (KI_KOMBI_VARIANT 4; the map is made for KI_KOMBI_VARIANT 7)', 'Status: Not supported — this cluster'],
        ['built in on this cluster (KI_KOMBI_VARIANT 9: CarPlay and Android Auto stream the cluster map themselves)', 'Status: Built in'],
        ['built in on this cluster (KI_KOMBI_VARIANT 10: CarPlay and Android Auto stream the cluster map themselves)', 'Status: Built in'],
        ['not supported on this car (kombi nicht_aktiv: no cluster display is coded)', 'Status: Not supported — no cluster display'],
        ['not supported on this cluster (kombi high_35up; the map is made for high_4_1)', 'Status: Not supported — this cluster'],
        ['not supported on this cluster (kombi unexpected; the map is made for high_4_1)', 'Status: Not supported — this cluster'],
        ['built in on this cluster (kombi ic_box_high: CarPlay and Android Auto stream the cluster map themselves)', 'Status: Built in'],
        ['built in on this cluster (kombi ic_box_mid: CarPlay and Android Auto stream the cluster map themselves)', 'Status: Built in']]) {
        for (const state of ['unknown', 'original', 'patched']) {
            patch.conflict = conflict;
            patch.announce(state, state === 'patched' ? 'high' : null, null);
            await until(text + ' ' + state, () => c.statusText() === text && !c.canEnable());
        }
    }
    patch.conflict = null;
    patch.announce('original', null, null);
    await until('not patched', () => c.statusText() === 'Status: Not patched');
    patch.conflict = 'not supported on this cluster (KI_KOMBI_VARIANT 4; the map is made for KI_KOMBI_VARIANT 7)';
    patch.announce('error', null, 'the patch in memory could not be planned (planned for KI_KOMBI_VARIANT 7, the car reads 4)');
    await until('failed with an unsupported conflict', () => c.statusText() === 'Status: Not supported — this cluster' && !c.canEnable());
    patch.conflict = 'in-memory plan unusable: variant: slot 4 is not OTHER';
    patch.announce('unknown', null, null);
    await until('unusable plan', () => c.statusText() === 'Status: Failed — press Patch to try again' && c.canEnable());
    c.close();
});

test('head-unit software without vsomeip 3: not supported, no Patch', async (render, patch) => {
    const NOT = 'not supported on this car (head unit: software without vsomeip 3 is not supported (no libvsomeip3.so.3))';
    render.hide = null;
    render.guideDisabled = 1;
    render.cluster = null;
    const c = control();
    c.open();
    await until('connected', () => c.patchStatus && c.connectedRender());
    render.announce('unsupported', NOT);
    patch.conflict = NOT;
    patch.announce('original', null, null);
    await until('not supported', () => c.statusText() === 'Status: Not supported on this head unit');
    assert.deepStrictEqual([c.canEnable(), c.canDisable(), c.canRestartMap()], [false, false, false]);
    assert.strictEqual(c.mapText(), 'Cluster map: Off');
    c.close();
});

test('a head unit that refuses the tool: not supported, also patched or with an apply pending; no Patch; the map unavailable; the turn box, the sign and the car\'s picture greyed', async (render, patch) => {
    const NOT = 'not supported on this car (head unit: unknown variant is not supported (no hwvariant= on the kernel command line))';
    render.hide = null;
    render.guideDisabled = 1;
    render.speedLimit = null;
    render.carPicture = null;
    render.cluster = null;
    const c = control();
    c.open();
    await until('connected', () => c.patchStatus && c.connectedRender());
    render.announce('unsupported', NOT);
    patch.conflict = NOT;
    patch.announce('original', null, null);
    await until('not supported', () => c.statusText() === 'Status: Not supported on this head unit');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [false, false]);
    assert.strictEqual(c.mapText(), 'Cluster map: Off');
    assert.strictEqual(c.hideGuidance(), null, 'the turn box row is greyed');
    /* A patch still on disk until boot recovery restores it: still not
     * supported, Remove patch offered, the map unavailable. */
    patch.res = SIZE;
    patch.safe = null;
    patch.announce('patched', 'high', null);
    await until('patched, not supported', () => c.mapText() === 'Cluster map: Unavailable');
    assert.strictEqual(c.statusText(), 'Status: Not supported on this head unit');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [false, true]);
    /* A patch written before, waiting for the start that boot recovery
     * removes it at: not supported, the restart still offered. */
    patch.pending = 'apply';
    patch.announce('unknown', null, null, 'deferred');
    await until('pending, not supported', () => c.canRestart());
    assert.strictEqual(c.statusText(), 'Status: Not supported on this head unit');
    patch.pending = null;
    assert.deepStrictEqual([c.canSetSpeedMode(), c.canSetCarPicture()], [false, false]);
    assert.strictEqual(c.canChooseShownOn(), false, 'the choice greyed');
    c.enableMap();
    c.toggleGuidance();
    c.showOn('off');
    await sleep(50);
    assert.strictEqual(patch.count('apply'), 0);
    assert.strictEqual(patch.count('cluster'), 0, 'nothing saved');
    assert.deepStrictEqual(render.received, []);
    c.close();
});

test('a patch boot recovery removed says so until its Patch button applies it again', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.recovered = 2;
    patch.announce('original', null, null);
    await until('removed', () => c.statusText() === 'Status: Removed — head unit kept restarting');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [true, false]);
    c.enableMap();
    await until('sent', () => patch.received.some((m) => m.cmd === 'apply'));
    patch.recovered = null;
    patch.announce('patched', 'high', null);
    await until('patched', () => c.statusText() === 'Status: Patched');
    /* A head unit that refuses the tool, after an earlier restore: not supported first */
    const NOT = 'not supported on this car (head unit: unknown variant is not supported (no hwvariant= on the kernel command line))';
    patch.recovered = 2;
    patch.conflict = NOT;
    patch.announce('original', null, null);
    await until('refused first', () => c.statusText() === 'Status: Not supported on this head unit');
    assert.strictEqual(c.canEnable(), false);
    c.close();
});

test('a deferred patch offers a restart; one press reboots once', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    assert.strictEqual(c.restartNeeded(), false, 'no restart before a deferred patch');
    patch.announce('unknown', 'high', 'patch written; takes effect at the next head-unit start', 'deferred');
    await until('restart needed', () => c.restartNeeded());
    assert.strictEqual(c.statusText(), 'Status: Patched after restart');
    c.requestRestart();
    await until('reboot sent', () => patch.count('reboot') === 1);
    await until('restarting', () => c.restartText() === 'Restart: In progress');
    assert.strictEqual(c.restartRequested(), true);
    /* A second press does not send another reboot. */
    c.requestRestart();
    await sleep(50);
    assert.strictEqual(patch.count('reboot'), 1, 'the restart is sent once');
    assert.strictEqual(patch.reboots, 1, 'the daemon reboots once');
    c.close();
});

test('no restart button when carplay restarts at once (never deferred)', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    /* An apply that restarts carplay reports carplay "restarted", never
     * "deferred": the restart is not needed. */
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: SIZE, safe: null, carplay: 'restarted' });
    await until('patched', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    assert.strictEqual(c.restartNeeded(), false);
    c.requestRestart();
    await sleep(50);
    assert.strictEqual(patch.count('reboot'), 0, 'no reboot is sent when none is needed');
    c.close();
});

test('a refused restart reply clears the asked flag so the button returns', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.announce('unknown', 'high', 'patch written; takes effect at the next head-unit start', 'deferred');
    await until('restart needed', () => c.restartNeeded());
    /* The daemon refuses this request (a restart is already underway); its
     * reply carries no status, so the deferred state is unchanged. */
    patch._rebooting = true;
    c.requestRestart();
    await until('requested', () => c.restartRequested());
    await until('cleared', () => !c.restartRequested());
    assert.strictEqual(c.restartNeeded(), true, 'still deferred, so the button is offered again');
    assert.strictEqual(patch.reboots, 0, 'the refused request reboots nothing');
    c.close();
});

test('Remove patch while something of ours is on disk, pending too; greyed otherwise and while any change runs', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.patchStatus);
    const cases = [
        [{ state: 'unknown', pending: 'apply', carplay: 'deferred', removable: true }, true],
        [{ state: 'unknown', pending: 'revert', carplay: 'deferred', removable: false }, false],
        [{ state: 'patched', removable: true }, true],
        [{ state: 'unknown', removable: true }, true],
        [{ state: 'error', removable: true }, true],
        [{ state: 'original', conflict: 'carplay was modified by something else', removable: true }, true],
        [{ state: 'original', removable: false }, false],
        [{ state: 'original', removable: undefined }, false],
        [{ state: 'patched', removable: undefined }, true],
        [{ state: 'unknown', pending: 'apply', carplay: 'deferred', removable: undefined }, false],
    ];
    for (const [s, can] of cases) {
        patch.pending = s.pending || null;
        patch.conflict = s.conflict || null;
        patch.removable = s.removable;
        patch.announce(s.state, 'high', null, s.carplay);
        await until(JSON.stringify(s), () => c.patchStatus && c.patchStatus.state === s.state && c.patchStatus.removable === s.removable &&
            (c.patchStatus.pending || null) === (s.pending || null));
        assert.strictEqual(c.canDisable(), can, JSON.stringify(s));
    }
    c.close();
});

test('the turn card: a pick shown at once, then as the render says; the one shown or a greyed one sends nothing', async (render, patch) => {
    const c = control();
    c.open();
    await until('the card at the top', () => c.turnCard() === 'top' && c.canSetTurnCard());
    c.setTurnCard('off');
    assert.strictEqual(c.turnCard(), 'off', 'at once');
    await until('the render has it', () => render.turnCard === 'off' && c.renderStatus.turn_card === 'off' && c.turnCard() === 'off');
    ['off', 'left', 'phone', undefined].forEach((mode) => c.setTurnCard(mode));
    c.setTurnCard('bottom');
    await until('below the arrow', () => render.turnCard === 'bottom' && c.turnCard() === 'bottom');
    assert.deepStrictEqual(render.received.filter((m) => m.cmd === 'turn_card'), [{ cmd: 'turn_card', mode: 'off' }, { cmd: 'turn_card', mode: 'bottom' }],
        'the one shown or an unknown one: nothing sent');
    render.cluster = 0;
    render.announce(render.state, render.reason);
    await until('the map off on the cluster: greyed', () => !c.canSetTurnCard());
    c.setTurnCard('top');
    await sleep(50);
    assert.strictEqual(render.received.filter((m) => m.cmd === 'turn_card').length, 2, 'greyed: nothing sent');
    render.turnCard = null;
    render.cluster = 1;
    render.announce(render.state, render.reason);
    await until('a render without the card: none, greyed', () => c.turnCard() === null && !c.canSetTurnCard());
    c.close();
});

test('a CarPlay card has no overlay, example or manoeuvre hint; a phone switch clears an outstanding choice', async (render) => {
    const c = control();
    render.carplayCard = 0;
    render.turnCardBlocked = 'off';
    c.open();
    await until('CarPlay ready', () => c.hasPhoneCard() && c.turnCard() === 'top');
    c.setTurnCard('phone');
    assert.strictEqual(c.turnCard(), 'phone');
    await until('the phone in charge', () => c.renderStatus.carplay_card === 1);
    assert.strictEqual(c.turnCard(), 'phone');
    assert.strictEqual(c.turnCardHint(), '');
    assert(!c.canShowTurnCardExample());
    c.showTurnCardExample();
    c.setTurnCard('phone');
    c.setTurnCard('off');
    await until('off, including the phone', () => c.renderStatus.carplay_card === 0 && c.turnCard() === 'off');
    assert.strictEqual(render.count('maneuver'), 0);
    assert.strictEqual(render.count('turn_card'), 2);
    c.setTurnCard('phone');
    c._onRender({ ev: 'status', turn_card: 'bottom', cluster: 1 });
    assert(!c.hasPhoneCard());
    assert.strictEqual(c.turnCard(), 'bottom');
    c.close();
});

test('while any operation runs, every operation is greyed and nothing is sent', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.patchStatus);
    patch.res = SIZE;
    patch.announce('patched', 'high', null);
    await until('idle', () => c.canDisable() && c.canRestartMap());
    const all = () => [c.canEnable(), c.canDisable(), c.canRestartMap(), c.canRestart()];
    for (const busy of ['carplay', 'map', 'restart']) {
        patch._broadcast(Object.assign(patch._status(), { busy, carplay: 'deferred' }));
        await until(busy, () => c.patchStatus.busy === busy);
        assert.deepStrictEqual(all(), [false, false, false, false], busy);
        c.enableMap();
        c.disableMap();
        c.restartMap();
        c.requestRestart();
    }
    await sleep(80);
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd !== 'status'), [], 'nothing sent');
    patch._broadcast(patch._status());
    await until('idle again', () => c.canDisable() && c.canRestartMap());
    c.close();
});

test('Restart cluster map: one command a press; a line for each step and for what came of it, gone once patchd is idle again', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.patchStatus && c.connectedRender());
    patch.res = SIZE;
    patch.announce('patched', 'high', null);
    await until('offered', () => c.canRestartMap());
    assert.strictEqual(c.mapRestartText(), '', 'nothing to say before a press');
    c.restartMap();
    assert.strictEqual(c.canRestartMap(), false, 'greyed from the press on');
    assert.strictEqual(c.mapRestartText(), 'Map restart: Restarting the map…', 'said at once');
    c.restartMap();
    await until('the map step', () => c.patchStatus.busy === 'map');
    assert.strictEqual(c.mapRestartText(), 'Map restart: Restarting the map…');
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd !== 'status'), [{ cmd: 'map-restart' }], 'sent once');
    patch.mapStep('carplay');
    await until('the CarPlay step', () => c.mapRestartText() === 'Map restart: Reconnecting CarPlay…');
    for (const [result, text] of [['shown', 'The map is back'], ['held', 'The map runs, but the cluster shows something else'],
        ['no-phone', 'Done — connect your phone'], ['head-unit', 'Did not help — restart the head unit']]) {
        patch.mapEnd(result);
        await until(result, () => c.mapRestartText() === `Map restart: ${text}`);
        assert.strictEqual(c.canRestartMap(), true, `${result}: may be pressed again`);
        assert.strictEqual(c.restartNeeded(), result === 'head-unit', `${result}: the head-unit restart`);
        assert.strictEqual(c.statusText(), 'Status: Patched', 'CarPlay\'s line is its own');
    }
    patch.mapRestart = { state: 'idle' };
    patch.announce('patched', 'high', null);
    await until('nothing left to say', () => c.mapRestartText() === '');
    c.close();
});

test('Restart cluster map: did not help, so the head unit may be restarted though no change waits', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.patchStatus);
    patch.res = SIZE;
    patch.announce('patched', 'high', null);
    await until('patched', () => c.canRestartMap() && !c.restartNeeded());
    patch.mapEnd('head-unit');
    await until('offered', () => c.canRestart());
    assert.strictEqual(c.mapNeedsHeadUnit(), true);
    c.requestRestart();
    await until('rebooted', () => patch.reboots === 1);
    c.close();
});

test('Restart cluster map: offered with the render gone; the map line says Starting meanwhile', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.patchStatus && c.connectedRender());
    patch.res = SIZE;
    patch.announce('patched', 'high', null);
    await until('patched', () => c.canRestartMap());
    await render.close();
    await until('the render gone', () => c.mapText() === 'Cluster map: Unavailable');
    assert.strictEqual(c.canRestartMap(), true, 'the very case it is for');
    c.restartMap();
    await until('starting', () => c.patchStatus.busy === 'map');
    assert.strictEqual(c.mapText(), 'Cluster map: Starting…');
    await render.listen();
    await until('connected again', () => c.connectedRender());
    c.close();
});

test('Restart cluster map: greyed without the patch in effect, with the map off on the cluster, and with a patchd before it', async (render, patch) => {
    const c = control();
    assert.strictEqual(c.canRestartMap(), false, 'closed');
    c.open();
    await until('connected', () => c.patchStatus && c.connectedRender());
    assert.strictEqual(c.canRestartMap(), false, 'no patch');
    patch.res = SIZE;
    patch.announce('patched', 'high', null);
    await until('patched', () => c.canRestartMap());
    c.showOn('off');
    await until('off', () => c.clusterOn() === false && render.cluster === 0);
    assert.strictEqual(c.canRestartMap(), false, 'the map is off on the cluster');
    c.showOn('cluster');
    await until('on', () => c.canRestartMap());
    patch.mapRestart = undefined;
    patch.announce('patched', 'high', null);
    await until('an older patchd', () => !('map_restart' in c.patchStatus));
    assert.strictEqual(c.canRestartMap(), false);
    c.restartMap();
    await sleep(50);
    assert.strictEqual(patch.count('map-restart'), 0, 'nothing sent');
    c.close();
});

test('Restart cluster map: a press patchd refuses, or one its end never answered, is offered again', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.patchStatus);
    patch.res = SIZE;
    patch.announce('patched', 'high', null);
    await until('offered', () => c.canRestartMap());
    patch.mapRefuse = 'patchd is stopping';
    c.restartMap();
    assert.strictEqual(c.canRestartMap(), false);
    await until('refused', () => c.canRestartMap() && c.mapRestartText() === '');
    patch.mute = true;
    c.restartMap();
    await until('asked', () => patch.count('map-restart') === 2);
    patch.mute = false;
    patch.dropClients();
    await until('connected again', () => c.canRestartMap() && c.mapRestartText() === '');
    c.close();
});

test('a refused command changes nothing', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.patchStatus);
    patch.res = SIZE;
    patch.announce('patched', 'high', null);
    await until('on', () => c.statusText() === 'Status: Patched');
    const lines = [c.statusText(), c.canEnable(), c.canDisable()];
    patch._broadcast({ ev: 'refused', cmd: 'revert', reason: 'another operation is running' });
    await sleep(50);
    assert.deepStrictEqual([c.statusText(), c.canEnable(), c.canDisable()], lines);
    c.close();
});

test('before the daemon runs: a marker with an earlier boot\'s id is done, one without a boot id counts', async () => {
    const boot = `${PENDING}.boot`;
    fs.writeFileSync(boot, 'boot-2\n');
    const c = new WazeClusterControl({ renderPath: RSOCK, patchPath: PSOCK, pendingPath: PENDING, bootIdPath: boot, retryMs: 100 });
    assert.strictEqual(c.statusText(), 'Status: Connecting…');
    c.open();
    await until('patch absent', () => c.patch.link === 'absent');
    assert.strictEqual(c.statusText(), 'Status: Unavailable');
    fs.writeFileSync(PENDING, JSON.stringify({ action: 'apply', boot: 'boot-2' }) + '\n');
    assert.strictEqual(c.statusText(), 'Status: Patched after restart');
    fs.writeFileSync(PENDING, JSON.stringify({ action: 'apply', boot: 'boot-1' }) + '\n');
    assert.strictEqual(c.statusText(), 'Status: Unavailable', 'an earlier boot\'s marker');
    /* an older patchd's marker, no boot id, however old it looks */
    fs.writeFileSync(PENDING, JSON.stringify({ action: 'revert' }) + '\n');
    fs.utimesSync(PENDING, Date.now() / 1000 - 86400, Date.now() / 1000 - 86400);
    assert.strictEqual(c.statusText(), 'Status: Removed after restart');
    fs.unlinkSync(boot);
    c.close();
});

test('patchd 0.8.0: the bare busy of its restart and its failed restart', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.patchStatus);
    const old = (extra) => Object.assign({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: SIZE, safe: null }, extra);
    patch._broadcast(old({ state: 'unknown', carplay: 'deferred', pending: 'apply', reason: 'patch written; takes effect at the next head-unit start' }));
    await until('pending', () => c.statusText() === 'Status: Patched after restart' && c.canRestart());
    patch._broadcast({ ev: 'status', state: 'busy', reason: 'restarting the head unit' });
    await until('restarting', () => c.restartText() === 'Restart: In progress');
    assert.strictEqual(c.statusText(), 'Status: Patched after restart', 'CarPlay\'s line as it was');
    patch._broadcast({ ev: 'status', state: 'busy', reason: 'another operation is running' });
    await sleep(50);
    assert.strictEqual(c.statusText(), 'Status: Patched after restart', 'a refusal leaves it too');
    patch._broadcast(old({ state: 'error', reason: 'reboot failed: Command failed', carplay: 'deferred', pending: 'apply' }));
    await until('failed', () => c.restartText() === 'Restart: Failed, command failed');
    assert.deepStrictEqual([c.statusText(), c.canRestart()], ['Status: Patched after restart', true]);
    c.close();
});

test('a failed restart: its own line with a short reason, the limit greys the button, CarPlay\'s state as it was', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.pending = 'apply';
    patch.announce('unknown', 'high', 'patch written; takes effect at the next head-unit start', 'deferred');
    await until('pending', () => c.canRestart());
    const carplay = [c.statusText(), c.canEnable(), c.canDisable()];
    patch.rebootFails = 'refused';
    c.requestRestart();
    await until('failed', () => c.restartText() === 'Restart: Failed, not accepted' && !c.restartRequested());
    assert.deepStrictEqual([c.statusText(), c.canEnable(), c.canDisable()], carplay, 'CarPlay untouched by the failure');
    assert.strictEqual(c.canRestart(), true, 'a refused restart can be asked again');
    patch.rebootFails = 'stayed';
    c.requestRestart();
    await until('stayed', () => c.restartText() === 'Restart: Failed, the head unit stayed on — possible in 10 min');
    assert.strictEqual(c.canRestart(), false, 'held by the limit');
    assert.deepStrictEqual([c.statusText(), c.canEnable(), c.canDisable()], carplay);
    c.requestRestart();
    await sleep(50);
    assert.strictEqual(patch.count('reboot'), 2, 'nothing sent while held');
    patch.restart = { state: 'idle', possibleAt: Date.now() + 90000 };
    patch._broadcast(patch._status());
    await until('limit line', () => c.restartText() === 'Restart: Possible in 2 min' && !c.canRestart());
    c.close();
});

test('capture texts; capture sends nothing while closing', async (render, patch) => {
    const c = control();
    const text = (capture) => { c.captureState = capture; return [c.captureButtonText(), c.captureText()]; };
    assert.deepStrictEqual(text({ state: 'unavailable' }), ['Start capture', 'Capture: Unavailable']);
    assert.deepStrictEqual(text({ state: 'closed' }), ['Start capture', 'Capture: Off']);
    assert.deepStrictEqual(text({ state: 'opening' }), ['Stop capture', 'Capture: Starting…']);
    assert.deepStrictEqual(text({ state: 'open' }), ['Stop capture', 'Capture: On']);
    assert.deepStrictEqual(text({ state: 'closing' }), ['Start capture', 'Capture: Stopping…']);
    assert.deepStrictEqual(text({ state: 'restore_failed', error: 'daemon unavailable' }), ['Start capture', 'Capture: Failed']);
    c.open();
    await until('connected', () => c.connectedPatch());
    c.captureState = { state: 'closing' };
    c.capture();
    await sleep(50);
    assert.strictEqual(patch.count('capture-start') + patch.count('capture-stop'), 0);
    c.close();
});

test('CarPlay Wi-Fi: the band patchd knows, the line to turn the iPhone\'s Wi-Fi off and on on 2.4 GHz only; nothing without either', async (render, patch) => {
    const c = control();
    c.open();
    await until('original', () => c.statusText() === 'Status: Not patched');
    assert.deepStrictEqual([c.wifiBand(), c.wifiText(), c.wifiHint()], [null, '', ''], 'no band');
    patch.setWifi({ band: '5', iface: 'p2p-wlan0-0', freq: 5785 });
    await until('5 GHz', () => c.wifiText() === 'CarPlay Wi-Fi: 5 GHz');
    assert.deepStrictEqual([c.wifiBand(), c.wifiHint()], ['5', '']);
    patch.setWifi({ band: '2.4', iface: 'p2p-wfd0-1', freq: 2437 });
    await until('2.4 GHz', () => c.wifiText() === 'CarPlay Wi-Fi: 2.4 GHz');
    assert.strictEqual(c.wifiHint(), 'Audio may cut out. On your iPhone, turn Wi-Fi off and on.');
    patch.setWifi({ band: '6', iface: 'p2p-wlan0-0', freq: 5955 });
    await until('a band the app does not know', () => c.wifiText() === '' && c.wifiHint() === '');
    patch.setWifi(null);
    await until('unknown', () => c.wifiBand() === null);
    patch.setWifi({ band: '2.4', iface: 'p2p-wlan0-1', freq: 2462 });
    await until('2.4 GHz again', () => c.wifiBand() === '2.4');
    patch.announce('patched', 'high', null);
    await until('a status of another change keeps it', () => c.statusText() === 'Status: Patched');
    assert.strictEqual(c.wifiBand(), '2.4');
    await patch.close();
    await until('patchd gone', () => !c.connectedPatch());
    assert.deepStrictEqual([c.wifiBand(), c.wifiText(), c.wifiHint()], [null, '', ''], 'patchd gone: no band');
    c.close();
});

test('map layouts: the line while one waits for the next phone connection; none from a tool before it or without patchd', async (render, patch) => {
    const c = control();
    c.open();
    await until('original', () => c.statusText() === 'Status: Not patched');
    assert.strictEqual(c.layoutsPendingText(), '', 'a tool without the field: no line');
    patch.setLayoutsPending(true);
    await until('pending', () => c.layoutsPendingText() === 'Map layouts: Applies at next phone connection');
    patch.setLayoutsPending(false);
    await until('applied', () => c.layoutsPendingText() === '');
    patch.setLayoutsPending(true);
    await until('pending again', () => c.layoutsPendingText() !== '');
    await patch.close();
    await until('patchd gone', () => !c.connectedPatch());
    assert.strictEqual(c.layoutsPendingText(), '', 'patchd gone: no line');
    c.close();
});

test('the turn card example: its end timer cleared when the page closes', async (render, patch) => {
    const c = control();
    c.open();
    await until('the card at the top', () => c.canShowTurnCardExample());
    c.showTurnCardExample();
    await until('the example sent', () => (render.maneuvers || []).length === 1);
    assert(c._turnCardExample, 'its end timed');
    c.close();
    assert.strictEqual(c._turnCardExample, null, 'its end timer cleared');
});

test('CarPlay Wi-Fi from a patchd before it: none', async (render, patch) => {
    const c = control();
    c.open();
    await until('original', () => c.statusText() === 'Status: Not patched');
    const older = patch._status();
    delete older.wifi;
    patch._broadcast(older);
    await sleep(50);
    assert.deepStrictEqual([c.wifiBand(), c.wifiText(), c.wifiHint()], [null, '', '']);
    c.close();
});

test('render unreachable while patched', async (render, patch) => {
    /* Only the patch daemon is up (the render socket is absent in this case). */
    const c = new WazeClusterControl({ renderPath: `/tmp/woc-none-${process.pid}.sock`, patchPath: PSOCK, retryMs: 100 });
    c.open();
    await until('patch up', () => c.connectedPatch());
    patch.announce('patched', 'high', null);
    await until('map unavailable', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Unavailable');
    assert.strictEqual(c.connectedRender(), false);
    c.close();
});

test('logs: before the logs service runs, unavailable and nothing to save', async () => {
    const l = new LogsControl({ path: LSOCK, retryMs: 50 });
    l.open();
    assert.strictEqual(l.statusText(), 'Saved logs: Connecting…');
    await until('absent', () => l.socket.link === 'absent');
    assert.strictEqual(l.statusText(), 'Saved logs: Unavailable');
    assert.strictEqual(l.canSave(), false);
    assert.strictEqual(l.url(), null);
    assert.strictEqual(l.urlText(), 'Address: —');
    assert.deepStrictEqual(l.rows(), ['', '', '', '', '']);
    l.close();
});

test('Cluster map colours: none from a patchd without them and while the hooks are off or not known; auto, day or night set, applied by patchd',
    async (render, patch) => {
        const c = control();
        c.open();
        await until('connected', () => c.patchStatus);
        assert.deepStrictEqual([c.carplayView(), c.mapColours(), c.canSetCarplayView()], [null, null, false], 'a patchd without it');
        c.setMapColours('day');
        for (const [supported, why] of [[null, null], [false, 'no colour mode function found']]) {
            patch.setCarplayView({ colours: 'night', supported, hooks_why: why });
            await until(`supported ${supported}`, () => c.carplayView() && c.carplayView().supported === supported);
            assert.deepStrictEqual([c.mapColours(), c.canSetCarplayView()], [null, false], `supported ${supported}`);
            c.setMapColours('day');
        }
        await sleep(30);
        assert.strictEqual(patch.count('carplay-view'), 0, 'nothing sent while greyed');
        patch.setCarplayView({ colours: 'auto', supported: true, hooks_why: null });
        await until('hooks on', () => c.canSetCarplayView());
        assert.strictEqual(c.mapColours(), 'auto');
        c.setMapColours('auto');
        c.setMapColours('dusk');
        c.setMapColours(undefined);
        await sleep(30);
        assert.strictEqual(patch.count('carplay-view'), 0, 'the colours shown or an unknown value: nothing sent');
        patch.viewMute = true;
        c.setMapColours('day');
        assert.strictEqual(c.mapColours(), 'day', 'the asked colours at once');
        c.setMapColours('night');
        assert.strictEqual(c.mapColours(), 'night', 'a second pick over the asked ones');
        await until('both sent', () => patch.count('carplay-view') === 2);
        assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'carplay-view'),
            [{ cmd: 'carplay-view', colours: 'day' }, { cmd: 'carplay-view', colours: 'night' }]);
        patch.viewMute = false;
        patch._carplayView({ colours: 'day' }, [...patch._clients][0]);
        await sleep(30);
        assert.strictEqual(c.mapColours(), 'night', 'the asked colours kept while another change is unanswered');
        patch._carplayView({ colours: 'night' }, [...patch._clients][0]);
        await until('night from patchd', () => c.carplayView().colours === 'night' && c.mapColours() === 'night');
        c.setMapColours('auto');
        await until('auto from patchd', () => c.carplayView().colours === 'auto' && c.mapColours() === 'auto');
        c.close();
        assert.deepStrictEqual([c.carplayView(), c.mapColours()], [null, null], 'no value while closed');
    });

test('Cluster map colours: a change patchd refuses shows patchd\'s colours again', async (render, patch) => {
    const c = control();
    c.open();
    patch.carplayView = { colours: 'day', supported: true, hooks_why: null };
    await until('hooks on', () => c.canSetCarplayView());
    patch.viewMute = true;
    c.setMapColours('night');
    assert.strictEqual(c.mapColours(), 'night');
    [...patch._clients][0].write(JSON.stringify({ ev: 'carplay-view-reply', ok: false, reason: 'saving failed: EROFS' }) + '\n');
    await until('patchd\'s again', () => c.mapColours() === 'day');
    c.close();
});

test('Same Apple Maps view on both screens: greyed from a patchd without it and while the hooks do not run; the tick patchd\'s, marked until a connection has it; ' +
    'the line while patchd turned it off, gone once ticked again', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.patchStatus);
    assert.deepStrictEqual([c.sameView(), c.sameViewText(), c.sameViewDroppedText()], [null, 'Same Apple Maps view on both screens', ''], 'a patchd without it');
    c.toggleSameView();
    patch.setCarplayView({ colours: 'auto', same_view: 1, dropped: false, supported: false, hooks_why: 'x', panels_info: 0 });
    await until('the hooks off', () => c.carplayView() && c.carplayView().supported === false);
    assert.deepStrictEqual([c.sameView(), c.sameViewText(), c.canSetCarplayView()], [null, 'Same Apple Maps view on both screens', false], 'greyed, unticked, unmarked');
    c.toggleSameView();
    await sleep(30);
    assert.strictEqual(patch.count('carplay-view'), 0, 'nothing sent while greyed');
    patch.setCarplayView({ same_view: 0, supported: true, hooks_why: null, panels_info: null });
    await until('hooks on', () => c.canSetCarplayView());
    assert.deepStrictEqual([c.sameView(), c.sameViewText()], [false, 'Same Apple Maps view on both screens'], 'no connection yet: unmarked');
    patch.viewMute = true;
    c.toggleSameView();
    assert.deepStrictEqual([c.sameView(), c.sameViewText()], [true, 'Same Apple Maps view on both screens'], 'ticked at once');
    await until('sent', () => patch.count('carplay-view') === 1);
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'carplay-view'), [{ cmd: 'carplay-view', same_view: 1 }]);
    patch.viewMute = false;
    patch._carplayView({ same_view: 1 }, [...patch._clients][0]);
    await until('patchd has it', () => c.carplayView().same_view === 1);
    patch.setCarplayView({ panels_info: 0 });
    await until('the connection has the other', () => c.sameViewText() === 'Same Apple Maps view on both screens (from next connection)');
    patch.setCarplayView({ panels_info: 1 });
    await until('the connection has it', () => c.sameViewText() === 'Same Apple Maps view on both screens');
    c.toggleSameView();
    await until('unticked, the connection has the other', () => c.carplayView().same_view === 0 &&
        c.sameView() === false && c.sameViewText() === 'Same Apple Maps view on both screens (from next connection)');
    /* patchd turns it off */
    patch.setCarplayView({ same_view: 0, dropped: true, panels_info: 1 });
    await until('the line', () => c.sameViewDroppedText() === 'Turned off: CarPlay kept disconnecting');
    assert.strictEqual(c.sameView(), false);
    patch.viewMute = true;
    c.toggleSameView();
    assert.deepStrictEqual([c.sameView(), c.sameViewDroppedText()], [true, ''], 'ticked again: no line');
    patch.viewMute = false;
    patch._carplayView({ same_view: 1 }, [...patch._clients][0]);
    await until('dropped cleared', () => c.carplayView().dropped === false && c.sameView() === true && c.sameViewDroppedText() === '');
    patch.setCarplayView({ supported: null });
    await until('the hooks not known', () => !c.canSetCarplayView());
    assert.deepStrictEqual([c.sameView(), c.sameViewDroppedText()], [null, ''], 'greyed: no tick, no line');
    c.close();
});

test('logs: Save logs saves once, then lists the archive; the address and QR text follow the service', async () => {
    const logs = new FakeLogs(LSOCK);
    await logs.listen();
    try {
        const l = new LogsControl({ path: LSOCK, retryMs: 50 });
        l.open();
        await until('state', () => l.state);
        assert.strictEqual(l.statusText(), 'Saved logs: None');
        assert.strictEqual(l.urlText(), `Address: ${logs.url}`);
        assert.strictEqual(l.canSave(), true);
        l.save();
        await until('saving', () => l.statusText() === 'Saved logs: Saving…');
        assert.strictEqual(l.canSave(), false, 'no second save while one runs');
        await until('saved', () => l.statusText() === 'Saved logs: 1');
        assert.strictEqual(logs.count('save'), 1);
        assert.strictEqual(l.rows()[0], '2026-11-03 07:00:00 UTC · 412 KB');
        assert.deepStrictEqual(l.rows().slice(1), ['', '', '', '']);
        logs.url = null;
        logs.announce();
        await until('hotspot off', () => l.urlText() === 'Address: Wi-Fi hotspot off');
        assert.strictEqual(l.url(), null);
        logs.failWith = 'no-space';
        l.save();
        await until('no space', () => l.statusText() === 'Saved logs: Not enough space');
        logs.failWith = 'too-large';
        l.save();
        await until('too large', () => l.statusText() === 'Saved logs: Too large to save');
        l.close();
        await until('closed', () => logs._clients.size === 0);
        assert.strictEqual(l.state, null);
        l.save();
        await sleep(50);
        assert.strictEqual(logs.count('save'), 3, 'nothing sent once closed');
    } finally {
        await logs.close();
        try { fs.unlinkSync(LSOCK); } catch (e) { /* gone */ }
    }
});

async function main() {
    let failed = 0;
    for (const t of tests) {
        const needsServers = t.fn.length > 0;
        const render = new FakeRender(RSOCK);
        const patch = new FakePatch(PSOCK);
        if (needsServers) {
            await render.listen();
            await patch.listen();
        }
        try {
            await t.fn(render, patch);
            console.log(`ok   ${t.name}`);
        } catch (err) {
            failed++;
            console.log(`FAIL ${t.name}\n     ${err && err.stack}`);
        } finally {
            if (needsServers) {
                await render.close();
                await patch.close();
            }
            [RSOCK, PSOCK, PENDING].forEach((p) => {
                try {
                    fs.unlinkSync(p);
                } catch (e) {
                    /* gone */
                }
            });
        }
    }
    console.log(`${tests.length - failed}/${tests.length} passed`);
    process.exit(failed ? 1 : 0);
}

main();
