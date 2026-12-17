# Hinweise für Claude: STL Viewer und Print Bridge

Aus diesem Quellcode werden **zwei Apps** gebaut: der STL Viewer (dieses Repo) und die
**Print Bridge** (Repo `Koffeekooker/print-bridge`, STL Viewer + Drucken + Mini-Slicer).
Ingo will keine getrennten Codebasen. Deshalb gilt bei **jeder** Änderung am STL Viewer:

1. Die Änderung Print-Bridge-kompatibel machen und in die Print Bridge nachziehen:
   `./publish-print-bridge.sh ../print-bridge` (auf dem Mac unter `~/Projekte`).
   Das Skript baut erst in einen Zwischenordner und bricht mit `STOP:` ab, wenn etwas fehlt,
   worauf die Print Bridge angewiesen ist; die Print Bridge bleibt dann unverändert.
2. Danach den App-Test der Print Bridge auf dem Mac laufen lassen (Runner, Chrome ohne Fenster):
   `bash ~/Projekte/print-bridge/slicer/web/app-test.sh` – alle Zeilen müssen `OK` sein.
3. Erst dann beide Repos committen und pushen; der STL Viewer allein ist nie fertig.

## Worauf die Print Bridge angewiesen ist

- `src/print.js` ruft `initLocalSlicer` aus `src/slice-local.js` auf; beide Dateien und
  `src/gcode-preview.js` kommen nur in den Print-Bridge-Build (`__PRINT__`).
- Was `initPrint(ctx)` von `src/main.js` bekommt (Liste oben in `src/print.js`): `$`, `$$`, `toast`,
  `fmt`, `escapeHtml`, `t`, `ask` (Dialog mit Knöpfen), `busy` (`show`/`set`/`hide`), `content()`, `exportSTL()` (binäres STL,
  sichtbare Teile, aktuelle Lage), `currentFile()`, `overAngle()`, `setPrinterBed()`, `closeSheets()`.
  Wer daran etwas ändert, passt `print.js` und `slice-local.js` mit an.
- Oberfläche: CSS-Variablen (`--bg`, `--panel`, `--line`, `--accent` …) und die Klassen `.chip`,
  `.row`, `.lbl`, `.hint`, `.tabs`, `table.kv`, `select.wide`, `.big2`; `#busy .card` (Abbrechen-Knopf),
  `#toast`, `#fileInput`, `#bPrint`.
- `sw.js`: die Zeilen `const PREFIX = …` und `const VERSION = PREFIX + '-vNN'` werden beim
  Veröffentlichen ersetzt; alte Caches dürfen nur über `k.startsWith(PREFIX + '-')` gelöscht werden,
  sonst verschwindet der Offline-Speicher des Slicers (`printbridge.slicer-…`). Die Print Bridge lädt
  vor `sw.js` ihr `sw-slicer.js`, das die globale Konstante `VERSION` benutzt.
- Startbildschirm der Print Bridge: `build.sh print` setzt `__VERSION__` auf `vNN · @BUILD@`;
  `publish-print-bridge.sh` ersetzt `@BUILD@` durch dieselbe Kennung wie in `sw.js` (z. B. `v14 · b0b3b2f4`).
- `src/i18n.js`: `addTranslations()` muss bleiben (Texte des Slicers).
- Der STL Viewer selbst enthält nichts vom Slicer: nach `./build.sh` darf `app.js` weder
  `vendor/slicer` noch `lsSlice` enthalten.

Kommentare im Code englisch, Dokumente und App-Texte deutsch (englische Übersetzung in `src/i18n.js`).
