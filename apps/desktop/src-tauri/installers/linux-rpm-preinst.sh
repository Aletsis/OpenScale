#!/bin/sh
set -e

COUNT="${1:-1}"
if [ "$COUNT" -gt 1 ]; then
  OLD_VERSION="$(rpm -q --qf '%{VERSION}' openscale-desktop 2>/dev/null || true)"
  echo "[OpenScale] Existing .rpm installation detected (previous=${OLD_VERSION:-unknown}, count=${COUNT})"
elif [ -f "/var/lib/openscale/install-manifest.json" ]; then
  echo "[OpenScale] Existing OpenScale installation manifest detected"
else
  echo "[OpenScale] Fresh clean .rpm installation starting"
fi

exit 0
