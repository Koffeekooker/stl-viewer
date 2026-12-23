#!/bin/sh
# Builds the Print Bridge variant (STL Viewer + printing) into the
# print-bridge repository. Both apps share this source code; print-bridge
# only adds its own icons, the Mac service (server/) and the Mini-Slicer
# (slicer/, vendor/slicer/, sw-slicer.js).
#   ./publish-print-bridge.sh ../print-bridge
#
# Everything is built into a temporary folder first and checked; only if all
# checks pass are the files copied into print-bridge. So a change to the
# viewer that would break the Print Bridge stops here instead of being
# published. After this: the app test in print-bridge (slicer/web/app-test.sh).
set -e
T="${1:-../print-bridge}"
[ -d "$T/server" ] || { echo "$T is not the print-bridge repository"; exit 1; }
B=$(mktemp -d)
trap 'rm -rf "$B"' EXIT
fail() { echo "STOP: $*"; echo "Print Bridge NOT changed."; exit 1; }

./build.sh print "$B/app.js"

# Service worker: own cache prefix, version = hash of the app files
# Version = viewer version + short hash, e.g. "v5-6e6f8ab3"
VIEWER_V=$(sed -n "s/.*const VERSION = PREFIX + '-\(v[0-9]*\)'.*/\1/p" sw.js)
HASH=$(cat "$B/app.js" index.html | sha1sum | cut -c1-8)
# Splash screen of the Print Bridge: "Version v14 · <HASH>", so an update is visible on the phone
grep -q "@BUILD@" "$B/app.js" || fail "app.js: placeholder @BUILD@ for the version is missing (build.sh)"
sed -i.bak "s/@BUILD@/$HASH/g" "$B/app.js" && rm -f "$B/app.js.bak"
sed -e "s/const PREFIX = 'stlviewer';/const PREFIX = 'printbridge';/" \
    -e "s/const VERSION = PREFIX + '-v[0-9]*';.*/const VERSION = PREFIX + '-$VIEWER_V-$HASH';   \/\/ set by publish-print-bridge.sh/" \
    sw.js > "$B/sw.js"
# Mini-Slicer ("Hier slicen"): its service worker part runs first (cross-origin
# isolation, slicer cache); made by print-bridge/slicer/web/install-app.sh
if [ -f "$T/sw-slicer.js" ]; then
  SW=$(cat "$B/sw.js")
  { echo "importScripts('./sw-slicer.js');   // Mini-Slicer, added by publish-print-bridge.sh"; echo "$SW"; } > "$B/sw.js"
fi

# Manifest: same features, other name (icons stay those of print-bridge)
sed -e 's/"name": "STL Viewer"/"name": "Print Bridge"/' \
    -e 's/"short_name": "STL Viewer"/"short_name": "Print Bridge"/' \
    -e 's/"description": "[^"]*"/"description": "STL-Viewer mit Drucken: am Handy oder am Orca-Server slicen und an die eigenen Drucker senden."/' \
    manifest.webmanifest > "$B/manifest.webmanifest"

# ---------- checks: what the Print Bridge relies on ----------
grep -q "const PREFIX = 'printbridge';" "$B/sw.js" || fail "sw.js: PREFIX line changed, the cache prefix was not set"
grep -q "const VERSION = PREFIX + '-$VIEWER_V-$HASH'" "$B/sw.js" || fail "sw.js: VERSION line changed, the version was not set"
grep -q '"name": "Print Bridge"' "$B/manifest.webmanifest" || fail "manifest: name was not replaced"
grep -q "bPrint" "$B/app.js" || fail "app.js: the print button is missing (__PRINT__ build?)"
if [ -d "$T/vendor/slicer" ]; then
  # sw-slicer.js uses the VERSION cache of sw.js and keeps its own cache 'printbridge.slicer-…',
  # which sw.js must not delete: it only deletes caches named PREFIX + '-…'
  grep -q "k.startsWith(PREFIX + '-')" "$B/sw.js" || fail "sw.js deletes caches differently now - check that 'printbridge.slicer-*' survives (sw-slicer.js)"
  grep -q "^importScripts('./sw-slicer.js')" "$B/sw.js" || fail "sw.js: sw-slicer.js is not loaded"
  for m in printLocal lsSlice vendor/slicer/ gcPrev; do
    grep -q "$m" "$B/app.js" || fail "app.js: the slicer part is missing ($m) - is src/slice-local.js still imported by src/print.js?"
  done
fi

# storage: the Print Bridge must not write under the names of the STL Viewer (src/storage.js)
grep -q "function dropOwn" "$B/sw.js" || fail "sw.js: dropOwn() is missing (sw-slicer.js needs it)"
grep -qE "stlviewer\.(settings|lang)" "$B/app.js" src/main.js src/i18n.js && fail "a storage name of the STL Viewer is written by hand - use storeKey() from src/storage.js"

# ---------- all good: copy into print-bridge ----------
cp "$B/app.js" "$B/sw.js" "$B/manifest.webmanifest" "$T/"
cp index.html repair-worker.js "$T/"
mkdir -p "$T/vendor" && cp -r vendor/occt "$T/vendor/"
echo "Print Bridge built into $T (version $VIEWER_V-$HASH)"
[ -d "$T/vendor/slicer" ] && echo "Next: app test on the Mac - bash $T/slicer/web/app-test.sh"
exit 0
