#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
/* The check of carplay (carplay_patch.js status and overlay, each a read of
 * the whole binary) runs once for the files it reads, and its answer is
 * kept (carplay_check.js): a later start of patchd and the app's status
 * read it again without a run, and say the same, patch report included. A
 * changed carplay, backup, patch record, plan or tool runs it again; a
 * changed coding is told without a run; an answer that is not a clean one
 * is never kept; the Patch button and the install hooks always run it; a
 * kept file that cannot be read is no answer; a removal drops it. With a
 * fake patcher that records every run. */
'use strict';
var car = require('./head_unit_env.js');
var cp = require('child_process');
var crypto = require('crypto');
var fs = require('fs');
var net = require('net');
var path = require('path');
var tmp = require('./tmp.js');

var PATCHD = path.join(__dirname, '..', 'patchd.js');
var dir = tmp.dir();
var VAR = path.join(dir, 'var'), RUN = path.join(dir, 'run'), SHM = path.join(dir, 'shm'), BIN = path.join(dir, 'bin');
var SOCK = path.join(SHM, 'patch.sock');
var CARPLAY = path.join(dir, 'carplay');
var RUNS = path.join(dir, 'runs'), MODE = path.join(dir, 'mode'), HOLD = path.join(dir, 'hold');
var KEPT = path.join(VAR, 'carplay-check.json');
var REPORT = path.join(dir, 'report', 'waze-on-cluster.json');
var COMPONENT = path.join(dir, 'component.json');
var PLAN = path.join(VAR, 'inmem-carplay.plan'), REC = path.join(VAR, 'inmem-carplay.json');
[VAR, BIN, path.join(dir, 'units')].forEach(function (d) { fs.mkdirSync(d); });
fs.writeFileSync(CARPLAY, 'a stand-in for carplay\n');
fs.writeFileSync(RUNS, '');
fs.writeFileSync(MODE, 'clean');
fs.writeFileSync(COMPONENT, '{"version":"9.8.7"}\n');

/* Prints the answer MODE names, the coding from --kombi as the real one
 * does; logs "<command> <nice>"; while HOLD exists a run waits. */
var PATCHER = path.join(dir, 'fake_carplay_patch.js');
var FAKE = [
    "var fs = require('fs'), cmd = process.argv[2], mode = fs.readFileSync(" + JSON.stringify(MODE) + ", 'utf8').trim();",
    "fs.appendFileSync(" + JSON.stringify(RUNS) + ", cmd + '\\n');",
    "function say(l) { process.stdout.write(l.join('\\n') + '\\n'); }",
    "function go() {",
    "    if (fs.existsSync(" + JSON.stringify(HOLD) + ")) { setTimeout(go, 20); return; }",
    "    if (mode === 'throws') throw new Error('broke off');",
    "    if (cmd === 'plan') { fs.writeFileSync(process.argv[process.argv.indexOf('--out') + 1], 'x\\n'); process.exit(1); }",
    "    if (cmd === 'overlay') return say(['variant: PATCHED -> IC_HIGH', 'sink: ORIGINAL', 'selfstart: SELF-START', 'res: PATCHED (IC_HIGH advertises 1088x480, safe 8x368 at 534,72)',",
    "        mode === 'overlay-no' ? 'overlay: NO \\u2014 not the plan of this build' : 'overlay: ok', 'end: complete']);",
    "    var names = fs.readdirSync(process.argv[process.argv.indexOf('--kombi') + 1]);",
    "    say(['target: x', 'report: {\"target\":\"carplay\",\"build\":\"aaaaaaaaaaaaaaaa\",\"patchable\":true,\"edits\":{\"variant\":\"applied\"},\"reasons\":{}}',",
    "        'coding:     ' + (names.length ? 'kombi ' + names[0] : 'unreadable (x holds nothing)'), 'foreign: ' + (mode === 'foreign' ? 'yes' : 'no'),",
    "        mode === 'unknown' ? 'known: NO \\u2014 sites not found' : 'known: yes, pristine 22.28.3', 'variant: ORIGINAL', 'sink: ORIGINAL',",
    "        'backup: ' + (mode === 'backup' ? '/x.woc-orig' : 'none')].concat(mode === 'cut' ? [] : ['end: complete']));",
    "}",
    "go();"].join('\n') + '\n';
fs.writeFileSync(PATCHER, FAKE);
fs.writeFileSync(path.join(BIN, 'systemctl'), '#!/bin/sh\necho MainPID=0\n', { mode: 0o755 });
fs.writeFileSync(path.join(BIN, 'journalctl'), '#!/bin/sh\nexec sleep 600\n', { mode: 0o755 });

var ENV = Object.assign({}, process.env, {
    PATH: BIN + ':' + process.env.PATH,
    WOC_PATCH_SOCK: SOCK, WOC_PATCH_GROUP: '', WOC_STATE_DIR: VAR, WOC_LOCAL_CONF: path.join(VAR, 'local.conf'),
    WOC_CARPLAY: CARPLAY, WOC_AAPD: path.join(dir, 'no-aapd'), WOC_CARPLAY_PATCHER: PATCHER, WOC_COMPONENT_JSON: COMPONENT,
    WOC_REPORT_AFTER_MS: '50', WOC_PROBLEM_POLL_MS: '600000',
    WOC_UNIT_DIRS: path.join(dir, 'units'), WOC_PRELOAD_DIR: RUN, WOC_PRELOAD_LIB: path.join(dir, 'libwocpatch.so'),
    WOC_PASSWD: path.join(dir, 'passwd'), WOC_PROC: path.join(dir, 'proc'),
    WOC_PROJECTION_PROC: path.join(dir, 'proc'), WOC_PROJECTION_SYS: path.join(dir, 'sys'),
    WOC_RECMGR_CONF: path.join(dir, 'no-recmgr'), WOC_RECMGR_AT_BOOT: path.join(dir, 'no-recmgr-at-boot.json'),
    WOC_PROC_STAT: path.join(dir, 'no-stat'), WOC_BOOT_ID: path.join(dir, 'no-boot-id'),
    WOC_MOUNT: path.join(dir, 'no-mount'), WOC_PROC_MOUNTS: path.join(dir, 'no-mounts'),
    WOC_CAPTURE_SOCK: path.join(dir, 'no-capture.sock'), WOC_DLT_RECEIVE: path.join(dir, 'no-dlt-receive'), WOC_DLT_RETRY_MS: '600000',
    WOC_REMOUNT_LOCK: path.join(dir, 'remount.lock'), WOC_PATCH_REPORT: REPORT,
    WOC_PROC_NET_DEV: path.join(dir, 'no-net-dev'), WOC_PROC_NET_TCP: path.join(dir, 'no-tcp6'), WOC_BUSCTL: path.join(dir, 'no-busctl')
});

var passed = 0, total = 0;
function ok(name, cond, detail) {
    total++;
    if (cond) passed++;
    process.stdout.write((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? '  — ' + detail : '') + '\n');
}
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function runs() { return fs.readFileSync(RUNS, 'utf8').trim().split('\n').filter(Boolean).join(); }
function forget() { fs.writeFileSync(RUNS, ''); }
function sha256(b) { return crypto.createHash('sha256').update(b).digest('hex'); }
/* An enabled plan in memory for carplay as it is (inmem.js describes). */
function plan(text) {
    var st = fs.statSync(CARPLAY);
    fs.writeFileSync(PLAN, text);
    fs.writeFileSync(REC, JSON.stringify({ v: 4, enabled: true, target: CARPLAY, ino: st.ino, size: st.size, mtime: st.mtime.getTime(), planSha256: sha256(text),
        edits: ['variant'], args: ['--panel', 'high'], inputs: [], copies: {}, trial: true }) + '\n');
}

/* A patchd, its client, and the first status sent after the read its start
 * makes (a client that connects waits for it). */
async function start() {
    var p = { out: '', msgs: [] }, buf = '';
    p.c = cp.spawn(process.execPath, [PATCHD], { env: ENV });
    p.c.stdout.on('data', function (d) { p.out += d; });
    p.c.stderr.on('data', function (d) { p.out += d; });
    for (var t = 0; t < 10000 && !/patchd listening/.test(p.out); t += 20) await sleep(20);
    p.s = net.connect(SOCK);
    p.s.setEncoding('utf8');
    p.s.on('error', function () {});
    p.s.on('data', function (x) {
        buf += x;
        var l = buf.split('\n');
        buf = l.pop();
        l.forEach(function (j) { try { p.msgs.push(JSON.parse(j)); } catch (e) {} });
    });
    await sleep(400);   /* past WOC_REPORT_AFTER_MS */
    p.status = async function (cmd) {
        var n = p.msgs.length;
        p.s.write(JSON.stringify(cmd || { cmd: 'status' }) + '\n');
        for (var i = 0; i < 15000; i += 20) {
            var m = p.msgs.slice(n).filter(function (x) { return x.ev === 'status' && x.state !== 'busy'; })[0];
            if (m) return m;
            await sleep(20);
        }
        throw new Error('no status: ' + p.out);
    };
    p.stop = function () { return new Promise(function (res) { p.c.on('exit', res); p.s.destroy(); p.c.kill('SIGTERM'); }); };
    return p;
}
function said(m) { return JSON.stringify([m.state, m.panel, m.mode, m.res, m.mapurl, m.reason, m.pending, m.conflict, m.removable]); }
function hook(which) { return cp.spawnSync(process.execPath, [PATCHD, which], { env: ENV, encoding: 'utf8', timeout: 60000 }); }
/* A fresh start: what it ran. */
async function startRuns() {
    forget();
    var p = await start(), m = await p.status();
    await p.stop();
    return { runs: runs(), m: m, out: p.out };
}

(async function () {
    plan('plan one\n');
    var p = await start(), first = await p.status(), report = fs.readFileSync(REPORT, 'utf8');
    ok('the first start reads carplay: one status, one overlay', runs() === 'status,overlay', runs());
    ok('its answer is kept', fs.existsSync(KEPT));
    forget();
    var again = await p.status();
    ok('the app\'s status: no run, the same state', runs() === '' && said(again) === said(first), runs() + said(again));
    await p.stop();

    fs.unlinkSync(REPORT);
    forget();
    p = await start();
    again = await p.status();
    ok('the next start: no run, the same state', runs() === '' && said(again) === said(first), runs() + ' ' + said(first) + ' ' + said(again));
    ok('its patch report is there all the same', fs.existsSync(REPORT) && fs.readFileSync(REPORT, 'utf8') === report);

    /* the coding is read anew each time */
    car.coding(9);
    again = await p.status();
    ok('another coding: told, without a run', runs() === '' && /^built in on this cluster \(kombi ic_box_high/.test(again.conflict || ''), runs() + said(again));
    car.coding(7);
    again = await p.status();
    ok('high_4_1 again: the same state as before', runs() === '' && said(again) === said(first), said(again));

    /* the Patch button checks carplay itself */
    forget();
    await p.status({ cmd: 'apply', panel: 'high', mode: 'avb' });
    ok('the Patch button runs the check', /^status/.test(runs()), runs());
    await p.stop();

    /* what it was read from */
    var r;
    async function rescans(name, change, want) {
        plan('plan one\n');
        fs.writeFileSync(MODE, 'clean');
        await startRuns();
        var before = await startRuns();
        change();
        r = await startRuns();
        ok(name, before.runs === '' && r.runs === (want || 'status,overlay'), before.runs + ' | ' + r.runs);
    }
    await rescans('another carplay, its plan made again: read again', function () { fs.writeFileSync(CARPLAY, 'another stand-in for carplay\n'); plan('plan one\n'); });
    await rescans('carplay touched (its change time alone): read again', function () { fs.chmodSync(CARPLAY, 0o755); });
    await rescans('another plan: the overlay alone', function () { plan('plan two\n'); }, 'overlay');
    await rescans('another patcher: read again', function () { fs.writeFileSync(PATCHER, FAKE + '\n'); });
    await rescans('another version of the tool: read again', function () { fs.writeFileSync(COMPONENT, '{"version":"9.8.8"}\n'); });
    await rescans('a backup beside carplay: the status alone, which reads it', function () { fs.writeFileSync(CARPLAY + '.woc-orig', 'x\n'); }, 'status');
    fs.unlinkSync(CARPLAY + '.woc-orig');
    await rescans('a kept file that is damaged: read again', function () { fs.writeFileSync(KEPT, '{"v":1,"status":{"key":'); });
    await rescans('a kept file of another shape: read again', function () { fs.writeFileSync(KEPT, '{"v":1,"status":7,"overlay":[]}'); });

    /* only a clean answer is kept */
    for (var mode of ['foreign', 'unknown', 'backup', 'cut', 'throws']) {
        try { fs.unlinkSync(KEPT); } catch (e) {}
        fs.writeFileSync(MODE, mode);
        await startRuns();
        r = await startRuns();
        ok('not kept: ' + mode, /^status/.test(r.runs), r.runs);
    }
    try { fs.unlinkSync(KEPT); } catch (e) {}
    fs.writeFileSync(MODE, 'overlay-no');
    await startRuns();
    r = await startRuns();
    ok('not kept: an overlay the plan does not fit', /^overlay/.test(r.runs) && /^in-memory plan unusable/.test(r.m.conflict || ''), r.runs + said(r.m));

    /* a check asked for while a kept answer is being used is a run of its own */
    fs.writeFileSync(MODE, 'clean');
    await startRuns();
    plan('plan three\n');
    fs.writeFileSync(HOLD, '');
    forget();
    p = await start();
    for (var t = 0; t < 5000 && runs() !== 'overlay'; t += 20) await sleep(20);
    var patched = p.status({ cmd: 'apply', panel: 'high', mode: 'avb' });
    await sleep(300);
    var held = runs();
    fs.unlinkSync(HOLD);
    await patched;
    ok('Patch pressed during a start\'s read of a kept answer: carplay is still checked after it', held === 'overlay' && /^overlay,status/.test(runs()), held + ' | ' + runs());
    await p.stop();

    /* the install hooks */
    plan('plan one\n');
    await startRuns();
    forget();
    r = hook('activate');
    ok('an install checks carplay', /^status/.test(runs()), runs() + r.stdout);
    r = hook('deactivate');
    ok('a removal drops the kept answer', r.status === 0 && !fs.existsSync(KEPT), r.stdout + r.stderr);

    process.stdout.write(passed + '/' + total + '\n');
    process.exit(passed === total ? 0 : 1);
})().catch(function (e) { process.stdout.write('FAIL ' + (e.stack || e) + '\n'); process.exit(1); });
