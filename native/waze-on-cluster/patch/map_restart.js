// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* The app's "Restart the cluster map", for a map that did not come up (this
 * fork's, ../../../FORK.md): what can be started again without restarting
 * the head unit, from the least disturbing step on, each only when the one
 * before did not bring the map back.
 *
 *   map       the renderer (cluster-render.service) and the map service
 *             (waze-on-cluster.service), together. The map service then
 *             asks the phone for a fresh picture itself (PATCH.md "Keyframe
 *             cadence"). Nothing on the phone or the centre screen changes.
 *   carplay   CarPlay, as a patch activates (patchd restartUnit: SIGKILL and
 *             start, only where restartBlocked allows it): it starts the
 *             cluster's stream at the session's start only, so a session
 *             that began without it has none until the phone connects
 *             again. Only with a CarPlay session up.
 *
 * A service recmgr did not load an entry for this boot is never stopped:
 * its stop restarts the head unit. Nothing here touches the instrument
 * cluster itself, a control unit of its own.
 *
 * What came of it (result):
 *   shown      the map is on the cluster
 *   held       the picture is there and the cluster shows something else in
 *              its place (the driver's choice, an alert, BMW's own route)
 *   no-phone   the services run; no CarPlay session to draw from
 *   head-unit  none of it helped, or it may not be done here: the next thing
 *              to try is a head-unit restart, which patchd then takes
 *
 * Each press logs an INCIDENT line with the map service's last status: the
 * journal keeper writes the lines around it to /var/opt, so Save logs has
 * what led to it.
 *
 * Node 8 on the unit, no dependencies. */
var fs = require('fs');

var UNITS = ['cluster-render', 'waze-on-cluster'];
function ms(name, dflt) { return parseInt(process.env[name], 10) || dflt; }
/* The new services' first seconds are not judged: a status of the one that
 * ended may still be there. */
var SETTLE_MS = ms('WOC_MAP_RESTART_SETTLE_MS', 2000);
/* How long the map may take: with the services alone, the phone answers a
 * keyframe request within seconds; with CarPlay, the phone connects again. */
var MAP_MS = ms('WOC_MAP_RESTART_MS', 15000);
var CARPLAY_MS = ms('WOC_MAP_RESTART_CARPLAY_MS', 60000);
var POLL_MS = ms('WOC_MAP_RESTART_POLL_MS', 500);
/* How long a result is told; head-unit stays until the next press. */
var KEEP_MS = ms('WOC_MAP_RESTART_KEEP_MS', 60000);
/* The map service's status, once a second (README "Logs"). */
var STATUS = process.env.WOC_MAP_STATUS || '/run/waze-on-cluster/status.json';

/* o: log(line); changed(), the message changed; systemctl(args, ms, cb(err));
 *    listed(name), recmgr loaded its entry this boot; session(), a CarPlay
 *    session is up; restartCarplay(cb(err)); stopping(); ended(). */
function MapRestart(o) {
    this.o = o;
    this.m = { state: 'idle' };
    this.timer = null;
}

MapRestart.prototype.msg = function () { return this.m; };
MapRestart.prototype.needsHeadUnit = function () { return this.m.state === 'done' && this.m.result === 'head-unit'; };

function look() {
    try {
        var s = JSON.parse(fs.readFileSync(STATUS, 'utf8'));
        return s && typeof s === 'object' ? s : null;
    } catch (e) { return null; }
}
function told(s) { return s ? s.state + (s.reason ? ' (' + s.reason + ')' : '') + (s.bmw_route ? ', BMW\'s route' : '') : 'no status'; }

MapRestart.prototype._say = function (m) { this.m = m; this.o.changed(); };

MapRestart.prototype.start = function () {
    var self = this, o = this.o, missing = UNITS.filter(function (n) { return !o.listed(n); });
    clearTimeout(this.timer);
    o.log('INCIDENT map restart asked: the map was ' + told(look()) + '; CarPlay ' + (o.session() ? 'connected' : 'not connected'));
    if (missing.length) { this._end('head-unit', 'recmgr did not load ' + missing.join(' and ') + ' this boot'); return; }
    this._say({ state: 'running', step: 'map' });
    try { fs.unlinkSync(STATUS); } catch (e) {}
    o.systemctl(['restart'].concat(UNITS.map(function (n) { return n + '.service'; })), 45000, function (err) {
        if (err) { self._end('head-unit', 'the services did not restart: ' + err.message.split('\n')[0]); return; }
        self._wait(MAP_MS, function (s) { self._afterMap(s); });
    });
};

/* s once the map shows, or at the end of limit. */
MapRestart.prototype._wait = function (limit, cb) {
    var self = this, left = Math.ceil(limit / POLL_MS);
    (function poll(first) {
        self.timer = setTimeout(function () {
            var s = look();
            if (self.o.stopping()) { self._end('no-phone', 'patchd is stopping'); return; }
            if ((s && s.state === 'showing') || --left <= 0) cb(s); else poll(false);
        }, first ? SETTLE_MS : POLL_MS);
    })(true);
};

/* The result s stands for, or null: nothing arrives to show. A map service
 * still without the renderer at the end of the wait says so as starting. */
function resultOf(s) {
    if (!s || s.state === 'error' || s.state === 'unsupported' || /^waiting for the cluster renderer/.test(s.reason || '')) return 'head-unit';
    if (s.state === 'showing') return 'shown';
    return s.state === 'starting' || s.bmw_route ? 'held' : null;
}

MapRestart.prototype._afterMap = function (s) {
    var self = this, r = resultOf(s);
    if (r) { this._end(r, told(s)); return; }
    if (!this.o.session()) { this._end('no-phone', told(s)); return; }
    this.o.log('map restart: CarPlay is connected and sends no map (' + told(s) + '): CarPlay is restarted');
    this._say({ state: 'running', step: 'carplay' });
    this.o.restartCarplay(function (err) {
        if (err) { self._end('head-unit', 'CarPlay not restarted: ' + err.message); return; }
        self._wait(CARPLAY_MS, function (s2) {
            self._end(resultOf(s2) || (self.o.session() ? 'head-unit' : 'no-phone'), told(s2));
        });
    });
};

MapRestart.prototype._end = function (result, why) {
    var self = this;
    this.o.log('map restart: ' + result + ': ' + why);
    this.m = { state: 'done', result: result };
    this.o.ended();
    if (result !== 'head-unit') this.timer = setTimeout(function () { self._say({ state: 'idle' }); }, KEEP_MS);
};

module.exports = { MapRestart: MapRestart, resultOf: resultOf };
