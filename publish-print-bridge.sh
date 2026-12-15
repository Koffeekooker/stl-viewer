#!/bin/sh
# Builds the Print Bridge variant (STL Viewer + printing) into the
# print-bridge repository. Both apps share this source code; print-bridge
# only adds its own icons and the Mac service (server/).
#   ./publish-print-bridge.sh ../print-bridge
set -e
T="${1:-../print-bridge}"
[ -d "$T/server" ] || { echo "$T is not the print-bridge repository"; exit 1; }

./build.sh print "$T/app.js"
cp index.html repair-worker.js "$T/"
mkdir -p "$T/vendor" && cp -r vendor/occt "$T/vendor/"

# Service worker: own cache prefix, version = hash of the app files
# Version = viewer version + short hash, e.g. "v5-6e6f8ab3"
VIEWER_V=$(sed -n "s/.*const VERSION = PREFIX + '-\(v[0-9]*\)'.*/\1/p" sw.js)
HASH=$(cat "$T/app.js" index.html | sha1sum | cut -c1-8)
sed -e "s/const PREFIX = 'stlviewer';/const PREFIX = 'printbridge';/" \
    -e "s/const VERSION = PREFIX + '-v[0-9]*';.*/const VERSION = PREFIX + '-$VIEWER_V-$HASH';   \/\/ set by publish-print-bridge.sh/" \
    sw.js > "$T/sw.js"
# Mini-Slicer ("Hier rechnen"): its service worker part runs first (cross-origin
# isolation, slicer cache); made by print-bridge/slicer/web/install-app.sh
if [ -f "$T/sw-slicer.js" ]; then
  SW=$(cat "$T/sw.js")
  { echo "importScripts('./sw-slicer.js');   // Mini-Slicer, added by publish-print-bridge.sh"; echo "$SW"; } > "$T/sw.js"
fi

# Manifest: same features, other name (icons stay those of print-bridge)
sed -e 's/"name": "STL Viewer"/"name": "Print Bridge"/' \
    -e 's/"short_name": "STL Viewer"/"short_name": "Print Bridge"/' \
    -e 's/"description": "[^"]*"/"description": "STL-Viewer mit Drucken: auf dem Mac mit OrcaSlicer slicen und an die eigenen Drucker senden."/' \
    manifest.webmanifest > "$T/manifest.webmanifest"
echo "Print Bridge built into $T (version $VIEWER_V-$HASH)"
