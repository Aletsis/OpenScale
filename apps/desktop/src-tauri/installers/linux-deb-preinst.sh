#!/bin/sh
set -e

ACTION="${1:-}"
OLD_VERSION="${2:-}"

if [ -n "$OLD_VERSION" ]; then
  echo "[OpenScale] Previous .deb version detected: ${OLD_VERSION} (action=${ACTION})"
elif [ -f "/var/lib/openscale/install-manifest.json" ]; then
  echo "[OpenScale] Existing OpenScale installation manifest detected (action=${ACTION})"
else
  echo "[OpenScale] Fresh clean installation starting (action=${ACTION})"
fi

exit 0
