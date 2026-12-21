#!/bin/sh
# Bundles src/*.js + three.js into a single app.js (needs Node.js).
#   npm install        (once)
#   ./build.sh         -> STL Viewer   (app.js here, without printing)
#   ./build.sh print OUT.js -> Print Bridge variant (used by publish-print-bridge.sh)
set -e
# app version from sw.js (e.g. "v10" -> shown on the splash screen)
V=$(sed -n "s/.*const VERSION = PREFIX + '-\\(v[0-9]*\\)'.*/\\1/p" sw.js)
# mesh repair runs in a Web Worker (same file for both apps)
npx esbuild src/repair-worker.js --bundle --format=iife --minify --target=es2020 --outfile=repair-worker.js
if [ "$1" = "print" ]; then
  # @BUILD@ is replaced by publish-print-bridge.sh with the Print Bridge build id (same as in sw.js)
  npx esbuild src/main.js --bundle --format=esm --minify --target=es2020 --define:__PRINT__=true --define:__VERSION__="\"$V · @BUILD@\"" --outfile="$2"
else
  npx esbuild src/main.js --bundle --format=esm --minify --target=es2020 --define:__PRINT__=false --define:__VERSION__="\"$V\"" --outfile=app.js
fi
