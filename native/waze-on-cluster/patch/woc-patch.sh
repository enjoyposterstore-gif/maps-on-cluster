#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Robert Nisipeanu
# woc-patch.sh — read the carplay patch's state on the unit, and undo it by
# hand without the app. The patch is applied in the service's memory
# (PATCH.md "In memory"): `off` turns it off; `revert` puts back the file an
# earlier release patched, with / remounted read-write for the write, then
# read-only again on any exit. Run it deliberately, with the car parked and
# on stable power.
#
#   woc-patch.sh status
#   woc-patch.sh probe [<file>]                 # where the edit sites are, read-only
#   woc-patch.sh off                            # turn carplay's patch in memory off (its next start runs stock)
#   woc-patch.sh revert
#   woc-patch.sh verify
#
# revert restores from our verified backup; on carplay 22.28.3 it also works
# without it, from the file's own shipped content.
#
# After a revert, carplay must start again to load the original. This
# script does NOT stop or start carplay (recmgr and MainApp timing are the
# unit's to manage); it prints how. The running carplay keeps the old binary
# until then, so nothing changes mid-session.
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
PATCHER="$HERE/carplay_patch.js"
TARGET=${WOC_CARPLAY:-/usr/bin/carplay}
NODE=$(command -v node || echo /usr/bin/node)
MOUNT=$(command -v mount || echo /bin/mount)

[ -f "$PATCHER" ] || { echo "error: $PATCHER not found" >&2; exit 2; }

# How a written binary takes effect: carplay must start again. A systemd stop or
# restart of carplay.service power-cycles the head unit, and so does any carplay
# death unless recmgr loaded "carplay" in both [Whitelist] and
# [WhitelistExitSuccess] of /etc/recmgr-restartlist.conf at this boot.
activation() {
    echo "It takes effect at the next head-unit start. Only if recmgr loaded carplay"
    echo "in both restart lists at this boot, it can start now (car parked):"
    echo '    pid=$(systemctl show carplay.service -p MainPID --value)'
    echo '    [ "$pid" -gt 0 ] && kill -9 "$pid" && systemctl start carplay.service'
    echo "Never systemctl stop/restart carplay.service."
}

cmd=${1:-}; [ $# -gt 0 ] && shift || true

case "$cmd" in
  status)  exec "$NODE" "$PATCHER" status --target "$TARGET" ;;
  verify)  exec "$NODE" "$PATCHER" verify --target "$TARGET" ;;
  probe)   exec "$NODE" "$PATCHER" probe "${1:-$TARGET}" ;;
  off)
    # The patch in memory off, as CarPlay's Remove patch button turns it off:
    # this boot's next start and every later one run carplay as it ships.
    # Only /var/opt and /run are written.
    "$NODE" -e 'var m = require(process.argv[1]); m.disarm("carplay"); if (m.readRecord("carplay")) m.disable("carplay", { by: "user" }); console.log("carplay patch in memory off");' "$HERE/inmem.js"
    echo "carplay runs as it ships from its next start (a head-unit restart)."
    ;;
  revert)
    # Pass through extra flags (e.g. --force to restore over another carplay
    # build; the patcher refuses that without it).
    trap 'sync; "$MOUNT" -o remount,ro / 2>/dev/null || true' EXIT INT TERM HUP
    "$MOUNT" -o remount,rw /
    "$NODE" "$PATCHER" revert --target "$TARGET" --yes "$@"
    echo
    echo "Reverted. $(activation)"
    ;;
  *)
    echo "usage: woc-patch.sh status|probe [<file>]|off|revert|verify" >&2
    exit 2 ;;
esac
