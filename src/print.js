// =====================================================================
//  Printing module – only built into the "Print Bridge" variant
//  (build.sh --print). The plain STL Viewer does not contain this code.
//
//  Talks to the Print Bridge service on the Mac (repository print-bridge,
//  folder server/): the Mac slices with OrcaSlicer and uploads the G-code
//  to the printer (PrusaLink / Moonraker).
// =====================================================================

import * as THREE from 'three';

/**
 * ctx = what the module needs from the viewer:
 *   $, $$, toast, fmt, escapeHtml – helpers
 *   content()        – the model group (or null)
 *   visibleParts()   – parts currently shown
 *   currentFile()    – { name, size } of the loaded file
 *   closeSheets()
 *   setPrinterBed({ name, x, y, z }) – show this bed in the 3D view
 * Returns { open, invalidate }.
 */
export function initPrint(ctx) {
  const { $, $$, toast, fmt, escapeHtml } = ctx;

  // ---------- UI: bar button + bottom sheet ----------
  const btn = document.createElement('button');
  btn.id = 'bPrint';
  btn.disabled = true;
  btn.innerHTML = '<span>🖨️</span>Drucken';
  $('#bar').appendChild(btn);

  document.body.insertAdjacentHTML('beforeend', `
  <div class="sheet" id="sheetPrint">
    <div id="printSetup" style="display:none">
      <h3>Mit dem Mac verbinden</h3>
      <div class="row"><input class="txt" id="slUrl" placeholder="https://192.168.178.XX:8443" inputmode="url" autocomplete="off"></div>
      <div class="row"><input class="txt" id="slToken" placeholder="Schlüssel aus config.toml" autocomplete="off"></div>
      <div class="row"><button class="chip on" id="slConnect">Verbinden</button><button class="chip" id="slCancel">Abbrechen</button></div>
      <p class="hint">Adresse und Schlüssel zeigt install.sh am Ende an. Unterwegs vorher WireGuard einschalten.</p>
    </div>
    <div id="printMain" style="display:none">
      <h3>Drucken <button class="chip" id="slSettings" style="float:right;padding:4px 10px;font-size:13px">⚙ Verbindung</button></h3>
      <div class="row"><select id="slPrinter" class="wide"></select></div>
      <div class="row"><select id="slProcess" class="wide"></select></div>
      <div class="row"><select id="slFilament" class="wide"></select></div>
      <div class="row"><span class="lbl">Stützen</span>
        <button class="chip" data-sup="profile">Profil</button><button class="chip" data-sup="off">Aus</button>
        <button class="chip" data-sup="normal">Normal</button><button class="chip" data-sup="tree">Baum</button></div>
      <div class="row"><span class="lbl">Brim</span>
        <button class="chip" data-brim="profile">Profil</button><button class="chip" data-brim="off">Aus</button>
        <button class="chip" data-brim="auto">Auto</button><button class="chip" data-brim="outer">Außen</button></div>
      <div class="row"><span class="lbl">Infill</span>
        <select id="slInfill"><option value="">Profil</option><option>10</option><option>15</option><option>20</option>
          <option>25</option><option>30</option><option>40</option><option>50</option><option>100</option></select>
        <span class="lbl" style="margin-left:8px">Wände</span>
        <select id="slWalls"><option value="">Profil</option><option>2</option><option>3</option><option>4</option><option>5</option></select></div>
      <div class="row"><button class="chip on big2" id="slSlice">Slicen</button></div>
      <div id="slResult" style="display:none">
        <table class="kv" id="slResTable"></table>
        <div class="row" style="margin-top:10px">
          <button class="chip" id="slSend">Auf Drucker laden</button>
          <button class="chip" id="slSendPrint">Laden &amp; drucken</button>
          <button class="chip" id="slDownload">G-Code</button>
        </div>
      </div>
      <p class="hint">Gesliced wird das Modell genau so, wie es hier liegt (nur sichtbare Teile).</p>
    </div>
  </div>`);

  // ---------- state ----------
  const KEY = 'printbridge.slicer';
  const slicer = Object.assign({ url: '', token: '', last: {} }, load());
  let info = null;           // /api/info
  let lastJob = null;        // result of the last slice
  const opts = { supports: 'profile', brim: 'profile' };

  function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(slicer)); } catch { /* ignore */ } }

  /** fetch() against the Mac with the secret token; throws readable errors */
  async function api(path, options = {}) {
    let res;
    try {
      res = await fetch(slicer.url.replace(/\/+$/, '') + path,
        { ...options, headers: { 'X-Token': slicer.token, ...(options.headers || {}) } });
    } catch {
      throw new Error('Mac nicht erreichbar – WLAN/VPN an? Zertifikat installiert?');
    }
    if (!res.ok) {
      let msg = `${res.status}`;
      try { msg = (await res.json()).detail || msg; } catch { /* not JSON */ }
      throw new Error(msg);
    }
    return res;
  }

  function showSetup(on) {
    $('#printSetup').style.display = on ? 'block' : 'none';
    $('#printMain').style.display = on ? 'none' : 'block';
    if (on) { $('#slUrl').value = slicer.url; $('#slToken').value = slicer.token; }
  }

  async function connect(quiet = false) {
    try {
      info = await (await api('/api/info')).json();
      fillPrinters();
      showSetup(false);
      return true;
    } catch (e) {
      if (!quiet) toast('Verbindung fehlgeschlagen: ' + e.message);
      return false;
    }
  }

  async function open() {
    if (!slicer.url || !slicer.token) { showSetup(true); return; }
    showSetup(false);
    if (!info && !(await connect())) showSetup(true);
  }

  $('#slConnect').onclick = async () => {
    slicer.url = $('#slUrl').value.trim();
    if (slicer.url && !/^https?:\/\//.test(slicer.url)) slicer.url = 'https://' + slicer.url;
    slicer.token = $('#slToken').value.trim();
    if (await connect()) { save(); toast('Mit dem Mac verbunden'); }
  };
  $('#slCancel').onclick = () => { if (info) showSetup(false); else ctx.closeSheets(); };
  $('#slSettings').onclick = () => showSetup(true);

  // ---------- printer / preset selection ----------
  const opt = (v, sel) => `<option ${v === sel ? 'selected' : ''}>${escapeHtml(v)}</option>`;
  function fillPrinters() {
    const ps = info.printers.filter(p => !p.error);
    $('#slPrinter').innerHTML = ps.map(p => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
    if (ps.some(p => p.id === slicer.last.printer)) $('#slPrinter').value = slicer.last.printer;
    fillPresets();
  }
  function fillPresets() {
    const p = info.printers.find(x => x.id === $('#slPrinter').value);
    if (!p) return;
    const mem = slicer.last[p.id] || {};       // last choice per printer
    $('#slProcess').innerHTML = p.processes.map(x => opt(x, p.processes.includes(mem.process) ? mem.process : p.default_process)).join('');
    $('#slFilament').innerHTML = p.filaments.map(x => opt(x, p.filaments.includes(mem.filament) ? mem.filament : p.default_filament)).join('');
    $('#slSend').style.display = $('#slSendPrint').style.display = p.upload === 'none' ? 'none' : '';
    if (p.bed) ctx.setPrinterBed({ name: p.name, x: p.bed[0], y: p.bed[1], z: p.bed[2] });
    invalidate();
  }
  $('#slPrinter').onchange = () => { slicer.last.printer = $('#slPrinter').value; save(); fillPresets(); };
  const remember = () => {
    slicer.last[$('#slPrinter').value] = { process: $('#slProcess').value, filament: $('#slFilament').value };
    save(); invalidate();
  };
  $('#slProcess').onchange = remember;
  $('#slFilament').onchange = remember;

  function markChips() {
    $$('[data-sup]').forEach(b => b.classList.toggle('on', b.dataset.sup === opts.supports));
    $$('[data-brim]').forEach(b => b.classList.toggle('on', b.dataset.brim === opts.brim));
  }
  $$('[data-sup]').forEach(b => (b.onclick = () => { opts.supports = b.dataset.sup; markChips(); invalidate(); }));
  $$('[data-brim]').forEach(b => (b.onclick = () => { opts.brim = b.dataset.brim; markChips(); invalidate(); }));
  $('#slInfill').onchange = $('#slWalls').onchange = () => invalidate();
  markChips();

  /** A slice result no longer matches once the model or a setting changed. */
  function invalidate() {
    lastJob = null;
    $('#slResult').style.display = 'none';
  }

  // ---------- model export ----------
  /** Visible parts in their current orientation as binary STL:
   *  80-byte header, triangle count, then per triangle normal + 3 vertices
   *  (12 little-endian floats) + 2 spare bytes. */
  function exportSTL() {
    const vis = ctx.visibleParts();
    const tris = vis.reduce((s, p) => s + p.geom.attributes.position.count / 3, 0);
    const buf = new ArrayBuffer(84 + tris * 50), dv = new DataView(buf);
    new TextEncoder().encodeInto('Print Bridge export', new Uint8Array(buf, 0, 80));
    dv.setUint32(80, tris, true);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const n = new THREE.Vector3(), t = new THREE.Vector3();
    let off = 84;
    ctx.content().updateMatrixWorld(true);
    for (const p of vis) {
      const pos = p.geom.attributes.position, m = p.front.matrixWorld;
      for (let i = 0; i < pos.count; i += 3) {
        a.fromBufferAttribute(pos, i).applyMatrix4(m);
        b.fromBufferAttribute(pos, i + 1).applyMatrix4(m);
        c.fromBufferAttribute(pos, i + 2).applyMatrix4(m);
        n.subVectors(c, b).cross(t.subVectors(a, b)).normalize();
        for (const v of [n, a, b, c]) {
          dv.setFloat32(off, v.x, true); dv.setFloat32(off + 4, v.y, true); dv.setFloat32(off + 8, v.z, true);
          off += 12;
        }
        off += 2;
      }
    }
    return new Blob([buf], { type: 'model/stl' });
  }

  // ---------- slice ----------
  const fmtTime = s => {
    if (s == null) return '–';
    const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
    return h ? `${h} h ${m} min` : `${m} min`;
  };

  $('#slSlice').onclick = async () => {
    if (!ctx.content()) return;
    const fd = new FormData();
    fd.append('model', exportSTL(), 'model.stl');
    fd.append('name', ctx.currentFile()?.name || 'modell');
    for (const [k, sel] of [['printer', '#slPrinter'], ['process', '#slProcess'], ['filament', '#slFilament'],
      ['infill', '#slInfill'], ['walls', '#slWalls']]) fd.append(k, $(sel).value);
    fd.append('supports', opts.supports);
    fd.append('brim', opts.brim);
    const busy = $('#busy'), t0 = Date.now();
    busy.style.display = 'grid';
    const tick = setInterval(() => { busy.textContent = `Slicen auf dem Mac … ${Math.round((Date.now() - t0) / 1000)} s`; }, 500);
    try {
      const r = lastJob = await (await api('/api/slice', { method: 'POST', body: fd })).json();
      $('#slResTable').innerHTML = [
        ['Druckzeit', fmtTime(r.time_s)],
        ['Filament', r.weight_g != null ? `${fmt(r.weight_g, 1)} g · ${fmt(r.length_m ?? 0, 2)} m` : '–'],
        ['Schichten', r.layers ?? '–'],
        ['Datei', escapeHtml(r.file)],
      ].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
      $('#slResult').style.display = 'block';
      resetPrintButton();
    } catch (e) {
      toast('Slicen fehlgeschlagen: ' + e.message.split('\n')[0]);
    } finally {
      clearInterval(tick);
      busy.style.display = 'none'; busy.textContent = 'Lade Modell …';
    }
  };

  // ---------- send / print / download ----------
  async function send(print) {
    if (!lastJob) return;
    try {
      const r = await (await api(`/api/jobs/${lastJob.job}/send`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ print }),
      })).json();
      toast(r.started ? `Druck auf ${r.printer} gestartet` : `Auf ${r.printer} geladen`);
    } catch (e) { toast('Senden fehlgeschlagen: ' + e.message); }
  }
  $('#slSend').onclick = () => send(false);

  // Starting a print needs a second tap within 4 s – no accidental prints.
  let armTimer = null;
  function resetPrintButton() {
    clearTimeout(armTimer); armTimer = null;
    $('#slSendPrint').textContent = 'Laden & drucken';
    $('#slSendPrint').classList.remove('warn');
  }
  $('#slSendPrint').onclick = () => {
    if (!armTimer) {
      $('#slSendPrint').textContent = 'Wirklich drucken?';
      $('#slSendPrint').classList.add('warn');
      armTimer = setTimeout(resetPrintButton, 4000);
      return;
    }
    resetPrintButton();
    send(true);
  };
  $('#slDownload').onclick = async () => {
    if (!lastJob) return;
    try {
      const blob = await (await api(`/api/jobs/${lastJob.job}/gcode`)).blob();
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: lastJob.file });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) { toast('Download fehlgeschlagen: ' + e.message); }
  };

  if (slicer.url && slicer.token) connect(true);   // fetch printers quietly in the background
  return { open, invalidate };
}
