# STL Viewer

Offline viewer for STL, 3MF, OBJ and STEP/IGES on the phone (installable web app / PWA).
Files are opened locally in the browser only – nothing is uploaded.

**Features:** rotate/zoom by touch · dimensions and fit-on-bed check (CORE One, MK3.5, MINI, Voron 0, U1) ·
volume, surface, weight and filament length · mesh check (open edges) · Z section in 0.2 mm steps ·
measuring between two points (snaps to corners) · lay a face on the bed, 90° rotations · edges, wireframe, orthographic view ·
overhang display with an angle slider · thin-wall check (default 0.72 mm) · part list with show/hide for multi-part 3MF/STEP · wireframe while picking “face on bed” ·
recently opened files (stored offline) · Android “Share → STL Viewer”.

## Two apps from one source

- **STL Viewer** (this repository): for on the road, printers at work or at friends'.
- **Print Bridge** ([print-bridge](https://github.com/Koffeekooker/print-bridge)): the same app plus a
  **Slice** button – slice on the phone (Mini-Slicer) or on the Orca server (OrcaSlicer on your own Mac) and
  send straight to your own printers.

All app source lives here. The print feature is in `src/print.js`, `src/printers.js`, `src/slice-local.js`, `src/multi.js` and
`src/gcode-preview.js` and is built only into the Print Bridge variant (`__PRINT__` at build time); the
STL Viewer does not contain it.

**Every change here is carried over to the Print Bridge:** `./publish-print-bridge.sh ../print-bridge`
(it first checks that everything the Print Bridge relies on is present and aborts otherwise), then, in
print-bridge, `bash slicer/web/app-test.sh`. What the Print Bridge needs from the viewer: [`CLAUDE.md`](CLAUDE.md).

## Layout
- `index.html` – user interface (HTML + CSS), identical for both apps
- `src/main.js` – all viewer logic (commented)
- `src/print.js`, `src/printers.js` – Orca server, printers, status, printing (Print Bridge only)
- `src/repair.js` – mesh repair (close holes, flip faces, split bodies, remove junk triangles)
- `src/icons.js` – Bauhaus-style icons (SVG)
- `src/i18n.js` – languages (German/English; the German text is the lookup key, as in the Filament Tracker)
- `vendor/occt/` – OpenCascade as WebAssembly (occt-import-js, LGPL) for STEP/IGES
- `sw.js` – service worker (offline + share target), its own cache prefix per app
- `manifest.webmanifest`, `icons/` – app installation

## Change and build
```
npm install
./build.sh                                  # STL Viewer -> app.js
./publish-print-bridge.sh ../print-bridge   # Print Bridge -> neighbouring repository
```
After changes in `sw.js`, bump the version number (`-v4` …); the script sets the Print Bridge version itself.

## License

**GNU Affero General Public License 3.0**, see [`LICENSE`](LICENSE) – the same as the
[Print Bridge](https://github.com/Koffeekooker/print-bridge), which is built from this source.
Included libraries keep their own licenses: three.js and three-mesh-bvh (MIT),
OpenCascade / occt-import-js (LGPL-2.1, texts in `vendor/occt/`).
