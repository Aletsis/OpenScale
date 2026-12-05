#!/bin/sh
set -e

BIN_PATH="/usr/bin/openscale-desktop"
SYS_STATE_DIR="/var/lib/openscale"

if [ -x "$BIN_PATH" ]; then
  mkdir -p "$SYS_STATE_DIR"
  RESULT="$("$BIN_PATH" --record-install --source installer_deb --data-dir "$SYS_STATE_DIR" 2>/dev/null || true)"
  if [ -n "$RESULT" ]; then
    KIND="$(printf '%s\n' "$RESULT" | sed -n 's/.*"kind"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
    PREV="$(printf '%s\n' "$RESULT" | sed -n 's/.*"installed_version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
    CAND="$(printf '%s\n' "$RESULT" | sed -n 's/.*"candidate_version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
    echo "[OpenScale] Recorded .deb installation: kind=${KIND:-unknown} previous=${PREV:-none} installed=${CAND:-unknown}"
  fi
fi

exit 0
