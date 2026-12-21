// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Drives src/car_inputs.js with fake SOME/IP proxies and a fake clock.
 *
 *   node tools/test_car.js
 *
 * Covers: the selector's position from either gearbox field, by name or by
 * number, strict about P (N or P not told apart is not P; two fields that
 * disagree are not P; moving is not P); the speed's scaling; a position found
 * in whatever shape the field has, at the scaling that puts it in California,
 * a destination never taken for it; a value split into the signals a button
 * can be told by; a steering wheel button learned (one, or two pressed
 * together), a release, the roller's turning and "no signal" never learned,
 * the learning ending by itself; the learned button firing once a press, not
 * while held, not twice in a row, a pair only while both are down; what the
 * app sends the map service: the position once a second while it is fresh
 * (kept while the car stands, dropped while it moves and the position does
 * not), the video asked for once a second while wanted, only at rest, off the
 * moment the car moves, and refused while moving; the button and the wanted
 * video kept in their files; proxies that fail or lack a field.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const car = require('../src/car_inputs.js');
const { CarInputs, Buttons, stageOf, selectionStage, kmhOf, fixOf, expand, describe } = car;

let failed = 0, count = 0;
const pending = [];
function test(name, fn) {
    pending.push(() => Promise.resolve().then(fn).then(() => { count++; console.log(`ok   ${name}`); },
        (e) => { failed++; console.log(`FAIL ${name}\n     ${e && e.stack || e}`); }));
}

/* ---- pure ------------------------------------------------------------------ */
test('the selector from statusGearboxDrive: names or wire numbers, P R N D', () => {
    assert.strictEqual(stageOf({ statusActualStageDrive: 'P' }), 'P');
    assert.strictEqual(stageOf({ statusActualStageDrive: 1 }), 'P');
    assert.strictEqual(stageOf({ statusActualStageDrive: 2 }), 'R');
    assert.strictEqual(stageOf({ statusActualStageDrive: 3 }), 'N');
    assert.strictEqual(stageOf({ statusActualStageDrive: 'D' }), 'D');
    assert.strictEqual(stageOf({ statusActualStageDrive: 7 }), undefined);
    assert.strictEqual(stageOf(null), undefined);
});

test('the selector from DataPowerTrain2: P is 3; N or P not told apart is not P; a gear is D', () => {
    assert.strictEqual(selectionStage({ statusGearSelectionDrive: 3 }), 'P');
    assert.strictEqual(selectionStage({ statusGearSelectionDrive: 'P' }), 'P');
    assert.strictEqual(selectionStage({ statusGearSelectionDrive: 1 }), 'N');
    assert.strictEqual(selectionStage({ statusGearSelectionDrive: 'R' }), 'R');
    assert.strictEqual(selectionStage({ statusGearSelectionDrive: 4 }), undefined);
    assert.strictEqual(selectionStage({ statusGearSelectionDrive: 'NP' }), undefined);
    assert.strictEqual(selectionStage({ statusGearSelectionDrive: 7 }), 'D');
    assert.strictEqual(selectionStage({ statusGearSelectionDrive: '_3' }), 'D');
    assert.strictEqual(selectionStage({ statusGearSelectionDrive: 0 }), undefined);
});

test('the speed: 1/64 km/h a step, 65535 no value', () => {
    assert.strictEqual(kmhOf({ speedVehicleCentreOfGravity: 6400 }), 100);
    assert.strictEqual(kmhOf({ speedVehicleCentreOfGravity: 0 }), 0);
    assert.strictEqual(kmhOf({ speedVehicleCentreOfGravity: 65535 }), null);
    assert.strictEqual(kmhOf({}), null);
});

test('a position: found by its names at any depth, scaled into California', () => {
    const k = 2147483648 / 180;
    let f = fixOf({ wgs84: { latitude: Math.round(34.0522 * k), longitude: Math.round(-118.2437 * k) } });
    assert(Math.abs(f.lat - 34.0522) < 1e-5 && Math.abs(f.lon + 118.2437) < 1e-5, JSON.stringify(f));
    f = fixOf({ pos: { lat: 340522000, lon: -1182437000 } });
    assert(Math.abs(f.lat - 34.0522) < 1e-6 && Math.abs(f.lon + 118.2437) < 1e-6, '1e-7 degrees');
    f = fixOf({ latitude: 38.58, longitude: -121.49 });
    assert(f.lat === 38.58 && f.lon === -121.49, 'degrees');
    /* the far corners, where the two integer scalings are closest */
    f = fixOf({ latitude: Math.round(41.9 * 1e7), longitude: Math.round(-124.2 * 1e7) });
    assert(Math.abs(f.lat - 41.9) < 1e-6, 'the north-west corner at 1e-7');
    f = fixOf({ latitude: Math.round(32.6 * k), longitude: Math.round(-114.5 * k) });
    assert(Math.abs(f.lat - 32.6) < 1e-5, 'the south-east corner at 2^31 per 180');
    assert.strictEqual(fixOf({ latitude: 0, longitude: 0 }), null, 'no fix yet');
    assert.strictEqual(fixOf({ speed: 3 }), null);
    assert.strictEqual(fixOf(null), null);
    /* outside California: still a position (the map has no roads there) */
    f = fixOf({ latitude: 48.137, longitude: 11.575 });
    assert(f && f.lat === 48.137);
});

test('a value as the signals a button is told by: one a member, nested ones as text', () => {
    assert.deepStrictEqual(expand('W.a', { x: 1, y: 'UP' }), [['W.a.x', '1'], ['W.a.y', 'UP']]);
    assert.deepStrictEqual(expand('W.a', 2), [['W.a', '2']]);
    assert.deepStrictEqual(expand('W.a', { s: { q: 1 } }), [['W.a.s', '{"q":1}']]);
    assert.deepStrictEqual(expand('W.a', null), []);
});

/* ---- the button ------------------------------------------------------------ */
const SKIP = 'SteeringWheelPushButton.statusSearchSwitch1.operationPushButtonAudioAutomaticTuningSteeringWheel';
const MENU = 'SteeringWheelPushButton.statusSpecialFunctionButton.operationPushButtonSpecialFunction';
const KNURL = 'SteeringWheelPushButton.statusRotaryPress.operationPushButtonKnurlSteeringWheel';
const STEPS = 'SteeringWheelPushButton.statusRotarySteps.operationStepsKnurlSteeringWheel';

function buttons() {
    const b = new Buttons();
    const seen = { press: 0, learned: [], timeout: 0 };
    b.on('press', () => { seen.press++; });
    b.on('learned', (x) => seen.learned.push(x));
    b.on('learn-timeout', () => { seen.timeout++; });
    return { b, seen };
}

test('one button learned: the first signal to leave rest, its release not part of it', () => {
    const { b, seen } = buttons();
    b.feed(SKIP, '0', 0);
    b.feed(MENU, 'TASTER_NICHT_GEDRUECKT', 0);
    b.startLearn(1000);
    assert.strictEqual(b.learning(), true);
    b.feed(SKIP, '2', 1500);
    b.feed(SKIP, '0', 1700);
    b.tick(1800);
    assert.strictEqual(seen.learned.length, 0, 'the pair\'s window still open');
    b.tick(2300);
    assert.deepStrictEqual(seen.learned, [[{ key: SKIP, value: '2' }]]);
    assert.strictEqual(b.learning(), false);
    assert.deepStrictEqual(b.binding(), [{ key: SKIP, value: '2' }]);
});

test('two buttons pressed together are learned as a pair', () => {
    const { b, seen } = buttons();
    b.feed(MENU, 'TASTER_NICHT_GEDRUECKT', 0);
    b.feed(KNURL, 'RAENDELRAD_NICHT_GEDRUECKT', 0);
    b.startLearn(1000);
    b.feed(MENU, 'TASTER_GEDRUECKT', 2000);
    b.feed(KNURL, 'RAENDELRAD_GEDRUECKT', 2300);
    b.feed(KNURL, 'RAENDELRAD_NICHT_GEDRUECKT', 2500);
    b.tick(2800);
    assert.deepStrictEqual(seen.learned[0], [{ key: MENU, value: 'TASTER_GEDRUECKT' }, { key: KNURL, value: 'RAENDELRAD_GEDRUECKT' }]);
});

test('never learned: the roller turning, "no signal", a signal back at rest; a third button of a press', () => {
    const { b, seen } = buttons();
    b.feed(SKIP, '0', 0);
    b.startLearn(1000);
    b.feed(STEPS, '128', 1100);
    b.feed(SKIP, '3', 1200);
    b.feed(SKIP, 'SIGNAL_UNBEFUELLT', 1250);
    b.feed(MENU, 'SIGNAL_UNGUELTIG', 1300);
    b.feed(SKIP, '0', 1400);
    b.tick(5000);
    assert.strictEqual(seen.learned.length, 0);
    b.feed(SKIP, '1', 6000);
    b.feed(MENU, 'TASTER_GEDRUECKT', 6100);
    b.feed(KNURL, 'RAENDELRAD_GEDRUECKT', 6200);
    b.tick(6800);
    assert.strictEqual(seen.learned[0].length, 2, 'two at most');
});

test('learning ends by itself with nothing pressed, the earlier button kept', () => {
    const { b, seen } = buttons();
    b.setBinding([{ key: SKIP, value: '2' }]);
    b.startLearn(1000);
    b.tick(1000 + car.LEARN_MS - 1);
    assert.strictEqual(b.learning(), true);
    b.tick(1000 + car.LEARN_MS);
    assert.strictEqual(b.learning(), false);
    assert.strictEqual(seen.timeout, 1);
    assert.deepStrictEqual(b.binding(), [{ key: SKIP, value: '2' }]);
});

test('the learned button fires at its second press within the double press window: not at one press, not while held, not at a slow second one', () => {
    const { b, seen } = buttons();
    b.setBinding([{ key: SKIP, value: '2' }]);
    b.feed(SKIP, '0', 0);
    b.feed(SKIP, '2', 1000);
    b.feed(SKIP, '2', 1100);
    b.feed(SKIP, '0', 1200);
    assert.strictEqual(seen.press, 0, 'one press does its own job only');
    b.feed(SKIP, '2', 1000 + car.DOUBLE_MS + 1);
    b.feed(SKIP, '0', 1900);
    assert.strictEqual(seen.press, 0, 'too slow: a first press again');
    b.feed(SKIP, '2', 2000);
    assert.strictEqual(seen.press, 1, 'the second press in time');
    b.feed(SKIP, '0', 2100);
    b.feed(SKIP, '2', 2200);
    assert.strictEqual(seen.press, 1, 'a third press is a first one');
    b.feed(SKIP, '0', 2300);
    b.feed(SKIP, '2', 2400);
    assert.strictEqual(seen.press, 2, 'four presses: two double presses');
    b.feed(SKIP, '0', 2500);
    b.feed(SKIP, '1', 9000);
    b.feed(SKIP, '0', 9100);
    b.feed(SKIP, '1', 9200);
    assert.strictEqual(seen.press, 2, 'the other way is another button');
});

test('a pair fires only while both are down; the press that taught it does not fire', () => {
    const { b, seen } = buttons();
    b.feed(MENU, 'TASTER_NICHT_GEDRUECKT', 0);
    b.feed(KNURL, 'RAENDELRAD_NICHT_GEDRUECKT', 0);
    b.startLearn(100);
    b.feed(MENU, 'TASTER_GEDRUECKT', 200);
    b.feed(KNURL, 'RAENDELRAD_GEDRUECKT', 300);
    b.tick(1000);
    assert.strictEqual(seen.learned.length, 1);
    /* still held from the lesson */
    b.feed(KNURL, 'RAENDELRAD_GEDRUECKT', 1100);
    assert.strictEqual(seen.press, 0);
    b.feed(MENU, 'TASTER_NICHT_GEDRUECKT', 1200);
    b.feed(KNURL, 'RAENDELRAD_NICHT_GEDRUECKT', 1250);
    b.feed(MENU, 'TASTER_GEDRUECKT', 5000);
    assert.strictEqual(seen.press, 0, 'one of the two');
    b.feed(KNURL, 'RAENDELRAD_GEDRUECKT', 5100);
    assert.strictEqual(seen.press, 0, 'the pair once');
    b.feed(KNURL, 'RAENDELRAD_NICHT_GEDRUECKT', 5200);
    b.feed(KNURL, 'RAENDELRAD_GEDRUECKT', 5300);
    assert.strictEqual(seen.press, 1, 'the pair twice');
});

test('a button in words', () => {
    assert.strictEqual(describe([{ key: SKIP, value: '2' }]), 'Skip up');
    assert.strictEqual(describe([{ key: SKIP, value: 'SUCHLAUF_ABWAERTS_MENUE_SKIP_LINKS' }]), 'Skip down');
    assert.strictEqual(describe([{ key: MENU, value: 'TASTER_GEDRUECKT' }, { key: KNURL, value: 'RAENDELRAD_GEDRUECKT' }]), 'Menu button + Roller press');
    assert.strictEqual(describe([{ key: 'Light.IndicatorSteeringColumn.operationColumnStalks', value: '4' }]), 'BC button');
    assert.strictEqual(describe([{ key: 'SteeringWheelPushButton.statusNew.operationSomething', value: '1' }]), 'operationSomething 1');
    assert.strictEqual(describe(null), '');
});

/* ---- the whole: fake proxies ------------------------------------------------- */
class Field {
    constructor(value, opts) {
        this.value = value;
        this.subs = [];
        if (opts && opts.noGet) this.getValue = undefined;
    }
    subscribe(fn) { this.subs.push(fn); return Promise.resolve(); }
    getValue() { return this.value === undefined ? Promise.reject(new Error('no value')) : Promise.resolve(this.value); }
    set(v) { this.value = v; this.subs.forEach((fn) => fn(v)); }
}

function world(opts) {
    const o = opts || {};
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woc-car-'));
    const fields = {
        'de.bmw.infotainment.controlelements.SteeringWheelPushButton': {
            statusSearchSwitch1: new Field({ operationPushButtonAudioAutomaticTuningSteeringWheel: 0 }),
            statusSpecialFunctionButton: new Field({ operationPushButtonSpecialFunction: 'TASTER_NICHT_GEDRUECKT' }),
            statusRotaryPress: new Field({ operationPushButtonKnurlSteeringWheel: 'RAENDELRAD_NICHT_GEDRUECKT' }),
            statusRotarySteps: new Field({ operationStepsKnurlSteeringWheel: 127 }),
            statusVolume: new Field({ operationVolume: 0 })
        },
        'de.bmw.body.Light': { IndicatorSteeringColumn: new Field({ operationColumnStalks: 0, operationTurnSignal: 0 }), statusLowBeam: new Field({ on: 0 }) },
        'de.bmw.infrastructure.VehicleInformation': {
            statusGearboxDrive: new Field({ statusActualStageDrive: 'P', statusActualGearDrive: 'N_OR_P' }),
            DataPowerTrain2: new Field({ statusGearSelectionDrive: 3 })
        },
        'de.bmw.infotainment.vehicle.Vehicle2': { statusCarSpeed2: new Field({ speedVehicleCentreOfGravity: 0 }) },
        'de.bmw.infotainment.navigation.Positioning': {
            currentPosition: new Field({ wgs84: { latitude: 0, longitude: 0 } }),
            lastDestination: new Field({ wgs84: { latitude: Math.round(37.77 * 1e7), longitude: Math.round(-122.42 * 1e7) } }),
            destinationPosition: new Field({ wgs84: { latitude: Math.round(36.6 * 1e7), longitude: Math.round(-121.9 * 1e7) } })
        }
    };
    (o.without || []).forEach((i) => delete fields[i]);
    const built = [];
    const builders = {
        buildTypedProxy(iface) {
            built.push(iface);
            if (!fields[iface]) return Promise.reject(new Error('no such interface'));
            const p = Object.assign({ init: () => Promise.resolve(), waitUntilAvailable: () => Promise.resolve(), _private: { subscribe() {} } }, fields[iface]);
            return Promise.resolve(p);
        }
    };
    const sent = [], notes = [];    /* notes: the app's log lines for the service's journal, apart */
    let now = 1000000, up = o.up !== false;
    const logs = [];
    const c = new CarInputs({
        builders, log: { info: (m) => logs.push(m), warn: (m) => logs.push(`W ${m}`) },
        send: (m) => { if (up) (m.cmd === 'note' ? notes : sent).push(m); }, connected: () => up,
        dataDir: path.join(dir, 'data'), stateDir: path.join(dir, 'state'), now: () => now, timers: false, catalog: o.catalog || null
    });
    const at = (iface, name) => fields[iface][name];
    return {
        c, sent, notes, logs, built, dir, fields, at,
        wheel: (name) => at('de.bmw.infotainment.controlelements.SteeringWheelPushButton', name),
        gear: (stage, sel) => {
            at('de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive').set({ statusActualStageDrive: stage });
            if (sel !== undefined) at('de.bmw.infrastructure.VehicleInformation', 'DataPowerTrain2').set({ statusGearSelectionDrive: sel });
        },
        speed: (kmh) => at('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2').set({ speedVehicleCentreOfGravity: kmh * 64 }),
        pos: (lat, lon) => at('de.bmw.infotainment.navigation.Positioning', 'currentPosition')
            .set({ wgs84: { latitude: Math.round(lat * 1e7), longitude: Math.round(lon * 1e7) } }),
        tick: (ms) => { now += ms === undefined ? 1000 : ms; c.tick(); },
        advance: (ms) => { now += ms; },
        link: (v) => { up = v; },
        clear: () => { sent.length = 0; }
    };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

test('at start: every interface asked for one at a time, the car at rest, no video, nothing sent yet', async () => {
    const w = world();
    w.c.start();
    await settle();
    assert.deepStrictEqual(w.built.slice().sort(), ['de.bmw.body.Light', 'de.bmw.infotainment.controlelements.SteeringWheelPushButton',
        'de.bmw.infotainment.navigation.Positioning', 'de.bmw.infotainment.vehicle.Vehicle2', 'de.bmw.infrastructure.VehicleInformation']);
    assert.strictEqual(w.c.parked(), true);
    assert.strictEqual(w.c.videoWanted(), false);
    w.tick();
    assert.deepStrictEqual(w.sent, [], 'no position yet, no video');
    assert.strictEqual(w.c.gps(), 'none');
});

test('unchanged zero on reads keeps video through P to D, failed reads expire', async () => {
    const w = world();
    w.c.start();
    await settle();
    assert(w.c.toggleVideo());
    for (let i = 0; i < 8; i++) {
        w.tick();
        await settle();
        if (i === 4) w.gear('D', 7);
        assert(w.c.videoWanted());
    }
    w.at('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2').getValue = () => Promise.reject(new Error('offline'));
    for (let i = 0; i < 3; i++) {
        w.tick();
        await settle();
    }
    assert.strictEqual(w.c.videoWanted(), false);
});

test('a delayed zero cannot override a movement event', async () => {
    const w = world();
    w.c.start();
    await settle();
    w.gear('D', 7);
    assert(w.c.toggleVideo());
    w.tick();
    w.speed(2);
    await settle();
    assert.strictEqual(w.c.parked(), false);
    assert.strictEqual(w.c.videoWanted(), false);
});

test('without speed, P allows video until either selector reports a different stage', async () => {
    const w = world({ without: ['de.bmw.infotainment.vehicle.Vehicle2'] });
    w.c.start();
    await settle();
    assert.strictEqual(w.c.toggleVideo(), true);
    w.tick(5000);
    assert.strictEqual(w.c.videoWanted(), true);
    w.gear('P', 7);
    assert.strictEqual(w.c.videoWanted(), false);
    assert.strictEqual(w.c.toggleVideo(), false);
});

test('stale zero in P keeps video, a fresh movement signal overrides P', async () => {
    const w = world();
    w.c.start();
    await settle();
    w.c.toggleVideo();
    w.tick(5000);
    assert.strictEqual(w.c.videoWanted(), true);
    w.speed(1 / 64);
    assert.strictEqual(w.c.videoWanted(), false);
});

test('zero speed in any gear, stale and invalid readings close video', async () => {
    const w = world();
    w.c.start();
    await settle();
    for (const stage of ['D', 'P', 'R', 'N']) {
        w.gear(stage, 7);
        assert.strictEqual(w.c.parked(), true);
    }
    w.c.toggleVideo();
    w.tick(2001);
    assert.strictEqual(w.c.videoWanted(), false);
    assert.strictEqual(w.c.toggleVideo(), false);
    w.speed(0);
    assert.strictEqual(w.c.toggleVideo(), true);
    w.speed(NaN);
    assert.strictEqual(w.c.videoWanted(), false);
});

test('the position goes to the map service once a second, with the speed; a destination never does', async () => {
    const w = world();
    w.c.start();
    await settle();
    w.tick();
    assert.deepStrictEqual(w.sent, [], 'the destination is not where the car is');
    w.pos(34.0522, -118.2437);
    w.speed(48);
    w.tick();
    assert.strictEqual(w.sent.length, 1);
    const m = w.sent[0];
    assert.strictEqual(m.cmd, 'position');
    assert(Math.abs(m.lat - 34.0522) < 1e-6 && Math.abs(m.lon + 118.2437) < 1e-6 && m.kmh === 48, JSON.stringify(m));
    assert.strictEqual(w.c.gps(), 'ok');
    w.tick();
    assert.strictEqual(w.sent.length, 2, 'again a second later');
});

test('a position that stops changing: kept while the car stands, dropped while it moves', async () => {
    const w = world();
    w.c.start();
    await settle();
    w.pos(34.05, -118.24);
    w.speed(0);
    for (let i = 0; i < 120; i++) w.tick();
    assert.strictEqual(w.sent.filter((m) => m.cmd === 'position').length, 120, 'at a light: the same place each second');
    w.clear();
    w.speed(60);
    for (let i = 0; i < 4; i++) w.tick();
    assert.strictEqual(w.sent.length, 4, 'a few seconds without a new position');
    for (let i = 0; i < 4; i++) w.tick();
    assert.strictEqual(w.sent.length, 5, 'then no more: a GPS that stopped is not where the car is');
    assert.strictEqual(w.c.gps(), 'stale');
    w.pos(34.06, -118.24);
    w.tick();
    assert.strictEqual(w.sent.length, 6);
    assert.strictEqual(w.c.gps(), 'ok');
});

test('nothing is sent while the map service is not connected', async () => {
    const w = world({ up: false });
    w.c.start();
    await settle();
    w.pos(34.05, -118.24);
    w.tick();
    assert.deepStrictEqual(w.sent, []);
    w.link(true);
    w.tick();
    assert.strictEqual(w.sent.length, 1);
});

test('the video: asked for each second while wanted and at rest; off at once when the car moves, and stays off', async () => {
    const w = world();
    const changes = [];
    w.c.on('change', () => changes.push(1));
    w.c.start();
    await settle();
    assert.strictEqual(w.c.toggleVideo(), true);
    assert.deepStrictEqual(w.sent, [{ cmd: 'video', on: '1', parked: '1' }], 'at once');
    assert.strictEqual(w.c.videoWanted(), true);
    assert(changes.length > 0);
    w.clear();
    w.tick();
    w.tick();
    assert.deepStrictEqual(w.sent, [{ cmd: 'video', on: '1', parked: '1' }, { cmd: 'video', on: '1', parked: '1' }]);
    w.clear();
    w.speed(1 / 64);
    assert.deepStrictEqual(w.sent, [{ cmd: 'video', on: '0', parked: '0' }], 'not waiting for the next second');
    assert.strictEqual(w.c.videoWanted(), false);
    w.clear();
    w.speed(0);
    w.tick();
    assert.deepStrictEqual(w.sent, [], 'back at rest: the map, until asked again');
});

test('the video is refused while moving and while the speed is not known', async () => {
    const w = world({ without: ['de.bmw.infotainment.vehicle.Vehicle2', 'de.bmw.infrastructure.VehicleInformation'] });
    w.c.start();
    await settle();
    assert.strictEqual(w.c.parked(), null);
    assert.strictEqual(w.c.toggleVideo(), false);
    assert.strictEqual(w.c.refused(), 'speed_unknown');
    assert.deepStrictEqual(w.sent, []);
    const v = world();
    v.c.start();
    await settle();
    v.speed(1);
    assert.strictEqual(v.c.toggleVideo(), false);
    assert.strictEqual(v.c.refused(), 'not_parked');
    v.advance(car.REFUSED_MS + 1);
    assert.strictEqual(v.c.refused(), null, 'the note goes after a while');
});

test('a second press turns the video off', async () => {
    const w = world();
    w.c.start();
    await settle();
    w.c.toggleVideo();
    w.clear();
    assert.strictEqual(w.c.toggleVideo(), true);
    assert.deepStrictEqual(w.sent, [{ cmd: 'video', on: '0', parked: '1' }]);
    assert.strictEqual(w.c.videoWanted(), false);
    w.clear();
    w.tick();
    assert.deepStrictEqual(w.sent, []);
});

test('the steering wheel button: learned from the page, kept in its file, its double press toggles the video', async () => {
    const w = world();
    w.c.start();
    await settle();
    assert.strictEqual(w.c.buttonText(), '');
    w.c.startLearn();
    assert.strictEqual(w.c.learning(), true);
    w.wheel('statusSearchSwitch1').set({ operationPushButtonAudioAutomaticTuningSteeringWheel: 2 });
    w.wheel('statusSearchSwitch1').set({ operationPushButtonAudioAutomaticTuningSteeringWheel: 0 });
    w.tick();
    assert.strictEqual(w.c.learning(), false);
    assert.strictEqual(w.c.buttonText(), 'Skip up');
    assert.strictEqual(w.c.videoWanted(), false, 'the lesson itself toggles nothing');
    const file = path.join(w.dir, 'data', 'video-button.json');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).binding,
        [{ key: 'SteeringWheelPushButton.statusSearchSwitch1.operationPushButtonAudioAutomaticTuningSteeringWheel', value: '2' }]);
    const skip = (v) => w.wheel('statusSearchSwitch1').set({ operationPushButtonAudioAutomaticTuningSteeringWheel: v });
    w.advance(2000);
    w.speed(0);
    skip(2);
    skip(0);
    assert.strictEqual(w.c.videoWanted(), false, 'one press toggles nothing');
    w.advance(200);
    skip(2);
    assert.strictEqual(w.c.videoWanted(), true, 'a double press');
    skip(0);
    w.advance(2000);
    skip(2);
    skip(0);
    w.advance(200);
    skip(2);
    assert.strictEqual(w.c.videoWanted(), false);
});

test('a signal of the wheel the code does not name is learned too; the lights are not buttons; the stalk\'s BC button is', async () => {
    const w = world();
    w.c.start();
    await settle();
    w.c.startLearn();
    w.at('de.bmw.body.Light', 'statusLowBeam').set({ on: 1 });
    w.at('de.bmw.body.Light', 'IndicatorSteeringColumn').set({ operationColumnStalks: 0, operationTurnSignal: 2 });
    w.tick();
    assert.strictEqual(w.c.learning(), true, 'neither is a button');
    w.wheel('statusVolume').set({ operationVolume: 1 });
    w.tick();
    assert.strictEqual(w.c.buttonText(), 'operationVolume 1');
    w.c.startLearn();
    w.at('de.bmw.body.Light', 'IndicatorSteeringColumn').set({ operationColumnStalks: 4, operationTurnSignal: 0 });
    w.tick();
    assert.strictEqual(w.c.buttonText(), 'BC button');
});

test('started again: the button from its file, the wanted video from its file (until the head unit restarts)', async () => {
    const w = world();
    w.c.start();
    await settle();
    w.c.startLearn();
    w.wheel('statusSpecialFunctionButton').set({ operationPushButtonSpecialFunction: 'TASTER_GEDRUECKT' });
    w.tick();
    w.c.toggleVideo();
    w.c.stop();
    const again = new CarInputs({
        builders: { buildTypedProxy: () => Promise.reject(new Error('none')) }, log: { info() {}, warn() {} }, send() {}, connected: () => true,
        dataDir: path.join(w.dir, 'data'), stateDir: path.join(w.dir, 'state'), now: () => 5, timers: false
    });
    assert.strictEqual(again.buttonText(), 'Menu button');
    assert.strictEqual(again.videoWanted(), true);
    /* the speed not known yet: the video waits for it a little, then goes */
    again.start();
    await settle();
    assert.strictEqual(again.videoWanted(), true);
});

test('a wanted video from the file goes when the speed stays unknown', async () => {
    const w = world();
    w.c.start();
    await settle();
    w.c.toggleVideo();
    w.c.stop();
    let now = 100;
    const sent = [];
    const again = new CarInputs({
        builders: { buildTypedProxy: () => Promise.reject(new Error('none')) }, log: { info() {}, warn() {} }, send: (m) => { if (m.cmd !== 'note') sent.push(m); }, connected: () => true,
        dataDir: path.join(w.dir, 'data'), stateDir: path.join(w.dir, 'state'), now: () => now, timers: false
    });
    again.start();
    await settle();
    again.tick();
    assert.strictEqual(again.videoWanted(), true, 'the car has not said yet');
    assert.deepStrictEqual(sent, [], 'and nothing is asked meanwhile');
    now += car.GEAR_WAIT_MS + 1;
    again.tick();
    assert.strictEqual(again.videoWanted(), false);
    assert.deepStrictEqual(sent, [{ cmd: 'video', on: '0', parked: '0' }]);
});

test('an interface the car lacks, or a field without a getter, stops nothing', async () => {
    const w = world({ without: ['de.bmw.body.Light', 'de.bmw.infotainment.navigation.Positioning'] });
    w.wheel('statusSearchSwitch1').getValue = undefined;
    w.c.start();
    await settle();
    assert.strictEqual(w.c.parked(), true);
    assert(w.logs.some((l) => /Light/.test(l) && /^W /.test(l)), 'said once');
    assert.strictEqual(w.c.gps(), 'none');
    w.c.startLearn();
    w.wheel('statusSearchSwitch1').set({ operationPushButtonAudioAutomaticTuningSteeringWheel: 1 });
    w.tick();
    assert.strictEqual(w.c.buttonText(), 'Skip down');
});

test('the page\'s lines: the video\'s state as the service says it, why a press did nothing, the button and its lesson', async () => {
    const w = world();
    w.c.start();
    await settle();
    assert.strictEqual(w.c.videoButtonText(), 'Show YouTube on the cluster');
    assert.strictEqual(w.c.videoText({ video: 'off', video_gate: 'off' }), 'Video: Off');
    assert.strictEqual(w.c.videoText(null), 'Video: Off');
    assert.strictEqual(w.c.buttonLine(), 'Steering wheel button: None chosen');
    assert.strictEqual(w.c.learnButtonText(), 'Choose a steering wheel button');
    w.c.startLearn();
    assert.strictEqual(w.c.buttonLine(), 'Press the button on the steering wheel now…');
    w.wheel('statusSearchSwitch1').set({ operationPushButtonAudioAutomaticTuningSteeringWheel: 2 });
    w.tick();
    assert.strictEqual(w.c.buttonLine(), 'Steering wheel button: Skip up');
    w.c.toggleVideo();
    assert.strictEqual(w.c.videoButtonText(), 'Show YouTube on the cluster');
    assert.strictEqual(w.c.videoText({ video: 'showing', video_gate: 'open' }), 'Video: On the cluster');
    assert.strictEqual(w.c.videoText({ video: 'starting', video_gate: 'open' }), 'Video: Starting…');
    assert.strictEqual(w.c.videoText({ video: 'off', video_gate: 'open' }), 'Video: Starting…');
    assert.strictEqual(w.c.videoText({ video: 'waiting', video_gate: 'open', video_reason: 'no frames' }), 'Video: Play a video in YouTube on the centre screen');
    assert.strictEqual(w.c.videoText({ video: 'not_running', video_gate: 'open' }), "Video: Its service isn't running");
    assert.strictEqual(w.c.videoText({ state: 'idle' }), 'Video: Unavailable', 'a map service before the video');
    assert.strictEqual(w.c.videoText(null), 'Video: Unavailable', 'no map service');
    w.c.toggleVideo();
    w.speed(1 / 64);
    w.c.toggleVideo();
    assert.strictEqual(w.c.videoText({ video: 'off', video_gate: 'off' }), 'Video: Only while stationary');
    w.advance(car.REFUSED_MS + 1);
    assert.strictEqual(w.c.videoText({ video: 'off', video_gate: 'off' }), 'Video: Off');
    const u = world({ without: ['de.bmw.infotainment.vehicle.Vehicle2', 'de.bmw.infrastructure.VehicleInformation'] });
    u.c.start();
    await settle();
    u.c.toggleVideo();
    assert.strictEqual(u.c.videoText({ video: 'off', video_gate: 'off' }), "Video: Speed unavailable. Shift to P");
});

test('the head unit\'s catalog, for the log: the interfaces that name a position, the wheel\'s or the cruise control\'s buttons', () => {
    const h = car.catalogHints({ interfaces: {
        'de.bmw.a.Positioning': { fields: { currentPosition: { type: { members: [{ name: 'latitude' }, { name: 'longitude' }] } } } },
        'de.bmw.b.Radio': { fields: { station: {} } },
        'de.bmw.c.CruiseControl': { fields: { operationCruiseControl: {} } },
        'de.bmw.d.SteeringWheelPushButton': {}
    } });
    assert.deepStrictEqual(h, { position: ['de.bmw.a.Positioning'], buttons: ['de.bmw.c.CruiseControl', 'de.bmw.d.SteeringWheelPushButton'] });
    assert.deepStrictEqual(car.catalogHints(null), { position: [], buttons: [] });
});

test('why there is no position, for the page: no interface, nothing sent, no fix yet, not understood, stopped', async () => {
    let w = world({ without: ['de.bmw.infotainment.navigation.Positioning'] });
    assert.strictEqual(w.c.gpsText(), 'No GPS: the car sends no position', 'before the car was asked');
    w.c.start();
    await settle();
    assert.strictEqual(w.c.gpsWhy(), 'absent');
    assert.strictEqual(w.c.gpsText(), 'No GPS: this car has no Positioning interface');

    w = world();
    delete w.fields['de.bmw.infotainment.navigation.Positioning'].currentPosition;
    delete w.fields['de.bmw.infotainment.navigation.Positioning'].destinationPosition;
    w.c.start();
    await settle();
    assert.strictEqual(w.c.gpsWhy(), 'no_field', 'a last destination is not where the car is');
    assert.strictEqual(w.c.gpsText(), 'No GPS: Positioning has no position to read');

    w = world();
    w.at('de.bmw.infotainment.navigation.Positioning', 'currentPosition').value = undefined;
    w.c.start();
    await settle();
    assert.strictEqual(w.c.gpsWhy(), 'silent');
    assert.strictEqual(w.c.gpsText(), 'No GPS: the car sends no position');
    w.at('de.bmw.infotainment.navigation.Positioning', 'currentPosition').set({ wgs84: { latitude: 0, longitude: 0 } });
    assert.strictEqual(w.c.gpsWhy(), 'zero');
    assert.strictEqual(w.c.gpsText(), 'No GPS: the car has no fix yet');
    w.at('de.bmw.infotainment.navigation.Positioning', 'currentPosition').set({ status: 3, accuracy: { horizontal: 12 } });
    assert.strictEqual(w.c.gpsWhy(), 'unreadable');
    assert.strictEqual(w.c.gpsText(), 'No GPS: the position is not understood');
    assert.strictEqual(w.logs.filter((l) => /position not understood.*"horizontal":12/.test(l)).length, 1, 'what came, once, for the log');
    w.at('de.bmw.infotainment.navigation.Positioning', 'currentPosition').set({ status: 4 });
    assert.strictEqual(w.logs.filter((l) => /position not understood/.test(l)).length, 1);
    w.pos(34.05, -118.25);
    assert.strictEqual(w.c.gpsWhy(), 'ok');
    assert.strictEqual(w.c.gpsText(), '');
    w.at('de.bmw.infotainment.navigation.Positioning', 'currentPosition').set({ wgs84: { latitude: 0, longitude: 0 } });
    assert.strictEqual(w.c.gpsWhy(), 'ok', 'a fix once had is kept');
    w.speed(50);
    w.advance(60000);
    assert.strictEqual(w.c.gpsWhy(), 'stale');
    assert.strictEqual(w.c.gpsText(), 'No GPS: the position stopped changing');
});

test('the other interfaces of the car that name a position, for the page: only while Positioning gives none', async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'woc-cat-')), 'catalog.json');
    const pair = { fields: { x: { type: { members: [{ name: 'latitude' }, { name: 'longitude' }] } } } };
    fs.writeFileSync(file, JSON.stringify({ interfaces: {
        'de.bmw.infotainment.navigation.Positioning': pair, 'de.bmw.a.Gnss': pair, 'de.bmw.b.MapMatching': pair,
        'de.bmw.c.RouteInfo': pair, 'de.bmw.d.Horizon': pair, 'de.bmw.e.Radio': {}
    } }));
    const w = world({ catalog: file });
    w.at('de.bmw.infotainment.navigation.Positioning', 'currentPosition').value = undefined;
    assert.strictEqual(w.c.gpsHintText(), null);
    w.c.start();
    await settle();
    w.c._scanCatalog();     /* the app: 45 s after its start */
    await settle();
    assert.strictEqual(w.c.gpsHintText(), 'The car sends no position here. Its other position sources: Gnss, MapMatching, RouteInfo');
    w.pos(34.05, -118.25);
    assert.strictEqual(w.c.gpsHintText(), null);
    const none = world();
    none.at('de.bmw.infotainment.navigation.Positioning', 'currentPosition').value = undefined;
    none.c.start();
    await settle();
    assert.strictEqual(none.c.gpsHintText(), null, 'no catalog, nothing to name');
});

test('what the app learns of the car goes to the map service as notes, for its journal: kept until the connection is there', async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'woc-cat-')), 'catalog.json');
    fs.writeFileSync(file, JSON.stringify({ interfaces: {
        'de.bmw.a.Gnss': { instances: ['Main_Instance'], events: { gnssData: { args: [{ name: 'data', members: [{ name: 'lat' }, { name: 'longitudeWgs84' }, { name: 'latitudeWgs84' }] }] } } },
        'de.bmw.e.Radio': { fields: { station: {} } }
    } }));
    const w = world({ catalog: file, without: ['de.bmw.infotainment.navigation.Positioning'], up: false });
    w.link(false);
    w.c.start();
    await settle();
    w.c._scanCatalog();
    await settle();
    w.tick();
    assert.deepStrictEqual(w.sent.concat(w.notes), [], 'nothing while there is no connection');
    w.link(true);
    w.tick();
    const notes = w.notes.map((m) => m.text);
    assert(notes.some((n) => /^W car: de\.bmw\.infotainment\.navigation\.Positioning not available: no such interface/.test(n)), notes.join('\n'));
    assert(notes.some((n) => /^I car: catalog interfaces naming a position: de\.bmw\.a\.Gnss$/.test(n)));
    const detail = notes.find((n) => /^I car: position source de\.bmw\.a\.Gnss: /.test(n));
    assert(detail && /instances/.test(detail) && /gnssData/.test(detail) && /longitudeWgs84/.test(detail) && /latitudeWgs84/.test(detail), detail);
    assert(notes.every((n) => n.length <= 700), 'short enough for one line of the socket');
    w.notes.length = 0;
    w.tick();
    assert.deepStrictEqual(w.notes, [], 'each once');
    /* never more than the journal should hold */
    for (let i = 0; i < 500; i += 1) w.c._say('info', `line ${i}`);
    for (let i = 0; i < 40; i += 1) w.tick();
    assert(w.notes.length > 20 && notes.length + w.notes.length <= 120, String(w.notes.length));
});

test('the steering wheel button says which way it switched, for the centre screen; the page\'s button and a refused press say nothing', async () => {
    const w = world();
    w.c.start();
    await settle();
    w.c.startLearn();
    w.wheel('statusSpecialFunctionButton').set({ operationPushButtonSpecialFunction: 'TASTER_GEDRUECKT' });
    w.wheel('statusSpecialFunctionButton').set({ operationPushButtonSpecialFunction: 'TASTER_NICHT_GEDRUECKT' });
    w.tick();
    const twice = () => {
        for (let i = 0; i < 2; i += 1) {
            w.advance(200);
            w.wheel('statusSpecialFunctionButton').set({ operationPushButtonSpecialFunction: 'TASTER_GEDRUECKT' });
            w.advance(100);
            w.wheel('statusSpecialFunctionButton').set({ operationPushButtonSpecialFunction: 'TASTER_NICHT_GEDRUECKT' });
        }
    };
    const switches = () => w.sent.filter((m) => m.cmd === 'switch');
    w.advance(5000);
    w.speed(0);
    w.clear();
    twice();
    assert.strictEqual(w.c.videoWanted(), true);
    assert.deepStrictEqual(switches(), [{ cmd: 'switch', to: 'video' }]);
    w.advance(5000);
    w.clear();
    twice();
    assert.strictEqual(w.c.videoWanted(), false);
    assert.deepStrictEqual(switches(), [{ cmd: 'switch', to: 'map' }]);
    w.clear();
    w.c.toggleVideo();
    w.c.toggleVideo();
    assert.deepStrictEqual(switches(), [], 'the page\'s button: the centre screen stays on the page');
    w.speed(1 / 64);
    w.advance(5000);
    w.clear();
    twice();
    assert.strictEqual(w.c.videoWanted(), false);
    assert.deepStrictEqual(switches(), [], 'not at rest: nothing switched, nothing said');
});

test('a paused video: the page says the map is shown meanwhile', async () => {
    const w = world();
    w.c.start();
    await settle();
    w.c.toggleVideo();
    assert.strictEqual(w.c.videoText({ video: 'paused', video_gate: 'open' }), 'Video: Paused, the map is shown');
});

pending.reduce((p, run) => p.then(run), Promise.resolve()).then(() => {
    console.log(failed ? `${failed} failed` : `all ${count} passed`);
    process.exit(failed ? 1 : 0);
});
