// =====================================================================
//  The sheet "Slicen": all settings, then "Hier slicen" (on the phone with
//  the Mini-Slicer – the OrcaSlicer 2.5.3 core as WebAssembly, repository
//  print-bridge, folder slicer/) or "Am Server slicen" (OrcaSlicer on the Mac,
//  POST /api/slice with the same Orca settings). One result card for both.
//  Only built into the Print Bridge (imported by print.js).
//
//  The slicer files live in vendor/slicer/ of the Print Bridge (about
//  14 MB). They are loaded on the first slice and kept offline by the
//  service worker (sw-slicer.js), which also sends the headers for
//  cross-origin isolation that the slicer's threads need.
//
//  The phone settings of the Lastenheft (printer, process profile, filament,
//  bed temperature, walls, infill + pattern, top/bottom shell layers, brim,
//  supports); everything else, layer heights included, comes unchanged from
//  Orca's system profiles. Printers that only the Mac knows (config.toml,
//  e.g. a MINI with own profiles) are offered too, but only "Am Server slicen" works for them.
//  Printers with several heads (Snapmaker U1, CORE One INDX): instead of a filament there is one row per
//  colour of the 3MF, tap a head to put the colour on it. The U1 reports what is loaded, for the INDX it is
//  entered once (sheet "Köpfe"). The original 3MF goes to the server, or through prepare-3mf.js to the
//  slicer on the phone. The slicer brings these printers along (S.multiPrinters), so they work without a server.
//  Sending goes through the Print Bridge service on the Mac
//  (POST /api/gcode, then /api/jobs/{job}/send), because a page on
//  HTTPS may not talk to PrusaLink (plain HTTP) directly.
// =====================================================================
import { BufferAttribute, BufferGeometry, DoubleSide, DirectionalLight, HemisphereLight, MathUtils, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { addTranslations } from './i18n.js';
import { storeKey } from './storage.js';
import { colourName } from './multi.js';
import { copies3mf, distinctColours, prepare3mf } from './prepare-3mf.js';
import { memoryWarning, triangleCount } from './mem-warning.js';
import { initGcodePreview, parseGcode } from './gcode-preview.js';
import { INFILL_ICONS } from './slicer-icons.js';

const base = () => new URL('vendor/slicer/', document.baseURI).href;
const KEY = storeKey('minislicer');

// Value lists for the selects (Lastenheft); printers, profiles, patterns and brim values
// come from slicer-settings.js of the slicer
const WALLS = [1, 2, 3, 4, 5, 6];
const INFILL = [0, 5, 10, 15, 20, 25, 30, 35, 40, 50, 60, 70, 80, 90, 100];
const PATTERN_TEXT = { crosshatch: 'Cross Hatch', gyroid: 'Gyroid', adaptivecubic: 'Adaptive Cubic' };

// Orca's progress texts (some with a layer number) -> short German texts, by prefix
const STAGES = [
  ['Slicing mesh', 'Schneide Modell'], ['Generating walls', 'Erzeuge Wände'],
  ['Generating infill regions', 'Infill-Bereiche'], ['Generating infill toolpath', 'Erzeuge Infill'],
  ['Detect overhangs', 'Prüfe Überhänge'], ['Checking support', 'Prüfe Stützen'],
  ['Generating support', 'Erzeuge Stützen'], ['Support:', 'Erzeuge Stützen'],
  ['Generating skirt', 'Erzeuge Brim'], ['Optimizing toolpath', 'Optimiere Wege'],
  ['Z contouring', 'Z-Konturen'], ['Generating G-code', 'Schreibe G-Code'],
];
const stage = text => STAGES.find(([en]) => text.startsWith(en))?.[1] || text;

// Texts for the very first start (see "very first start" below)
const FIRST = {
  loading: 'Der Slicer wird einmalig geladen (etwa 25 MB). Bitte kurz warten, danach muss die App einmal neu starten.',
  ready: 'Der Slicer ist geladen. Die App muss einmal neu starten, dann geht „Hier slicen“, auch ohne Internet. Dein Modell wird wieder geöffnet.',
  failed: 'Der Slicer kann in diesem Browser nicht starten. Bitte die App in Chrome 133 oder neuer öffnen, nicht in einem privaten Tab.',
};

// English texts (a function, so that the STL Viewer build drops them)
const en = () => ({
  'Sehr großes Modell': 'Very large model', 'Trotzdem slicen': 'Slice anyway',
  'Das Modell hat {n} Mio. Dreiecke. Das Slicen braucht dafür mindestens etwa {gb} GB Speicher, dieses Gerät meldet {dev} GB. Es kann scheitern. Sicherer ist, das Modell vorher zu vereinfachen oder am Server zu slicen.':
    'The model has {n} million triangles. Slicing needs at least about {gb} GB of memory for it; this device reports {dev} GB. It may fail. Safer: simplify the model first or slice on the server.',
  'Hier slicen': 'Slice here', 'Am Server slicen': 'Slice on the server', 'Slicen': 'Slice',
  '{p} · nur Server': '{p} · server only',
  'Dieser Drucker wird nur am Orca-Server gesliced.': 'This printer is sliced on the Orca server only.',
  'Am Server slicen: dieser Drucker fehlt in der Server-Konfiguration (config.toml).':
    'Slice on the server: this printer is missing in the server configuration (config.toml).',
  'Slicen am Orca-Server … {s} s': 'Slicing on the Orca server … {s} s', 'Lade G-Code vom Server …': 'Loading the G-code from the server …',
  'Handy': 'phone', 'Orca-Server': 'Orca server',
  'Vom Orca-Server ohne Vorschaubilder fürs Druckerdisplay.': 'From the Orca server without thumbnails for the printer display.',
  'Feste Anzahl – die Mindestdicke aus dem Profil ({t} / {b} mm) gilt dann nicht.':
    'Fixed count – the minimum thickness of the profile ({t} / {b} mm) no longer applies.',
  'Drucker': 'Printer', 'Profil': 'Profile', 'Filament': 'Filament',
  'Bett': 'Bed', '1. Schicht': '1st layer', 'danach': 'then',
  'Bett (1. Schicht / danach)': 'Bed (1st layer / then)',
  'Orca-Server verbunden': 'Orca server connected', 'Orca-Server nicht erreichbar': 'Orca server not reachable',
  'Orca-Server nicht eingerichtet': 'Orca server not set up', 'Orca-Server wird geprüft …': 'Checking the Orca server …',
  // help (ⓘ next to the connection, print.js)
  'Orca-Server einrichten': 'Set up the Orca server', 'Schließen': 'Close',
  'Am Mac {f} ausführen': 'On the Mac, run {f}',  'Zertifikat am Handy installieren': 'Install the certificate on the phone',
  'Adresse und Schlüssel (Token) hier eingeben': 'Enter address and key (token) here',
  'Ohne Server geht „Hier slicen“ trotzdem.': '“Slice here” also works without a server.',
  'Ausführliche Anleitung': 'Detailed instructions',
  'Düse': 'Nozzle', 'Düse (1. Schicht / danach)': 'Nozzle (1st layer / then)',
  'Profil laden': 'Load profile',
  'Einstellungen verwerfen?': 'Discard settings?',
  'Du hast Einstellungen geändert. Beim Wechsel gelten wieder die Werte des neuen Profils.':
    'You changed settings. After the switch the values of the new profile apply again.',
  'Verwerfen und wechseln': 'Discard and switch',
  'Anzahl': 'Copies', 'Eine Kopie weniger': 'One copy less', 'Eine Kopie mehr': 'One copy more',
  'Alle Kopien sind gleich. Orca ordnet sie auf der Platte an. Zeit und Gewicht gelten für alle zusammen.':
    'All copies are the same. Orca arranges them on the plate. Time and weight are for all of them.',
  'Das Modell hat {n} Mio. Dreiecke, dazu {c} Kopien. Das Slicen braucht dafür mindestens etwa {gb} GB Speicher, dieses Gerät meldet {dev} GB. Es kann scheitern. Sicherer sind weniger Kopien oder das Slicen am Server.':
    'The model has {n} million triangles, and {c} copies are to be printed. Slicing needs at least about {gb} GB of memory for that; this device reports {dev} GB. It may fail. Safer: fewer copies or slicing on the server.',
  'Wände': 'Walls', 'Infill': 'Infill', 'Brim': 'Brim', 'Abstand': 'Gap', 'Stützen': 'Supports',
  'Aus': 'Off', 'Vom Bett': 'From bed', 'Überall': 'Everywhere',
  'Organische Stützen ab {w}° Überhang – wie unter Prüfen → Überhang eingestellt.':
    'Organic supports from {w}° overhang – as set under Check → Overhang.',
  'Vorschau': 'Preview', 'G-Code herunterladen': 'Download G-code',
 'Wirklich drucken?': 'Really print?',
  'Rechenzeit': 'Slicing time', 'Druckzeit': 'Print time', 'Schichten': 'Layers',
  'Slicer wird geladen …': 'Loading the slicer …', 'Abbrechen': 'Cancel', 'Breche ab …': 'Canceling …',
  'Slicen abgebrochen': 'Slicing canceled',
  'Slicen fehlgeschlagen: {e}': 'Slicing failed: {e}',
  'Dieser Browser kann den Slicer nicht starten ({e}). Nötig ist Chrome 133 oder neuer.':
    'This browser cannot run the slicer ({e}). Chrome 133 or newer is needed.',
  'Erster Start': 'First start', 'Jetzt neu starten': 'Restart now', 'Später': 'Later', 'OK': 'OK',
  [FIRST.loading]: 'The slicer is being loaded once (about 25 MB). Please wait a moment, then the app has to restart once.',
  [FIRST.ready]: 'The slicer is loaded. The app has to restart once, then “Slice here” works, also without internet. Your model is opened again.',
  [FIRST.failed]: 'The slicer cannot start in this browser. Please open the app in Chrome 133 or newer, not in a private tab.',
  'Sende an den Server …': 'Sending to the server …', 'Sende an den Drucker …': 'Sending to the printer …',
  'Lese G-Code …': 'Reading G-code …',
  'Schicht {n} / {m} · Z {z} mm': 'Layer {n} / {m} · Z {z} mm',
  'Außenwand': 'Outer wall', 'Innenwand': 'Inner wall', 'Massiv': 'Solid', 'Sonstiges': 'Other',
  'Slicen …': 'Slicing …',
  'Farbe': 'Color', 'Linientyp': 'Line type', 'Nur Schicht': 'Layer only', 'Aufbau': 'Build-up',
  ...Object.fromEntries(STAGES.map(([e, de]) => [de, e.replace(/:$/, '')])),
  'Profilwerte': 'Profile values', 'Profilwerte geladen': 'Profile values loaded', 'Deckel': 'Top', 'Boden': 'Bottom', 'Muster': 'Pattern', 'Struktur': 'Structure', 'ohne Brim': 'no brim', '{n} Wand': '{n} wall',
  'Abstand des Brims zum Modell': 'Gap between brim and model', 'Erklärung': 'Explanation',
  'fest': 'fixed',
  'Bett von Hand – im Profil {f} / {o} °C.': 'Bed set by hand – profile: {f} / {o} °C.',
  'Düse von Hand – im Profil {f} / {o} °C.': 'Nozzle set by hand – profile: {f} / {o} °C.',
  // several heads
  'Farbe {n}': 'Color {n}', 'Kopf': 'Head', 'Kopf {n}': 'Head {n}', 'leer': 'empty', 'Stütz-Kopf': 'Supp. head', 'Turm': 'Tower',
  'Reinigungsturm an': 'Prime tower on', 'Turm {g} g': 'Tower {g} g', 'Reinigungsturm': 'Prime tower', 'Spülen {n} mm³': 'Purge {n} mm³',
  'Farbe 1, Farbe 2 …': 'Color 1, color 2 …', 'Farben der Datei. Klein darunter steht der Name des Teils, daneben wählst du den Kopf, der es druckt.':
    'Colors of the file. The small text below is the name of the part, next to it you choose the head that prints it.',
  'Wände, Deckel und Boden (geschlossene Schichten oben und unten), Infill und Brim. Orange heißt: von dir geändert.':
    'Walls, top and bottom (solid layers), infill and brim. Orange means: changed by you.',
  'Auto nimmt den Kopf, der die Schicht ohnehin druckt. Das spart Kopfwechsel.': 'Auto takes the head that prints the layer anyway. That saves changes of the head.',
  'Erscheint, wenn der Stütz-Kopf anderes Material hat. Trennschicht: nur die Fläche am Modell ist aus diesem Material. 0 mm: Stütze und Modell berühren sich.':
    'Shown if the support head has another material. Interface: only the area next to the model is made of it. 0 mm: supports and model touch.',
  'Reinigungsturm. Spülen ist die Menge je Kopfwechsel, im Profil {n} mm³.': 'Prime tower. Purge is the amount per change of the head, {n} mm³ in the profile.',
  'Spülvolumen': 'Purge volume', 'An': 'On',
  'Druckt': 'Prints', 'Alles': 'All', 'Trennschicht': 'Interface', 'Auto': 'Auto',
  'Das Modell hat mehrere Materialien, die Stütze kann an einem davon festkleben.': 'The model has several materials, the supports may stick to one of them.',
  'Köpfe: {p}': 'Heads: {p}', 'Köpfe eintragen': 'Enter heads', 'Köpfe ändern': 'Change heads',
  'Farbe und Filament trägst du einmal ein. Der U1 meldet beides selbst.': 'Enter color and filament once. The U1 reports both by itself.',
  'Noch nicht bekannt, was geladen ist.': 'Not known yet what is loaded.', 'Noch keine Köpfe eingetragen.': 'No heads entered yet.',
  'Bitte für jede Farbe einen geladenen Kopf wählen.': 'Please choose a loaded head for every color.',
  'Ausgeblendete Teile würden mitgedruckt. Bitte alle Teile einblenden.': 'Hidden parts would be printed as well. Please show all parts.',
  'Gesliced wird die Originaldatei ohne die Reparatur der App.': 'The original file is sliced, without the repair made in the app.',
  'Die Datei ist bemalt. Die Bemalung wird gedruckt, das Modell oben zeigt sie nicht.': 'The file is painted. The paint is printed, but not shown on the model above.',
  '{l} aus der Datei.': '{l} from the file.', 'und': 'and', '{n} Wände': '{n} walls', 'kein Brim': 'no brim', 'Brim {n} mm': 'brim {n} mm', '{n} % Infill': '{n} % infill',
  'Die Teile wurden auf dem Bett neu angeordnet.': 'The parts were arranged anew on the bed.',
  'Der Orca-Server ist zu alt. Bitte am Mac aktualisieren (server/install.sh).': 'The Orca server is too old. Please update it on the Mac (server/install.sh).',
  'Modell und Reinigungsturm stoßen zusammen. Bitte weniger Teile auf die Platte legen oder den Turm ausschalten.':
    'Model and prime tower collide. Please put fewer parts on the plate or turn the tower off.',
  'Die Teile passen nicht auf eine Platte. Bitte weniger Teile auf die Platte legen.': 'The parts do not fit on one plate. Please put fewer parts on the plate.',
  'Die Bemalung in der 3MF ist beschädigt': 'The paint in the 3MF is damaged', 'Ungültige Lage eines Objekts in der 3MF': 'Invalid placement of an object in the 3MF',
  'Die 3MF hat mehrere Platten. Bitte jede Platte als eigene Datei speichern.': 'The 3MF has several plates. Please save each plate as a file of its own.',
  '{n} Schichten': '{n} layers', 'Neu slicen': 'Slice again',
  // connection and server help (print.js)
  'Adresse': 'Address', 'Schlüssel': 'Key', 'Entfernen': 'Remove', 'Verbinden': 'Connect', 'Token aus config.toml': 'Token from config.toml',
  'Slict mit OrcaSlicer auf deinem Mac, zeigt den Status deiner Drucker und startet Drucke.':
    'Slices with OrcaSlicer on your Mac, shows the status of your printers and starts prints.',
  'Drucker in den Einstellungen hinzufügen': 'Add your printers in the settings',
  'Adresse und Schlüssel zeigt install.sh am Ende an. Unterwegs vorher das VPN (z. B. WireGuard) einschalten.':
    'install.sh shows address and key at the end. Away from home, turn on your VPN (e.g. WireGuard) first.'
});

/**
 * ctx: helpers from the viewer (see print.js) plus overAngle().
 * mac: { api, info, can, connect, showSetup, configured } from print.js – the Orca server.
 * printers: printers.js – status, choosing a printer, sending.
 * Returns { open, invalidate, refreshPrinters, newModel, editHeads }.
 */
export function initLocalSlicer(ctx, mac, printers) {
  const { $, $$, toast, fmt, escapeHtml, t, busy, ask } = ctx;
  addTranslations('en', en());
  // Compact grid: one line per setting, label on the left (print build only, so not in index.html)
  document.head.insertAdjacentHTML('beforeend', `<style>
    #sheetPrint { max-height: 72vh; }
    #printLocal .lsF { display: flex; gap: 6px; min-width: 0; }
    #printLocal .lsF > * { flex: 1 1 0; min-width: 0; }
    #printLocal .lsF > .w2 { flex-grow: 1.8; }
    #printLocal select { appearance: none; -webkit-appearance: none; padding: 8px 22px 8px 10px; font-size: 14px; text-overflow: ellipsis; }
    #printLocal .lsS { position: relative; display: block; min-width: 0; }
    #printLocal .lsS::after { content: '▾'; position: absolute; right: 9px; top: 50%; transform: translateY(-50%); font-size: 11px; color: var(--muted); pointer-events: none; }
    #printLocal .lsS > select { width: 100%; }
    #printLocal select.on, #printLocal .lsT:has(input.on) { border-color: var(--accent); }
    #lsStat { position: absolute; right: 26px; top: 50%; transform: translateY(-50%); display: flex; align-items: center; gap: 6px; font-size: 13px; pointer-events: none; }
    #printLocal .lsT { display: flex; align-items: center; background: var(--panel2); border: 1px solid var(--line); border-radius: 10px; padding: 0 6px 0 10px; font-size: 14px; }
    #printLocal .lsT input { flex: 1 1 0; width: 0; min-width: 0; border: 0; background: none; color: inherit; font: inherit; padding: 8px 0; text-align: center; outline: none; }
    #printLocal .lsT input.on { color: var(--accent); }
    #printLocal .lsT:focus-within { border-color: var(--accent); }
    #lsPatIc { position: absolute; left: 9px; top: 50%; transform: translateY(-50%); display: flex; pointer-events: none; }
    #lsPatIc svg { width: 17px; height: 17px; } #printLocal #lsPat { padding-left: 32px; }
    #printLocal .ng .hint { grid-column: 2; margin: -2px 0 0; } #printLocal .hint:empty { display: none; }
    #lsLoad:disabled { color: var(--muted); cursor: default; }
    #lsResult details { border: 1px solid var(--line); border-radius: 10px; padding: 9px 12px; margin-top: 12px; }
    #lsResult summary { display: flex; justify-content: space-between; gap: 8px; list-style: none; cursor: pointer; font-size: 14px; }
    #lsResult summary::-webkit-details-marker { display: none; } #lsResult summary::after { content: '▾'; color: var(--muted); }
    #lsResult details[open] summary { margin-bottom: 6px; }
    #printLocal .lsH > .chip { flex: 1 1 0; min-width: 0; padding: 5px 0 4px; display: flex; flex-direction: column; align-items: center; gap: 2px; font-size: 12.5px; line-height: 1.3; white-space: nowrap; }
    #printLocal .lsH > .chip.on { background: var(--panel); color: var(--text); border-width: 2px; padding: 4px 0 3px; }
    #printLocal .lsH.many { gap: 3px; } #printLocal .lsH.many > .chip { font-size: 12px; border-radius: 8px; }
    #printLocal .lsWide { grid-column: 1 / -1; } #printLocal .lsF > .w15 { flex-grow: 1.5; }
    #printLocal .lsC > small { display: block; margin: 0 0 2px 2px; font-size: 11.5px; color: var(--muted); }
    #printLocal .ng > span > small { display: block; max-width: 72px; font-size: 11px; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: .85; }
    #lsCount { flex: none; margin-right: auto; color: var(--accent); font-size: 16px; white-space: nowrap; }
    #printLocal .lsN { display: flex; gap: 6px; }
    #printLocal .lsN > .chip { flex: none; width: 52px; padding: 6px 0; font-size: 18px; line-height: 1.2; }
    #printLocal .lsN > .chip:disabled { color: var(--muted); }
    #printLocal .lsN > input { flex: none; width: 56px; background: var(--panel2); border: 1px solid var(--line); border-radius: 10px; color: inherit; font: inherit; font-size: 15px; text-align: center; padding: 6px 0; outline: none; }
    #printLocal .lsN > input.on { color: var(--accent); border-color: var(--accent); }
    #printLocal .lsN > input:focus { border-color: var(--accent); }
    #lsStruct { width: 100%; padding: 8px 10px; border-radius: 10px; font-size: 14px; display: flex; justify-content: space-between; gap: 6px; text-align: left; }
    #lsStruct > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    #lsStruct > i { font-style: normal; font-size: 11px; color: var(--muted); align-self: center; } #lsStruct[aria-expanded=true] > i { transform: scaleY(-1); }
    #lsStruct.changed { border-color: var(--accent); color: var(--accent); }
    #lsStructBox { display: grid; gap: 7px; border: 1px solid var(--line); border-radius: 12px; padding: 8px 9px 9px; } #printLocal #lsStructBox .hint { margin: 0; grid-column: 1; }
    #printLocal .lsTight > *, #printLocal .lsTight .chip { flex: 1 1 auto; } #printLocal .lsTight .chip { padding-left: 4px; padding-right: 4px; font-size: 13px; }
    #printLocal .lsF > .w11 { flex-grow: 1.15; }
    .nInfo { background: none; border: 0; font: inherit; font-size: 16px; font-weight: 400; color: var(--muted); padding: 6px; margin: -6px 0; cursor: pointer; }
    #dlgText .lsHelp { margin: 4px 0 0; padding-left: 18px; text-align: left; } #dlgText .lsHelp li { margin: 6px 0; }
    #lsSupHead > span, #lsPartRow > span, #lsTowerRow > span { color: var(--muted); font-size: 13px; }
    .hDot { width: 17px; height: 17px; border-radius: 50%; box-shadow: inset 0 0 0 1px #0003; flex: none; }
    .hDot.auto { background: conic-gradient(#d9483b 0 33%, #38a3d9 0 66%, #ffd08a 0); }
    .hDot.none { box-shadow: none; border: 1px dashed var(--muted); }
    #lsHeadsLink { background: none; border: 0; padding: 4px 0; font: inherit; font-size: 13px; color: var(--accent); cursor: pointer; }
    #hdRows { display: grid; grid-template-columns: max-content 40px minmax(0, 1fr); gap: 7px 10px; align-items: center; }
    #hdRows input { width: 34px; height: 34px; padding: 2px; border-radius: 9px; } #hdRows input.none { opacity: .25; }
    #hdRows select { padding: 9px 10px; font-size: 15px; width: 100%; min-width: 0; }
    #printLocal .nBtns .chip { padding: 11px 4px; white-space: nowrap; }
    #printLocal .nBtns .chip.main { background: var(--accent); border-color: var(--accent); color: #fff; }</style>`);
  const root = $('#printLocal');
  const KEPT = ['printer', 'process', 'filament'];      // see load(); must be defined before it is called
  let S = null;              // slicer-settings.js (printers, profiles, defaults)
  let own = [];              // printers with several heads that the slicer brings along
  let client = null;         // minislicer-client.js
  let result = null;         // { gcode, stats, seconds, where, name, file, process, settings, machine, job, jobPrinter, parsed }
  let running = false;
  let preview = null;
  const st = load();         // { settings, sel, mac: { id: { process, filament } } }
  st.mac ||= {};
  st.heads ||= {};           // machine -> [{ filament, type, color } or null]: entered by hand, or last reported

  // Only the choice of printer, profile and filament is kept (Lastenheft 1.2). Changed values
  // (walls, infill, brim, supports, temperatures, shells) live only as long as the loaded model:
  // a new model or a restart of the app gives the profile values again.
  function load() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || '{}');
      if (v.settings?.printer === 'mini') v.settings = { ...v.settings, printer: 'miniis', process: '' };   // until v25
      if (v.sel === 'mini') v.sel = 'miniis';
      v.settings = Object.fromEntries(KEPT.filter(k => v.settings?.[k] !== undefined).map(k => [k, v.settings[k]]));
      return v;
    } catch { return {}; }
  }
  function save() {
    try {
      const keep = { sel: st.sel, machine: st.machine, mac: st.mac, heads: st.heads, settings: Object.fromEntries(KEPT.map(k => [k, st.settings?.[k]])) };
      localStorage.setItem(KEY, JSON.stringify(keep));
    } catch { /* ignore */ }
  }
  /** the values that "Profil laden" resets: everything but the choice of printer, profile and filament */
  const valueKeys = () => Object.keys(S.DEFAULTS).filter(k => !KEPT.includes(k));
  /** start values: the defaults, for a multi-colour 3MF on a multi-head printer with the settings of the file */
  const startValues = () => ({ ...S.DEFAULTS, ...(colours() ? fileValues() : {}) });
  const dirty = () => {
    if (!S) return false;
    const v = startValues();
    return copies > 1 || valueKeys().some(k => st.settings[k] !== v[k]) || (!!multi() && headsTouched());
  };
  let started = null;        // the start values that were set last
  const resetValues = () => { started = startValues(); for (const k of valueKeys()) st.settings[k] = started[k]; tower = volume = supPart = null; supHead = 0; gap0 = false; copies = 1; showCount(); };
  /** true if it is fine to go on: nothing changed, or the user agrees to drop the changed values */
  async function confirmDiscard() {
    if (!dirty()) return true;
    return (await ask(t('Einstellungen verwerfen?'),
      t('Du hast Einstellungen geändert. Beim Wechsel gelten wieder die Werte des neuen Profils.'),
      [{ id: 'ok', label: t('Verwerfen und wechseln'), main: true }, { id: 'no', label: t('Abbrechen') }])) === 'ok';
  }

  // ---------- panel ----------
  const options = (vals, cur, show = v => v) =>
    vals.map(v => `<option value="${escapeHtml(String(v))}" ${String(v) === String(cur) ? 'selected' : ''}>${escapeHtml(String(show(v)))}</option>`).join('');

  // ---------- printers: the slicer's own (here + Mac) and those only the Mac knows ----------
  // config.toml, then the multi-head printers every server (1.4 or newer) can slice for
  // and those the slicer knows itself (also without a server)
  const macPrinters = () => {
    const out = (mac.info()?.printers || []).filter(p => !p.error);
    for (const p of [...(mac.info()?.multi || []), ...own]) if (!out.some(c => c.machine === p.machine)) out.push(p);
    return out;
  };
  const macKey = p => 'mac:' + (p.id || p.machine);
  const localMachines = () => Object.values(S.PRINTERS).map(P => P.machine);
  /** "CORE One L · HF 0,4 mm" -> "CORE One L HF" (all have a 0.4 nozzle) */
  const shortLabel = l => l.replace(' ·', '').replace(/ 0,4 mm$/, '');
  /** dropdown entries: [key, label]; key = slicer printer key or "mac:<id>" */
  function printerChoices() {
    const own = Object.keys(S.PRINTERS).map(k => [k, shortLabel(S.PRINTERS[k].label)]);
    const macOnly = macPrinters().filter(p => !localMachines().includes(p.machine))
      .map(p => [macKey(p), p.heads > 1 ? p.name : t('{p} · nur Server', { p: p.name })]);
    return own.concat(macOnly);
  }
  /** the selected key; a Mac printer has another key while not connected (st.machine), or falls back to the slicer's printer */
  const sel = () => {
    if (printerChoices().some(([k]) => k === st.sel)) return st.sel;
    const same = st.sel?.startsWith('mac:') && macPrinters().find(p => p.machine === st.machine);
    return same ? macKey(same) : st.settings.printer;
  };
  const isLocal = () => !sel().startsWith('mac:');
  const printer = () => S.PRINTERS[st.settings.printer];
  const macOnlyPrinter = () => macPrinters().find(p => macKey(p) === sel());
  const machine = () => isLocal() ? printer().machine : macOnlyPrinter().machine;
  /** printers of config.toml with the selected printer profile */
  const macTargets = () => macPrinters().filter(p => p.id && p.machine === machine());
  /** may the server slice this printer? Since 1.3 it takes any Orca printer, before only those of config.toml.
   *  Unknown (not connected yet) counts as yes: runMac() connects first. */
  const canMac = () => !mac.info() || mac.can('machine') || macTargets().length > 0;
  function bedOf() {
    if (isLocal()) return printer().bed;
    const m = macOnlyPrinter();
    return m.bed ? { name: m.name, x: m.bed[0], y: m.bed[1], z: m.bed[2] } : printer().bed;
  }
  /** process and filament for the selected printer, as Orca preset names */
  function presets() {
    if (isLocal()) return { process: st.settings.process, filament: printer().filaments[st.settings.filament] };
    const m = macOnlyPrinter(), mem = st.mac[m.machine] || st.mac[m.id] || {};
    return { process: m.processes.includes(mem.process) ? mem.process : m.default_process,
             filament: m.filaments.includes(mem.filament) ? mem.filament : m.default_filament };
  }
  /** the phone settings for slicing; temperatures only where the slicer knows the profile */
  const sliceSettings = () => ({ ...st.settings, overAngle: ctx.overAngle(),
    ...(isLocal() ? {} : { bedFirst: null, bedOther: null, nozzleFirst: null, nozzleOther: null }) });

  // ---------- several heads ----------
  // ---------- copies ----------
  const MAX_COPIES = 99;
  let copies = 1;            // like the other values: 1 again for a new model and with "Profilwerte"
  /** "× 4" beside the file name; its own element, so that a long name cannot cut it off */
  function showCount() {
    let e = $('#lsCount');
    if (!e) {
      $('#fileName').insertAdjacentHTML('afterend', '<b id="lsCount"></b>');
      e = $('#lsCount');
    }
    e.textContent = copies > 1 ? `× ${copies}` : '';
    e.style.display = copies > 1 ? '' : 'none';
    $('#fileName').style.flex = copies > 1 ? '0 1 auto' : '';      // the number directly after the name
  }
  function setCopies(n) {
    n = Number.isFinite(n) ? Math.min(Math.max(Math.round(n), 1), MAX_COPIES) : copies;
    if (n !== copies) { copies = n; changed(); } else marks();
  }

  let headMap = {};          // colour of the 3MF -> head; 0 = the only colour of any other model
  let supHead = 0;           // 0 = "Auto": Orca takes the head that prints the layer anyway
  let tower = null;          // null = as in the printer's profile
  let volume = null;         // mm³ per change of the head; null = as in the print profile
  let supPart = null;        // what a support head of another material prints: 'all' | 'interface'; null = not chosen: 'interface'
  let gap0 = false;          // supports touch the model (another material only); never chosen by the app itself
  const headsTouched = () => tower !== null || volume !== null || supPart !== null || supHead !== 0 || gap0;
  /** the selected printer if it has several heads, else null */
  const multi = () => { const m = S && !isLocal() && macOnlyPrinter(); return m?.heads > 1 ? m : null; };
  /** the slicer's own description of it: then "Hier slicen" works, too */
  const ownMulti = () => own.find(p => p.machine === multi()?.machine);
  const canHere = () => isLocal() || !!ownMulti();
  /** loads slicer-settings.js and the printers with several heads */
  let loading = null;
  const loadSettings = () => (loading ||= import(/* the slicer is not part of app.js */ base() + 'slicer-settings.js').then(async m => {
    own = await (m.multiPrinters?.() ?? []);
    return (S = m);
  }));
  /** colours of the open 3MF: [{ ex, name, colour }], null if there is only one */
  function colours() {
    const c = S && multi() && ctx.currentFile()?.multi?.colours;
    return c?.length > 1 ? c : null;
  }
  /** settings stored in the 3MF, as far as the menu has them */
  function fileValues() {
    const f = ctx.currentFile()?.multi?.settings || {}, v = {};
    const pick = (key, list, n) => { if (list.includes(n)) v[key] = n; };
    pick('walls', WALLS, Number(f.wall_loops));
    pick('infill', INFILL, parseFloat(f.sparse_infill_density));
    pick('pattern', S.INFILL_PATTERNS, f.sparse_infill_pattern);
    if (f.brim_type === 'no_brim') v.brimWidth = 0;
    else if (f.brim_type === 'outer_only') pick('brimWidth', S.BRIM_WIDTHS, Number(f.brim_width));
    if (f.enable_support === '0') v.supports = 'off';
    else if (f.enable_support === '1') v.supports = f.support_on_build_plate_only === '1' ? 'bed' : 'everywhere';
    return v;
  }
  /** "2 Wände und kein Brim aus der Datei." – only what still applies */
  function fileHint() {
    const s = st.settings, f = fileValues(), out = [];
    if (f.walls !== undefined && s.walls === f.walls) out.push(t('{n} Wände', { n: f.walls }));
    if (f.infill !== undefined && s.infill === f.infill) out.push(t('{n} % Infill', { n: f.infill }));
    if (f.brimWidth !== undefined && s.brimWidth === f.brimWidth) out.push(f.brimWidth ? t('Brim {n} mm', { n: f.brimWidth }) : t('kein Brim'));
    if (f.supports && f.supports !== 'off' && s.supports === f.supports) out.push(t('Stützen'));
    if (!out.length) return '';
    return t('{l} aus der Datei.', { l: out.length > 1 ? `${out.slice(0, -1).join(', ')} ${t('und')} ${out[out.length - 1]}` : out[0] });
  }
  /** what is on the heads: [{ filament, type, color } or null]; reported by the printer, else last known or entered */
  function heads(m = multi()) {
    const rep = printers.heads(m.machine);
    if (rep) {
      const now = rep.map(h => (h.loaded && h.filament ? { filament: h.filament, type: h.type, color: h.color } : null));
      if (JSON.stringify(now) !== JSON.stringify(st.heads[m.machine])) { st.heads[m.machine] = now; save(); }
    }
    const known = st.heads[m.machine] || [];
    return Array.from({ length: m.heads }, (_, i) => (known[i] && m.filaments.includes(known[i].filament) ? known[i] : null));
  }
  /** choices that are still possible; colour n starts on head n if that is loaded, else on the next free one */
  function assignHeads() {
    const h = heads(), cs = colours(), keys = cs ? cs.map(c => c.ex) : [0], ok = n => !!h[n - 1];
    const next = {};
    for (const k of keys) if (ok(headMap[k])) next[k] = headMap[k];
    for (const k of keys) if (!next[k]) {
      const taken = Object.values(next), free = h.map((_, i) => i + 1).filter(n => ok(n) && !taken.includes(n));
      next[k] = ok(k) && !taken.includes(k) ? k : free[0] || 0;
    }
    headMap = next;
    if (!ok(supHead)) supHead = 0;
    return keys;
  }
  const usedHeads = () => new Set([...Object.values(headMap), ...(st.settings.supports !== 'off' ? [supHead] : [])].filter(Boolean));
  const towerOn = () => tower ?? !!multi().tower;
  const profileVolume = () => { const p = presets().process; return multi().prime_volume?.[p] ?? ownMulti()?.prime_volume?.[p] ?? 45; };
  /** the material of the support head against the heads of the model:
   *  other = it welds to none of them (0 mm is possible), differs = not the same as all of them, mixed = the model itself has materials that differ */
  function supportMaterial() {
    const h = heads(), sup = h[supHead - 1], used = Object.values(headMap).map(n => h[n - 1]).filter(Boolean).map(x => x.filament);
    const m = multi(), o = ownMulti();        // the server may know more filaments, but only a new one says which are for supports
    const info = { filament_types: { ...o?.filament_types, ...m.filament_types }, support_filaments: m.support_filaments || o?.support_filaments };
    const apart = (a, b) => S.otherMaterial(info, a, b), on = st.settings.supports !== 'off' && used.length > 0;
    return { mixed: on && used.some(a => used.some(b => apart(a, [b]))), differs: on && !!sup && used.some(f => apart(sup.filament, [f])), other: on && !!sup && apart(sup.filament, used) };
  }
  const supportPart = () => (supportMaterial().differs ? supPart || 'interface' : 'all');
  const typeOf = (m, filament) => m.filament_types?.[filament] || '';

  function headRow(label, key, name = '') {
    const h = heads(), many = h.length > 4;
    return `<span>${escapeHtml(label)}${name && name !== label ? `<small>${escapeHtml(name)}</small>` : ''}</span><div class="lsF lsH${many ? ' many' : ''}">${key === 'sup' ? `<button class="chip" type="button" data-lshead="sup:0"><i class="hDot auto"></i>${escapeHtml(t('Auto'))}</button>` : ''}${h.map((x, i) =>
      `<button class="chip" type="button" data-lshead="${key}:${i + 1}" ${x ? '' : 'disabled'} aria-label="${escapeHtml(`${label}: ${t('Kopf {n}', { n: i + 1 })} ${x ? `${x.type} ${t(colourName(x.color))}` : t('leer')}`)}"><i class="hDot${x ? '' : ' none'}" ${x ? `style="background:${escapeHtml(x.color)}"` : ''}></i>${i + 1}${many ? '' : ' ' + escapeHtml(x ? x.type : t('leer'))}</button>`).join('')}</div>`;
  }
  function headRows() {
    assignHeads();
    const cs = colours(), m = multi(), none = !heads().some(Boolean), auto = printers.heads(m.machine);
    return (cs ? cs.map(c => headRow(t('Farbe {n}', { n: c.ex }), c.ex, c.name)).join('') : headRow(t('Kopf'), 0))
      + (auto ? '' : `<div style="grid-column:2">${none ? `<span class="hint">${escapeHtml(t(/INDX/.test(m.machine) ? 'Noch keine Köpfe eingetragen.' : 'Noch nicht bekannt, was geladen ist.'))} </span>` : ''}<button type="button" id="lsHeadsLink">${escapeHtml(t(none ? 'Köpfe eintragen' : 'Köpfe ändern'))} ›</button></div>`);
  }
  /** the model in the colours it is printed with */
  function paintModel() {
    const f = S && multi() && ctx.currentFile(), h = f && heads();
    if (!f) { ctx.setPartColors(null); return; }
    const partEx = colours() ? f.multi.partEx : Array(ctx.partCount()).fill(0);
    ctx.setPartColors(partEx && partEx.length === ctx.partCount() && partEx.every(ex => h[headMap[ex] - 1]) ? partEx.map(ex => h[headMap[ex] - 1].color) : null);
  }

  // sheet "Köpfe": colour and filament of every head, for printers that do not report them
  document.body.insertAdjacentHTML('beforeend', `
  <div class="sheet" id="sheetHeads"><h3 class="nHead"><button class="nBack" type="button" id="hdBack" aria-label="Zurück">‹</button><span id="hdTitle"></span></h3>
    <div id="hdRows"></div>
    <p class="hint">Farbe und Filament trägst du einmal ein. Der U1 meldet beides selbst.</p>
    <div class="row nBtns"><button class="chip on" id="hdSave">Speichern</button></div></div>`);
  async function editHeads(mach, back = '#sheetPrint') {
    if (!S) await loadSettings();
    if (!own.some(p => p.machine === mach)) {
      if (!mac.configured()) { mac.showSetup(); return; }
      if (!mac.info() && !(await mac.connect())) return;
    }
    const m = macPrinters().find(p => p.machine === mach && p.heads > 1);
    if (!m) { toast(t('Der Orca-Server ist zu alt. Bitte am Mac aktualisieren (server/install.sh).')); return; }
    const now = heads(m);
    $('#hdTitle').textContent = t('Köpfe: {p}', { p: m.name });
    $('#hdRows').innerHTML = now.map((h, i) => `<span>${i + 1}</span><input type="color" data-hdcol="${i}" value="${escapeHtml(h?.color || '#ffffff')}" class="${h ? '' : 'none'}" aria-label="${escapeHtml(t('Kopf {n}', { n: i + 1 }))}">
      <select data-hdfil="${i}" aria-label="${escapeHtml(t('Kopf {n}', { n: i + 1 }))}"><option value="">${escapeHtml(t('leer'))}</option>${options(m.filaments, h?.filament, S.processLabel)}</select>`).join('');
    const sync = i => $(`[data-hdcol="${i}"]`).classList.toggle('none', !$(`[data-hdfil="${i}"]`).value);
    $$('[data-hdfil]').forEach(e => { e.onchange = () => sync(e.dataset.hdfil); });
    $$('[data-hdcol]').forEach(e => { e.oninput = () => {      // a colour for an empty head: most likely the usual filament
      const f = $(`[data-hdfil="${e.dataset.hdcol}"]`);
      if (!f.value && m.filaments.includes(m.default_filament)) f.value = m.default_filament;
      sync(e.dataset.hdcol);
    }; });
    const leave = () => (back === '#sheetPrint' ? $('#bPrint').click() : ctx.openSheet(back));     // the button also marks the tab
    $('#hdBack').onclick = leave;
    $('#hdSave').onclick = () => {
      st.heads[m.machine] = now.map((_, i) => {
        const filament = $(`[data-hdfil="${i}"]`).value;
        return filament ? { filament, type: typeOf(m, filament), color: $(`[data-hdcol="${i}"]`).value.toUpperCase() } : null;
      });
      save();
      if (root.innerHTML) { build(); invalidate(); }
      leave();
    };
    if (!$('#sheetHeads').classList.contains('open')) ctx.openSheet('#sheetHeads');
    $('#bPrint').classList.toggle('on', back === '#sheetPrint');
  }

  function build() {
    st.settings = S.normalize(st.settings);
    const s = st.settings, P = printer(), local = isLocal();
    if (!local && sel() === st.sel && st.machine !== machine()) { st.machine = machine(); save(); }
    const seg = (attr, vals, show) => `<div class="seg">${vals.map(v =>
      `<button class="chip" type="button" data-${attr}="${escapeHtml(String(v))}">${escapeHtml(show(v))}</button>`).join('')}</div>`;
    const lastOf = a => a[a.length - 1];
    const pr = presets();
    const procs = local ? P.processes : macOnlyPrinter().processes;
    const fils = local ? S.FILAMENTS : macOnlyPrinter().filaments;
    const [lo, hi] = S.SHELL_RANGE, shells = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
    const box = (inner, cls = '') => `<span class="lsS ${cls}">${inner}</span>`;
    const shellSel = (id, v, word) => box(`<select id="${id}" aria-label="${escapeHtml(t(word))}"><option value=""></option>${options(shells, v ?? '', n => n)}</select>`);
    const cap = (word, inner, cls = '') => `<label class="lsC ${cls}"><small>${escapeHtml(t(word))}</small>${inner}</label>`;
    const temp = (word, f, o) => `<span class="lsT">${escapeHtml(t(word))}<input id="${f}" inputmode="numeric" autocomplete="off" aria-label="${escapeHtml(t(word))} ${escapeHtml(t('1. Schicht'))}">/<input id="${o}" inputmode="numeric" autocomplete="off" aria-label="${escapeHtml(t(word))} ${escapeHtml(t('danach'))}"></span>`;
    const mh = multi();
    shownChoices = shownKey();
    root.innerHTML = `
      <h3 class="nHead">Slicen<button class="nInfo" type="button" id="lsInfo" aria-label="${escapeHtml(t('Erklärung'))}">ⓘ</button><button class="nAdd" type="button" id="lsLoad">↺ ${escapeHtml(t('Profilwerte'))}</button></h3>
      <div class="ng">
      <div class="lsF lsWide"><div class="w15">${box(`<select id="lsPrn" aria-label="${escapeHtml(t('Drucker'))}">${printerChoices().map(([k, l]) =>
        `<option value="${escapeHtml(k)}" ${k === sel() ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select><span id="lsStat"></span>`)}<div id="lsBar"></div></div>
        ${box(`<select id="lsProc" aria-label="${escapeHtml(t('Profil'))}">${options(procs, pr.process, S.processLabel)}</select>`)}</div>
      <span>${escapeHtml(t('Anzahl'))}</span><div class="lsN"><button class="chip" type="button" data-lsn="-1" aria-label="${escapeHtml(t('Eine Kopie weniger'))}">−</button><input id="lsN" inputmode="numeric" maxlength="3" autocomplete="off" aria-label="${escapeHtml(t('Anzahl'))}"><button class="chip" type="button" data-lsn="1" aria-label="${escapeHtml(t('Eine Kopie mehr'))}">+</button></div>
      ${mh ? headRows() : `<span>Filament</span>${box(`<select id="lsFil">${options(fils, local ? s.filament : pr.filament)}</select>`)}`}
      ${local ? `<span>Temp.</span><div class="lsF">${temp('Düse', 'lsNozF', 'lsNozO')}${temp('Bett', 'lsBedF', 'lsBedO')}</div>
      <p class="hint" id="lsNozHint"></p><p class="hint" id="lsBedHint"></p>` : ''}
      <span>${escapeHtml(t('Struktur'))}</span><button class="chip" type="button" id="lsStruct" aria-controls="lsStructBox"><span id="lsStructSum"></span><i>▾</i></button>
      <div class="lsWide" id="lsStructBox">
        <div class="lsF">${cap('Wände', box(`<select id="lsWalls">${options(WALLS, s.walls)}</select>`))}${cap('Deckel', shellSel('lsTop', s.top, 'Deckel'))}${cap('Boden', shellSel('lsBottom', s.bottom, 'Boden'))}</div>
        <p class="hint" id="lsShellHint"></p>
        <div class="lsF">${cap('Infill', box(`<select id="lsInfill">${options(INFILL, s.infill, v => `${v} %`)}</select>`))}
          ${cap('Muster', box(`<select id="lsPat">${options(S.INFILL_PATTERNS, s.pattern, v => PATTERN_TEXT[v] || v)}</select><span id="lsPatIc" aria-hidden="true"></span>`), 'w15')}
          ${cap('Brim', box(`<select id="lsBrim">${options(S.BRIM_WIDTHS, s.brimWidth, v => (v ? `${v} mm` : t('Aus')))}</select>`))}</div>
        <div class="lsC" id="lsGapRow"><small>${escapeHtml(t('Abstand des Brims zum Modell'))}</small>${seg('lsgap', S.BRIM_GAPS, v => v === lastOf(S.BRIM_GAPS) ? `${fmt(v, 1)} mm` : fmt(v, 1))}</div>
        ${mh ? '<p class="hint" id="lsFromFile"></p>' : ''}
      </div>
      <span>Stützen</span>${seg('lssup', ['off', 'bed', 'everywhere'], v => t({ off: 'Aus', bed: 'Vom Bett', everywhere: 'Überall' }[v]))}
      ${mh ? `<div id="lsSupHead" style="display:contents">${headRow(t('Stütz-Kopf'), 'sup')}</div>
      <div id="lsPartRow" style="display:contents"><span>${escapeHtml(t('Druckt'))}</span><div class="lsF lsTight">${seg('lspart', ['interface', 'all'], v => t(v === 'all' ? 'Alles' : 'Trennschicht'))}<div id="lsGap0Row">${seg('lsgap0', ['0', '1'], v => (v === '1' ? '0 mm' : t('Abstand')))}</div></div></div>` : ''}
      <p class="hint" id="lsSupHint"></p>
      ${mh ? `<div id="lsTowerRow" style="display:contents"><span>Turm</span><div class="lsF">${seg('lstower', ['on', 'off'], v => t(v === 'on' ? 'An' : 'Aus'))}${box(`<select id="lsVol" aria-label="${escapeHtml(t('Spülvolumen'))}">${
        options([...new Set([...S.PRIME_VOLUMES, profileVolume()])].sort((a, b) => a - b), volume ?? profileVolume(), v => t('Spülen {n} mm³', { n: fmt(v, 0) }))}</select>`, 'w11')}</div></div>
      <p class="hint" id="lsFileHint"></p>` : ''}
      </div>
      <div id="lsIso" style="display:none"><b>Erster Start</b><p id="lsIsoText"></p>
        <button class="chip on" id="lsReload">Jetzt neu starten</button></div>
      <div id="lsRun"><div class="row nBtns"><button class="chip main" id="lsSlice">Hier slicen</button><button class="chip" id="lsMac">Am Server slicen</button></div>
        <p class="hint" id="lsWhereHint"></p></div>
      <div id="lsResult" style="display:none">
        <details id="lsDetails"><summary id="lsSum"></summary><table class="kv" id="lsResTable"></table><p class="hint" id="lsResHint"></p></details>
        <div class="row nBtns"><button class="chip" id="lsPreview">Vorschau</button><button class="chip" id="lsDownload">Speichern</button><button class="chip main" id="lsSend">▶ ${escapeHtml(t('Drucken'))}</button></div>
        <div class="row nBtns" style="margin-top:4px"><button class="nAdd" type="button" id="lsAgain" style="margin:0 auto">Neu slicen</button></div>
      </div>`;

    const bindSel = (sel, key, conv = Number) => ($(sel).onchange = () => { st.settings[key] = conv($(sel).value); changed(); });
    $('#lsStruct').onclick = () => { structOpen = !structOpen; showStruct(); };
    $('#lsInfo').onclick = () => {
      ask(t('Slicen'), '', [{ id: 'close', label: t('Schließen'), main: true }]);
      $('#dlgText').innerHTML = `<ul class="lsHelp">${helpTexts().map(([k, v]) => `<li><b>${escapeHtml(k)}:</b> ${escapeHtml(v)}</li>`).join('')}</ul>`;
    };
    $('#lsPrn').onchange = async () => {
      const k = $('#lsPrn').value;
      if (k === sel()) return;
      if (!(await confirmDiscard())) { $('#lsPrn').value = sel(); return; }
      st.sel = k;
      st.machine = machine();
      if (!k.startsWith('mac:')) {
        st.settings.printer = k;
        st.settings.process = '';           // the new printer's default profile
      }
      resetValues();
      save(); build(); invalidate(); refreshPrinters(); ctx.setPrinterBed(bedOf());
    };
    // another profile or filament: the values of the new profile apply (asks first if some were changed)
    const remember = async () => {
      const pr = presets(), oldFil = local ? st.settings.filament : pr.filament;
      const proc = $('#lsProc').value, fil = $('#lsFil')?.value ?? oldFil;
      if (proc === pr.process && fil === oldFil) return;
      if (!(await confirmDiscard())) { $('#lsProc').value = pr.process; if ($('#lsFil')) $('#lsFil').value = oldFil; return; }
      if (isLocal()) Object.assign(st.settings, { process: proc, filament: fil });
      else st.mac[machine()] = { process: proc, filament: fil };
      resetValues();
      save(); build(); invalidate();
    };
    $('#lsProc').onchange = remember;
    if ($('#lsFil')) $('#lsFil').onchange = remember;
    $$('[data-lsn]').forEach(b => (b.onclick = () => setCopies(copies + Number(b.dataset.lsn))));
    $('#lsN').onfocus = () => $('#lsN').select();
    $('#lsN').onchange = () => setCopies(parseInt($('#lsN').value, 10));
    $$('[data-lshead]').forEach(b => (b.onclick = () => {
      const [k, n] = b.dataset.lshead.split(':');
      if (k === 'sup') supHead = Number(n); else headMap[k] = Number(n);
      changed();
    }));
    $$('[data-lstower]').forEach(b => (b.onclick = () => { tower = b.dataset.lstower === 'on'; if (tower === !!multi().tower) tower = null; changed(); }));
    $$('[data-lspart]').forEach(b => (b.onclick = () => { supPart = b.dataset.lspart; changed(); }));
    $$('[data-lsgap0]').forEach(b => (b.onclick = () => { gap0 = b.dataset.lsgap0 === '1'; changed(); }));
    if (mh) $('#lsVol').onchange = () => { const v = Number($('#lsVol').value); volume = v === profileVolume() ? null : v; changed(); };
    if ($('#lsHeadsLink')) $('#lsHeadsLink').onclick = () => editHeads(mh.machine);
    $('#lsLoad').onclick = () => { resetValues(); save(); build(); invalidate(); toast(t('Profilwerte geladen')); };
    if (local) for (const [sel, key] of [['#lsBedF', 'bedFirst'], ['#lsBedO', 'bedOther']])
      $(sel).onchange = () => {
        const v = parseInt($(sel).value, 10), p = profBed?.[key === 'bedFirst' ? 'first' : 'other'];
        const [lo, hi] = S.BED_RANGE;
        st.settings[key] = Number.isInteger(v) && v >= lo && v <= hi && v !== p ? v : null;
        changed(); showBed();
      };
    if (local) for (const [sel, key] of [['#lsNozF', 'nozzleFirst'], ['#lsNozO', 'nozzleOther']])
      $(sel).onchange = () => {
        const v = parseInt($(sel).value, 10), p = profNozzle?.[key === 'nozzleFirst' ? 'first' : 'other'];
        const [lo, hi] = S.NOZZLE_RANGE;
        st.settings[key] = Number.isInteger(v) && v >= lo && v <= hi && v !== p ? v : null;
        changed(); showNozzle();
      };
    for (const [sel, key] of [['#lsTop', 'top'], ['#lsBottom', 'bottom']])
      $(sel).onchange = () => { st.settings[key] = $(sel).value === '' ? null : Number($(sel).value); changed(); showShells(); };
    bindSel('#lsWalls', 'walls');
    bindSel('#lsInfill', 'infill');
    bindSel('#lsPat', 'pattern', String);
    bindSel('#lsBrim', 'brimWidth');
    for (const [attr, key, conv] of [['lsgap', 'brimGap', Number], ['lssup', 'supports', String]])
      $$(`[data-${attr}]`).forEach(b => (b.onclick = () => { st.settings[key] = conv(b.dataset[attr]); changed(); }));
    $('#lsSlice').onclick = run;
    $('#lsMac').onclick = runMac;
    $('#lsReload').onclick = () => ctx.restart();
    $('#lsPreview').onclick = showPreview;
    $('#lsDownload').onclick = download;
    $('#lsSend').onclick = send;
    $('#lsAgain').onclick = invalidate;
    marks();
    loadBed();
    loadNozzle();
    loadShells();
  }

  // ---------- top / bottom shell layers: from the process profile, or chosen ----------
  let profShells = null;
  async function loadShells() {
    profShells = null;
    if (isLocal()) {
      const want = st.settings.process;
      try { const sh = await S.profileShells(st.settings); if (want === st.settings.process) profShells = sh; } catch { /* no numbers */ }
    } else {
      const [top, bottom, topMm, bottomMm] = macOnlyPrinter().shells?.[presets().process] || [];      // servers from 1.4
      if (top !== undefined) profShells = { top, bottom, topMm, bottomMm };
    }
    showShells();
  }
  function showShells() {
    if (!$('#lsTop')) return;
    const p = profShells;
    // first entry = the profile's value; the same number chosen by hand is marked "fest" (see lsShellHint)
    for (const [id, n] of [['#lsTop', p?.top], ['#lsBottom', p?.bottom]])
      for (const o of $(id).options)
        o.textContent = `${o.value === '' ? n ?? 'auto' : o.value}${o.value !== '' && Number(o.value) === n ? ' ' + t('fest') : ''}`;
    const s = st.settings;
    $('#lsTop').classList.toggle('on', s.top !== null);
    $('#lsBottom').classList.toggle('on', s.bottom !== null);
    $('#lsShellHint').textContent = s.top === null && s.bottom === null ? ''
      : t('Feste Anzahl – die Mindestdicke aus dem Profil ({t} / {b} mm) gilt dann nicht.',
        { t: p ? fmt(p.topMm, 1) : '–', b: p ? fmt(p.bottomMm, 1) : '–' });
    showStruct();
  }

  // ---------- "Struktur": walls, top, bottom, infill and brim in one line, a tap opens it ----------
  let structOpen = false;
  function showStruct() {
    const s = st.settings, p = profShells, v = started || s;
    $('#lsStructSum').textContent = [t(s.walls === 1 ? '{n} Wand' : '{n} Wände', { n: s.walls }), `${s.top ?? p?.top ?? '–'}/${s.bottom ?? p?.bottom ?? '–'}`,
      `${s.infill} %`, s.brimWidth ? t('Brim {n} mm', { n: s.brimWidth }) : t('ohne Brim')].join(' · ');
    $('#lsStructBox').style.display = structOpen ? '' : 'none';
    $('#lsStruct').setAttribute('aria-expanded', structOpen);
    $('#lsStruct').classList.toggle('changed', ['walls', 'top', 'bottom', 'infill', 'pattern', 'brimWidth', 'brimGap'].some(k => s[k] !== v[k]));
  }
  /** what the menu does not say itself (ⓘ): [name, text] */
  function helpTexts() {
    const mh = multi();
    return [
      ...(mh ? [[t('Farbe 1, Farbe 2 …'), t('Farben der Datei. Klein darunter steht der Name des Teils, daneben wählst du den Kopf, der es druckt.')]] : []),
      [t('Anzahl'), t('Alle Kopien sind gleich. Orca ordnet sie auf der Platte an. Zeit und Gewicht gelten für alle zusammen.')],
      [t('Struktur'), t('Wände, Deckel und Boden (geschlossene Schichten oben und unten), Infill und Brim. Orange heißt: von dir geändert.')],
      [t('Stützen'), t('Organische Stützen ab {w}° Überhang – wie unter Prüfen → Überhang eingestellt.', { w: ctx.overAngle() })],
      ...(mh ? [[t('Stütz-Kopf'), t('Auto nimmt den Kopf, der die Schicht ohnehin druckt. Das spart Kopfwechsel.')],
        [t('Druckt'), t('Erscheint, wenn der Stütz-Kopf anderes Material hat. Trennschicht: nur die Fläche am Modell ist aus diesem Material. 0 mm: Stütze und Modell berühren sich.')],
        [t('Turm'), t('Reinigungsturm. Spülen ist die Menge je Kopfwechsel, im Profil {n} mm³.', { n: fmt(profileVolume(), 0) })]] : [])];
  }

  // ---------- bed temperature: from the filament profile, or typed in ----------
  let profBed = null;
  async function loadBed() {
    if (!isLocal()) { profBed = null; return; }
    const want = `${st.settings.printer}|${st.settings.filament}`;
    try {
      const b = await S.profileBed(st.settings);
      if (want === `${st.settings.printer}|${st.settings.filament}`) { profBed = b; showBed(); }
    } catch { profBed = null; showBed(); }
  }
  function showBed() {
    if (!$('#lsBedF')) return;
    const s = st.settings, p = profBed || {};
    const own = s.bedFirst !== null || s.bedOther !== null;
    $('#lsBedF').value = s.bedFirst ?? p.first ?? '';
    $('#lsBedO').value = s.bedOther ?? p.other ?? '';
    $('#lsBedF').classList.toggle('on', s.bedFirst !== null);
    $('#lsBedO').classList.toggle('on', s.bedOther !== null);
    $('#lsBedHint').textContent = !profBed ? '' : own
      ? t('Bett von Hand – im Profil {f} / {o} °C.', { f: p.first, o: p.other }) : '';
  }

  // ---------- nozzle temperature: same as the bed ----------
  let profNozzle = null;
  async function loadNozzle() {
    if (!isLocal()) { profNozzle = null; return; }
    const want = `${st.settings.printer}|${st.settings.filament}`;
    try {
      const n = await S.profileNozzle(st.settings);
      if (want === `${st.settings.printer}|${st.settings.filament}`) { profNozzle = n; showNozzle(); }
    } catch { profNozzle = null; showNozzle(); }
  }
  function showNozzle() {
    if (!$('#lsNozF')) return;
    const s = st.settings, p = profNozzle || {};
    const own = s.nozzleFirst !== null || s.nozzleOther !== null;
    $('#lsNozF').value = s.nozzleFirst ?? p.first ?? '';
    $('#lsNozO').value = s.nozzleOther ?? p.other ?? '';
    $('#lsNozF').classList.toggle('on', s.nozzleFirst !== null);
    $('#lsNozO').classList.toggle('on', s.nozzleOther !== null);
    $('#lsNozHint').textContent = !profNozzle ? '' : own
      ? t('Düse von Hand – im Profil {f} / {o} °C.', { f: p.first, o: p.other }) : '';
  }

  // ---------- very first start ----------
  // Slicing needs cross-origin isolation, which only the service worker provides (sw-slicer.js),
  // i.e. from the second page load on. Until then: say so clearly instead of a dead button.
  let firstState = ctx.restarted() ? 'failed' : 'loading';      // loading -> ready (restart) | failed
  if (!self.crossOriginIsolated && firstState === 'loading') {
    (navigator.serviceWorker ? navigator.serviceWorker.ready : Promise.reject())
      .then(() => { firstState = 'ready'; }, () => { firstState = 'failed'; })
      .then(() => { if ($('#lsIso')) marks(); });
  }
  async function explainFirstStart() {
    const buttons = firstState === 'ready'
      ? [{ id: 'later', label: t('Später') }, { id: 'restart', label: t('Jetzt neu starten'), main: true }]
      : [{ id: 'later', label: t('OK'), main: true }];
    if (await ctx.ask(t('Erster Start'), t(FIRST[firstState]), buttons) === 'restart') ctx.restart();
  }

  function marks() {
    const s = st.settings;
    const mark = (attr, v) => $$(`[data-${attr}]`).forEach(b => b.classList.toggle('on', b.dataset[attr] === String(v)));
    mark('lsgap', s.brimGap); showStruct(); mark('lssup', s.supports);
    $('#lsPatIc').innerHTML = INFILL_ICONS[s.pattern] || '';
    $('#lsGapRow').style.display = s.brimWidth > 0 ? '' : 'none';
    $('#lsSupHint').textContent = '';           // only warnings, explanations are behind ⓘ
    $('#lsN').value = copies;
    $('#lsN').classList.toggle('on', copies > 1);
    $('[data-lsn="-1"]').disabled = copies <= 1;
    $('[data-lsn="1"]').disabled = copies >= MAX_COPIES;
    showCount();
    const here = canHere(), can = canMac(), mh = multi();
    if (mh) {
      for (const [k, n] of [...Object.entries(headMap), ['sup', supHead]])
        $$(`[data-lshead^="${k}:"]`).forEach(b => b.classList.toggle('on', b.dataset.lshead === `${k}:${n}`));
      $('#lsSupHead').style.display = s.supports === 'off' ? 'none' : 'contents';
      $('#lsTowerRow').style.display = usedHeads().size > 1 ? 'contents' : 'none';
      mark('lstower', towerOn() ? 'on' : 'off');
      $('#lsVol').parentElement.style.display = towerOn() ? '' : 'none';
      mark('lspart', supportPart());
      const mat = supportMaterial();
      if (!mat.other) gap0 = false;              // never comes back by itself
      if (mat.mixed && !mat.other) $('#lsSupHint').textContent = t('Das Modell hat mehrere Materialien, die Stütze kann an einem davon festkleben.');
      $('#lsPartRow').style.display = mat.differs ? 'contents' : 'none';
      $('#lsGap0Row').style.display = mat.other ? '' : 'none';
      $('#lsVol').classList.toggle('on', volume !== null);
      mark('lsgap0', gap0 ? 1 : 0);
      const f = ctx.currentFile();
      $('#lsFromFile').textContent = colours() ? fileHint() : '';
      $('#lsFileHint').textContent = !colours() ? '' : [
        f.multi.painted ? t('Die Datei ist bemalt. Die Bemalung wird gedruckt, das Modell oben zeigt sie nicht.') : '',
        f.repaired ? t('Gesliced wird die Originaldatei ohne die Reparatur der App.') : ''].filter(Boolean).join(' ');
    }
    $('#lsLoad').disabled = !dirty();
    // the same tint for the server button as for "Hier slicen", when it is the only way
    $('#lsMac').classList.toggle('main', !here);
    $('#lsSlice').classList.toggle('main', here);
    paintModel();
    requestAnimationFrame(ctx.updateView);
    $('#lsIso').style.display = !here || self.crossOriginIsolated ? 'none' : 'block';
    $('#lsIsoText').textContent = t(FIRST[firstState]);
    $('#lsReload').style.display = firstState === 'ready' ? '' : 'none';
    $('#lsSlice').disabled = !here;      // on the first start it stays active and explains (run)
    $('#lsMac').disabled = !can;
    $('#lsWhereHint').textContent = mh ? '' : !here ? t('Dieser Drucker wird nur am Orca-Server gesliced.')
      : can ? '' : t('Am Server slicen: dieser Drucker fehlt in der Server-Konfiguration (config.toml).');
    showStatus();
  }

  /** status of the selected printer, inside its dropdown */
  function showStatus() {
    const st = printers.summary(machine());
    $('#lsStat').innerHTML = st?.html || '';
    $('#lsBar').innerHTML = st?.bar || '';
    $('#lsPrn').style.paddingRight = st ? `${$('#lsStat').offsetWidth + 34}px` : '';
  }

  function changed() { save(); marks(); invalidate(); }

  /** The result no longer matches once the model or a setting changed. */
  function invalidate() {
    result = null;
    if ($('#lsResult')) { $('#lsResult').style.display = 'none'; $('#lsRun').style.display = ''; }
  }

  async function open() {
    if (S) ctx.setPrinterBed(bedOf());
    if (!S) {
      try {
        await loadSettings();
      } catch (e) {
        loading = null;
        root.innerHTML = `<p class="hint">${escapeHtml(t('Dieser Browser kann den Slicer nicht starten ({e}). Nötig ist Chrome 133 oder neuer.', { e: e.message }))}</p>`;
        return;
      }
      st.settings = S.normalize(st.settings);
      resetValues();
      build();
      ctx.updateView();                // before the bed below places the camera
      refreshPrinters();
      ctx.setPrinterBed(bedOf());
    } else marks();
  }

  // ---------- printers or their status changed ----------
  let shownChoices = '';
  /** changes when the menu has to be built again: printers, or what is on the heads */
  const shownKey = () => JSON.stringify([printerChoices(), multi() && [heads(), !!printers.heads(multi().machine)]]);
  function refreshPrinters() {
    if (!S || !$('#lsPrn')) return;
    // the server's printers arrived (or changed): rebuild the dropdown, keep a result
    if (shownKey() !== shownChoices) {
      const keep = result;
      // a multi-head printer may only now be known: then the values of the file apply, unless something was changed
      if (!keep && started && copies === 1 && valueKeys().every(k => st.settings[k] === started[k]) && !headsTouched()) resetValues();
      build();
      ctx.setPrinterBed(bedOf());
      if (keep) { result = keep; showResult(); }
    } else marks();
  }

  // ---------- thumbnails for the printer display ----------
  // Rendered from the STL that goes to the slicer (so they show exactly what is sliced, and
  // nothing here depends on how the viewer keeps its parts): iso view, transparent
  // background, at twice the size and scaled down (smooth edges). Rows bottom-up, as Orca expects.
  function stlGeometry(buf) {
    const dv = new DataView(buf), n = dv.getUint32(80, true);
    const pos = new Float32Array(n * 9);
    for (let i = 0, o = 96; i < n; i++, o += 50)            // skip the 12-byte normal of each triangle
      for (let v = 0; v < 9; v++) pos[i * 9 + v] = dv.getFloat32(o + v * 4, true);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }

  let thumbRenderer = null;
  function renderThumbnails(stl, sizes) {
    const geom = stlGeometry(stl);
    if (!geom.attributes.position.count) return [];
    const many = !!multi();             // several heads: the parts in their colours (the STL has them in this order)
    if (many) {
      const col = new Float32Array(geom.attributes.position.count * 3);
      let i = 0;
      for (const p of ctx.visibleParts()) for (let n = p.geom.attributes.position.count; n > 0; n--, i += 3) col.set([p.color.r, p.color.g, p.color.b], i);
      geom.setAttribute('color', new BufferAttribute(col, 3));
    }
    thumbRenderer ||= new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    const r = thumbRenderer;
    r.setPixelRatio(1);
    r.setClearColor(0x000000, 0);
    const scene = new Scene();
    scene.add(new HemisphereLight(0xffffff, 0x404858, 1.6));
    const sun = new DirectionalLight(0xffffff, 2.0);
    scene.add(sun);
    // both sides: models with flipped triangles still look solid
    const mat = new MeshStandardMaterial({ color: many ? 0xffffff : 0xff8a1f, vertexColors: many, roughness: 0.55, metalness: 0.05, side: DoubleSide });
    scene.add(new Mesh(geom, mat));
    const sphere = geom.boundingSphere;
    const dir = new Vector3(1, -1.6, 1.15).normalize();
    const out = [];
    const c2 = document.createElement('canvas');
    const g = c2.getContext('2d', { willReadFrequently: true });
    for (const [w, h] of sizes) {
      const W = w * 2, H = h * 2;
      r.setSize(W, H, false);
      const cam = new PerspectiveCamera(30, W / H, 0.1, 10000);
      const vfov = MathUtils.degToRad(cam.fov), hfov = 2 * Math.atan(Math.tan(vfov / 2) * cam.aspect);
      const dist = sphere.radius / Math.sin(Math.min(vfov, hfov) / 2) * 1.02;
      cam.up.set(0, 0, 1);
      cam.position.copy(sphere.center).addScaledVector(dir, dist);
      cam.lookAt(sphere.center);
      sun.position.copy(cam.position).add(new Vector3(-dist, 0, dist));
      r.render(scene, cam);
      c2.width = w; c2.height = h;
      g.clearRect(0, 0, w, h);
      g.imageSmoothingQuality = 'high';
      g.drawImage(r.domElement, 0, 0, w, h);
      const px = g.getImageData(0, 0, w, h).data;
      const rgba = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) rgba.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
      out.push({ w, h, rgba });
    }
    mat.dispose();
    geom.dispose();
    return out;
  }

  // ---------- slicing ----------
  // A cancel button inside the progress card, only while slicing here
  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'chip';
  cancelBtn.textContent = 'Abbrechen';
  cancelBtn.style.display = 'none';
  // (if the viewer's progress card ever changes, the button still shows, at the bottom of the screen)
  const card = document.querySelector('#busy .card');
  if (card) card.appendChild(cancelBtn);
  else Object.assign(document.body.appendChild(cancelBtn).style, { position: 'fixed', left: '50%', bottom: '90px', transform: 'translateX(-50%)', zIndex: 40 });

  const stlName = () => {
    const n = (ctx.currentFile()?.name || 'modell').replace(/\.[^.]+$/, '');
    return n + '.stl';
  };

  async function run() {
    if (!ctx.content() || running || !S || !canHere()) return;
    if (!self.crossOriginIsolated) { marks(); explainFirstStart(); return; }
    const mh = multi(), cs = colours(), pr = presets(), choice = mh ? headChoice() : null;
    if (mh && !choice) return;
    running = true;
    invalidate();                       // the old result goes while a new one is computed
    let canceled = false;
    await busy.show(t('Slicer wird geladen …'));
    cancelBtn.style.display = '';
    cancelBtn.onclick = () => {
      canceled = true;
      client?.cancelSlice();
      busy.set(t('Breche ab …'));
    };
    try {
      try {
        client ||= await import(base() + 'minislicer-client.js');
        await client.initSlicer();
      } catch (e) {
        throw new Error(t('Dieser Browser kann den Slicer nicht starten ({e}). Nötig ist Chrome 133 oder neuer.', { e: e.message }));
      }
      if (canceled) throw Object.assign(new Error('canceled'), { canceled: true });
      const settings = { ...sliceSettings(), ...(mh ? { bedType: ownMulti().bed_type } : {}) };
      const stl = await ctx.exportSTL().arrayBuffer();
      // very large models: warn before slicing instead of running out of memory halfway
      const warn = memoryWarning(triangleCount(stl), navigator.deviceMemory, copies, stl);
      if (warn) {
        busy.hide();
        const go = await ask(t('Sehr großes Modell'),
          t(copies > 1
            ? 'Das Modell hat {n} Mio. Dreiecke, dazu {c} Kopien. Das Slicen braucht dafür mindestens etwa {gb} GB Speicher, dieses Gerät meldet {dev} GB. Es kann scheitern. Sicherer sind weniger Kopien oder das Slicen am Server.'
            : 'Das Modell hat {n} Mio. Dreiecke. Das Slicen braucht dafür mindestens etwa {gb} GB Speicher, dieses Gerät meldet {dev} GB. Es kann scheitern. Sicherer ist, das Modell vorher zu vereinfachen oder am Server zu slicen.',
            { n: (triangleCount(stl) / 1e6).toFixed(1), c: copies, gb: warn.gb.toFixed(1), dev: warn.deviceGB }),
          [{ id: 'cancel', label: t('Abbrechen') }, { id: 'go', label: t('Trotzdem slicen'), main: true }]);
        if (go !== 'go') throw Object.assign(new Error('canceled'), { canceled: true });
        await busy.show(t('Slicen …'), 0);
      }
      // sizes of the printer profile (most Prusa printers share S.THUMBNAILS)
      const thumbnails = renderThumbnails(stl, mh ? ownMulti().thumbnails : S.thumbnailSizes(st.settings.printer));
      const name = stlName();
      let multiJob = null, rearranged = false, copied = null;
      if (mh) {
        const spare = choice.heads.find(Boolean).filament;        // empty heads need some profile, they are never used
        multiJob = { printer: mh.machine, process: pr.process, filaments: choice.heads.map(h => h?.filament || spare),
          colours: distinctColours(choice.heads.map(h => h?.color)), tower: choice.tower, support: choice.support_head, head: choice.head,
          primeVolume: choice.prime_volume, supportPart: choice.support_part, supportGap0: choice.support_gap0 };
        if (cs) {
          const p = prepare3mf(await ctx.currentFile().blob.arrayBuffer(), choice.map, new Set([...S.PROCESS_KEYS, ...S.multiSettings(multiJob).map(kv => kv.split('=')[0])]), choice.rotation, ownMulti().area, copies);
          Object.assign(multiJob, { model3mf: p.data, keepLayout: p.keepLayout });
          rearranged = p.copies > 1 && !p.keepLayout;
        }
      }
      if (copies > 1 && !cs) {          // one object, n times
        copied = copies3mf(stl, name, copies, mh ? choice.head : 1);
        if (multiJob) Object.assign(multiJob, { model3mf: copied, keepLayout: false });
      }
      busy.set(t('Slicen …'), 0);
      const r = await client.slice({
        stl: copied && !multiJob ? copied : stl, name: cs || copied ? name.replace(/stl$/, '3mf') : name, settings, thumbnails, multi: multiJob,
        onProgress: (p, text) => { if (!canceled) busy.set(`${t(stage(text))} … ${p} %`, p / 100); },
      });
      result = { ...r, where: 'local', name, file: null, process: pr.process, settings,
                 machine: machine(), job: null, jobPrinter: null, parsed: null, rows: choice?.rows };
      showResult();
      if (rearranged || r.rearranged) toast(t('Die Teile wurden auf dem Bett neu angeordnet.'));
    } catch (e) {
      if (e.canceled || canceled) toast(t('Slicen abgebrochen'));
      else {
        console.warn('slicing failed:', e.message);
        const why = e.collision ? 'Modell und Reinigungsturm stoßen zusammen. Bitte weniger Teile auf die Platte legen oder den Turm ausschalten.'
          : /the objects do not fit on the bed/.test(e.message) ? 'Die Teile passen nicht auf eine Platte. Bitte weniger Teile auf die Platte legen.' : e.message.split('\n')[0].replace(/^error: /, '');
        toast(t('Slicen fehlgeschlagen: {e}', { e: t(why) }));
      }
    } finally {
      running = false;
      cancelBtn.style.display = 'none';
      busy.hide();
    }
  }

  /** the choices for a printer with several heads, as POST /api/slice takes them ("multi"), plus rows: what has to be
   *  on which head, for the check before printing. null (and a message) if something is missing. */
  function headChoice() {
    const h = heads(), cs = colours(), file = ctx.currentFile();
    assignHeads();
    if (Object.values(headMap).some(n => !n)) { toast(t('Bitte für jede Farbe einen geladenen Kopf wählen.')); return null; }
    if (cs && ctx.visibleParts().length < ctx.partCount()) { toast(t('Ausgeblendete Teile würden mitgedruckt. Bitte alle Teile einblenden.')); return null; }
    const q = ctx.content().quaternion.toArray(), sup = st.settings.supports !== 'off' ? supHead : 0;
    const row = (label, n) => ({ label, head: n, type: h[n - 1].type, colour: h[n - 1].color });
    const rows = cs ? cs.map(c => row(c.name || t('Farbe {n}', { n: c.ex }), headMap[c.ex])) : [row(file.name.replace(/\.[^.]+$/, ''), headMap[0])];
    if (sup && !rows.some(r => r.head === sup)) rows.push(row(t('Stützen'), sup));
    return { heads: h.map(x => x && { filament: x.filament, color: x.color }), tower: towerOn(), support_head: sup, rows,
      prime_volume: towerOn() ? volume : null, support_part: supportPart(), support_gap0: gap0 && supportMaterial().other,
      ...(cs ? { map: { ...headMap }, rotation: Math.abs(q[3]) > 0.999999 ? null : q } : { head: headMap[0] }) };
  }

  // ---------- slicing on the Mac (OrcaSlicer, same Orca settings) ----------
  async function runMac() {
    if (!ctx.content() || running || !S) return;
    if (!mac.configured()) { mac.showSetup(); return; }
    if (!mac.info() && !(await mac.connect())) return;
    if (!canMac()) { marks(); toast(t('Am Server slicen: dieser Drucker fehlt in der Server-Konfiguration (config.toml).')); return; }
    const m = macTargets()[0], mach = machine(), mh = multi(), cs = colours();
    const choice = mh ? headChoice() : null, rows = choice?.rows;
    if (mh && !choice) return;
    // a server before 1.6 (copies: 1.8) would ignore these choices without a word
    if (choice && !mac.can('support_part') && (choice.prime_volume !== null || choice.support_part !== 'all')
      || choice?.support_gap0 && !mac.can('support_gap0') || copies > 1 && !mac.can('copies')) {
      toast(t('Der Orca-Server ist zu alt. Bitte am Mac aktualisieren (server/install.sh).')); return;
    }
    running = true;
    invalidate();
    const settings = sliceSettings(), pr = presets(), name = stlName();
    const fd = new FormData();
    const stl = ctx.exportSTL();
    if (cs) fd.append('model', ctx.currentFile().blob, name.replace(/stl$/, '3mf'));
    else if (copies > 1) fd.append('model', new Blob([copies3mf(await stl.arrayBuffer(), name, copies, choice ? choice.head : 1)]), name.replace(/stl$/, '3mf'));
    else fd.append('model', stl, name);
    if (copies > 1) fd.append('copies', String(copies));
    if (choice) fd.append('multi', JSON.stringify({ ...choice, rows: undefined }));
    // Orca on the Mac writes no display thumbnails: render them here (sizes of the printer
    // profile, from /api/info) and send them along as raw RGBA, rows bottom-up as Orca keeps them
    const sizes = (m || mh ? (m || mh).thumbnails || [] : S.thumbnailSizes(st.settings.printer)).map(([w, h]) => [w, h]);
    if (sizes.length) {
      try {
        const pics = renderThumbnails(await stl.arrayBuffer(), sizes);
        fd.append('thumbs', new Blob(pics.map(p => p.rgba)), 'thumbs.rgba');
        fd.append('thumb_sizes', JSON.stringify(pics.map(p => [p.w, p.h])));
      } catch { /* no WebGL: G-code without pictures, as before */ }
    }
    fd.append('name', name);
    fd.append(...(m ? ['printer', m.id] : ['machine', mach]));
    fd.append('process', pr.process);
    fd.append('filament', choice ? choice.heads.find(Boolean).filament : pr.filament);
    fd.append('sets', JSON.stringify(S.orcaSettings(settings)));
    const t0 = Date.now();
    await busy.show(t('Slicen am Orca-Server … {s} s', { s: 0 }));
    const tick = setInterval(() => busy.set(t('Slicen am Orca-Server … {s} s', { s: Math.round((Date.now() - t0) / 1000) })), 500);
    try {
      const r = await (await mac.api('/api/slice', { method: 'POST', body: fd })).json();
      clearInterval(tick);
      busy.set(t('Lade G-Code vom Server …'));
      const gcode = await (await mac.api(`/api/jobs/${r.job}/gcode`)).text();
      result = { gcode, stats: S.parseStats(gcode.slice(-400000)), seconds: r.slice_seconds, where: 'mac', name,
                 file: r.file, process: pr.process, settings, machine: mach, job: r.job, jobPrinter: m?.id || '', parsed: null, rows, towerG: r.tower_g ?? null };
      if (mh) Object.assign(result.stats, { filamentG: r.weight_g, filamentMm: (r.length_m || 0) * 1000 });      // sum of all heads
      showResult();
      if (r.rearranged) toast(t('Die Teile wurden auf dem Bett neu angeordnet.'));
    } catch (e) {
      toast(t('Slicen fehlgeschlagen: {e}', { e: e.message.split('\n')[0] }));
    } finally {
      clearInterval(tick);
      running = false;
      busy.hide();
    }
  }

  // "1d 2h 3m 4s" -> seconds
  const seconds = s => (s || '').match(/\d+\s*[dhms]/g)?.reduce((a, p) =>
    a + parseInt(p, 10) * { d: 86400, h: 3600, m: 60, s: 1 }[p.trim().slice(-1)], 0) ?? null;
  const fmtTime = s => {
    if (s == null) return '–';
    const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
    return h ? `${h} h ${m} min` : `${m} min`;
  };

  function showResult() {
    const { stats } = result;
    result.timeS = seconds(stats.time);
    $('#lsResTable').innerHTML = [
      [t('Druckzeit'), fmtTime(result.timeS)],
      [t('Filament'), stats.filamentG != null ? `${fmt(stats.filamentG, 1)} g · ${fmt((stats.filamentMm ?? 0) / 1000, 2)} m` : '–'],
      ...(result.towerG ? [[t('Reinigungsturm'), `${fmt(result.towerG, 1)} g`]] : []),
      [t('Schichten'), stats.layers ?? '–'],
      [t('Düse (1. Schicht / danach)'), stats.nozzleFirst != null ? `${stats.nozzleFirst} / ${stats.nozzleOther} °C` : '–'],
      [t('Bett (1. Schicht / danach)'), stats.bedFirst != null ? `${stats.bedFirst} / ${stats.bedOther} °C` : '–'],
      [t('Rechenzeit'), `${fmt(result.seconds, 1)} s · ${t(result.where === 'mac' ? 'Orca-Server' : 'Handy')}`],
    ].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
    $('#lsResHint').textContent = result.where === 'mac' && !/; thumbnail\w* begin /.test(result.gcode.slice(0, 200000))
      ? t('Vom Orca-Server ohne Vorschaubilder fürs Druckerdisplay.') : '';
    $('#lsSum').innerHTML = `<b>${fmtTime(result.timeS)}</b><span>${stats.filamentG != null ? fmt(stats.filamentG, 1) + ' g' : ''}</span><span>${result.towerG ? escapeHtml(t('Turm {g} g', { g: fmt(result.towerG, 0) })) : stats.layers != null ? escapeHtml(t('{n} Schichten', { n: stats.layers })) : ''}</span>`;
    $('#lsResult').style.display = 'block';
    $('#lsRun').style.display = 'none';
    $('#lsResult').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---------- preview, download ----------
  async function showPreview() {
    if (!result) return;
    if (!result.parsed) {
      await busy.show(t('Lese G-Code …'));
      try { result.parsed = parseGcode(result.gcode); } finally { busy.hide(); }
    }
    preview ||= initGcodePreview(ctx);
    ctx.setPrinterBed(bedOf());           // the preview shows the viewer's bed
    preview.show(result.parsed, fileName(), (result.rows || []).map(r => ({ head: r.head, label: r.label, colour: r.colour })));
  }

  // Printer-friendly file name, like the Mac service: name_0_20mm_STRUCTURAL.gcode
  const safe = (s, n) => s.replace(/[äöüÄÖÜß]/g, c => ({ ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' }[c]))
    .replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, n) || 'modell';
  const fileName = (r = result) => r.file || `${safe(r.name.replace(/\.stl$/i, ''), 32)}_${safe(S.processLabel(r.process), 24)}.gcode`;

  function download() {
    if (!result) return;
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(new Blob([result.gcode], { type: 'text/x.gcode' })), download: fileName(),
    });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // ---------- print: through the Orca server (printers.js asks for the printer and the empty bed) ----------
  async function send() {
    if (!result || running) return;
    const r = result, own = Object.values(S.PRINTERS).find(P => P.machine === r.machine);
    const c = await printers.choose(r.machine, own ? shortLabel(own.label) : macPrinters().find(p => p.machine === r.machine)?.name || r.machine, r.rows);
    if (!c) return;
    const pid = c.printer.id || '';           // printer of config.toml, '' = one from the app
    running = true;
    await busy.show(t('Sende an den Server …'));
    try {
      if (!r.job || (pid && r.jobPrinter !== pid && !r.rows)) {
        const fd = new FormData();
        fd.append('gcode', new Blob([r.gcode], { type: 'text/x.gcode' }), fileName(r));
        if (pid) fd.append('printer', pid);
        fd.append('name', r.name);
        fd.append('process', r.process);
        fd.append('filament', r.settings.filament);
        fd.append('stats', JSON.stringify({ time_s: r.timeS, weight_g: r.stats.filamentG,
          length_m: r.stats.filamentMm != null ? +(r.stats.filamentMm / 1000).toFixed(2) : null, layers: r.stats.layers }));
        const j = await (await mac.api('/api/gcode', { method: 'POST', body: fd })).json();
        r.job = j.job; r.jobPrinter = pid;
      }
      busy.set(t('Sende an den Drucker …'));
      const a = await mac.postJson(`/api/jobs/${r.job}/send`, printers.sendBody(c));
      toast(t(a.started ? 'Druck auf {p} gestartet' : 'Auf {p} geladen', { p: a.printer }));
      setTimeout(printers.poll, 3000);
    } catch (e) {
      toast(t('Senden fehlgeschlagen: {e}', { e: e.message }));
    } finally {
      running = false;
      busy.hide();
    }
  }

  /** A new model was loaded: the values of the profile again, silently (Lastenheft 1.2). */
  function newModel() {
    headMap = {}; supHead = 0;
    if (!S) return;
    resetValues();
    save();
    if ($('#lsSlice')) build();
    invalidate();
  }

  return { open, invalidate, refreshPrinters, newModel, editHeads };
}
