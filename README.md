# STL Viewer

Offline-Betrachter für STL, 3MF, OBJ und STEP/IGES auf dem Handy (installierbare Web-App / PWA).
Dateien werden nur lokal im Browser geöffnet – nichts wird hochgeladen.

**Funktionen:** Drehen/Zoomen per Touch · Maße und Passt-aufs-Bett-Prüfung (CORE One, MK3.5, MINI, Voron 0, U1) ·
Volumen, Oberfläche, Gewicht und Filamentlänge · Mesh-Prüfung (offene Kanten) · Z-Schnitt in 0,2-mm-Schritten ·
Messen zwischen zwei Punkten (rastet an Ecken ein) · Fläche aufs Bett legen, 90°-Drehungen · Kanten, Drahtgitter, Ortho-Ansicht ·
Überhang-Anzeige mit Winkel-Slider · Dünne-Wand-Prüfung (Standard 0,72 mm) · Teileliste mit Ein-/Ausblenden bei mehrteiligen 3MF/STEP · Drahtgitter beim „Fläche aufs Bett“ ·
Drucken: Slicen auf dem Mac mit OrcaSlicer und direkt an die Drucker senden (siehe `server/LIESMICH.md`) ·
Zuletzt geöffnete Dateien (offline gespeichert) · Android „Teilen → STL Viewer“.

## Aufbau
- `index.html` – Oberfläche (HTML + CSS)
- `src/main.js` – gesamte Logik (kommentiert), wird mit three.js zu `app.js` gebündelt
- `vendor/occt/` – OpenCascade als WebAssembly (occt-import-js, LGPL) für STEP/IGES
- `server/` – Slicer-Dienst für den Mac (Python, OrcaSlicer-Kommandozeile, PrusaLink/Moonraker)
- `sw.js` – Service Worker (offline + Teilen-Ziel)
- `manifest.webmanifest`, `icons/` – App-Installation

## Ändern & bauen
```
npm install
./build.sh          # erzeugt app.js
```
Nach Änderungen in `sw.js` die Konstante `VERSION` hochzählen, damit das Handy die neue Version lädt.
