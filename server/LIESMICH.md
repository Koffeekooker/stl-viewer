# STL-Slicer – selbstgebautes „EasyPrint“ auf dem Mac

Das Handy (STL Viewer → **Drucken**) schickt das Modell an den Mac. Dort slict
OrcaSlicer über die Kommandozeile, und auf Knopfdruck geht der G-Code direkt an
den Drucker (PrusaLink bzw. Moonraker). Alles bleibt im Heimnetz, auf der
FRITZ!Box wird **kein Port** freigegeben. Von unterwegs vorher WireGuard einschalten.

## Einrichtung auf dem Mac (einmalig)

```bash
cd ~
git clone https://github.com/Koffeekooker/stl-viewer.git
cd stl-viewer/server
./install.sh
```

Danach `config.toml` öffnen und die Adressen und PrusaLink-Schlüssel der Drucker
eintragen. Dann den Dienst neu starten und alles testen:

```bash
launchctl kickstart -k gui/$(id -u)/local.stl-slicer
.venv/bin/python slicer_server.py --test
```

Der Test slict einen 20-mm-Würfel auf jedem Drucker (hochgeladen wird dabei nichts).

## Zertifikat aufs Handy (einmalig)

`install.sh` legt **STL-Slicer-Zertifikat.crt** auf den Schreibtisch.

1. Datei aufs Handy bringen (z. B. per Mail an dich selbst oder Google Drive).
2. Samsung: Einstellungen → Sicherheit und Datenschutz → Weitere Sicherheitseinstellungen →
   Vom Gerätespeicher installieren → **CA-Zertifikat** → Datei wählen.
3. Chrome einmal ganz schließen und neu öffnen.

Das Zertifikat gilt nur für deinen Mac. Wer es nicht hat, sieht eine Warnung –
mehr nicht.

## Im STL Viewer

Modell öffnen → **🖨️ Drucken** → Adresse `https://<IP des Macs>:8443` und den
Schlüssel eingeben (zeigt `install.sh` am Ende an). Chrome fragt beim ersten Mal,
ob die Seite auf Geräte im lokalen Netzwerk zugreifen darf → **Zulassen**.

## Nützliches

| Aufgabe | Befehl |
|---|---|
| Protokoll | `tail -50 /tmp/stl-slicer.log` |
| Neu starten | `launchctl kickstart -k gui/$(id -u)/local.stl-slicer` |
| Aktualisieren | `cd ~/stl-viewer && git pull && cd server && ./install.sh` |
| Stoppen | `launchctl bootout gui/$(id -u)/local.stl-slicer` |
| Letzter Orca-Aufruf | `~/Library/Caches/stl-slicer/<job>/command.txt` und `orca.log` |

Neue Profile in Orca gespeichert? Den Dienst neu starten, dann sind sie da.
Slice-Ergebnisse werden nach 24 Stunden automatisch gelöscht.
