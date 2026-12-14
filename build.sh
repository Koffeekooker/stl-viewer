#!/bin/sh
# Bundles src/*.js + three.js into a single app.js (needs Node.js).
#   npm install        (once)
#   ./build.sh         -> STL Viewer   (app.js here, without printing)
#   ./build.sh print OUT.js -> Print Bridge variant (used by publish-print-bridge.sh)
set -e
if [ "$1" = "print" ]; then
  npx esbuild src/main.js --bundle --format=esm --minify --target=es2020 --define:__PRINT__=true --outfile="$2"
else
  npx esbuild src/main.js --bundle --format=esm --minify --target=es2020 --define:__PRINT__=false --outfile=app.js
fi
