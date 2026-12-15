# STL Viewer

Offline-Betrachter für STL, 3MF, OBJ und STEP/IGES auf dem Handy (installierbare Web-App / PWA).
Dateien werden nur lokal im Browser geöffnet – nichts wird hochgeladen.

**Funktionen:** Drehen/Zoomen per Touch · Maße und Passt-aufs-Bett-Prüfung (CORE One, MK3.5, MINI, Voron 0, U1) ·
Volumen, Oberfläche, Gewicht und Filamentlänge · Mesh-Prüfung (offene Kanten) · Z-Schnitt in 0,2-mm-Schritten ·
Messen zwischen zwei Punkten (rastet an Ecken ein) · Fläche aufs Bett legen, 90°-Drehungen · Kanten, Drahtgitter, Ortho-Ansicht ·
Überhang-Anzeige mit Winkel-Slider · Dünne-Wand-Prüfung (Standard 0,72 mm) · Teileliste mit Ein-/Ausblenden bei mehrteiligen 3MF/STEP · Drahtgitter beim „Fläche aufs Bett“ ·
Zuletzt geöffnete Dateien (offline gespeichert) · Android „Teilen → STL Viewer“.

## Zwei Apps aus einem Quellcode

- **STL Viewer** (dieses Repo): für unterwegs, Drucker auf der Arbeit oder bei Freunden.
- **Print Bridge** ([print-bridge](https://github.com/Koffeekooker/print-bridge)): dieselbe App plus
  Knopf **Drucken** – slicen auf dem Handy (Mini-Slicer) oder auf dem eigenen Mac mit OrcaSlicer und
  direkt an die eigenen Drucker senden.

Der gesamte App-Quellcode liegt hier. Die Druck-Funktion steckt in `src/print.js`, `src/slice-local.js` und
`src/gcode-preview.js` und wird nur in die Print-Bridge-Variante eingebaut (`__PRINT__` beim Bauen); der
STL Viewer enthält sie nicht.

**Jede Änderung hier wird in die Print Bridge nachgezogen:** `./publish-print-bridge.sh ../print-bridge`
(prüft vorher, ob alles da ist, worauf die Print Bridge angewiesen ist, und bricht sonst ab), danach in
print-bridge `bash slicer/web/app-test.sh`. Was die Print Bridge vom Viewer braucht: [`CLAUDE.md`](CLAUDE.md).

## Aufbau
- `index.html` – Oberfläche (HTML + CSS), für beide Apps gleich
- `src/main.js` – gesamte Viewer-Logik (kommentiert)
- `src/print.js` – Drucken (nur Print Bridge)
- `src/repair.js` – Mesh-Reparatur (Löcher schließen, Flächen drehen, Körper trennen, Müll-Dreiecke entfernen)
- `src/icons.js` – Symbole im Bauhaus-Stil (SVG)
- `src/i18n.js` – Sprachen (Deutsch/Englisch, wie im Filament Tracker: der deutsche Text ist der Schlüssel)
- `vendor/occt/` – OpenCascade als WebAssembly (occt-import-js, LGPL) für STEP/IGES
- `sw.js` – Service Worker (offline + Teilen-Ziel), eigener Cache-Präfix pro App
- `manifest.webmanifest`, `icons/` – App-Installation

## Ändern & bauen
```
npm install
./build.sh                                  # STL Viewer -> app.js
./publish-print-bridge.sh ../print-bridge   # Print Bridge -> Nachbar-Repo
```
Nach Änderungen in `sw.js` die Versionsnummer (`-v4` …) hochzählen; die Print-Bridge-Version setzt das Skript selbst.
