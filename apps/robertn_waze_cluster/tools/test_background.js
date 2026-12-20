// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * The app started by the head unit itself, with no screen (package.json
 * "mguAppStartType": "autostart"): it holds the map service's control
 * connection, reads the car, and the steering wheel button learned earlier
 * turns YouTube's video on the cluster on and off, in P.
 *
 *   node tools/test_background.js
 */
const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { RENDER_PATH, PATCH_PATH } = require('../src/waze_cluster_control.js');
const { INTERFACES } = require('../src/car_inputs.js');
const { FakeRender, FakePatch } = require('./fakes.js');

const PKG = path.join(__dirname, '..', 'package');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'mgu-app.json'), 'utf8'));
const RSOCK = `/tmp/woc-br-${process.pid}.sock`;
const PSOCK = `/tmp/woc-bp-${process.pid}.sock`;
const SOCKETS = { [RENDER_PATH]: RSOCK, [PATCH_PATH]: PSOCK };
const realConnect = net.connect;
const exit = process.exit.bind(process);
net.connect = (p, ...rest) => realConnect.call(net, SOCKETS[p] || p, ...rest);

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'woc-bg-data-'));
process.env.WOC_APP_DATA_DIR = data;
process.env.WOC_APP_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'woc-bg-state-'));
const SKIP = 'SteeringWheelPushButton.statusSearchSwitch1.operationPushButtonAudioAutomaticTuningSteeringWheel';
fs.writeFileSync(path.join(data, 'video-button.json'), JSON.stringify({ binding: [{ key: SKIP, value: '2' }] }));

function until(what, check) {
    const deadline = Date.now() + 3000;
    return new Promise((resolve, reject) => {
        const poll = () => {
            if (check()) resolve();
            else if (Date.now() > deadline) reject(new Error(`timed out waiting for ${what}`));
            else setTimeout(poll, 10);
        };
        poll();
    });
}

class Field {
    constructor(value) { this.value = value; this.subs = []; }
    subscribe(fn) { this.subs.push(fn); return Promise.resolve(); }
    getValue() { return Promise.resolve(this.value); }
    set(v) { this.value = v; this.subs.forEach((fn) => fn(v)); }
}
const gear = new Field({ statusActualStageDrive: 'P' });
const skip = new Field({ operationPushButtonAudioAutomaticTuningSteeringWheel: 0 });
const position = new Field({ wgs84: { latitude: Math.round(34.0522 * 1e7), longitude: Math.round(-118.2437 * 1e7) } });
const car = {
    'de.bmw.infrastructure.VehicleInformation': { statusGearboxDrive: gear },
    'de.bmw.infotainment.controlelements.SteeringWheelPushButton': { statusSearchSwitch1: skip },
    'de.bmw.infotainment.navigation.Positioning': { currentPosition: position }
};
const logs = [];
const logger = {};
['error', 'warn', 'info', 'verbose', 'debug'].forEach((level) => { logger[level] = (m) => logs.push(`${level}: ${m}`); });
let initialized = 0;
class OnlineApp extends EventEmitter {
    constructor() {
        super();
        this._packageJson = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
        this.rhmiApplication = null;    /* a start with no screen */
        this.startReason = 'AUTOSTART';
    }
    start() { setImmediate(() => this.emit('initialized')); return Promise.resolve(); }
    getAppId() { return 'robertn_waze_cluster'; }
    initialized() { initialized++; return Promise.resolve(); }
    destroyBundles() { return Promise.resolve(); }
}
const someipBuilders = {
    buildTypedProxy: (iface) => (INTERFACES.indexOf(iface) >= 0 && car[iface]
        ? Promise.resolve(Object.assign({ init: () => Promise.resolve(), waitUntilAvailable: () => Promise.resolve() }, car[iface]))
        : Promise.reject(new Error('not in this car')))
};
const FAKES = {
    'oap-sdk/src/core/OnlineApp.js': OnlineApp,
    'oap-sdk/src/someip/someipBuilders': someipBuilders,
    'oap-sdk/src/logging/logging': { getSDKLogger: () => logger }
};

async function main() {
    const pkg = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
    assert.strictEqual(pkg.mguAppStartType, 'autostart', 'the head unit starts the app itself and keeps it running');
    console.log('ok   package.json: started with the head unit');
    const render = new FakeRender(RSOCK);
    const patch = new FakePatch(PSOCK);
    await render.listen();
    await patch.listen();
    try {
        const Module = require('module');
        const load = Module._load;
        Module._load = function (request, parent, isMain) { return FAKES[request] || load.call(this, request, parent, isMain); };
        require(path.join(__dirname, '..', MANIFEST.modules[0]));
        await until('initialized with no screen', () => initialized === 1);
        await until('the map service\'s connection', () => render._clients.size === 1);
        console.log('ok   no screen: the map service\'s control connection held');
        await until('the car\'s position, each second', () => render.count('position') >= 2);
        const p = render.received.find((m) => m.cmd === 'position');
        assert(Math.abs(p.lat - 34.0522) < 1e-6 && Math.abs(p.lon + 118.2437) < 1e-6, JSON.stringify(p));
        console.log('ok   no screen: the car\'s position sent to the map service');
        skip.set({ operationPushButtonAudioAutomaticTuningSteeringWheel: 2 });
        skip.set({ operationPushButtonAudioAutomaticTuningSteeringWheel: 0 });
        skip.set({ operationPushButtonAudioAutomaticTuningSteeringWheel: 2 });
        skip.set({ operationPushButtonAudioAutomaticTuningSteeringWheel: 0 });
        await until('the video asked for', () => render.count('video') >= 1);
        assert.deepStrictEqual(render.received.find((m) => m.cmd === 'video'), { cmd: 'video', on: '1', parked: '1' });
        gear.set({ statusActualStageDrive: 'D' });
        await until('off out of P', () => JSON.stringify(render.received.filter((m) => m.cmd === 'video').slice(-1)) ===
            JSON.stringify([{ cmd: 'video', on: '0', parked: '0' }]));
        const asked = render.count('video');
        await new Promise((r) => setTimeout(r, 900));
        skip.set({ operationPushButtonAudioAutomaticTuningSteeringWheel: 2 });
        skip.set({ operationPushButtonAudioAutomaticTuningSteeringWheel: 0 });
        skip.set({ operationPushButtonAudioAutomaticTuningSteeringWheel: 2 });
        skip.set({ operationPushButtonAudioAutomaticTuningSteeringWheel: 0 });
        await new Promise((r) => setTimeout(r, 300));
        assert.strictEqual(render.count('video'), asked, 'the button does nothing while driving');
        console.log('ok   no screen: a double press of the learned steering wheel button turns the video on in P; off the moment the car leaves P; nothing while driving');
    } finally {
        await render.close();
        await patch.close();
        [RSOCK, PSOCK].forEach((f) => { try { fs.unlinkSync(f); } catch (e) { /* gone */ } });
    }
}

main().then(() => { console.log('all passed'); exit(0); }, (err) => { console.log(`FAIL ${err && err.stack}`); exit(1); });
