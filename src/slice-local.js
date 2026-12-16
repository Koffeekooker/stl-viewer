// =====================================================================
//  "Hier rechnen": slicing on the phone with the Mini-Slicer – the
//  OrcaSlicer 2.5.3 core as WebAssembly (repository print-bridge, folder
//  slicer/). Only built into the Print Bridge (imported by print.js).
//
//  The slicer files live in vendor/slicer/ of the Print Bridge (about
//  14 MB). They are loaded on the first slice and kept offline by the
//  service worker (sw-slicer.js), which also sends the headers for
//  cross-origin isolation that the slicer's threads need.
//
//  The phone settings of the Lastenheft (version 1.1: printer, process
//  profile, filament, walls, infill + pattern, brim, supports); everything
//  else, layer heights included, comes unchanged from Orca's system profiles.
//  Sending goes through the Print Bridge service on the Mac
//  (POST /api/gcode, then /api/jobs/{job}/send), because a page on
//  HTTPS may not talk to PrusaLink (plain HTTP) directly.
// =====================================================================
import { BufferAttribute, BufferGeometry, DoubleSide, DirectionalLight, HemisphereLight, MathUtils, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { addTranslations } from './i18n.js';
import { initGcodePreview, parseGcode } from './gcode-preview.js';
import { INFILL_ICONS } from './slicer-icons.js';

const base = () => new URL('vendor/slicer/', document.baseURI).href;
const KEY = 'printbridge.minislicer';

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

// English texts (a function, so that the STL Viewer build drops them)
const en = () => ({
  'Hier rechnen': 'Slice here', 'An Mac senden': 'Send to Mac',
  'Drucker': 'Printer', 'Profil': 'Profile', 'Filament': 'Filament',
  'Bett': 'Bed', '1. Schicht': '1st layer', 'danach': 'then',
  'Betttemperatur aus dem Filamentprofil.': 'Bed temperature from the filament profile.',
  'Betttemperatur von Hand – im Filamentprofil: {f} / {o} °C.': 'Bed temperature set by hand – filament profile: {f} / {o} °C.',
  'Bett (1. Schicht / danach)': 'Bed (1st layer / then)',
  'Wände': 'Walls', 'Infill': 'Infill', 'Muster': 'Pattern', 'Brim': 'Brim', 'Abstand': 'Gap', 'Stützen': 'Supports',
  'Aus': 'Off', 'Vom Bett': 'From bed', 'Überall': 'Everywhere',
  'Slicen starten': 'Start slicing',
  'Organische Stützen ab {w}° Überhang – wie unter Prüfen → Überhang eingestellt.':
    'Organic supports from {w}° overhang – as set under Check → Overhang.',
  'Gesliced wird auf dem Handy, das Modell so, wie es hier liegt, in der Mitte des Druckbetts. Schichthöhen kommen aus dem Profil.':
    'Sliced on the phone, the model as it is shown here, in the middle of the bed. Layer heights come from the profile.',
  'Dieser Drucker ist nicht in der Mac-Konfiguration (config.toml) – G-Code herunterladen und am Drucker laden.':
    'This printer is not in the Mac configuration (config.toml) – download the G-code and load it on the printer.',
  'Vorschau': 'Preview', 'G-Code herunterladen': 'Download G-code',
  'An Drucker senden': 'Send to printer', 'Senden und drucken': 'Send and print', 'Wirklich drucken?': 'Really print?',
  'Rechenzeit': 'Slicing time', 'Druckzeit': 'Print time', 'Schichten': 'Layers',
  'Slicer wird geladen …': 'Loading the slicer …', 'Abbrechen': 'Cancel', 'Breche ab …': 'Canceling …',
  'Slicen abgebrochen': 'Slicing canceled',
  'Slicen fehlgeschlagen: {e}': 'Slicing failed: {e}',
  'Dieser Browser kann den Slicer nicht starten ({e}). Nötig ist Chrome 133 oder neuer.':
    'This browser cannot run the slicer ({e}). Chrome 133 or newer is needed.',
  'Der Slicer braucht einmal einen Neustart der App, damit er mehrere Rechenkerne nutzen darf.':
    'The slicer needs the app to restart once, so it may use several processor cores.',
  'Neu laden': 'Reload',
  'Zum Senden mit dem Mac verbinden (⚙ Verbindung).': 'To send, connect to the Mac (⚙ Connection).',
  'Sende an den Mac …': 'Sending to the Mac …', 'Sende an den Drucker …': 'Sending to the printer …',
  'Lese G-Code …': 'Reading G-code …',
  'Schicht {n} / {m} · Z {z} mm': 'Layer {n} / {m} · Z {z} mm',
  'Außenwand': 'Outer wall', 'Innenwand': 'Inner wall', 'Massiv': 'Solid', 'Sonstiges': 'Other',
  'Slicen …': 'Slicing …',
  ...Object.fromEntries(STAGES.map(([e, de]) => [de, e.replace(/:$/, '')])),
});

/**
 * ctx: helpers from the viewer (see print.js) plus overAngle().
 * mac: { api, info, connect, showSetup } from print.js – the Mac connection.
 * Returns { open, invalidate, refreshPrinters }.
 */
export function initLocalSlicer(ctx, mac) {
  const { $, $$, toast, fmt, escapeHtml, t, busy } = ctx;
  addTranslations('en', en());
  // infill pictures in the pattern chips (print build only, so not in index.html)
  document.head.insertAdjacentHTML('beforeend',
    '<style>.lsPatIc svg{width:22px;height:22px;vertical-align:-6px;margin-right:5px}</style>');
  const root = $('#printLocal');
  let S = null;              // slicer-settings.js (printers, profiles, defaults)
  let client = null;         // minislicer-client.js
  let result = null;         // { gcode, stats, seconds, name, settings, job, jobPrinter, parsed }
  let running = false;
  let preview = null;
  const st = load();

  function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* ignore */ } }

  // ---------- panel ----------
  const options = (vals, cur, show = v => v) =>
    vals.map(v => `<option value="${escapeHtml(String(v))}" ${String(v) === String(cur) ? 'selected' : ''}>${escapeHtml(String(show(v)))}</option>`).join('');
  const mm = v => `${fmt(v, 2)} mm`;

  const printer = () => S.PRINTERS[st.settings.printer];

  function build() {
    st.settings = S.normalize(st.settings);
    const s = st.settings, P = printer();
    const chips = (attr, vals, show) => vals.map(v =>
      `<button class="chip" data-${attr}="${escapeHtml(String(v))}">${show(v)}</button>`).join('');
    root.innerHTML = `
      <div class="row"><span class="lbl">Drucker</span><select id="lsPrn" style="flex:1">${options(Object.keys(S.PRINTERS), s.printer, k => S.PRINTERS[k].label)}</select></div>
      <div class="row"><span class="lbl">Profil</span><select id="lsProc" style="flex:1">${options(P.processes, s.process, S.processLabel)}</select></div>
      <div class="row"><span class="lbl">Filament</span><select id="lsFil" style="flex:1">${options(S.FILAMENTS, s.filament)}</select></div>
      <div class="row"><span class="lbl">Bett</span>
        <span class="lbl" style="min-width:0">1. Schicht</span><input class="txt" id="lsBedF" inputmode="numeric" autocomplete="off" style="width:58px">
        <span class="lbl" style="min-width:0">danach</span><input class="txt" id="lsBedO" inputmode="numeric" autocomplete="off" style="width:58px">
        <span>°C</span><button class="chip" id="lsBedReset" style="display:none">Profil</button></div>
      <p class="hint" id="lsBedHint"></p>
      <div class="row"><span class="lbl">Wände</span><select id="lsWalls">${options(WALLS, s.walls)}</select>
        <span class="lbl" style="min-width:0">Infill</span><select id="lsInfill">${options(INFILL, s.infill, v => `${v} %`)}</select></div>
      <div class="row"><span class="lbl">Muster</span>
        ${chips('lspat', S.INFILL_PATTERNS, v => `<span class="lsPatIc" aria-hidden="true">${INFILL_ICONS[v] || ''}</span>${escapeHtml(PATTERN_TEXT[v] || v)}`)}</div>
      <div class="row"><span class="lbl">Brim</span>
        ${chips('lsbrim', S.BRIM_WIDTHS, v => v ? `${v} mm` : escapeHtml(t('Aus')))}</div>
      <div class="row" id="lsGapRow"><span class="lbl">Abstand</span>
        ${chips('lsgap', S.BRIM_GAPS, v => `${fmt(v, 1)} mm`)}</div>
      <div class="row"><span class="lbl">Stützen</span>
        <button class="chip" data-lssup="off">Aus</button><button class="chip" data-lssup="bed">Vom Bett</button>
        <button class="chip" data-lssup="everywhere">Überall</button></div>
      <p class="hint" id="lsSupHint"></p>
      <div id="lsIso" style="display:none"><p class="hint">Der Slicer braucht einmal einen Neustart der App, damit er mehrere Rechenkerne nutzen darf.</p>
        <div class="row" style="margin-top:8px"><button class="chip" id="lsReload">Neu laden</button></div></div>
      <div class="row" style="margin-top:10px"><button class="chip on big2" id="lsSlice">Slicen starten</button></div>
      <div id="lsResult" style="display:none">
        <table class="kv" id="lsResTable"></table>
        <div class="row" style="margin-top:10px">
          <button class="chip" id="lsPreview">Vorschau</button><button class="chip" id="lsDownload">G-Code herunterladen</button></div>
        <div class="row" id="lsPrinterRow"><select id="lsPrinter" class="wide"></select></div>
        <div class="row" id="lsSendRow"><button class="chip" id="lsSend">An Drucker senden</button><button class="chip" id="lsSendPrint">Senden und drucken</button></div>
        <p class="hint" id="lsSendHint"></p>
      </div>
      <p class="hint">Gesliced wird auf dem Handy, das Modell so, wie es hier liegt, in der Mitte des Druckbetts. Schichthöhen kommen aus dem Profil.</p>`;

    const bindSel = (sel, key, conv = Number) => ($(sel).onchange = () => { st.settings[key] = conv($(sel).value); changed(); });
    $('#lsPrn').onchange = () => {
      st.settings.printer = $('#lsPrn').value;
      st.settings.process = '';           // the new printer's default profile
      st.settings.bedFirst = st.settings.bedOther = null;
      save(); build(); invalidate(); refreshPrinters(); ctx.setPrinterBed(printer().bed);
    };
    bindSel('#lsProc', 'process', String);
    $('#lsFil').onchange = () => {           // another material: its own bed temperature again
      Object.assign(st.settings, { filament: $('#lsFil').value, bedFirst: null, bedOther: null });
      changed(); loadBed();
    };
    for (const [sel, key] of [['#lsBedF', 'bedFirst'], ['#lsBedO', 'bedOther']])
      $(sel).onchange = () => {
        const v = parseInt($(sel).value, 10), p = profBed?.[key === 'bedFirst' ? 'first' : 'other'];
        const [lo, hi] = S.BED_RANGE;
        st.settings[key] = Number.isInteger(v) && v >= lo && v <= hi && v !== p ? v : null;
        changed(); showBed();
      };
    $('#lsBedReset').onclick = () => { st.settings.bedFirst = st.settings.bedOther = null; changed(); showBed(); };
    bindSel('#lsWalls', 'walls');
    bindSel('#lsInfill', 'infill');
    for (const [attr, key, conv] of [['lspat', 'pattern', String], ['lsbrim', 'brimWidth', Number],
                                     ['lsgap', 'brimGap', Number], ['lssup', 'supports', String]])
      $$(`[data-${attr}]`).forEach(b => (b.onclick = () => { st.settings[key] = conv(b.dataset[attr]); changed(); }));
    $('#lsSlice').onclick = run;
    $('#lsReload').onclick = () => location.reload();
    $('#lsPreview').onclick = showPreview;
    $('#lsDownload').onclick = download;
    $('#lsSend').onclick = () => send(false);
    $('#lsSendPrint').onclick = armPrint;
    $('#lsPrinter').onchange = () => { st.printer = $('#lsPrinter').value; save(); };
    marks();
    loadBed();
  }

  // ---------- bed temperature: from the filament profile, or typed in ----------
  let profBed = null;
  async function loadBed() {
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
    $('#lsBedReset').style.display = own ? '' : 'none';
    $('#lsBedHint').textContent = !profBed ? '' : own
      ? t('Betttemperatur von Hand – im Filamentprofil: {f} / {o} °C.', { f: p.first, o: p.other })
      : t('Betttemperatur aus dem Filamentprofil.');
  }

  function marks() {
    const s = st.settings;
    const mark = (attr, v) => $$(`[data-${attr}]`).forEach(b => b.classList.toggle('on', b.dataset[attr] === String(v)));
    mark('lspat', s.pattern); mark('lsbrim', s.brimWidth); mark('lsgap', s.brimGap); mark('lssup', s.supports);
    $('#lsGapRow').style.display = s.brimWidth > 0 ? '' : 'none';
    $('#lsSupHint').textContent = s.supports === 'off' ? '' :
      t('Organische Stützen ab {w}° Überhang – wie unter Prüfen → Überhang eingestellt.', { w: ctx.overAngle() });
    $('#lsIso').style.display = self.crossOriginIsolated ? 'none' : 'block';
    $('#lsSlice').disabled = !self.crossOriginIsolated;
  }

  function changed() { save(); marks(); invalidate(); }

  /** The result no longer matches once the model or a setting changed. */
  function invalidate() {
    result = null;
    if ($('#lsResult')) $('#lsResult').style.display = 'none';
  }

  let loading = null;
  async function open() {
    if (S) ctx.setPrinterBed(printer().bed);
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
      ctx.setPrinterBed(printer().bed);
    } else marks();
  }

  // ---------- printers on the Mac that can take this G-code ----------
  function refreshPrinters() {
    if (!S || !$('#lsPrinter')) return;
    const info = mac.info();
    const machine = printer().machine;
    const ps = info ? info.printers.filter(p => p.machine === machine && p.upload !== 'none') : [];
    $('#lsPrinter').innerHTML = ps.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
    if (ps.some(p => p.id === st.printer)) $('#lsPrinter').value = st.printer;
    $('#lsPrinterRow').style.display = ps.length > 1 ? '' : 'none';
    $('#lsSendRow').style.display = info && !ps.length ? 'none' : '';
    $('#lsSendHint').textContent = !info ? t('Zum Senden mit dem Mac verbinden (⚙ Verbindung).')
      : ps.length ? '' : t('Dieser Drucker ist nicht in der Mac-Konfiguration (config.toml) – G-Code herunterladen und am Drucker laden.');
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
    if (!ctx.content() || running || !S) return;
    if (!self.crossOriginIsolated) { marks(); return; }
    running = true;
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
      const settings = { ...st.settings, overAngle: ctx.overAngle() };
      const stl = await ctx.exportSTL().arrayBuffer();
      const thumbnails = renderThumbnails(stl, S.THUMBNAILS);   // same sizes for both printers
      const name = stlName();
      busy.set(t('Slicen …'), 0);
      const r = await client.slice({
        stl, name, settings, thumbnails,
        onProgress: (p, text) => { if (!canceled) busy.set(`${t(stage(text))} … ${p} %`, p / 100); },
      });
      result = { ...r, name, settings, job: null, jobPrinter: null, parsed: null };
      showResult();
    } catch (e) {
      if (e.canceled || canceled) toast(t('Slicen abgebrochen'));
      else toast(t('Slicen fehlgeschlagen: {e}', { e: e.message.split('\n')[0].replace(/^error: /, '') }));
    } finally {
      running = false;
      cancelBtn.style.display = 'none';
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
      [t('Bett (1. Schicht / danach)'), stats.bedFirst != null ? `${stats.bedFirst} / ${stats.bedOther} °C` : '–'],
      [t('Rechenzeit'), `${fmt(result.seconds, 1)} s`],
    ].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
    $('#lsResult').style.display = 'block';
    $('#lsResult').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    resetPrintButton();
    refreshPrinters();
  }

  // ---------- preview, download ----------
  async function showPreview() {
    if (!result) return;
    if (!result.parsed) {
      await busy.show(t('Lese G-Code …'));
      try { result.parsed = parseGcode(result.gcode); } finally { busy.hide(); }
    }
    preview ||= initGcodePreview(ctx);
    preview.show(result.parsed, fileName());
  }

  // Printer-friendly file name, like the Mac service: name_0_20mm_STRUCTURAL.gcode
  const safe = (s, n) => s.replace(/[äöüÄÖÜß]/g, c => ({ ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' }[c]))
    .replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, n) || 'modell';
  const fileName = () => `${safe(result.name.replace(/\.stl$/i, ''), 32)}_${safe(S.processLabel(result.settings.process), 24)}.gcode`;

  function download() {
    if (!result) return;
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(new Blob([result.gcode], { type: 'text/x.gcode' })), download: fileName(),
    });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // ---------- send via the Mac ----------
  async function send(print) {
    if (!result) return;
    if (!mac.info() && !(await mac.connect(true))) { toast(t('Zum Senden mit dem Mac verbinden (⚙ Verbindung).')); mac.showSetup(true); return; }
    refreshPrinters();
    const pid = $('#lsPrinter').value;
    if (!pid) { toast(t('Dieser Drucker ist nicht in der Mac-Konfiguration (config.toml) – G-Code herunterladen und am Drucker laden.')); return; }
    await busy.show(t('Sende an den Mac …'));
    try {
      if (!result.job || result.jobPrinter !== pid) {
        const fd = new FormData();
        fd.append('gcode', new Blob([result.gcode], { type: 'text/x.gcode' }), fileName());
        fd.append('printer', pid);
        fd.append('name', result.name);
        fd.append('process', result.settings.process);
        fd.append('filament', result.settings.filament);
        fd.append('stats', JSON.stringify({ time_s: result.timeS, weight_g: result.stats.filamentG,
          length_m: result.stats.filamentMm != null ? +(result.stats.filamentMm / 1000).toFixed(2) : null, layers: result.stats.layers }));
        const j = await (await mac.api('/api/gcode', { method: 'POST', body: fd })).json();
        result.job = j.job; result.jobPrinter = pid;
      }
      busy.set(t('Sende an den Drucker …'));
      const r = await (await mac.api(`/api/jobs/${result.job}/send`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ print }),
      })).json();
      toast(t(r.started ? 'Druck auf {p} gestartet' : 'Auf {p} geladen', { p: r.printer }));
    } catch (e) {
      toast(t('Senden fehlgeschlagen: {e}', { e: e.message }));
    } finally {
      busy.hide();
    }
  }

  // Starting a print needs a second tap within 4 s – no accidental prints.
  let armTimer = null;
  function resetPrintButton() {
    clearTimeout(armTimer); armTimer = null;
    if (!$('#lsSendPrint')) return;
    $('#lsSendPrint').textContent = t('Senden und drucken');
    $('#lsSendPrint').classList.remove('warn');
  }
  function armPrint() {
    if (!armTimer) {
      $('#lsSendPrint').textContent = t('Wirklich drucken?');
      $('#lsSendPrint').classList.add('warn');
      armTimer = setTimeout(resetPrintButton, 4000);
      return;
    }
    resetPrintButton();
    send(true);
  }

  return { open, invalidate, refreshPrinters };
}
