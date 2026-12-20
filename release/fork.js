#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * This fork's packages and the catalog the mgu Store reads, from HEAD:
 *
 *   node release/fork.js --bin <dir> --renderer <cluster-render@x.y.z.tgz> --repo <owner>/<name> --out <dir>
 *
 * --bin holds waze-on-cluster's programs (component.json, build/target/...):
 * waze-on-cluster, woc-aa-relays and libwocpatch.so as `make target` builds
 * them, and the two Rust daemons, woc-recovery and woc-journal. Those are the
 * original's, from its waze-on-cluster package: daemon/ is unchanged here.
 * --renderer is the original's cluster-render package, republished as it is;
 * its version must be native/cluster-render/component.json's.
 *
 * Writes <id>@<version>.tgz for each, the app's icon and catalog.json, whose
 * downloads are the files of the repository's release "catalog". The same
 * inputs give the same bytes.
 */
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const { components, catalogEntry, exportHead } = require('./release.js');
const catalog = require('./catalog.js');

const TOOL = 'waze-on-cluster', RENDERER = 'cluster-render', APP = 'robertn_waze_cluster';
const BUILT = 'build/target/';

function args(argv) {
    const o = {};
    for (let i = 0; i < argv.length; i += 2) {
        const k = /^--(bin|renderer|repo|out)$/.exec(argv[i]);
        if (!k || !argv[i + 1]) {
            throw new Error('usage: fork.js --bin <dir> --renderer <tgz> --repo <owner>/<name> --out <dir>');
        }
        o[k[1]] = k[1] === 'repo' ? argv[i + 1] : path.resolve(argv[i + 1]);
    }
    if (!o.bin || !o.renderer || !o.out || !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(o.repo || '')) {
        throw new Error('--bin, --renderer, --repo <owner>/<name> and --out are required');
    }
    return o;
}

function run(cmd, list, opts) {
    const r = cp.spawnSync(cmd, list, Object.assign({ encoding: 'utf8', maxBuffer: 64 << 20 }, opts));
    if (r.status !== 0) {
        throw new Error(`${cmd} ${list.join(' ')} failed: ${String(r.stderr || r.error).trim().slice(-2000)}`);
    }
    return r.stdout;
}

/* waze-on-cluster: the programs put where component.json takes them from,
 * packed without running its build. */
function packTool(c, dir, o, env) {
    const file = path.join(dir, c.dir, 'component.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.mkdirSync(path.join(dir, c.dir, BUILT), { recursive: true });
    manifest.files.filter((f) => (f.from || '').startsWith(BUILT)).forEach((f) => {
        fs.copyFileSync(path.join(o.bin, path.basename(f.from)), path.join(dir, c.dir, f.from));
    });
    delete manifest.build;
    fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
    run(process.execPath, [path.join('release', 'tool_artifact.js'), c.dir, '--out', o.out], { cwd: dir, env });
    return path.join(o.out, `${c.id}@${c.version}.tgz`);
}

/* The app's source package, its tree named <id>@<version> as the original's. */
function packApp(c, dir, o, env) {
    const at = path.join(dir, c.dir), staged = `${c.id}@${c.version}`;
    fs.renameSync(path.join(at, c.tree), path.join(at, staged));
    const file = path.join(at, 'mgu-app.json');
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    m.tree = staged;
    fs.writeFileSync(file, JSON.stringify(m, null, 2) + '\n');
    run(process.execPath, ['tools/build.js'], { cwd: at, env });
    const to = path.join(o.out, `${c.id}@${c.version}.tgz`);
    fs.copyFileSync(path.join(at, `${c.id}@${c.version}.src.tgz`), to);
    return to;
}

function copyRenderer(c, o) {
    const own = JSON.parse(run('tar', ['-xzOf', o.renderer, 'component.json']));
    if (own.id !== c.id || own.version !== c.version) {
        throw new Error(`${o.renderer} is ${own.id}@${own.version}, this tree has ${c.id}@${c.version}`);
    }
    const to = path.join(o.out, `${c.id}@${c.version}.tgz`);
    fs.copyFileSync(o.renderer, to);
    return to;
}

function main() {
    const o = args(process.argv.slice(2));
    const dir = exportHead();
    try {
        fs.mkdirSync(o.out, { recursive: true });
        const epoch = run('git', ['log', '-1', '--format=%ct'], { cwd: path.join(__dirname, '..') }).trim();
        const env = Object.assign({}, process.env, { SOURCE_DATE_EPOCH: epoch, MGU_SDK_DONOR: '' });
        const pack = { [TOOL]: packTool, [APP]: packApp, [RENDERER]: copyRenderer };
        const entries = components(dir).map((c) => {
            const icon = c.icon && fs.readFileSync(c.icon.file);
            const file = c.id === RENDERER ? copyRenderer(c, o) : pack[c.id](c, dir, o, env);
            const e = catalogEntry(c, file);
            if (c.id === APP) {
                e.title += ' G20';   /* to tell it from the original's in the Store */
            }
            if (icon) {
                fs.writeFileSync(path.join(o.out, e.icon), icon);
            }
            e.artifact.url = `https://github.com/${o.repo}/releases/download/catalog/${e.artifact.name}`;
            return e;
        });
        const text = JSON.stringify({ schema: 2, commit: run('git', ['rev-parse', 'HEAD'], { cwd: path.join(__dirname, '..') }).trim(),
            components: entries.sort((a, b) => (a.id < b.id ? -1 : 1)) }, null, 2) + '\n';
        catalog.parse(text);
        fs.writeFileSync(path.join(o.out, 'catalog.json'), text);
        entries.forEach((e) => console.log(`${e.artifact.name}  ${e.artifact.size}  ${e.artifact.sha256}`));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

try {
    main();
} catch (e) {
    console.error(`fork: ${e.message}`);
    process.exitCode = 1;
}
