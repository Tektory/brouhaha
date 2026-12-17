#!/usr/bin/env bash
# Copies LiveKit into the extension, then creates dist/brouhaha.xpi
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d node_modules/livekit-client ] || npm ci --ignore-scripts
cp node_modules/livekit-client/dist/livekit-client.esm.mjs extension/lib/livekit-client.js
cp node_modules/livekit-client/LICENSE extension/lib/livekit-client.LICENSE
mkdir -p dist
rm -f dist/brouhaha.xpi
(cd extension && zip -qr -X ../dist/brouhaha.xpi .)
echo "dist/brouhaha.xpi"
