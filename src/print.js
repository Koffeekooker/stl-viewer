// =====================================================================
//  Printing module – only built into the "Print Bridge" variant
//  (build.sh --print). The plain STL Viewer does not contain this code.
//
//  One sheet "Slicen" with all settings (slice-local.js) and two buttons
//  at the bottom:
//   - "Hier slicen": the phone slices itself with the Mini-Slicer.
//   - "Am Server slicen": the Orca server, i.e. the Print Bridge service on a Mac (repository
//     print-bridge, folder server/) slices with OrcaSlicer, same settings.
//  Either way the result card offers preview, download and sending to the
//  printer through the Orca server (PrusaLink / Moonraker).
//  This module keeps the server connection (address + token, /api/info).
//  In the code "mac" means the Orca server (it only runs on macOS so far).
// =====================================================================

/**
 * ctx = what the module needs from the viewer:
 *   $, $$, toast, fmt, escapeHtml, t – helpers (t = translate)
 *   content()        – the model group (or null)
 *   visibleParts()   – parts currently shown
 *   partCount()      – number of all parts
 *   setPartColors(l) – colour per part (heads of a multi-head printer), null = the viewer's own
 *   exportSTL()      – visible parts, current orientation, as binary STL Blob
 *   currentFile()    – { name, size } of the loaded file; for a 3MF also blob and multi (multi.js)
 *   closeSheets()
 *   bedCopy(), clearColor() – bed and background of the viewer, for the G-code preview
 *   updateView()     – the open sheet changed its height: move the model into the free part of the screen
 *   setPrinterBed({ name, x, y, z }) – show this bed in the 3D view
 *   overAngle()      – overhang angle of the viewer (degrees from vertical)
 *   openSheet(sel)   – open a sheet (closes the others)
 *   restart()        – reload the app and open the current model again
 *   restarted()      – was this page load such a restart?
 *   updateActive()   – redraw the row of chips above the model (calls decorateActive)
 * Returns { open, invalidate, newModel, decorateActive }.
 */
import { ICONS } from './icons.js';
import { storeKey } from './storage.js';
import { LANG } from './i18n.js';
import { initLocalSlicer } from './slice-local.js';
import { initPrinters } from './printers.js';

export function initPrint(ctx) {
  const { $, $$, toast, t } = ctx;

  // ---------- UI: bar button, slice sheet, network part of the settings, server sheet ----------
  const btn = document.createElement('button');
  btn.id = 'bPrint';
  btn.disabled = true;
  btn.innerHTML = `<span class="ic">${ICONS.print}</span>Slicen`;
  $('#bar').appendChild(btn);

  const INFO = '<button class="srvInfo" type="button" aria-label="Orca-Server einrichten">ⓘ</button>';
  document.body.insertAdjacentHTML('beforeend', `
  <div class="sheet" id="sheetPrint"><div id="printBody"><div id="printLocal"></div></div></div>
  <div class="sheet" id="sheetServer">
    <h3 class="nHead"><button class="nBack" type="button" data-back="#sheetSettings" aria-label="Zurück">‹</button>Orca-Server ${INFO}</h3>
    <div class="ng"><span>Adresse</span><input class="txt" id="slUrl" placeholder="https://192.168.178.XX:8443" inputmode="url" autocomplete="off">
      <span>Schlüssel</span><input class="txt" id="slToken" placeholder="Token aus config.toml" autocomplete="off"></div>
    <div class="row nBtns"><button class="chip" id="slRemove">Entfernen</button><button class="chip on" id="slConnect">Verbinden</button></div>
    <p class="hint">Adresse und Schlüssel zeigt install.sh am Ende an. Unterwegs vorher das VPN (z. B. WireGuard) einschalten.</p>
  </div>`);
  $('#appVersion').insertAdjacentHTML('beforebegin', `
    <div id="netSet">
      <h3 class="nHead" style="margin-top:14px">Drucker<button class="nAdd" type="button" id="prAdd">+ Hinzufügen</button></h3>
      <div id="prList"></div>
      <h3 class="nHead" style="margin-top:14px">Orca-Server ${INFO}</h3>
      <button class="nRow" type="button" id="srvRow"><span class="macStat"><span class="macDot"></span></span><span class="nMain"><span class="macStat"><span class="macTxt"></span></span><small id="srvAddr"></small></span><i>›</i></button>
    </div>`);

  document.head.insertAdjacentHTML('beforeend', `<style>
    .macStat { display: inline-flex; align-items: center; gap: 6px; }
    .macDot, .pDot { width: 9px; height: 9px; border-radius: 50%; background: #9a9fa8; display: inline-block; flex: none; }
    .macStat[data-state=ok] .macDot, .pDot[data-s=idle] { background: #2fa866; }
    .macStat[data-state=down] .macDot, .pDot[data-s=error] { background: #e5484d; }
    .pDot[data-s=printing], .pDot[data-s=busy] { background: #2f7de1; }
    .pDot[data-s=paused], .pDot[data-s=finished] { background: #e08a1e; }
    .pBar { height: 5px; border-radius: 3px; background: var(--line); overflow: hidden; }
    .pBar i { display: block; height: 100%; background: #2f7de1; }
    #lsIso { margin-top: 12px; padding: 12px 14px; border: 1px solid var(--accent); border-radius: 12px; font-size: 14px; }
    #lsIso p { margin: 6px 0 10px; }
    .srvInfo { background: none; border: 0; padding: 6px; margin: -6px -2px; font: 400 17px/1 system-ui, sans-serif; color: var(--muted); cursor: pointer; flex: none; }
    #dlgText .srvHelp { margin: 8px 0; padding-left: 20px; line-height: 1.6; }
    #dlgText a { color: var(--accent); }
    .nHead { display: flex; align-items: center; gap: 8px; }
    .nBack, .nAdd { background: none; border: 0; font: inherit; color: var(--accent); padding: 6px; margin: -6px; cursor: pointer; }
    .nBack { font-size: 22px; line-height: 1; } .nAdd { margin-left: auto; font-weight: 400; font-size: 14px; }
    .nRow { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 2px; border: 0; border-top: 1px solid var(--line);
      background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .nRow:disabled { cursor: default; color: inherit; }
    .nRow > i { font-style: normal; color: var(--muted); } .nRow .nMain { flex: 1; min-width: 0; }
    .nRow small { display: block; color: var(--muted); font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nRow small:empty { display: none; } .nRow .pBar { margin-top: 6px; }
    .ng { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 7px 10px; align-items: center; font-size: 14px; }
    .ng > span { color: var(--muted); font-size: 13px; } .ng .txt, .ng select { padding: 8px 10px; width: 100%; min-width: 0; font-size: 15px; }
    .nBtns { margin: 12px 0 0; flex-wrap: nowrap; } .nBtns .chip { flex: 1; }
    .seg { display: flex; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
    .seg .chip { flex: 1 1 0; min-width: 0; border: 0; border-left: 1px solid var(--line); border-radius: 0; background: none; padding: 8px 2px; font-size: 13px; white-space: nowrap; text-align: center; }
    .seg .chip:first-child { border-left: 0; } .seg .chip.on { background: var(--accent); color: #fff; }
  </style>`);

  // ---------- Orca server: address + key, state (green connected, red not reachable, grey not set up) ----------
  // Checked when a sheet with network content opens, and with every status request.
  const KEY = storeKey('slicer');
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
  const slicer = Object.assign({ url: '', token: '' }, load());
  function save() { try { localStorage.setItem(KEY, JSON.stringify(slicer)); } catch { /* ignore */ } }
  const configured = () => !!(slicer.url && slicer.token);
  let info = null;           // /api/info
  let macState = 'check';
  function showMacState() {
    const st = configured() ? macState : 'none';
    const text = { ok: 'Orca-Server verbunden', down: 'Orca-Server nicht erreichbar', none: 'Orca-Server nicht eingerichtet', check: 'Orca-Server wird geprüft …' }[st];
    $$('.macStat').forEach(el => {
      el.dataset.state = st;
      if (el.querySelector('.macTxt')) el.querySelector('.macTxt').textContent = t(text);
      el.querySelector('.macDot')?.setAttribute('aria-label', t(text));
    });
    $('#srvAddr').textContent = slicer.url.replace(/^https?:\/\//, '');
  }
  const setMacState = s => { macState = s; showMacState(); };

  /** fetch() against the server with the secret token; throws readable errors */
  async function api(path, options = {}) {
    let res;
    try {
      res = await fetch(slicer.url.replace(/\/+$/, '') + path,
        { ...options, headers: { 'X-Token': slicer.token, ...(options.headers || {}) } });
    } catch {
      setMacState('down');
      throw new Error(t('Orca-Server nicht erreichbar – WLAN/VPN an? Zertifikat installiert?'));
    }
    setMacState('ok');
    if (!res.ok) {
      let msg = `${res.status}`;
      try { msg = (await res.json()).detail || msg; } catch { /* not JSON */ }
      throw new Error(msg);
    }
    return res;
  }
  const postJson = async (path, body) => (await api(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

  async function connect(quiet = false) {
    if (macState !== 'ok') setMacState('check');
    try {
      info = await (await api('/api/info')).json();
      panel.refreshPrinters();
      printers.refresh();
      return true;
    } catch (e) {
      if (!quiet) toast(t('Verbindung fehlgeschlagen: {e}', { e: e.message }));
      return false;
    }
  }

  function showSetup() {
    $('#slUrl').value = slicer.url;
    $('#slToken').value = slicer.token;
    $('#slRemove').style.display = configured() ? '' : 'none';
    if (!$('#sheetServer').classList.contains('open')) ctx.openSheet('#sheetServer');
  }

  // Bed in the 3D view: only redrawn when it really changes
  let shownBed = null;
  function showBed(b) {
    const k = `${b.name}|${b.x}|${b.y}|${b.z}`;
    if (k !== shownBed) { shownBed = k; ctx.setPrinterBed(b); }
  }
  const server = {
    api, postJson, info: () => info, connect, showSetup, configured, refreshState: showMacState,
    /** what this server can do (servers before 1.3 have no "features") */
    can: f => !!info?.features?.includes(f),
  };
  const printers = initPrinters(ctx, server, () => panel.refreshPrinters(), m => panel.editHeads(m, '#sheetPrinter'));
  const panel = initLocalSlicer({ ...ctx, setPrinterBed: showBed }, server, printers);

  async function open() {
    await panel.open();
    showMacState();
    if (configured()) connect(true);       // every time the sheet opens: is the server there?
  }

  $('#slConnect').onclick = async () => {
    slicer.url = $('#slUrl').value.trim();
    if (slicer.url && !/^https?:\/\//.test(slicer.url)) slicer.url = 'https://' + slicer.url;
    slicer.token = $('#slToken').value.trim();
    if (await connect()) { save(); ctx.openSheet('#sheetSettings'); toast(t('Mit dem Orca-Server verbunden')); }
  };
  $('#slRemove').onclick = () => {
    Object.assign(slicer, { url: '', token: '' });
    info = null;
    save(); showMacState(); printers.refresh(); panel.refreshPrinters();
    ctx.openSheet('#sheetSettings');
  };
  $('#srvRow').onclick = showSetup;
  $$('[data-back]').forEach(b => { b.onclick = () => ctx.openSheet(b.dataset.back); });
  $('#btnSettings').addEventListener('click', () => { if (configured()) connect(true); });

  // ⓘ: how to set up the server. A phone has no hover, so this is a dialog instead of a tooltip.
  const HELP_URL = `https://github.com/Koffeekooker/print-bridge/blob/main/server/README${LANG === 'de' ? '.de' : ''}.md`;
  function showServerHelp() {
    ctx.ask(t('Orca-Server einrichten'), '', [{ id: 'close', label: t('Schließen'), main: true }]);
    const code = s => `<code>${s}</code>`;
    $('#dlgText').innerHTML = `${t('Slict mit OrcaSlicer auf deinem Mac, zeigt den Status deiner Drucker und startet Drucke.')}
      <ol class="srvHelp">
        <li>${t('Am Mac {f} ausführen', { f: code('server/install.sh') })}</li>
        <li>${t('Zertifikat am Handy installieren')}</li>
        <li>${t('Adresse und Schlüssel (Token) hier eingeben')}</li>
        <li>${t('Drucker in den Einstellungen hinzufügen')}</li>
      </ol>
      ${t('Ohne Server geht „Hier slicen“ trotzdem.')}<br>
      <a href="${HELP_URL}" target="_blank" rel="noopener">${t('Ausführliche Anleitung')}</a>`;
  }
  $$('.srvInfo').forEach(b => { b.onclick = showServerHelp; });

  showMacState();
  printers.refresh();
  if (configured()) connect(true);   // quietly in the background
  return { open, invalidate: () => panel.invalidate(), newModel: () => panel.newModel(), decorateActive: row => printers.decorate(row) };
}
