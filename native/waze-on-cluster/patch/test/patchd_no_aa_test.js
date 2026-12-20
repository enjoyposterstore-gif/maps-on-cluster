#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* This fork has no Android Auto (FORK.md). patchd never runs its patcher
 * and its status says nothing of it; an install over a version that had
 * armed its patch (0.19.0 and before) turns that off and leaves none of its
 * files, so the next head-unit start runs aapd as it ships; a removal does
 * the same. An aapd an old release patched on disk (before 0.15) is left as
 * it is, with a line in the log. The package ships none of Android Auto's
 * scripts, programs, units or restart-list names, and boot recovery does
 * not follow aapd. With a fake carplay patcher and a fake aapd patcher
 * that records every run. */
'use strict';
var car = require('./head_unit_env.js');
var cp = require('child_process');
var fs = require('fs');
var net = require('net');
var path = require('path');
var tmp = require('./tmp.js');

var ROOT = path.join(__dirname, '..', '..');
var PATCHD = path.join(__dirname, '..', 'patchd.js');
var dir = tmp.dir();
var VAR = path.join(dir, 'var'), RUN = path.join(dir, 'run'), SHM = path.join(dir, 'shm'), BIN = path.join(dir, 'bin');
var SOCK = path.join(SHM, 'patch.sock');
var CARPLAY = path.join(dir, 'carplay'), AAPD = path.join(dir, 'aapd'), CONF = path.join(dir, 'aapd.conf');
var AA_RUNS = path.join(dir, 'aa-runs');
[VAR, BIN, path.join(dir, 'units')].forEach(function (d) { fs.mkdirSync(d); });
fs.writeFileSync(CARPLAY, 'a stand-in for carplay\n');
fs.writeFileSync(AAPD, 'a stand-in for aapd\n');
fs.writeFileSync(CONF, 'a stand-in for aapd.conf\n');
fs.writeFileSync(AA_RUNS, '');
var CP_PATCHER = path.join(dir, 'fake_carplay_patch.js'), AA_PATCHER = path.join(dir, 'fake_aapd_patch.js');
fs.writeFileSync(CP_PATCHER, "process.stdout.write('size: 22\\nknown: yes, pristine\\ncoding: kombi high_4_1\\nvariant: ORIGINAL\\nsink: ORIGINAL\\nbackup: none\\nend: complete\\n');\n");
fs.writeFileSync(AA_PATCHER, "require('fs').appendFileSync(" + JSON.stringify(AA_RUNS) + ", process.argv[2] + '\\n');\n");
fs.writeFileSync(path.join(BIN, 'systemctl'), '#!/bin/sh\necho MainPID=0\n', { mode: 0o755 });
fs.writeFileSync(path.join(BIN, 'journalctl'), '#!/bin/sh\nexec sleep 600\n', { mode: 0o755 });

var ENV = Object.assign({}, process.env, {
    PATH: BIN + ':' + process.env.PATH,
    WOC_PATCH_SOCK: SOCK, WOC_PATCH_GROUP: '', WOC_STATE_DIR: VAR, WOC_LOCAL_CONF: path.join(VAR, 'local.conf'),
    WOC_CARPLAY: CARPLAY, WOC_AAPD: AAPD, WOC_AAPD_CONF: CONF, WOC_AAPD_RUN_CONF: path.join(dir, 'run-aapd.conf'),
    WOC_CARPLAY_PATCHER: CP_PATCHER, WOC_AAPD_PATCHER: AA_PATCHER,
    WOC_REPORT_AFTER_MS: '50', WOC_PROBLEM_POLL_MS: '100',
    WOC_UNIT_DIRS: path.join(dir, 'units'), WOC_PRELOAD_DIR: RUN, WOC_PRELOAD_LIB: path.join(dir, 'libwocpatch.so'),
    WOC_PASSWD: path.join(dir, 'passwd'), WOC_PROC: path.join(dir, 'proc'),
    WOC_PROJECTION_PROC: path.join(dir, 'proc'), WOC_PROJECTION_SYS: path.join(dir, 'sys'),
    WOC_RECMGR_CONF: path.join(dir, 'no-recmgr'), WOC_RECMGR_AT_BOOT: path.join(dir, 'no-recmgr-at-boot.json'),
    WOC_PROC_STAT: path.join(dir, 'no-stat'), WOC_BOOT_ID: path.join(dir, 'no-boot-id'),
    WOC_MOUNT: path.join(dir, 'no-mount'), WOC_PROC_MOUNTS: path.join(dir, 'no-mounts'),
    WOC_CAPTURE_SOCK: path.join(dir, 'no-capture.sock'), WOC_DLT_RECEIVE: path.join(dir, 'no-dlt-receive'), WOC_DLT_RETRY_MS: '600000',
    WOC_REMOUNT_LOCK: path.join(dir, 'remount.lock'), WOC_PATCH_REPORT: path.join(dir, 'report', 'waze-on-cluster.json'),
    WOC_PROC_NET_DEV: path.join(dir, 'no-net-dev'), WOC_PROC_NET_TCP: path.join(dir, 'no-tcp6'), WOC_BUSCTL: path.join(dir, 'no-busctl')
});

var passed = 0, total = 0;
function ok(name, cond, detail) {
    total++;
    if (cond) passed++;
    process.stdout.write((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  — ' + detail : '') + '\n');
}
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

/* What 0.19.0 leaves on a unit whose Android Auto patch is armed. */
function leftovers() {
    var f = {};
    f[path.join(VAR, 'inmem-aapd.json')] = JSON.stringify({ v: 6, enabled: true, target: AAPD, args: [], inputs: [], copies: {} }) + '\n';
    f[path.join(VAR, 'inmem-aapd.plan')] = 'plan\n';
    f[path.join(VAR, 'inmem-aapd.conf')] = 'conf\n';
    f[path.join(VAR, 'aa-density')] = '200\n';
    f[path.join(VAR, 'aa-card')] = 'hidden\n';
    f[path.join(VAR, 'aa-crop.env')] = 'WOC_SRC_CROP=-s src_crop=0\n';
    f[path.join(VAR, 'aa-boot-recovery.json')] = '{"fails":0}\n';
    f[path.join(VAR, 'shutdown-aapd')] = 'b stopped up 9\n';
    f[path.join(RUN, 'aapd.env')] = 'LD_PRELOAD=x\n';
    f[path.join(RUN, 'aapd.plan')] = 'plan\n';
    f[path.join(RUN, 'aapd.result')] = '{}\n';
    f[path.join(SHM, 'aa-pending')] = '{"action":"apply"}\n';
    f[path.join(SHM, 'aapd-killed')] = 'run\n';
    [RUN, SHM].forEach(function (d) { try { fs.mkdirSync(d); } catch (e) {} });
    Object.keys(f).forEach(function (p) { fs.writeFileSync(p, f[p]); });
    return Object.keys(f);
}
function left(files) { return files.filter(function (f) { return fs.existsSync(f); }).map(function (f) { return path.basename(f); }).join(' '); }
function hook(which) {
    var r = cp.spawnSync(process.execPath, [PATCHD, which], { env: ENV, encoding: 'utf8', timeout: 60000 });
    var lines = (r.stdout || '').trim().split('\n'), result = null;
    try { result = JSON.parse(lines[lines.length - 1]); } catch (e) {}
    return { code: r.status, result: result || {}, out: (r.stdout || '') + (r.stderr || '') };
}
function aaRuns() { return fs.readFileSync(AA_RUNS, 'utf8').trim(); }

(async function () {
    var files = leftovers(), r = hook('activate');
    ok('install: exits 0 and reports CarPlay alone', r.code === 0 && typeof r.result.status === 'string' && !('aa' in r.result), r.out);
    ok('install: nothing left of Android Auto\'s patch', left(files) === '', left(files));
    ok('install: no restart asked for its pending marker', !r.result.reboot, r.out);
    ok('install: aapd and aapd.conf untouched', fs.readFileSync(AAPD, 'utf8') === 'a stand-in for aapd\n' && fs.readFileSync(CONF, 'utf8') === 'a stand-in for aapd.conf\n');
    r = hook('activate');
    ok('a second install: nothing said of it', r.code === 0 && !/aapd|Android/.test(r.out), r.out);

    fs.writeFileSync(AAPD + '.woc-orig', 'an original\n');
    r = hook('activate');
    ok('an aapd an old release patched on disk: left, with a line in the log', r.code === 0 && /aapd\.woc-orig/.test(r.out) &&
        fs.existsSync(AAPD + '.woc-orig'), r.out);
    fs.unlinkSync(AAPD + '.woc-orig');

    files = leftovers();
    r = hook('deactivate');
    ok('removal: nothing left of it either', r.code === 0 && left(files) === '' && !('aa' in r.result), r.out + left(files));

    files = leftovers();
    var out = '', d = cp.spawn(process.execPath, [PATCHD], { env: ENV });
    d.stdout.on('data', function (x) { out += x; });
    d.stderr.on('data', function (x) { out += x; });
    for (var t = 0; t < 10000 && !/patchd listening/.test(out); t += 25) await sleep(25);
    var msgs = [], buf = '', s = net.connect(SOCK);
    s.setEncoding('utf8');
    s.on('data', function (x) {
        buf += x;
        var l = buf.split('\n');
        buf = l.pop();
        l.forEach(function (j) { try { msgs.push(JSON.parse(j)); } catch (e) {} });
    });
    function statuses() { return msgs.filter(function (m) { return m.ev === 'status'; }); }
    for (t = 0; t < 10000 && !statuses().length; t += 25) await sleep(25);
    var n = statuses().length;
    s.write('{"cmd":"status"}\n');
    for (t = 0; t < 10000 && statuses().length === n; t += 25) await sleep(25);
    ok('the daemon answers with CarPlay\'s state alone', statuses().length > n && statuses().every(function (m) { return m.state && !('aa' in m); }),
        JSON.stringify(statuses()[0]));
    s.write('{"cmd":"reboot"}\n');
    for (t = 0; t < 10000 && !msgs.some(function (m) { return m.ev === 'reboot-reply'; }); t += 25) await sleep(25);
    var rb = msgs.filter(function (m) { return m.ev === 'reboot-reply'; })[0];
    ok('its old pending marker asks for no restart', rb && rb.ok === false && /no restart is pending/.test(rb.reason), JSON.stringify(rb));
    await sleep(400);
    ok('its patcher never ran', aaRuns() === '', aaRuns());
    d.kill('SIGTERM');

    /* the package */
    var c = JSON.parse(fs.readFileSync(path.join(ROOT, 'component.json'), 'utf8'));
    var names = c.files.map(function (f) { return f.path; });
    var gone = ['aapd_patch.js', 'aapd_locate.js', 'aapd_conf.js', 'cinemo_aa_layouts_locate.js', 'woc-aa-relays'];
    ok('package: none of its scripts and programs', !gone.some(function (f) { return names.indexOf(f) >= 0; }), names.join(' '));
    ok('package: no unit, drop-in, restart-list name or crash name of aapd\'s', !/aapd|aa-boot/.test(JSON.stringify([c.units, c.enable, c.dropins, c.recmgr, c.crashNames || []])),
        JSON.stringify([c.units, c.dropins, c.recmgr, c.crashNames]));
    function unit(u) { return fs.readFileSync(path.join(ROOT, 'systemd', u), 'utf8'); }
    var named = (/^Environment=WOC_AAPD=(\S+)$/m.exec(unit('waze-on-cluster-recovery.service')) || [])[1];
    ok('boot recovery\'s watcher does not follow aapd', !!named && named !== '/usr/bin/aapd' && !fs.existsSync(named), String(named));
    ok('the map service reads no crop of Android Auto\'s', !/aa-crop|WOC_SRC_CROP/.test(unit('waze-on-cluster.service').replace(/^#.*$/mg, '')));
    ok('the shutdown mark is carplay\'s alone', !/^mark aapd/m.test(fs.readFileSync(path.join(__dirname, '..', 'shutdown_mark.sh'), 'utf8')));

    /* recovery.js, as installed: only the files the package ships */
    var cur = path.join(dir, 'current'), bare = path.join(dir, 'bare');
    [cur, bare, path.join(bare, 'var'), path.join(bare, 'shm'), path.join(bare, 'run')].forEach(function (d) { fs.mkdirSync(d); });
    c.files.filter(function (f) { return /\.(js|json)$/.test(f.path); }).forEach(function (f) { fs.copyFileSync(path.join(ROOT, f.from || f.path), path.join(cur, f.path)); });
    fs.writeFileSync(path.join(bare, 'carplay'), 'a stand-in for carplay\n');
    fs.writeFileSync(path.join(bare, 'boot_id'), 'b1\n');
    fs.writeFileSync(path.join(bare, 'systemctl'), '#!/bin/sh\necho ActiveState=active\necho Result=success\n', { mode: 0o755 });
    var RENV = Object.assign({}, process.env, { WOC_STATE_DIR: path.join(bare, 'var'), WOC_RECOVERY_STATE: path.join(bare, 'var', 'boot-recovery.json'),
        WOC_CARPLAY: path.join(bare, 'carplay'), WOC_AAPD: named, WOC_PATCH_SOCK: path.join(bare, 'shm', 'patch.sock'), WOC_BOOT_ID: path.join(bare, 'boot_id'),
        WOC_SYSTEMCTL: path.join(bare, 'systemctl'), WOC_PRELOAD_DIR: path.join(bare, 'run'), WOC_SIN_DIR: path.join(bare, 'sin'), WOC_MOUNT: path.join(bare, 'no-mount') });
    var step = cp.spawnSync(process.execPath, [path.join(cur, 'recovery.js'), 'boot', 'carplay'], { env: RENV, encoding: 'utf8', timeout: 60000 });
    ok('as installed: carplay\'s boot step needs none of its modules', step.status === 0 && /carplay boot check/.test(step.stdout) && !/Cannot find module/.test(step.stdout + step.stderr),
        step.status + ' ' + step.stdout + step.stderr);
    var w = cp.spawn(process.execPath, [path.join(cur, 'recovery.js')], { env: RENV, stdio: ['ignore', 'pipe', 'pipe'] }), wout = '', ended = false;
    w.stdout.on('data', function (x) { wout += x; });
    w.stderr.on('data', function (x) { wout += x; });
    w.on('exit', function () { ended = true; });
    await sleep(2500);
    ok('as installed: the script\'s own watcher runs without them', !ended && !/Cannot find module/.test(wout), wout);
    w.kill('SIGTERM');

    process.stdout.write(passed + '/' + total + '\n');
    process.exit(passed === total ? 0 : 1);
})().catch(function (e) { process.stdout.write('FAIL ' + (e.stack || e) + '\n'); process.exit(1); });
