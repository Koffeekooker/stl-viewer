// =====================================================================
//  Languages – same idea as in the Filament Tracker:
//  The German text itself is the lookup key. I18N.en is a dictionary
//  German -> English. If a key is missing, the German text is shown –
//  nothing breaks.
//  Two mechanisms use it:
//    1. t('…') in the script for texts built at run time, with
//       placeholders: t('{n} Dreiecke', { n: 12 }).
//    2. translateNode() for fixed texts in the HTML: it walks the page and
//       replaces every text that matches a dictionary key. A
//       MutationObserver also runs it on everything inserted later.
//  Adding a language: add I18N.xx = { … } and an <option> in #langSel.
// =====================================================================

import { storeKey } from './storage.js';

const LANG_KEY = storeKey('lang');

export const I18N = {
  en: {
    // --- top, empty screen, bottom bar ---
    'Einstellungen': 'Settings',
    'Modellfarbe': 'Model colour',
    'Farbschema': 'Theme', 'System': 'System', 'Dunkel': 'Dark', 'Hell': 'Light',
    'Kamera': 'Camera',
    'Darstellung': 'Display',
    'Teilen …': 'Share …',
    'Gespeichert und geteilt wird das Modell so, wie es hier liegt – ausgerichtet, repariert, nur sichtbare Teile. Die Originaldatei bleibt unverändert.':
      'The model is saved and shared as it is shown here – oriented, repaired, visible parts only. The original file stays unchanged.',
    'Beste Lage': 'Best orientation',
    'Überhangfläche: {a} cm² (ab {w}°)': 'Overhang area: {a} cm² (from {w}°)',
    'Überhang ab': 'Overhang from',
    'Gezählt werden Flächen, die flacher als der eingestellte Winkel (von der Senkrechten) nach unten zeigen – dieselbe Grenze wie unter Prüfen → Überhang. Flächen auf dem Bett zählen nicht. „Beste Lage“ sucht die Lage mit der kleinsten Überhangfläche. „Fläche aufs Bett“: Drahtgitter erscheint, dann die Fläche antippen. Die Lage wird pro Datei gemerkt.':
      'Counted are downward faces flatter than the set angle (from vertical) – the same limit as under Check → Overhang. Faces on the bed don’t count. “Best orientation” finds the position with the least overhang area. “Face on bed”: a wireframe appears, then tap the face. The orientation is remembered per file.',
    '↶ Rückgängig': '↶ Undo',
    'Lage zurücksetzen': 'Reset orientation',
    '„Beste Lage“ sucht die Lage mit der kleinsten Überhangfläche (Grenze wie unter Prüfen → Überhang). „Fläche aufs Bett“: Drahtgitter erscheint, dann die Fläche antippen. Die Lage wird pro Datei gemerkt.':
      '“Best orientation” looks for the position with the least overhang area (limit as under Check → Overhang). “Face on bed”: a wireframe appears, then tap the face. The orientation is remembered per file.',
    'Überhang': 'Overhang',
    'Schnitt aus': 'Section off',
    '„Reparieren“ ändert nur das Modell hier – die Originaldatei bleibt. Ergebnis über Datei → „Als STL speichern“ sichern.':
      '“Repair” only changes the model here – the original file stays. Keep the result via File → “Save as STL”.',
    'Ausblenden': 'Hide',
    'Schnitt {a}': 'Section {a}',
    'Überhang {n}°': 'Overhang {n}°',
    'Wände < {d} mm': 'Walls < {d} mm',
    'Mesh-Fehler markiert': 'Mesh errors shown',
    'Mesh-Fehler: {s}': 'Mesh errors: {s}',
    'Nicht automatisch reparierbar: {s}': 'Not repairable automatically: {s}',
    'Suche beste Lage …': 'Searching best orientation …',
    'Die aktuelle Lage ist schon die beste (Überhang {a} cm²).': 'The current orientation is already the best (overhang {a} cm²).',
    'Beste Lage: Überhang {a} cm² (vorher {b} cm²)': 'Best orientation: overhang {a} cm² (before {b} cm²)',
    'Der Browser kann STL-Dateien nicht direkt teilen – liegt jetzt in „Downloads“, von dort teilen.':
      'The browser cannot share STL files directly – it is now in “Downloads”, share it from there.',
    'Keine Datei geöffnet': 'No file open',
    'Einpassen': 'Fit',
    'STL, 3MF, OBJ oder STEP öffnen': 'Open STL, 3MF, OBJ or STEP',
    'Datei wählen, oder in einer anderen App': 'Choose a file, or in another app tap',
    '„Teilen“ → „': '“Share” → “',
    '“ antippen.': '”.',
    'Alles bleibt lokal.': 'Everything stays local.',
    'Datei öffnen': 'Open file',
    'Datei öffnen …': 'Open file …',
    'Dateien': 'Files',
    'Ansicht': 'View',
    'Prüfen': 'Check',
    'Info': 'Info',
    'Schnitt': 'Section',
    'Messen': 'Measure',
    'Drucken': 'Print',
    'Lade Modell …': 'Loading model …',

    // --- view sheet ---
    'Iso': 'Iso', 'Vorne': 'Front', 'Rechts': 'Right', 'Oben': 'Top', 'Unten': 'Bottom',
    'Drahtgitter': 'Wireframe',
    'Kanten': 'Edges',
    'Druckbett': 'Bed',
    'Ortho': 'Ortho',
    'Farbe': 'Colour',
    'Ausrichten': 'Orientation',
    'Fläche aufs Bett': 'Face on bed',
    'Drehen um': 'Rotate by', 'frei °': 'free °',
    'Zurücksetzen': 'Reset',
    'Als STL speichern': 'Save as STL',
    'Die Ausrichtung wird pro Datei gemerkt. „Als STL speichern“ legt eine neue, ausgerichtete Datei in „Downloads“ ab.':
      'The orientation is remembered per file. “Save as STL” puts a new, oriented file into “Downloads”.',
    '„Fläche aufs Bett“: Drahtgitter erscheint, dann die Fläche antippen. Nochmal auf den Knopf = abbrechen.':
      '“Face on bed”: a wireframe appears, then tap the face. Tap the button again to cancel.',
    'Teile': 'Parts',
    'Alle zeigen': 'Show all',
    'Name antippen = nur dieses Teil zeigen.': 'Tap a name to show only that part.',

    // --- check sheet ---
    'Mesh-Fehler': 'Mesh errors',
    'Markieren': 'Highlight',
    'Loch (offene Kante) ·': 'hole (open edge) ·',
    'non-manifold ·': 'non-manifold ·',
    'verdrehte Fläche ·': 'flipped face ·',
    'Dreieck ohne Fläche (harmlos)': 'triangle without area (harmless)',
    'Überhänge': 'Overhangs',
    'Anzeigen': 'Show',
    'Winkel von der Senkrechten. Gelb = knapp über der Grenze, Rot = fast waagerecht. Flächen auf dem Bett zählen nicht.':
      'Angle from vertical. Yellow = just past the limit, red = almost horizontal. Faces on the bed don’t count.',
    'Dünne Wände': 'Thin walls',
    'Blau = dünner als die Grenze (gemessen senkrecht zur Oberfläche).': 'Blue = thinner than the limit (measured perpendicular to the surface).',
    'Überhangfläche: {a} cm²': 'Overhang area: {a} cm²',
    'Zu dünn: {a} cm² · dünnste Stelle ≈ {d}': 'Too thin: {a} cm² · thinnest spot ≈ {d}',
    'Wandstärken: Suchbaum …': 'Wall thickness: building search tree …',
    'Wandstärken prüfen … {p} %': 'Checking wall thickness … {p} %',
    'Kanten bei großen Modellen dauern etwas …': 'Edges take a moment on large models …',
    'offene Kante (Loch)': 'open edge (hole)', 'offene Kanten (Löcher)': 'open edges (holes)',
    'non-manifold Kante': 'non-manifold edge', 'non-manifold Kanten': 'non-manifold edges',
    'Kante an verdrehter Fläche': 'edge at a flipped face', 'Kanten an verdrehten Flächen': 'edges at flipped faces',
    'Dreiecke ohne Fläche (harmlos)': 'triangles without area (harmless)',
    'Flächen zeigen nach innen': 'faces point inwards',
    '✓ geschlossen, keine Fehler': '✓ closed, no errors',
    'Sehr großes Modell – nicht geprüft.': 'Very large model – not checked.',
    'nicht geprüft (sehr groß)': 'not checked (very large)',
    'Achtung – Fehler im Mesh: {s}. Markiert, Details unter „Prüfen“.': 'Warning – mesh errors: {s}. Highlighted, details under “Check”.',
    '⚠ Mesh-Fehler – siehe „Prüfen“': '⚠ Mesh errors – see “Check”',
    'Reparieren': 'Repair',
    'Flächen vereinfachen': 'Simplify flat areas',
    'Abweichung': 'Deviation',
    'Erlaubte Abweichung beim Vereinfachen. Kleine Werte fassen nur wirklich ebene Flächen zusammen, größere auch fast ebene.':
      'Allowed deviation when simplifying. Small values merge only truly flat areas, larger ones nearly flat areas too.',
    'Vereinfache Flächen …': 'Simplifying flat areas …',
    'Vereinfachen fehlgeschlagen: {e}': 'Simplifying failed: {e}',
    'Modell zu groß zum Vereinfachen am Handy.': 'Model too large to simplify on the phone.',
    'Keine ebenen Flächen zum Vereinfachen gefunden.': 'No flat areas to simplify.',
    'Dreiecke: {a} → {b}': 'Triangles: {a} → {b}',
    'vereinfacht und/oder neu ausgerichtet': 'simplified and/or re-oriented',
    '„Reparieren“ ändert nur die Anzeige hier – die Originaldatei bleibt. Ergebnis mit „Als STL speichern“ (Ansicht) sichern.':
      '“Repair” only changes the model shown here – the original file stays. Keep the result with “Save as STL” (View).',
    'Keine Fehler gefunden – nichts zu reparieren.': 'No errors found – nothing to repair.',
    'Modell zu groß für die Reparatur am Handy.': 'Model too large to repair on the phone.',
    'Repariere Mesh …': 'Repairing mesh …',
    'Punkte verschweißen …': 'Welding points …', 'Müll-Dreiecke entfernen …': 'Removing junk triangles …',
    'Körper trennen …': 'Separating bodies …', 'Flächen ausrichten …': 'Orienting faces …', 'Löcher schließen …': 'Closing holes …',
    'Änderungen speichern?': 'Save changes?',
    'repariert und/oder neu ausgerichtet': 'repaired and/or re-oriented', 'neu ausgerichtet': 're-oriented',
    '„{f}“ wurde {w}. Als STL speichern, bevor das neue Modell geladen wird?': '“{f}” was {w}. Save it as STL before the new model is loaded?',
    'Verwerfen': 'Discard',
    'Reparatur fehlgeschlagen: {e}': 'Repair failed: {e}',
    'Loch geschlossen': 'hole closed', 'Löcher geschlossen': 'holes closed',
    'Fläche gedreht': 'face flipped', 'Flächen gedreht': 'faces flipped',
    'Dreieck entfernt': 'triangle removed', 'Dreiecke entfernt': 'triangles removed',
    'Kante getrennt': 'edge separated', 'Kanten getrennt': 'edges separated',
    'Repariert: {s}': 'Repaired: {s}',
    'noch übrig: {s}': 'still left: {s}',
    'keine Fehler mehr.': 'no errors left.',

    // --- info sheet ---
    'Modell': 'Model',
    'Material (massiv gerechnet)': 'Material (solid)',
    '1,75 mm': '1.75 mm', '2,85 mm': '2.85 mm',
    'Drucker': 'Printer',
    'H2D (eine Düse)': 'H2D (single nozzle)',
    'Eigener Drucker …': 'Own printer …', 'Eigener Drucker': 'Own printer',
    'Eigenen Drucker löschen': 'Delete own printer',
    'Hersteller (z. B. Sovol)': 'Manufacturer (e.g. Sovol)', 'Modell (z. B. SV08)': 'Model (e.g. SV08)',
    'X (mm)': 'X (mm)', 'Y (mm)': 'Y (mm)', 'Höhe Z (mm)': 'Height Z (mm)',
    'Speichern': 'Save',
    'X × Y = Druckbett (nutzbare Fläche), Z = maximale Druckhöhe.': 'X × Y = usable bed area, Z = maximum print height.',
    'Bitte Hersteller, Modell und alle drei Maße angeben.': 'Please enter manufacturer, model and all three dimensions.',
    'Drucker gespeichert': 'Printer saved', 'Eigener Drucker gelöscht': 'Own printer deleted',
    'Gewicht/Länge gelten für 100 % Füllung – echte Drucke wiegen je nach Infill deutlich weniger.':
      'Weight/length assume 100 % infill – real prints weigh much less depending on infill.',
    'Breite (X)': 'Width (X)', 'Tiefe (Y)': 'Depth (Y)', 'Höhe (Z)': 'Height (Z)',
    'Volumen': 'Volume', 'Oberfläche': 'Surface', 'Dreiecke': 'Triangles', 'Mesh': 'Mesh',
    '{v} von {n} sichtbar': '{v} of {n} visible',
    'Gewicht {m} (ρ {r})': 'Weight {m} (ρ {r})',
    'Filamentlänge': 'Filament length',
    'Sprache': 'Language', 'Automatisch': 'Automatic',
    'Version': 'Version',

    // --- dimensions badge ---
    '✓ passt für {p}': '✓ fits {p}',
    '✓ passt um 90° gedreht für {p}': '✓ fits {p} rotated by 90°',
    '✗ zu groß für {p}': '✗ too big for {p}',

    // --- section ---
    'Position': 'Position',
    'Höhe': 'Height', 'X ab links': 'X from left', 'Y ab hinten': 'Y from back', 'Tiefe ab hinten': 'Depth from back',
    'aus': 'off',
    'Z von oben, X von rechts, Y von vorne. „Ansicht“ schneidet quer zur aktuellen Blickrichtung – danach kannst du das Modell frei drehen. Innenseiten erscheinen dunkelrot.':
      'Z from above, X from the right, Y from the front. “View” cuts across the current viewing direction – afterwards you can rotate the model freely. Inner faces appear dark red.',

    // --- files ---
    'Zuletzt geöffnet': 'Recently opened',
    'Liste leeren': 'Clear list',
    'Noch keine Dateien.': 'No files yet.',
    'Entfernen': 'Remove',
    '{n} Dreiecke · {v} cm³': '{n} triangles · {v} cm³',
    ' · {n} Teile': ' · {n} parts',
    'Teil {n}': 'Part {n}',
    'Körper {n}': 'Body {n}',
    '{f} wird umgerechnet …': 'Converting {f} …',
    '{f} konnte nicht gelesen werden': '{f} could not be read',
    'CAD-Import fehlgeschlagen': 'CAD import failed',
    'Keine Geometrie in der Datei gefunden.': 'No geometry found in the file.',
    'Fehler: {e}': 'Error: {e}',
    'Gespeicherte Ausrichtung übernommen': 'Saved orientation applied',
    'OBJ: Achsen ggf. mit „Ausrichten“ drehen': 'OBJ: rotate the axes with “Orientation” if needed',
    'Geteilte Datei nicht gefunden': 'Shared file not found',
    'Teilen fehlgeschlagen: {e}': 'Sharing failed: {e}',
    'STL in „Downloads“ gespeichert': 'STL saved to “Downloads”',

    // --- taps ---
    'Fläche liegt auf dem Bett': 'Face is on the bed',
    'Fläche antippen, die unten liegen soll': 'Tap the face that should be at the bottom',
    'Zwei Punkte antippen (rastet an Ecken ein)': 'Tap two points (snaps to corners)',

    // --- printing (Print Bridge) ---
    'Verbinden': 'Connect', 'Abbrechen': 'Cancel',
    'Stützen': 'Supports', 'Profil': 'Profile', 'Aus': 'Off', 'Normal': 'Normal',
    'Brim': 'Brim', 'Auto': 'Auto', 'Außen': 'Outer', 'Infill': 'Infill', 'Wände': 'Walls',
    'Slicen': 'Slice',
    'Wirklich drucken?': 'Really print?', 'G-Code': 'G-code',
    'Orca-Server nicht erreichbar – WLAN/VPN an? Zertifikat installiert?': 'Orca server not reachable – Wi-Fi/VPN on? Certificate installed?',
    'Verbindung fehlgeschlagen: {e}': 'Connection failed: {e}',
    'Mit dem Orca-Server verbunden': 'Connected to the Orca server',
    'Slicen fehlgeschlagen: {e}': 'Slicing failed: {e}',
    'Druckzeit': 'Print time', 'Filament': 'Filament', 'Schichten': 'Layers', 'Datei': 'File',
    'Druck auf {p} gestartet': 'Print started on {p}',
    'Auf {p} geladen': 'Uploaded to {p}',
    'Senden fehlgeschlagen: {e}': 'Upload failed: {e}',
  },
};

// Active language, decided once at startup:
// saved choice -> phone language -> English if we have no dictionary for it.
export const LANG = (() => {
  let l = 'auto';
  try { l = localStorage.getItem(LANG_KEY) || 'auto'; } catch { /* ignore */ }
  if (l === 'auto') l = (navigator.language || 'de').slice(0, 2).toLowerCase();
  return (l === 'de' || I18N[l]) ? l : 'en';
})();
export const LOCALE = LANG === 'de' ? 'de-DE' : 'en-GB';   // number and date format
document.documentElement.lang = LANG;

/** The saved choice ('auto', 'de', 'en') for the language selector. */
export function savedLang() {
  try { return localStorage.getItem(LANG_KEY) || 'auto'; } catch { return 'auto'; }
}
/** Save and reload – simplest way to rebuild everything in the new language. */
export function setLang(l) {
  try { localStorage.setItem(LANG_KEY, l); } catch { /* ignore */ }
  location.reload();
}

// Keys are compared with collapsed whitespace, so line breaks inside the
// HTML source don't matter.
const norm = s => s.replace(/\s+/g, ' ').trim();
const DICT = {};
for (const [k, v] of Object.entries(I18N[LANG] || {})) DICT[norm(k)] = v;

/** t = "translate": look up the German key, then fill {name} placeholders. */
/** More translations at run time (the Print Bridge adds those of its slicer). */
export function addTranslations(lang, dict) {
  if (lang === LANG) for (const [k, v] of Object.entries(dict)) DICT[norm(k)] = v;
}

export function t(key, params) {
  let s = (LANG !== 'de' && DICT[norm(key)]) || key;
  if (params) s = s.replace(/\{(\w+)\}/g, (m, k) => (params[k] ?? m));
  return s;
}

/** Translate fixed texts (and placeholder/title attributes) below root. */
export function translateNode(root) {
  if (LANG === 'de') return;
  const nodes = [];
  if (root.nodeType === 3) nodes.push(root);
  else {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) nodes.push(walk.currentNode);
  }
  for (const n of nodes) {
    const key = norm(n.nodeValue);
    if (key && DICT[key]) n.nodeValue = n.nodeValue.replace(n.nodeValue.trim(), DICT[key]);
  }
  if (root.querySelectorAll) {
    for (const el of [root, ...root.querySelectorAll('[placeholder],[title]')]) {
      for (const a of ['placeholder', 'title']) {
        const v = el.getAttribute?.(a);
        if (v && DICT[norm(v)]) el.setAttribute(a, DICT[norm(v)]);
      }
    }
  }
}

/** Translate the whole page now and everything added later. */
export function startTranslating() {
  if (LANG === 'de') return;
  translateNode(document.body);
  new MutationObserver(list => {
    for (const m of list) m.addedNodes.forEach(n => translateNode(n));
  }).observe(document.body, { childList: true, subtree: true });
}
