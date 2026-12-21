// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * car_inputs - what the app reads from the car for the map service, page
 * shown or not (the app starts with the head unit: package.json
 * "mguAppStartType"):
 *
 *   - the car's position (de.bmw.infotainment.navigation.Positioning),
 *     sent once a second as {"cmd":"position","lat","lon","kmh"}: the
 *     service finds the road's speed limit in its map of California
 *     (native/waze-on-cluster src/limit_map.h), so the sign shows without
 *     the map on the centre screen;
 *   - the selector's position and the speed, for YouTube's video on the
 *     cluster: {"cmd":"video","on","parked"} once a second while wanted. The
 *     video shows only at zero speed, and the map is back the moment it
 *     moves (the service's own gate needs the ask each second,
 *     src/video_gate.h). While moving a press does nothing;
 *   - a steering wheel button, or two pressed together, that turns the
 *     video on and off. Which signals a car sends for its buttons differs,
 *     so the button is learned: startLearn(), then the driver presses it.
 *     Every member of SteeringWheelPushButton counts, and the left stalk's
 *     BC button (de.bmw.body.Light IndicatorSteeringColumn
 *     operationColumnStalks). The roller's turning never does.
 *
 * The values' meanings are those other apps for this head unit read
 * (Fuel Log's kit for the gear and the speed, RideTube for the skip rocker,
 * Blitzer for the position); an interface the car lacks is logged once and
 * the rest goes on.
 *
 * Proxies are set up one after another, each from its own setImmediate
 * tick, as the SDK itself does: the native binding can deadlock when one is
 * built inside another's promise chain.
 */
'use strict';

const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const { t } = require('./i18n.js');

const IF_WHEEL = 'de.bmw.infotainment.controlelements.SteeringWheelPushButton';
const IF_LIGHT = 'de.bmw.body.Light';
const IF_VEHICLE_INFO = 'de.bmw.infrastructure.VehicleInformation';
const IF_VEHICLE2 = 'de.bmw.infotainment.vehicle.Vehicle2';
const IF_POSITION = 'de.bmw.infotainment.navigation.Positioning';
const INTERFACES = [IF_VEHICLE_INFO, IF_VEHICLE2, IF_POSITION, IF_WHEEL, IF_LIGHT];
const WHEEL_KNOWN = ['statusSearchSwitch1', 'statusSpecialFunctionButton', 'statusRotaryPress'];
const CATALOG = '/etc/oap/someip/someip-interfaces.json';

const TICK_MS = 1000;
const LEARN_MS = 15000;     /* the lesson ends by itself */
const COMBO_MS = 700;       /* a second button counts as pressed together within this of the first */
const DOUBLE_MS = 600;      /* the button pressed twice within this is its double press: one press keeps its own job */
const REFUSED_MS = 6000;    /* the page says why a press did nothing for this long */
const GEAR_WAIT_MS = 20000; /* a wanted video waits this long for the car to say its gear */
const NOTES_MAX = 120;      /* lines sent to the map service's journal in one run */
const STAND_MS = 600000;    /* a standing car's last position still counts for this long */
const MOVING_MS = 5000;     /* a moving car's, for this long */
const MOVING_KMH = 5;
const SPEED_MAX_AGE_MS = 2000;

/* ---- the car's values --------------------------------------------------------- */
const STAGES = { P: 'P', R: 'R', N: 'N', D: 'D', 1: 'P', 2: 'R', 3: 'N', 4: 'D' };

/* VehicleInformation.statusGearboxDrive: statusActualStageDrive, by name or
 * wire number (P = 1, R = 2, N = 3, D = 4). */
function stageOf(v) {
    return v && typeof v === 'object' ? STAGES[v.statusActualStageDrive] : undefined;
}

/* VehicleInformation.DataPowerTrain2: statusGearSelectionDrive (N = 1,
 * R = 2, P = 3, N or P not told apart = 4, the gears 5..13 or "_1".."_9").
 * Some cars send only this one. */
function selectionStage(v) {
    const x = v && typeof v === 'object' ? v.statusGearSelectionDrive : undefined;
    const n = typeof x === 'number' ? x : { N: 1, R: 2, P: 3, NP: 4 }[x] || (/^_\d$/.test(String(x)) ? 4 + Number(String(x).slice(1)) : undefined);
    if (n === 1) return 'N';
    if (n === 2) return 'R';
    if (n === 3) return 'P';
    if (n >= 5 && n <= 13) return 'D';
    return undefined;
}

/* Vehicle2.statusCarSpeed2: speedVehicleCentreOfGravity, 1/64 km/h a step. */
function kmhOf(v) {
    const raw = v && typeof v === 'object' ? v.speedVehicleCentreOfGravity : undefined;
    return typeof raw === 'number' && isFinite(raw) && raw !== 65535 ? raw * 0.015625 : null;
}

/* The first latitude and longitude inside v, by their names. */
function findPair(v, depth) {
    if (!v || typeof v !== 'object' || depth > 6) return null;
    if (Array.isArray(v)) return v.length ? findPair(v[0], depth + 1) : null;
    const ks = Object.keys(v);
    const la = ks.find((k) => /^(lat|latitude)$|latitude$/i.test(k)), lo = ks.find((k) => /^(lon|lng|longitude)$|longitude$/i.test(k));
    if (la && lo && typeof v[la] === 'number' && typeof v[lo] === 'number') return [v[la], v[lo]];
    for (let i = 0; i < ks.length; i += 1) {
        const p = findPair(v[ks[i]], depth + 1);
        if (p) return p;
    }
    return null;
}

/* Degrees, 1e-7, 1e-6, 2^31 per 180 degrees or ms of arc: the scaling that
 * puts the pair in California, where the two integer ones never both do;
 * else the first that puts it on earth. */
const SCALES = [1, 1e-7, 1e-6, 180 / 2147483648, 1 / 3600000];
const CALIFORNIA = [32.3, 42.1, -124.6, -114.0];
function fixOf(v) {
    const p = findPair(v, 0);
    if (!p || !isFinite(p[0]) || !isFinite(p[1]) || (p[0] === 0 && p[1] === 0)) return null;
    const at = (k) => ({ lat: p[0] * k, lon: p[1] * k });
    const inBox = (f, b) => f.lat >= b[0] && f.lat <= b[1] && f.lon >= b[2] && f.lon <= b[3] && (Math.abs(f.lat) > 0.01 || Math.abs(f.lon) > 0.01);
    const k = SCALES.find((s) => inBox(at(s), CALIFORNIA)) || SCALES.find((s) => inBox(at(s), [-90, 90, -180, 180]));
    return k ? at(k) : null;
}

/* A value as [key, text] pairs: each member of a struct its own signal. */
function expand(prefix, value) {
    if (value === null || value === undefined) return [];
    if (typeof value !== 'object' || Array.isArray(value)) return [[prefix, typeof value === 'object' ? JSON.stringify(value) : String(value)]];
    return Object.keys(value).map((k) => {
        const x = value[k];
        return [`${prefix}.${k}`, x !== null && typeof x === 'object' ? JSON.stringify(x) : String(x)];
    });
}

/* ---- the button ------------------------------------------------------------------ */
const NO_SIGNAL = /UNGUELTIG|UNBEFUELLT|INVALID|^undefined$|^null$/i;
/* the skip rocker's "no signal" as a number */
const NO_SIGNAL_AT = { operationPushButtonAudioAutomaticTuningSteeringWheel: '3' };

function last(key) {
    return key.slice(key.lastIndexOf('.') + 1);
}

function ignored(key, value) {
    return /Steps/i.test(key) || NO_SIGNAL.test(value) || NO_SIGNAL_AT[last(key)] === value;
}

/* A learned button in words. */
function describe(binding) {
    if (!binding || !binding.length) return '';
    return binding.map((b) => {
        const name = last(b.key);
        if (name === 'operationPushButtonAudioAutomaticTuningSteeringWheel') {
            if (b.value === '2' || /AUFWAERTS/.test(b.value)) return t('Skip up');
            if (b.value === '1' || /ABWAERTS/.test(b.value)) return t('Skip down');
        }
        if (name === 'operationPushButtonSpecialFunction') return t('Menu button');
        if (name === 'operationPushButtonKnurlSteeringWheel') return t('Roller press');
        if (name === 'operationColumnStalks') return t('BC button');
        return `${name} ${b.value}`;
    }).join(' + ');
}

/* Learns a button and tells its presses. feed(key, value, now) for every
 * signal; emits 'learned' (binding), 'learn-timeout' and 'press' (the
 * learned button pressed twice in a row). */
class Buttons extends EventEmitter {
    constructor() {
        super();
        this._now = {};         /* key -> the value it has */
        this._binding = null;   /* [{key, value}], one or two */
        this._learn = null;     /* {rest, picked, until, comboUntil} */
        this._active = false;
        this._armed = true;     /* false until a just-learned button is let go */
        this._first = -Infinity;   /* when the press a second one would make double began */
    }

    binding() {
        return this._binding;
    }

    setBinding(b) {
        const ok = Array.isArray(b) && b.length >= 1 && b.length <= 2 &&
            b.every((x) => x && typeof x.key === 'string' && typeof x.value === 'string');
        this._binding = ok ? b.map((x) => ({ key: x.key, value: x.value })) : null;
        this._active = this._isActive();
        this._armed = !this._active;
    }

    learning() {
        return !!this._learn;
    }

    startLearn(now) {
        this._learn = { rest: Object.assign({}, this._now), picked: [], until: now + LEARN_MS, comboUntil: 0 };
    }

    cancelLearn() {
        this._learn = null;
    }

    _isActive() {
        return !!this._binding && this._binding.every((b) => this._now[b.key] === b.value);
    }

    feed(key, value, now) {
        this._now[key] = value;
        const l = this._learn;
        if (l) {
            if (!ignored(key, value) && l.rest[key] !== value && !l.picked.some((p) => p.key === key) && l.picked.length < 2) {
                l.picked.push({ key, value });
                if (!l.comboUntil) {
                    l.comboUntil = now + COMBO_MS;
                }
            }
            return;
        }
        const active = this._isActive();
        if (active && !this._active && this._armed) {
            if (now - this._first <= DOUBLE_MS) {
                this._first = -Infinity;   /* a third press starts again */
                this.emit('press');
            } else {
                this._first = now;
            }
        }
        this._active = active;
        if (!active) {
            this._armed = true;
        }
    }

    tick(now) {
        const l = this._learn;
        if (!l) {
            return;
        }
        if (l.comboUntil && now >= l.comboUntil) {
            this._learn = null;
            this._binding = l.picked;
            this._active = this._isActive();
            this._armed = !this._active;
            this._first = -Infinity;
            this.emit('learned', this._binding);
        } else if (now >= l.until) {
            this._learn = null;
            this.emit('learn-timeout');
        }
    }
}

/* ---- the head unit's catalog, for the log ----------------------------------------- */
/* The interfaces whose names speak of a position or of the wheel's and the
 * cruise control's buttons: {position: [...], buttons: [...]}, for a car
 * where the ones read here give nothing. */
function catalogHints(db) {
    const ifs = (db && db.interfaces) || db || {};
    const ids = Array.isArray(ifs) ? ifs.map((x, i) => (x && (x.id || x.name)) || String(i)) : Object.keys(ifs);
    const words = { position: /latitude|longitude|wgs84|gnss/i, buttons: /steeringwheel|cruise|tempomat|speedlimiter|columnstalk/i };
    const out = { position: [], buttons: [] };
    ids.forEach((id, i) => {
        let text;
        try {
            text = `${id} ${JSON.stringify(Array.isArray(ifs) ? ifs[i] : ifs[id]).slice(0, 400000)}`;
        } catch (e) {
            return;
        }
        Object.keys(words).forEach((k) => {
            if (words[k].test(text) && out[k].length < 24) out[k].push(id);
        });
    });
    return out;
}

/* What the catalog says of one interface, short: its first keys two deep
 * (instances, fields, events and their names) and every name in it that
 * speaks of a position. */
function catalogDetail(db, id) {
    const ifs = (db && db.interfaces) || db || {};
    const it = Array.isArray(ifs) ? ifs.find((x) => x && (x.id || x.name) === id) : ifs[id];
    if (!it || typeof it !== 'object') return 'not read';
    const keys = Object.keys(it).slice(0, 12).map((k) => {
        const v = it[k];
        if (v && typeof v === 'object') {
            const inner = Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? x.name || x.id || '?' : String(x))) : Object.keys(v);
            return `${k}[${inner.slice(0, 14).join(',')}${inner.length > 14 ? ',…' : ''}]`;
        }
        return `${k}=${String(v).slice(0, 30)}`;
    });
    let text = '';
    try { text = JSON.stringify(it).slice(0, 400000); } catch (e) { /* none */ }
    const names = [];
    const re = /"([A-Za-z0-9_.]*(?:latitude|longitude|wgs84|gnss|position)[A-Za-z0-9_.]*)"/ig;
    for (let m = re.exec(text); m && names.length < 16; m = re.exec(text)) {
        if (names.indexOf(m[1]) < 0) names.push(m[1]);
    }
    return `${keys.join(' ')}; names: ${names.join(',') || 'none'}`.slice(0, 600);
}

/* ---- the whole ---------------------------------------------------------------------- */
class CarInputs extends EventEmitter {
    /* options: builders (the SDK's someipBuilders), send(msg) and
     * connected() (the map service's control connection), log, dataDir
     * (kept: the button), stateDir (gone at a head-unit restart: the wanted
     * video), now() and timers (false: the test calls tick()). Emits
     * 'change' when something the page shows may have changed. */
    constructor(options) {
        super();
        const o = options || {};
        this._builders = o.builders;
        this._send = o.send || function () {};
        this._connected = o.connected || (() => true);
        this._base = o.log || { info() {}, warn() {} };
        /* each line also to the map service, for its journal (the report
         * holds no journal of the app's own): at most NOTES_MAX in all */
        this._notes = [];
        this._noted = 0;
        this._log = { info: (m) => this._say('info', m), warn: (m) => this._say('warn', m) };
        this._clock = o.now || Date.now;
        this._timers = o.timers !== false;
        this._buttonFile = o.dataDir ? path.join(o.dataDir, 'video-button.json') : null;
        this._videoFile = o.stateDir ? path.join(o.stateDir, 'video') : null;
        this._catalog = o.catalog === undefined ? CATALOG : o.catalog;
        this._stage = undefined;        /* statusGearboxDrive's */
        this._selection = undefined;    /* DataPowerTrain2's */
        this._kmh = null;
        this._speedAt = null;
        this._speedSeq = 0;
        this._readSpeed = null;
        this._pendingSpeed = null;
        this._movingSince = 0;
        this._fix = null;               /* {lat, lon, t, from} */
        this._fixFrom = null;
        this._pos = 'starting';         /* while no position came: why (gpsWhy) */
        this._posSaid = false;
        this._hints = [];               /* the catalog's other interfaces that name a position */
        this._video = false;
        this._unknownSince = null;      /* the gear not known since, while the video is wanted */
        this._refused = null;           /* {why, at} */
        this._timer = null;
        this._stopped = false;
        this._seen = {};                /* button signals the car has sent, for the log */
        this.buttons = new Buttons();
        this.buttons.on('press', () => {
            this._log.info('steering wheel button: video');
            /* which way it went, for the YouTube app: the centre screen
             * takes the other side (the service's video-switch file). Only
             * this button says so, and only when it did switch. */
            const was = this._video;
            this.toggleVideo();
            if (this._video !== was) this._send({ cmd: 'switch', to: this._video ? 'video' : 'map' });
        });
        this.buttons.on('learned', (b) => {
            this._log.info(`steering wheel button learned: ${JSON.stringify(b)}`);
            this._write(this._buttonFile, JSON.stringify({ binding: b }));
            this.emit('change');
        });
        this.buttons.on('learn-timeout', () => {
            this._log.info('steering wheel button: none pressed');
            this.emit('change');
        });
        this._load();
    }

    _say(level, m) {
        this._base[level](m);
        if (this._noted < NOTES_MAX) {
            this._noted += 1;
            this._notes.push(`${level === 'warn' ? 'W' : 'I'} ${String(m).slice(0, 690)}`);
        }
    }

    _load() {
        try {
            this.buttons.setBinding(JSON.parse(fs.readFileSync(this._buttonFile, 'utf8')).binding);
        } catch (e) {
            /* none learned */
        }
        try {
            this._video = fs.readFileSync(this._videoFile, 'utf8').trim() === '1';
        } catch (e) {
            this._video = false;
        }
    }

    _write(file, text) {
        if (!file) {
            return;
        }
        try {
            try {
                fs.mkdirSync(path.dirname(file));
            } catch (e) {
                if (e.code !== 'EEXIST') throw e;
            }
            if (text === null) {
                fs.unlinkSync(file);
            } else {
                fs.writeFileSync(`${file}.part`, text);
                fs.renameSync(`${file}.part`, file);
            }
        } catch (e) {
            if (e.code !== 'ENOENT') this._log.warn(`${file}: ${e.message}`);
        }
    }

    start() {
        this._stopped = false;
        if (this._video) {
            this._unknownSince = this._clock();
        }
        let chain = Promise.resolve();
        INTERFACES.forEach((iface) => {
            chain = chain.then(() => new Promise((resolve) => setImmediate(resolve))).then(() => this._watch(iface));
        });
        if (this._timers) {
            this._timer = setInterval(() => this.tick(), TICK_MS);
            if (this._timer.unref) this._timer.unref();
            const scan = setTimeout(() => this._scanCatalog(), 45000);
            if (scan.unref) scan.unref();
        }
        return chain;
    }

    stop() {
        this._stopped = true;
        this._pendingSpeed = null;
        this._readSpeed = null;
        clearInterval(this._timer);
        this._timer = null;
    }

    /* The members of a typed proxy that can be subscribed to. */
    _members(p) {
        const names = [];
        for (const k in p) {    // eslint-disable-line guard-for-in
            const m = p[k];
            if (k[0] !== '_' && m && typeof m === 'object' && typeof m.subscribe === 'function') names.push(k);
        }
        return names;
    }

    _wanted(iface, p) {
        const all = this._members(p);
        if (iface === IF_WHEEL) return all.length ? all : WHEEL_KNOWN;
        if (iface === IF_LIGHT) return ['IndicatorSteeringColumn'];
        if (iface === IF_VEHICLE_INFO) return ['statusGearboxDrive', 'DataPowerTrain2'];
        if (iface === IF_VEHICLE2) return ['statusCarSpeed2'];
        const pos = all.filter((n) => /position/i.test(n) && !/dest|last|target|route|home|work|search/i.test(n));
        return pos.indexOf('currentPosition') >= 0 || !p.currentPosition ? pos : ['currentPosition'].concat(pos);
    }

    _watch(iface) {
        const short = iface.slice(iface.lastIndexOf('.') + 1);
        let proxy;
        return Promise.resolve()
            .then(() => this._builders.buildTypedProxy(iface, '1'))
            .then((p) => { proxy = p; return p.init(); })
            .then(() => {
                const names = this._wanted(iface, proxy).filter((n) => proxy[n] && typeof proxy[n].subscribe === 'function');
                if (iface === IF_POSITION) this._posIs(names.length ? 'silent' : 'no_field');
                const on = (name) => (v) => {
                    if (this._stopped) return;
                    try {
                        this._value(iface, short, name, v);
                    } catch (e) {
                        this._log.warn(`${short}.${name}: ${e && e.message}`);
                    }
                };
                return names.reduce((c, name) => c
                    .then(() => proxy[name].subscribe(on(name)))
                    .catch((e) => this._log.warn(`${short}.${name}: not subscribed: ${e && e.message}`)), Promise.resolve())
                    .then(() => {
                        this._log.info(`car: ${short}: ${names.length ? names.join(', ') : 'nothing to read'}`);
                        /* what they hold now, once the car answers; never waited for */
                        Promise.resolve().then(() => proxy.waitUntilAvailable && proxy.waitUntilAvailable())
                            .then(() => names.forEach((name) => {
                                if (typeof proxy[name].getValue === 'function') {
                                    if (iface === IF_VEHICLE2) {
                                        this._readSpeed = () => proxy[name].getValue();
                                        this._pollSpeed();
                                    } else {
                                        Promise.resolve().then(() => proxy[name].getValue()).then(on(name), () => {});
                                    }
                                }
                            })).catch(() => {});
                    });
            })
            .catch((e) => {
                this._log.warn(`car: ${iface} not available: ${e && e.message}`);
                if (iface === IF_POSITION) this._posIs('absent');
            });
    }

    _posIs(why) {
        if (this._pos !== why) {
            this._pos = why;
            this.emit('change');
        }
    }

    _value(iface, short, name, v) {
        if (iface === IF_VEHICLE_INFO) {
            const was = this.parked();
            if (name === 'statusGearboxDrive') this._stage = stageOf(v);
            else this._selection = selectionStage(v);
            this._parkedMaybeChanged(was);
        } else if (iface === IF_VEHICLE2) {
            const was = this.parked();
            const kmh = kmhOf(v);
            if (kmh !== null && kmh > MOVING_KMH && !(this._kmh > MOVING_KMH)) {
                this._movingSince = this._clock();
            }
            this._speedSeq += 1;
            this._kmh = kmh;
            this._speedAt = this._clock();
            this._parkedMaybeChanged(was);
        } else if (iface === IF_POSITION) {
            const f = fixOf(v);
            /* currentPosition once it gives one; another only until then */
            if (f && (name === 'currentPosition' || this._fixFrom !== 'currentPosition')) {
                if (this._fixFrom !== name) {
                    this._log.info(`car: position from ${short}.${name}`);
                    this._fixFrom = name;
                }
                const had = this.gps();
                this._fix = { lat: f.lat, lon: f.lon, t: this._clock() };
                if (had !== 'ok') this.emit('change');
            } else if (!f && !this._fix && name === (this._fixFrom || name)) {
                /* a pair of zeros: the receiver has no fix yet */
                const p = findPair(v, 0);
                this._posIs(p && p[0] === 0 && p[1] === 0 ? 'zero' : 'unreadable');
                if (this._pos === 'unreadable' && !this._posSaid) {
                    this._posSaid = true;
                    let text;
                    try { text = JSON.stringify(v); } catch (e) { text = String(v); }
                    this._log.info(`car: position not understood: ${short}.${name} = ${String(text).slice(0, 400)}`);
                }
            }
        } else {
            expand(`${short}.${name}`, v).forEach(([key, value]) => {
                if (iface === IF_LIGHT && last(key) !== 'operationColumnStalks') return;
                if (!this._seen[key]) {
                    this._seen[key] = true;
                    this._log.info(`car: button signal ${key} = ${value}`);
                }
                this.buttons.feed(key, value, this._clock());
            });
        }
    }

    /* The wire flag "parked" means a fresh, confirmed stop. */
    parked() {
        const age = this._clock() - this._speedAt;
        if (this._kmh !== null && this._kmh !== 0) return false;
        if (this._kmh !== null && age >= 0 && age <= SPEED_MAX_AGE_MS) return this._kmh === 0;
        // Some head units send no speed updates at rest. Use the 0.17 selector consensus.
        const stages = [this._stage, this._selection].filter((v) => v !== undefined);
        return stages.length && stages.every((v) => v === 'P') ? true : null;
    }

    _parkedMaybeChanged(was) {
        const p = this.parked();
        if (p === was && !(this._video && p !== true)) {
            return;
        }
        if (this._video && p !== true && (was === true || p === false || this._speedAt !== null)) {
            this._videoOff('stop no longer confirmed');
        }
        this.emit('change');
    }

    /* ---- the video -------------------------------------------------------------- */
    videoWanted() {
        return this._video;
    }

    /* Why the last press did nothing: 'not_parked' or 'speed_unknown', for a while. */
    refused() {
        const r = this._refused;
        return r && this._clock() - r.at <= REFUSED_MS ? r.why : null;
    }

    _videoOff(why) {
        this._video = false;
        this._unknownSince = null;
        this._write(this._videoFile, null);
        this._log.info(`video: off (${why})`);
        this._send({ cmd: 'video', on: '0', parked: this.parked() === true ? '1' : '0' });
    }

    /* On at rest, off anywhere. true when it changed. */
    toggleVideo() {
        if (this._video) {
            this._videoOff('asked');
            this._refused = null;
            this.emit('change');
            return true;
        }
        const p = this.parked();
        if (p !== true) {
            this._refused = { why: p === false ? 'not_parked' : 'speed_unknown', at: this._clock() };
            this._log.info(`video: not turned on, ${this._refused.why}`);
            this.emit('change');
            return false;
        }
        this._video = true;
        this._refused = null;
        this._unknownSince = null;
        this._write(this._videoFile, '1');
        this._log.info('video: on');
        this._send({ cmd: 'video', on: '1', parked: '1' });
        this.emit('change');
        return true;
    }

    /* ---- the button ------------------------------------------------------------- */
    startLearn() {
        this.buttons.startLearn(this._clock());
        this._log.info('steering wheel button: press the one to learn');
        this.emit('change');
    }

    learning() {
        return this.buttons.learning();
    }

    buttonText() {
        return describe(this.buttons.binding());
    }

    /* ---- the page's lines --------------------------------------------------------- */
    videoButtonText() {
        return t('Show YouTube on the cluster');
    }

    /* rs: the map service's last status (its video and video_gate), or null. */
    videoText(rs) {
        return t('Video: {0}', this._videoState(rs));
    }

    _videoState(rs) {
        const why = this.refused();
        if (why === 'not_parked') return t('Only while stationary');
        if (why === 'speed_unknown') return t("Speed unavailable. Shift to P");
        if (!this._video) return t('Off');
        if (!rs || rs.video === undefined) return t('Unavailable');
        if (rs.video === 'showing') return t('On the cluster');
        if (rs.video === 'paused') return t('Paused, the map is shown');
        if (rs.video === 'waiting') return t('Play a video in YouTube on the centre screen');
        if (rs.video === 'not_running') return t("Its service isn't running");
        return t('Starting…');
    }

    learnButtonText() {
        return t('Choose a steering wheel button');
    }

    buttonLine() {
        if (this.learning()) return t('Press the button on the steering wheel now…');
        return t('Steering wheel button: {0}', this.buttonText() || t('None chosen'));
    }

    /* ---- the position ----------------------------------------------------------- */
    /* 'none': the car has given none; 'stale': it stopped; 'ok'. */
    gps() {
        if (!this._fix) return 'none';
        const now = this._clock();
        const moving = this._kmh !== null && this._kmh > MOVING_KMH;
        const since = moving ? Math.max(this._fix.t, this._movingSince) : this._fix.t;
        return now - since <= (moving ? MOVING_MS : STAND_MS) ? 'ok' : 'stale';
    }

    /* 'ok', 'stale', or why none came: 'starting', 'absent' (the car has no
     * such interface), 'no_field', 'silent', 'zero' (no fix yet),
     * 'unreadable'. */
    gpsWhy() {
        const g = this.gps();
        return g === 'none' ? this._pos : g;
    }

    /* For the page's speed limit line; '' with a position. */
    gpsText() {
        switch (this.gpsWhy()) {
        case 'ok': return '';
        case 'stale': return t('No GPS: the position stopped changing');
        case 'absent': return t('No GPS: this car has no Positioning interface');
        case 'no_field': return t('No GPS: Positioning has no position to read');
        case 'zero': return t('No GPS: the car has no fix yet');
        case 'unreadable': return t('No GPS: the position is not understood');
        default: return t('No GPS: the car sends no position');
        }
    }

    /* The car's other interfaces that name a position, while this one gives
     * none: what to read instead, to photograph. null with nothing to say. */
    gpsHintText() {
        if (['ok', 'stale', 'zero', 'starting'].includes(this.gpsWhy()) || !this._hints.length) return null;
        return t('The car sends no position here. Its other position sources: {0}', this._hints.slice(0, 3).join(', '));
    }

    // Unchanged speed may not generate subscription events. Never let an
    // outstanding read overwrite a newer event, even in the same millisecond.
    _pollSpeed() {
        if (!this._readSpeed || this._stopped) return;
        const now = this._clock();
        if (this._pendingSpeed && now - this._pendingSpeed.at < SPEED_MAX_AGE_MS) return;
        const request = { at: now, seq: this._speedSeq };
        this._pendingSpeed = request;
        const read = this._readSpeed;
        Promise.resolve().then(read).then((value) => {
            const age = this._clock() - request.at;
            if (this._pendingSpeed !== request || this._stopped || this._speedSeq !== request.seq ||
                age < 0 || age >= TICK_MS) return;
            this._value(IF_VEHICLE2, 'Vehicle2', 'statusCarSpeed2', value);
            this._speedAt = request.at;
        }).catch(() => {}).then(() => {
            if (this._pendingSpeed === request) this._pendingSpeed = null;
        });
    }

    /* Once a second. */
    tick() {
        this._pollSpeed();
        const now = this._clock();
        const learning = this.buttons.learning();
        this.buttons.tick(now);
        if (this._connected()) {
            this._notes.splice(0, 20).forEach((text) => this._send({ cmd: 'note', text }));
            if (this.gps() === 'ok') {
                const m = { cmd: 'position', lat: Math.round(this._fix.lat * 1e7) / 1e7, lon: Math.round(this._fix.lon * 1e7) / 1e7 };
                if (this._kmh !== null) m.kmh = Math.round(this._kmh * 10) / 10;
                this._send(m);
            }
        }
        if (this._video) {
            const p = this.parked();
            if (p === true) {
                this._unknownSince = null;
                this._send({ cmd: 'video', on: '1', parked: '1' });
            } else if (p === false || this._speedAt !== null) {
                this._videoOff('stop no longer confirmed');
                this.emit('change');
            } else {
                if (this._unknownSince === null) this._unknownSince = now;
                if (now - this._unknownSince > GEAR_WAIT_MS) {
                    this._videoOff('speed unavailable');
                    this.emit('change');
                }
            }
        }
        if (this._refused && now - this._refused.at > REFUSED_MS) {
            this._refused = null;
            this.emit('change');
        }
        if (learning && !this.buttons.learning()) {
            this.emit('change');
        }
    }

    _scanCatalog() {
        if (!this._catalog) {
            return;
        }
        fs.readFile(this._catalog, 'utf8', (err, text) => {
            if (err) {
                this._log.info(`car: no interface catalog (${err.code || err.message})`);
                return;
            }
            try {
                const db = JSON.parse(text);
                const h = catalogHints(db);
                this._log.info(`car: catalog interfaces naming a position: ${h.position.join(', ') || 'none'}`);
                this._hints = h.position.filter((id) => id !== IF_POSITION).map((id) => id.slice(id.lastIndexOf('.') + 1));
                if (this._hints.length) this.emit('change');
                h.position.slice(0, 10).forEach((id) => this._log.info(`car: position source ${id}: ${catalogDetail(db, id)}`));
                this._log.info(`car: catalog interfaces naming wheel or cruise buttons: ${h.buttons.join(', ') || 'none'}`);
            } catch (e) {
                this._log.info(`car: interface catalog not read: ${e.message}`);
            }
        });
    }
}

module.exports = {
    CarInputs, Buttons, stageOf, selectionStage, kmhOf, fixOf, expand, describe, catalogHints,
    INTERFACES, LEARN_MS, COMBO_MS, DOUBLE_MS, REFUSED_MS, GEAR_WAIT_MS
};
