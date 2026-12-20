#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
/* The app's "Restart the cluster map" (map_restart.js, patchd's
 * map-restart): the renderer and the map service are restarted together,
 * and only when recmgr loaded both entries; with the map back that is all;
 * with a CarPlay session up and no picture from it, CarPlay is restarted as
 * a patch activates (SIGKILL and start, never a systemctl stop or restart
 * of it); with no phone, or with the cluster showing something else, CarPlay
 * is left alone; where none of it helps, a head-unit restart is offered and
 * then taken. While it runs nothing else is taken. Each press leaves an
 * INCIDENT line, which makes the journal keeper save what led to it. With a
 * fake systemctl, a fake /proc session and a stand-in carplay process. */
'use strict';
require('./head_unit_env.js');
var cp = require('child_process');
var fs = require('fs');
var net = require('net');
var path = require('path');
var tmp = require('./tmp.js');

var PATCHD = path.join(__dirname, '..', 'patchd.js');
var root = tmp.dir(), passed = 0, total = 0;
function ok(name, cond, detail) {
    total++;
    if (cond) passed++;
    process.stdout.write((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  — ' + detail : '') + '\n');
}
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function put(f, text, mode) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, mode ? { mode: mode } : undefined); return f; }

var SHOWING = { ev: 'status', state: 'showing', page: 'map', reason: '' };
var IDLE = { ev: 'status', state: 'idle', page: '', reason: '' };
var HELD = { ev: 'status', state: 'starting', page: '', reason: 'the stock map holds the slot' };
var DEAD = { ev: 'status', state: 'error', page: '', reason: 'cluster renderer not reachable' };
var APART = { ev: 'status', state: 'starting', page: '', reason: 'waiting for the cluster renderer' };

var kids = [], count = 0;
/* o: afterMap, afterCarplay: the service's status once it, or CarPlay, was
 * restarted; session: CarPlay connected; listed: the names recmgr loaded;
 * dropin: carplay's drop-in loaded; fails: systemctl restart fails. */
async function unit(o) {
    var d = path.join(root, 'u' + (++count)), u = { d: d, msgs: [], out: '' };
    var P = function (n) { return path.join(d, n); };
    var stand = cp.spawn('sleep', ['600'], { stdio: 'ignore' });
    kids.push(stand);
    put(P('carplay'), 'a stand-in for carplay\n');
    put(P('pid'), stand.pid + '\n');
    put(P('calls'), '');
    put(P('run/status.json'), JSON.stringify(o.before || IDLE) + '\n');
    put(P('after-map'), JSON.stringify(o.afterMap || IDLE) + '\n');
    put(P('after-carplay'), JSON.stringify(o.afterCarplay || IDLE) + '\n');
    var dropin = put(P('etc/carplay.service.d/50-waze-on-cluster.conf'), '[Service]\n');
    put(P('bin/journalctl'), '#!/bin/sh\nexec sleep 600\n', 0o755);
    put(P('bin/systemctl'), ['#!/bin/sh', 'echo "$*" >> ' + P('calls'), 'case "$*" in',
        '"restart "*) ' + (o.fails ? 'echo "Job failed" >&2; exit 1' : 'cp ' + P('after-map') + ' ' + P('run/s.tmp') + '; mv ' + P('run/s.tmp') + ' ' + P('run/status.json')) + ';;',
        '"start carplay.service") cp ' + P('after-carplay') + ' ' + P('run/s.tmp') + '; mv ' + P('run/s.tmp') + ' ' + P('run/status.json') + ';;',
        '*DropInPaths*) echo DropInPaths=' + (o.dropin === false ? '' : dropin) + ';;',
        '*MainPID*) echo MainPID=$(cat ' + P('pid') + '); echo InvocationID=inv-1; echo ExecMainStartTimestampMonotonic=5;;',
        'is-active*) echo active;;', 'esac', ''].join('\n'), 0o755);
    put(P('reboot'), '#!/bin/sh\necho asked >> ' + P('rebooted') + '\n', 0o755);
    var list = (o.listed || ['carplay', 'cluster-render', 'waze-on-cluster']).join('\n');
    put(P('recmgr'), '[Whitelist]\n' + list + '\n[WhitelistExitSuccess]\n' + list + '\n');
    fs.utimesSync(P('recmgr'), 1000000000, 1000000000);
    put(P('stat'), 'cpu 1 2 3\nbtime ' + Math.floor(Date.now() / 1000 - 600) + '\n');
    /* a wireless CarPlay session, as projection.js reads one */
    var head = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n';
    put(P('proc/100/comm'), 'carplay\n');
    put(P('proc/100/status'), 'Name:\tcarplay\nUid:\t13002\t13002\t13002\t13002\n');
    put(P('proc/net/route'), 'Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\np2p-wfd0-0\t002BA8C0\t00000000\t0001\t0\t0\t0\t00FFFFFF\n');
    put(P('proc/net/tcp6'), head);
    put(P('proc/net/tcp'), head + (o.session ? '   0: 012BA8C0:1B58 022BA8C0:C350 01 00000000:00000000 00:00000000 00000000 13002 0 1 1\n' : ''));
    put(P('sys/class/net/p2p-wfd0-0/operstate'), 'up\n');
    put(P('sys/class/net/p2p-wfd0-0/statistics/rx_bytes'), '0\n');
    put(P('patcher.js'), "process.stdout.write('size: 22\\nknown: yes, pristine\\ncoding: kombi high_4_1\\nforeign: no\\nvariant: ORIGINAL\\nsink: ORIGINAL\\nbackup: none\\nend: complete\\n');\n");
    u.env = Object.assign({}, process.env, {
        PATH: P('bin') + ':' + process.env.PATH, WOC_PATCH_SOCK: P('shm/patch.sock'), WOC_PATCH_GROUP: '', WOC_STATE_DIR: P('var'), WOC_LOCAL_CONF: P('var/local.conf'),
        WOC_CARPLAY: P('carplay'), WOC_AAPD: P('none'), WOC_CARPLAY_PATCHER: P('patcher.js'), WOC_CARPLAY_DROPIN: dropin, WOC_RESTART_POLL_MS: '20',
        WOC_REPORT_AFTER_MS: '50', WOC_PROBLEM_POLL_MS: '600000', WOC_FOLLOW_MS: '50',
        WOC_UNIT_DIRS: P('units'), WOC_PRELOAD_DIR: P('preload'), WOC_PRELOAD_LIB: P('lib.so'), WOC_PASSWD: P('passwd'), WOC_PROC: P('noproc'),
        WOC_PROJECTION_PROC: P('proc'), WOC_PROJECTION_SYS: P('sys'), WOC_RECMGR_CONF: P('recmgr'), WOC_RECMGR_AT_BOOT: P('no-at-boot'), WOC_RECMGR_SEEN: P('no-seen'),
        WOC_PROC_STAT: P('stat'), WOC_BOOT_ID: P('no-boot-id'), WOC_MOUNT: P('no-mount'), WOC_PROC_MOUNTS: P('no-mounts'),
        WOC_CAPTURE_SOCK: P('no-capture.sock'), WOC_DLT_RECEIVE: P('no-dlt-receive'), WOC_DLT_RETRY_MS: '600000',
        WOC_REMOUNT_LOCK: P('remount.lock'), WOC_PATCH_REPORT: P('report/r.json'), WOC_REBOOT_CMD: P('reboot'), WOC_REBOOT_WAIT_MS: '60000',
        WOC_PROC_NET_DEV: P('no-net-dev'), WOC_PROC_NET_TCP: P('no-tcp6'), WOC_BUSCTL: P('no-busctl'),
        WOC_MAP_STATUS: P('run/status.json'), WOC_MAP_RESTART_SETTLE_MS: '100', WOC_MAP_RESTART_MS: '700', WOC_MAP_RESTART_CARPLAY_MS: '900', WOC_MAP_RESTART_POLL_MS: '50',
        WOC_MAP_RESTART_KEEP_MS: String(o.keep || 60000)
    });
    fs.mkdirSync(P('var'));
    fs.mkdirSync(P('units'));
    u.c = cp.spawn(process.execPath, [PATCHD], { env: u.env });
    u.c.stdout.on('data', function (x) { u.out += x; });
    u.c.stderr.on('data', function (x) { u.out += x; });
    for (var t = 0; t < 10000 && !/patchd listening/.test(u.out); t += 20) await sleep(20);
    var buf = '';
    u.s = net.connect(P('shm/patch.sock'));
    u.s.setEncoding('utf8');
    u.s.on('error', function () {});
    u.s.on('data', function (x) {
        buf += x;
        var l = buf.split('\n');
        buf = l.pop();
        l.forEach(function (j) { try { u.msgs.push(JSON.parse(j)); } catch (e) {} });
    });
    u.next = async function (want, ms) {
        for (var i = 0; i < (ms || 8000); i += 20) {
            var at = u.msgs.findIndex(want);
            if (at >= 0) return u.msgs.splice(0, at + 1)[at];
            await sleep(20);
        }
        return null;
    };
    u.send = function (m) { u.s.write(JSON.stringify(m) + '\n'); };
    /* the first status, and the session read */
    u.send({ cmd: 'status' });
    u.first = await u.next(function (m) { return m.ev === 'status'; });
    await sleep(200);
    u.calls = function () {
        return fs.readFileSync(P('calls'), 'utf8').split('\n').filter(function (l) { return l && !/^show|^is-active/.test(l); });
    };
    u.press = async function () {
        u.msgs.length = 0;
        u.send({ cmd: 'map-restart' });
        u.reply = await u.next(function (m) { return m.ev === 'map-restart-reply'; });
        return u.reply;
    };
    u.done = function () { return u.next(function (m) { return m.ev === 'status' && m.map_restart && m.map_restart.state === 'done'; }); };
    u.alive = function () { return stand.exitCode === null && stand.signalCode === null; };
    u.stop = function () { u.s.destroy(); u.c.kill('SIGKILL'); stand.kill('SIGKILL'); };
    return u;
}

(async function () {
    var u = await unit({ afterMap: SHOWING, session: true }), r, st;
    ok('nothing asked: the status says idle', u.first && u.first.map_restart && u.first.map_restart.state === 'idle', JSON.stringify(u.first));
    r = await u.press();
    st = await u.next(function (m) { return m.ev === 'status' && m.map_restart.state === 'running'; });
    ok('a press is taken, and told as running', r && r.ok === true && st && st.map_restart.step === 'map' && st.busy === 'map', JSON.stringify([r, st]));
    u.send({ cmd: 'apply', panel: 'high', mode: 'avb' });
    u.send({ cmd: 'map-restart' });
    u.send({ cmd: 'reboot' });
    var refused = await u.next(function (m) { return m.ev === 'refused' && m.cmd === 'apply'; }), twice = await u.next(function (m) { return m.ev === 'map-restart-reply'; });
    var rb = await u.next(function (m) { return m.ev === 'reboot-reply'; });
    ok('meanwhile a patch, a second press and a head-unit restart are refused', !!refused && twice && twice.ok === false && rb && rb.ok === false, JSON.stringify([refused, twice, rb]));
    st = await u.done();
    ok('the map is back: done, shown', st && st.map_restart.result === 'shown' && st.busy === null, JSON.stringify(st));
    ok('both services restarted in one go, CarPlay untouched', u.calls().join() === 'restart cluster-render.service waze-on-cluster.service' && u.alive(), u.calls().join());
    ok('the log names the state before, as an incident', /INCIDENT map restart asked: .*idle/.test(u.out), u.out);
    u.stop();

    u = await unit({ afterMap: IDLE, afterCarplay: SHOWING, session: true });
    await u.press();
    st = await u.next(function (m) { return m.ev === 'status' && m.map_restart.step === 'carplay'; });
    ok('no picture with CarPlay connected: CarPlay is next', !!st, JSON.stringify(u.msgs));
    st = await u.done();
    ok('CarPlay started again and the map is back', st && st.map_restart.result === 'shown' && !u.alive(), JSON.stringify(st));
    ok('CarPlay: killed and started, never stopped or restarted by systemctl', u.calls().join() === 'restart cluster-render.service waze-on-cluster.service,start carplay.service', u.calls().join());
    ok('its killed run is recorded for boot recovery', fs.readFileSync(path.join(u.d, 'shm', 'carplay-killed'), 'utf8') === 'inv-1\n');
    u.stop();

    u = await unit({ afterMap: IDLE, session: false });
    await u.press();
    st = await u.done();
    ok('no phone: the services alone, CarPlay untouched', st && st.map_restart.result === 'no-phone' && u.calls().length === 1 && u.alive(), JSON.stringify(st) + u.calls().join());
    u.send({ cmd: 'reboot' });
    rb = await u.next(function (m) { return m.ev === 'reboot-reply'; });
    ok('then no head-unit restart is offered', rb && rb.ok === false && !fs.existsSync(path.join(u.d, 'rebooted')), JSON.stringify(rb));
    u.stop();

    u = await unit({ afterMap: HELD, session: true });
    await u.press();
    st = await u.done();
    ok('the cluster shows something else: told, CarPlay untouched', st && st.map_restart.result === 'held' && u.alive(), JSON.stringify(st));
    u.stop();

    u = await unit({ afterMap: DEAD, session: true, keep: 300 });
    await u.press();
    st = await u.done();
    ok('a renderer that does not come back: a head-unit restart is needed', st && st.map_restart.result === 'head-unit' && u.alive(), JSON.stringify(st));
    await sleep(600);
    u.send({ cmd: 'reboot' });
    rb = await u.next(function (m) { return m.ev === 'reboot-reply'; });
    for (var t = 0; t < 3000 && !fs.existsSync(path.join(u.d, 'rebooted')); t += 20) await sleep(20);
    ok('and it is taken, also later', rb && rb.ok === true && fs.existsSync(path.join(u.d, 'rebooted')), JSON.stringify(rb));
    u.stop();

    u = await unit({ afterMap: APART, session: true });
    await u.press();
    st = await u.done();
    ok('a map service that never reached the renderer: the same, not another view on the cluster', st && st.map_restart.result === 'head-unit', JSON.stringify(st));
    u.stop();

    u = await unit({ afterMap: IDLE, afterCarplay: IDLE, session: true });
    await u.press();
    st = await u.done();
    ok('CarPlay connected again and still no picture: a head-unit restart is needed', st && st.map_restart.result === 'head-unit', JSON.stringify(st));
    u.stop();

    u = await unit({ listed: ['carplay', 'waze-on-cluster'], session: true });
    await u.press();
    st = await u.done();
    ok('recmgr does not know the renderer: nothing is stopped, a head-unit restart is needed', st && st.map_restart.result === 'head-unit' && u.calls().length === 0 && u.alive(),
        JSON.stringify(st) + u.calls().join());
    u.stop();

    u = await unit({ listed: ['cluster-render', 'waze-on-cluster'], afterMap: IDLE, session: true });
    await u.press();
    st = await u.done();
    ok('recmgr does not know carplay: it is not killed', st && st.map_restart.result === 'head-unit' && u.alive(), JSON.stringify(st));
    u.stop();

    u = await unit({ dropin: false, afterMap: IDLE, session: true });
    await u.press();
    st = await u.done();
    ok('carplay\'s drop-in not loaded: it is not killed', st && st.map_restart.result === 'head-unit' && u.alive(), JSON.stringify(st));
    u.stop();

    u = await unit({ fails: true, session: true });
    await u.press();
    st = await u.done();
    ok('a restart systemd refuses: a head-unit restart is needed', st && st.map_restart.result === 'head-unit' && u.alive(), JSON.stringify(st));
    u.stop();

    u = await unit({ afterMap: SHOWING, session: true, keep: 300 });
    await u.press();
    await u.done();
    st = await u.next(function (m) { return m.ev === 'status' && m.map_restart.state === 'idle'; }, 3000);
    ok('what came of it is told for a while, then no more', !!st, JSON.stringify(u.msgs));
    await u.press();
    ok('another press is taken', u.reply && u.reply.ok === true, JSON.stringify(u.reply));
    var ended = new Promise(function (res) { u.c.on('exit', function (code) { res(code); }); });
    u.c.kill('SIGTERM');
    var code = await Promise.race([ended, sleep(3000).then(function () { return 'still there'; })]);
    ok('asked to stop meanwhile, patchd ends soon', code === 0, String(code));
    u.stop();

    process.stdout.write(passed + '/' + total + '\n');
    kids.forEach(function (k) { k.kill('SIGKILL'); });
    process.exit(passed === total ? 0 : 1);
})().catch(function (e) { process.stdout.write('FAIL ' + (e.stack || e) + '\n'); kids.forEach(function (k) { k.kill('SIGKILL'); }); process.exit(1); });
