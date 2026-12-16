// =====================================================================
//  Printing module – only built into the "Print Bridge" variant
//  (build.sh --print). The plain STL Viewer does not contain this code.
//
//  One sheet "Slicen" with all settings (slice-local.js) and two buttons
//  at the bottom:
//   - "Hier slicen": the phone slices itself with the Mini-Slicer.
//   - "Am Mac slicen": the Print Bridge service on the Mac (repository
//     print-bridge, folder server/) slices with OrcaSlicer, same settings.
//  Either way the result card offers preview, download and sending to the
//  printer through the Mac (PrusaLink / Moonraker).
//  This module keeps the Mac connection (address + token, /api/info).
// =====================================================================

/**
 * ctx = what the module needs from the viewer:
 *   $, $$, toast, fmt, escapeHtml, t – helpers (t = translate)
 *   content()        – the model group (or null)
 *   visibleParts()   – parts currently shown
 *   exportSTL()      – visible parts, current orientation, as binary STL Blob
 *   currentFile()    – { name, size } of the loaded file
 *   closeSheets()
 *   setPrinterBed({ name, x, y, z }) – show this bed in the 3D view
 *   overAngle()      – overhang angle of the viewer (degrees from vertical)
 * Returns { open, invalidate }.
 */
import { ICONS } from './icons.js';
import { initLocalSlicer } from './slice-local.js';

export function initPrint(ctx) {
  const { $, toast, t } = ctx;

  // ---------- UI: bar button + bottom sheet ----------
  const btn = document.createElement('button');
  btn.id = 'bPrint';
  btn.disabled = true;
  btn.innerHTML = `<span class="ic">${ICONS.print}</span>Slicen`;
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
    <div id="printBody" style="display:none">
      <h3>Slicen <button class="chip" id="slSettings" style="float:right;padding:4px 10px;font-size:13px">⚙ Verbindung</button></h3>
      <div id="printLocal"></div>
    </div>
  </div>`);

  // ---------- state ----------
  const KEY = 'printbridge.slicer';
  const slicer = Object.assign({ url: '', token: '' }, load());
  let info = null;           // /api/info

  function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(slicer)); } catch { /* ignore */ } }

  /** fetch() against the Mac with the secret token; throws readable errors */
  async function api(path, options = {}) {
    let res;
    try {
      res = await fetch(slicer.url.replace(/\/+$/, '') + path,
        { ...options, headers: { 'X-Token': slicer.token, ...(options.headers || {}) } });
    } catch {
      throw new Error(t('Mac nicht erreichbar – WLAN/VPN an? Zertifikat installiert?'));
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
    $('#printBody').style.display = on ? 'none' : 'block';
    if (on) { $('#slUrl').value = slicer.url; $('#slToken').value = slicer.token; }
  }

  // Bed in the 3D view: only redrawn when it really changes
  let shownBed = null;
  function showBed(b) {
    const k = `${b.name}|${b.x}|${b.y}|${b.z}`;
    if (k !== shownBed) { shownBed = k; ctx.setPrinterBed(b); }
  }
  const panel = initLocalSlicer({ ...ctx, setPrinterBed: showBed }, {
    api, info: () => info, connect, showSetup, configured: () => !!(slicer.url && slicer.token),
  });

  async function connect(quiet = false) {
    try {
      info = await (await api('/api/info')).json();
      panel.refreshPrinters();
      return true;
    } catch (e) {
      if (!quiet) toast(t('Verbindung fehlgeschlagen: {e}', { e: e.message }));
      return false;
    }
  }

  async function open() {
    showSetup(false);
    await panel.open();
    if (!info && slicer.url && slicer.token) connect(true);
  }

  $('#slConnect').onclick = async () => {
    slicer.url = $('#slUrl').value.trim();
    if (slicer.url && !/^https?:\/\//.test(slicer.url)) slicer.url = 'https://' + slicer.url;
    slicer.token = $('#slToken').value.trim();
    if (await connect()) { save(); showSetup(false); toast(t('Mit dem Mac verbunden')); }
  };
  // Cancel always leads back to the settings – the phone can slice without the Mac.
  $('#slCancel').onclick = () => open();
  $('#slSettings').onclick = () => showSetup(true);

  if (slicer.url && slicer.token) connect(true);   // fetch the Mac's printers quietly in the background
  return { open, invalidate: () => panel.invalidate() };
}
