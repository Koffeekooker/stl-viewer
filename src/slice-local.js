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
//  e.g. U1, MINI) are offered too, but only "Am Server slicen" works for them.
//  Sending goes through the Print Bridge service on the Mac
//  (POST /api/gcode, then /api/jobs/{job}/send), because a page on
//  HTTPS may not talk to PrusaLink (plain HTTP) directly.
// =====================================================================
import { BufferAttribute, BufferGeometry, DoubleSide, DirectionalLight, HemisphereLight, MathUtils, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { addTranslations } from './i18n.js';
import { storeKey } from './storage.js';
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
  ...Object.fromEntries(STAGES.map(([e, de]) => [de, e.replace(/:$/, '')])),
  'Profilwerte': 'Profile values', 'Profilwerte geladen': 'Profile values loaded', 'oben': 'top', 'unten': 'btm', 'fest': 'fixed',
  'Bett von Hand – im Profil {f} / {o} °C.': 'Bed set by hand – profile: {f} / {o} °C.',
  'Düse von Hand – im Profil {f} / {o} °C.': 'Nozzle set by hand – profile: {f} / {o} °C.',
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
 * Returns { open, invalidate, refreshPrinters }.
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
    #printLocal .nBtns .chip { padding: 11px 4px; white-space: nowrap; }
    #printLocal .nBtns .chip.main { background: var(--accent); border-color: var(--accent); color: #fff; }</style>`);
  const root = $('#printLocal');
  const KEPT = ['printer', 'process', 'filament'];      // see load(); must be defined before it is called
  let S = null;              // slicer-settings.js (printers, profiles, defaults)
  let client = null;         // minislicer-client.js
  let result = null;         // { gcode, stats, seconds, where, name, file, process, settings, machine, job, jobPrinter, parsed }
  let running = false;
  let preview = null;
  const st = load();         // { settings, sel, mac: { id: { process, filament } } }
  st.mac ||= {};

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
      const keep = { sel: st.sel, mac: st.mac, settings: Object.fromEntries(KEPT.map(k => [k, st.settings?.[k]])) };
      localStorage.setItem(KEY, JSON.stringify(keep));
    } catch { /* ignore */ }
  }
  /** the values that "Profil laden" resets: everything but the choice of printer, profile and filament */
  const valueKeys = () => Object.keys(S.DEFAULTS).filter(k => !KEPT.includes(k));
  const dirty = () => !!S && valueKeys().some(k => st.settings[k] !== S.DEFAULTS[k]);
  const resetValues = () => { for (const k of valueKeys()) st.settings[k] = S.DEFAULTS[k]; };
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
  const macPrinters = () => (mac.info()?.printers || []).filter(p => !p.error);
  const localMachines = () => Object.values(S.PRINTERS).map(P => P.machine);
  /** "CORE One L · HF 0,4 mm" -> "CORE One L HF" (all have a 0.4 nozzle) */
  const shortLabel = l => l.replace(' ·', '').replace(/ 0,4 mm$/, '');
  /** dropdown entries: [key, label]; key = slicer printer key or "mac:<id>" */
  function printerChoices() {
    const own = Object.keys(S.PRINTERS).map(k => [k, shortLabel(S.PRINTERS[k].label)]);
    const macOnly = macPrinters().filter(p => !localMachines().includes(p.machine))
      .map(p => ['mac:' + p.id, t('{p} · nur Server', { p: p.name })]);
    return own.concat(macOnly);
  }
  /** the selected key; a Mac printer while not connected falls back to the slicer's printer */
  const sel = () => printerChoices().some(([k]) => k === st.sel) ? st.sel : st.settings.printer;
  const isLocal = () => !sel().startsWith('mac:');
  const printer = () => S.PRINTERS[st.settings.printer];
  const macOnlyPrinter = () => macPrinters().find(p => 'mac:' + p.id === sel());
  const machine = () => isLocal() ? printer().machine : macOnlyPrinter().machine;
  /** printers of config.toml with the selected printer profile */
  const macTargets = () => macPrinters().filter(p => p.machine === machine());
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
    const m = macOnlyPrinter(), mem = st.mac[m.id] || {};
    return { process: m.processes.includes(mem.process) ? mem.process : m.default_process,
             filament: m.filaments.includes(mem.filament) ? mem.filament : m.default_filament };
  }
  /** the phone settings for slicing; temperatures only where the slicer knows the profile */
  const sliceSettings = () => ({ ...st.settings, overAngle: ctx.overAngle(),
    ...(isLocal() ? {} : { bedFirst: null, bedOther: null, nozzleFirst: null, nozzleOther: null }) });

  function build() {
    st.settings = S.normalize(st.settings);
    const s = st.settings, P = printer(), local = isLocal();
    const seg = (attr, vals, show) => `<div class="seg">${vals.map(v =>
      `<button class="chip" type="button" data-${attr}="${escapeHtml(String(v))}">${escapeHtml(show(v))}</button>`).join('')}</div>`;
    const lastOf = a => a[a.length - 1];
    const pr = presets();
    const procs = local ? P.processes : macOnlyPrinter().processes;
    const fils = local ? S.FILAMENTS : macOnlyPrinter().filaments;
    const [lo, hi] = S.SHELL_RANGE, shells = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
    const box = (inner, cls = '') => `<span class="lsS ${cls}">${inner}</span>`;
    const shellSel = (id, v, word) => box(`<select id="${id}" aria-label="${escapeHtml(t(word))}"><option value=""></option>${options(shells, v ?? '', n => `${t(word)} ${n}`)}</select>`);
    const temp = (word, f, o) => `<span class="lsT">${escapeHtml(t(word))}<input id="${f}" inputmode="numeric" autocomplete="off" aria-label="${escapeHtml(t(word))} ${escapeHtml(t('1. Schicht'))}">/<input id="${o}" inputmode="numeric" autocomplete="off" aria-label="${escapeHtml(t(word))} ${escapeHtml(t('danach'))}"></span>`;
    shownChoices = JSON.stringify(printerChoices());
    root.innerHTML = `
      <h3 class="nHead">Slicen<button class="nAdd" type="button" id="lsLoad">↺ ${escapeHtml(t('Profilwerte'))}</button></h3>
      <div class="ng">
      <span>Drucker</span><div>${box(`<select id="lsPrn">${printerChoices().map(([k, l]) =>
        `<option value="${escapeHtml(k)}" ${k === sel() ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select><span id="lsStat"></span>`)}<div id="lsBar"></div></div>
      <span>Profil</span>${box(`<select id="lsProc">${options(procs, pr.process, S.processLabel)}</select>`)}
      <span>Filament</span>${box(`<select id="lsFil">${options(fils, local ? s.filament : pr.filament)}</select>`)}
      ${local ? `<span>Temp.</span><div class="lsF">${temp('Düse', 'lsNozF', 'lsNozO')}${temp('Bett', 'lsBedF', 'lsBedO')}</div>
      <p class="hint" id="lsNozHint"></p><p class="hint" id="lsBedHint"></p>` : ''}
      <span>Wände</span><div class="lsF">${box(`<select id="lsWalls">${options(WALLS, s.walls)}</select>`)}${shellSel('lsTop', s.top, 'oben')}${shellSel('lsBottom', s.bottom, 'unten')}</div>
      <p class="hint" id="lsShellHint"></p>
      <span>Infill</span><div class="lsF">${box(`<select id="lsInfill">${options(INFILL, s.infill, v => `${v} %`)}</select>`)}
        ${box(`<select id="lsPat">${options(S.INFILL_PATTERNS, s.pattern, v => PATTERN_TEXT[v] || v)}</select><span id="lsPatIc" aria-hidden="true"></span>`, 'w2')}</div>
      <span>Brim</span>${seg('lsbrim', S.BRIM_WIDTHS, v => !v ? t('Aus') : v === lastOf(S.BRIM_WIDTHS) ? `${v} mm` : String(v))}
      <span class="lsGapRow">Abstand</span><div class="lsGapRow" id="lsGapRow">${seg('lsgap', S.BRIM_GAPS, v => v === lastOf(S.BRIM_GAPS) ? `${fmt(v, 1)} mm` : fmt(v, 1))}</div>
      <span>Stützen</span>${seg('lssup', ['off', 'bed', 'everywhere'], v => t({ off: 'Aus', bed: 'Vom Bett', everywhere: 'Überall' }[v]))}
      <p class="hint" id="lsSupHint"></p>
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
    $('#lsPrn').onchange = async () => {
      const k = $('#lsPrn').value;
      if (k === sel()) return;
      if (!(await confirmDiscard())) { $('#lsPrn').value = sel(); return; }
      st.sel = k;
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
      const proc = $('#lsProc').value, fil = $('#lsFil').value;
      if (proc === pr.process && fil === oldFil) return;
      if (!(await confirmDiscard())) { $('#lsProc').value = pr.process; $('#lsFil').value = oldFil; return; }
      if (isLocal()) Object.assign(st.settings, { process: proc, filament: fil });
      else st.mac[macOnlyPrinter().id] = { process: proc, filament: fil };
      resetValues();
      save(); build(); invalidate();
    };
    $('#lsProc').onchange = $('#lsFil').onchange = remember;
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
    for (const [attr, key, conv] of [['lsbrim', 'brimWidth', Number],
                                     ['lsgap', 'brimGap', Number], ['lssup', 'supports', String]])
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
    }
    showShells();
  }
  function showShells() {
    if (!$('#lsTop')) return;
    const p = profShells;
    // first entry = the profile's value; the same number chosen by hand is marked "fest" (see lsShellHint)
    for (const [id, word, n] of [['#lsTop', 'oben', p?.top], ['#lsBottom', 'unten', p?.bottom]])
      for (const o of $(id).options)
        o.textContent = `${t(word)} ${o.value === '' ? n ?? 'auto' : o.value}${o.value !== '' && Number(o.value) === n ? ' ' + t('fest') : ''}`;
    const s = st.settings;
    $('#lsTop').classList.toggle('on', s.top !== null);
    $('#lsBottom').classList.toggle('on', s.bottom !== null);
    $('#lsShellHint').textContent = s.top === null && s.bottom === null ? ''
      : t('Feste Anzahl – die Mindestdicke aus dem Profil ({t} / {b} mm) gilt dann nicht.',
        { t: p ? fmt(p.topMm, 1) : '–', b: p ? fmt(p.bottomMm, 1) : '–' });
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
    $('#lsLoad').disabled = !dirty();
    const mark = (attr, v) => $$(`[data-${attr}]`).forEach(b => b.classList.toggle('on', b.dataset[attr] === String(v)));
    mark('lsbrim', s.brimWidth); mark('lsgap', s.brimGap); mark('lssup', s.supports);
    $('#lsPatIc').innerHTML = INFILL_ICONS[s.pattern] || '';
    $$('.lsGapRow').forEach(e => { e.style.display = s.brimWidth > 0 ? '' : 'none'; });
    $('#lsSupHint').textContent = s.supports === 'off' ? '' :
      t('Organische Stützen ab {w}° Überhang – wie unter Prüfen → Überhang eingestellt.', { w: ctx.overAngle() });
    const local = isLocal(), can = canMac();
    $('#lsIso').style.display = !local || self.crossOriginIsolated ? 'none' : 'block';
    $('#lsIsoText').textContent = t(FIRST[firstState]);
    $('#lsReload').style.display = firstState === 'ready' ? '' : 'none';
    $('#lsSlice').disabled = !local;      // on the first start it stays active and explains (run)
    $('#lsMac').disabled = !can;
    $('#lsWhereHint').textContent = !local ? t('Dieser Drucker wird nur am Orca-Server gesliced.')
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

  let loading = null;
  async function open() {
    if (S) ctx.setPrinterBed(bedOf());
    if (!S) {
      loading ||= import(/* the slicer is not part of app.js */ base() + 'slicer-settings.js');
      try {
        S = await loading;
      } catch (e) {
        loading = null;
        root.innerHTML = `<p class="hint">${escapeHtml(t('Dieser Browser kann den Slicer nicht starten ({e}). Nötig ist Chrome 133 oder neuer.', { e: e.message }))}</p>`;
        return;
      }
      build();
      refreshPrinters();
      ctx.setPrinterBed(bedOf());
    } else marks();
  }

  // ---------- printers or their status changed ----------
  let shownChoices = '';
  function refreshPrinters() {
    if (!S || !$('#lsPrn')) return;
    // the server's printers arrived (or changed): rebuild the dropdown, keep a result
    if (JSON.stringify(printerChoices()) !== shownChoices) {
      const keep = result;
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
    thumbRenderer ||= new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    const r = thumbRenderer;
    r.setPixelRatio(1);
    r.setClearColor(0x000000, 0);
    const scene = new Scene();
    scene.add(new HemisphereLight(0xffffff, 0x404858, 1.6));
    const sun = new DirectionalLight(0xffffff, 2.0);
    scene.add(sun);
    // both sides: models with flipped triangles still look solid
    const mat = new MeshStandardMaterial({ color: 0xff8a1f, roughness: 0.55, metalness: 0.05, side: DoubleSide });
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
    if (!ctx.content() || running || !S || !isLocal()) return;
    if (!self.crossOriginIsolated) { marks(); explainFirstStart(); return; }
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
      const settings = sliceSettings();
      const stl = await ctx.exportSTL().arrayBuffer();
      // very large models: warn before slicing instead of running out of memory halfway
      const warn = memoryWarning(triangleCount(stl), navigator.deviceMemory);
      if (warn) {
        busy.hide();
        const go = await ask(t('Sehr großes Modell'),
          t('Das Modell hat {n} Mio. Dreiecke. Das Slicen braucht dafür mindestens etwa {gb} GB Speicher, dieses Gerät meldet {dev} GB. Es kann scheitern. Sicherer ist, das Modell vorher zu vereinfachen oder am Server zu slicen.',
            { n: (triangleCount(stl) / 1e6).toFixed(1), gb: warn.gb.toFixed(1), dev: warn.deviceGB }),
          [{ id: 'cancel', label: t('Abbrechen') }, { id: 'go', label: t('Trotzdem slicen'), main: true }]);
        if (go !== 'go') throw Object.assign(new Error('canceled'), { canceled: true });
        await busy.show(t('Slicen …'), 0);
      }
      // sizes of the printer profile (most Prusa printers share S.THUMBNAILS)
      const thumbnails = renderThumbnails(stl, S.thumbnailSizes ? S.thumbnailSizes(st.settings.printer) : S.THUMBNAILS);
      const name = stlName();
      busy.set(t('Slicen …'), 0);
      const r = await client.slice({
        stl, name, settings, thumbnails,
        onProgress: (p, text) => { if (!canceled) busy.set(`${t(stage(text))} … ${p} %`, p / 100); },
      });
      result = { ...r, where: 'local', name, file: null, process: settings.process, settings,
                 machine: machine(), job: null, jobPrinter: null, parsed: null };
      showResult();
    } catch (e) {
      if (e.canceled || canceled) toast(t('Slicen abgebrochen'));
      else {
        console.warn('slicing failed:', e.message);
        toast(t('Slicen fehlgeschlagen: {e}', { e: e.message.split('\n')[0].replace(/^error: /, '') }));
      }
    } finally {
      running = false;
      cancelBtn.style.display = 'none';
      busy.hide();
    }
  }

  // ---------- slicing on the Mac (OrcaSlicer, same Orca settings) ----------
  async function runMac() {
    if (!ctx.content() || running || !S) return;
    if (!mac.configured()) { mac.showSetup(); return; }
    if (!mac.info() && !(await mac.connect())) return;
    if (!canMac()) { marks(); toast(t('Am Server slicen: dieser Drucker fehlt in der Server-Konfiguration (config.toml).')); return; }
    const m = macTargets()[0], mach = machine();
    running = true;
    invalidate();
    const settings = sliceSettings(), pr = presets(), name = stlName();
    const fd = new FormData();
    const stl = ctx.exportSTL();
    fd.append('model', stl, name);
    // Orca on the Mac writes no display thumbnails: render them here (sizes of the printer
    // profile, from /api/info) and send them along as raw RGBA, rows bottom-up as Orca keeps them
    const sizes = (m ? m.thumbnails || [] : S.thumbnailSizes(st.settings.printer)).map(([w, h]) => [w, h]);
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
    fd.append('filament', pr.filament);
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
                 file: r.file, process: pr.process, settings, machine: mach, job: r.job, jobPrinter: m?.id || '', parsed: null };
      showResult();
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
      [t('Schichten'), stats.layers ?? '–'],
      [t('Düse (1. Schicht / danach)'), stats.nozzleFirst != null ? `${stats.nozzleFirst} / ${stats.nozzleOther} °C` : '–'],
      [t('Bett (1. Schicht / danach)'), stats.bedFirst != null ? `${stats.bedFirst} / ${stats.bedOther} °C` : '–'],
      [t('Rechenzeit'), `${fmt(result.seconds, 1)} s · ${t(result.where === 'mac' ? 'Orca-Server' : 'Handy')}`],
    ].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
    $('#lsResHint').textContent = result.where === 'mac' && !/; thumbnail\w* begin /.test(result.gcode.slice(0, 200000))
      ? t('Vom Orca-Server ohne Vorschaubilder fürs Druckerdisplay.') : '';
    $('#lsSum').innerHTML = `<b>${fmtTime(result.timeS)}</b><span>${stats.filamentG != null ? fmt(stats.filamentG, 1) + ' g' : ''}</span><span>${stats.layers != null ? escapeHtml(t('{n} Schichten', { n: stats.layers })) : ''}</span>`;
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
    preview.show(result.parsed, fileName(), bedOf());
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
    const c = await printers.choose(r.machine, own ? shortLabel(own.label) : macOnlyPrinter()?.name || r.machine);
    if (!c) return;
    const pid = c.printer.id || '';           // printer of config.toml, '' = one from the app
    running = true;
    await busy.show(t('Sende an den Server …'));
    try {
      if (!r.job || (pid && r.jobPrinter !== pid)) {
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
    if (!S) return;
    resetValues();
    save();
    if ($('#lsSlice')) build();
    invalidate();
  }

  return { open, invalidate, refreshPrinters, newModel };
}
