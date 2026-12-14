# STL Viewer

Offline-Betrachter für STL, 3MF und OBJ auf dem Handy (installierbare Web-App / PWA).
Dateien werden nur lokal im Browser geöffnet – nichts wird hochgeladen.

**Funktionen:** Drehen/Zoomen per Touch · Maße und Passt-aufs-Bett-Prüfung (CORE One, MK3.5, MINI, Voron 0, U1) ·
Volumen, Oberfläche, Gewicht und Filamentlänge · Mesh-Prüfung (offene Kanten) · Z-Schnitt in 0,2-mm-Schritten ·
Messen zwischen zwei Punkten (rastet an Ecken ein) · Fläche aufs Bett legen, 90°-Drehungen · Kanten, Drahtgitter, Ortho-Ansicht ·
Zuletzt geöffnete Dateien (offline gespeichert) · Android „Teilen → STL Viewer“.

## Aufbau
- `index.html` – Oberfläche (HTML + CSS)
- `src/main.js` – gesamte Logik (kommentiert), wird mit three.js zu `app.js` gebündelt
- `sw.js` – Service Worker (offline + Teilen-Ziel)
- `manifest.webmanifest`, `icons/` – App-Installation

## Ändern & bauen
```
npm install
./build.sh          # erzeugt app.js
```
Nach Änderungen in `sw.js` die Konstante `VERSION` hochzählen, damit das Handy die neue Version lädt.
