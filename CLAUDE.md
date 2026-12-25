# Notes for Claude: STL Viewer and Print Bridge

**Two apps** are built from this source: the STL Viewer (this repository) and the
**Print Bridge** (repository `Koffeekooker/print-bridge`, STL Viewer + printing + Mini-Slicer).
The owner does not want separate code bases. Therefore, for **every** change to the STL Viewer:

1. Make the change Print-Bridge-compatible and carry it over to the Print Bridge:
   `./publish-print-bridge.sh ../print-bridge` (on the Mac, under `~/Projekte`).
   The script builds into a temporary folder first and aborts with `STOP:` if anything the
   Print Bridge relies on is missing; the Print Bridge then stays unchanged.
2. Then run the Print Bridge app test on the Mac (runner, headless Chrome):
   `bash ~/Projekte/print-bridge/slicer/web/app-test.sh` – every line must say `OK`.
3. Only then commit and push both repositories; the STL Viewer alone is never finished.

## What the Print Bridge relies on

- `src/print.js` calls `initLocalSlicer` (`src/slice-local.js`) and `initPrinters` (`src/printers.js`: printers,
  status, print question); these files, `src/multi.js` (colours of a 3MF), `src/prepare-3mf.js` (its twin in Python: `server/multicolor.py`) and `src/gcode-preview.js` go only into the Print Bridge build (`__PRINT__`).
- What `initPrint(ctx)` receives from `src/main.js` (list at the top of `src/print.js`): `$`, `$$`, `toast`,
  `fmt`, `escapeHtml`, `t`, `ask` (dialog with buttons; each button carries `data-id`), `busy` (`show`/`set`/`hide`), `content()`,
  `visibleParts()`, `partCount()`, `setPartColors()`, `updateView()`, `bedCopy()`, `clearColor()`, `exportSTL()` (binary STL, visible parts, current orientation), `currentFile()` (for a 3MF with `blob` and `multi`), `overAngle()`, `setPrinterBed()`, `closeSheets()`, `openSheet(sel)`, `updateActive()`,
  `restart()`, `restarted()` (very first start).
  Whoever changes any of these also adapts `print.js` and `slice-local.js`.
- User interface: CSS variables (`--bg`, `--panel`, `--line`, `--accent` …) and the classes `.chip`,
  `.row`, `.lbl`, `.hint`, `.tabs`, `table.kv`, `select.wide`, `.big2`; `#busy .card` (cancel button),
  `#toast`, `#fileInput`, `#bPrint`, `#btnSettings`. The settings part (printers, Orca server) is inserted before `#appVersion`;
  the printer chip goes into `#activeBar` (`updateActive()` calls `printApi.decorateActive(row)`).
- `sw.js`: the lines `const PREFIX = …` and `const VERSION = PREFIX + '-vNN'` are replaced when
  publishing; old caches may only be deleted via `k.startsWith(PREFIX + '-')`,
  otherwise the slicer's offline storage (`printbridge.slicer-…`) disappears. The Print Bridge loads its
  `sw-slicer.js` before `sw.js`; it uses the global constant `VERSION`.
- Storage: all apps on koffeekooker.github.io share one browser storage. Every name comes from
  `src/storage.js` (`storeKey()`, `DB_NAME`): `stlviewer…` here, `printbridge…` in the Print Bridge.
- Start screen of the Print Bridge: `build.sh print` sets `__VERSION__` to `vNN · @BUILD@`;
  `publish-print-bridge.sh` replaces `@BUILD@` with the same identifier as in `sw.js` (e.g. `v14 · b0b3b2f4`).
- `src/i18n.js`: `addTranslations()` must stay (texts of the slicer).
- The STL Viewer itself contains nothing of the slicer: after `./build.sh`, `app.js` must contain neither
  `vendor/slicer` nor `lsSlice`.
- Tests: the app test opens the hook `window.__stlviewer` through `localStorage['stlviewer.test'] = '1'`;
  it is not exposed otherwise. Dialog buttons are found by `data-id`, not by their label (the label depends on the language).

Rules: comments, repository documents and source text in English; the UI is German by default
with an English translation (`src/i18n.js`). No personal data (real names, e-mail addresses, passwords,
keys, tokens, real IP addresses) in the repositories – they are public.
