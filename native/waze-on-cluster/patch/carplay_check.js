// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* What carplay_patch.js answered about this carplay, kept (this fork's,
 * ../../../FORK.md).
 *
 * Its `status` and `overlay` each read the whole CarPlay program (about
 * 200 MB of memory, seconds of CPU on the head unit) to find the patch's
 * places in it. On one car the answer is the same until BMW's program, the
 * plan or this tool changes, so it is kept in FILE and read again instead
 * of found again: at every start of patchd and for the app's status.
 *
 *   {"v":1,"status":{"key":...,"text":...},"overlay":{"key":...,"text":...}}
 *
 * key names every file the answer was read from by inode, size, change
 * times, mode and owner, with the head unit's generation and the tool's
 * version: any difference, and the check runs. Only a clean answer is kept
 * (clean): a pristine carplay the patcher knows, read to the end. Nothing
 * is patched on its word: the Patch button and the install hooks run the
 * check, and libwocpatch.so compares the bytes at each place before it
 * writes there.
 *
 * Node 8 on the unit, no dependencies. */
var fs = require('fs');

/* Each file as it is now, '-' for one that is not there. The change time
 * (ctime) moves with every write, chmod, chown and rename. */
function stats(files) {
    return files.map(function (f) {
        try { var s = fs.statSync(f); return [s.ino, s.size, s.mtime.getTime(), s.ctime.getTime(), s.mode, s.uid, s.gid].join(':'); }
        catch (e) { return '-'; }
    }).join('|');
}

/* Whether an answer may be kept. A status without a coding line is not
 * carplay_patch.js's whole one: patchd puts the present coding there. */
function clean(which, text) {
    if (!/^end:\s+complete$/m.test(text)) return false;
    if (which === 'overlay') return /^overlay:\s+ok$/m.test(text);
    return /^known:\s+yes, pristine/m.test(text) && /^backup:\s+none$/m.test(text) && /^foreign:\s+no$/m.test(text) && /^coding:\s+\S/m.test(text);
}

function read(file) {
    var o = null;
    try { o = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {}
    return o && typeof o === 'object' && o.v === 1 ? o : { v: 1 };
}

/* The kept answer for key, or null. */
function get(file, which, key) {
    var e = read(file)[which];
    return e && typeof e === 'object' && e.key === key && typeof e.text === 'string' && clean(which, e.text) ? e.text : null;
}

/* Keeps text for key, or, when it is not clean, what was kept goes. save
 * writes a file whole (patchd's saveFile). Throws what save throws. */
function put(file, which, key, text, save) {
    var o = read(file), keep = clean(which, text);
    if (!keep && !o[which]) return;
    if (keep) o[which] = { key: key, text: text }; else delete o[which];
    save(file, JSON.stringify(o) + '\n');
}

module.exports = { stats: stats, clean: clean, get: get, put: put };
