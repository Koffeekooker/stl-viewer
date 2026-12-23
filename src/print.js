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
 *   exportSTL()      – visible parts, current orientation, as binary STL Blob
 *   currentFile()    – { name, size } of the loaded file
 *   closeSheets()
 *   setPrinterBed({ name, x, y, z }) – show this bed in the 3D view
 *   overAngle()      – overhang angle of the viewer (degrees from vertical)
 *   restart()        – reload the app and open the current model again
 *   restarted()      – was this page load such a restart?
 * Returns { open, invalidate }.
 */
import { ICONS } from './icons.js';
import { storeKey } from './storage.js';
import { LANG } from './i18n.js';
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
      <h3>Mit dem Orca-Server verbinden <button class="srvInfo" type="button" aria-label="Orca-Server einrichten">ⓘ</button> <span class="macStat"><span class="macDot"></span><span class="macTxt"></span></span></h3>
      <div class="row"><input class="txt" id="slUrl" placeholder="https://192.168.178.XX:8443" inputmode="url" autocomplete="off"></div>
      <div class="row"><input class="txt" id="slToken" placeholder="Schlüssel aus config.toml" autocomplete="off"></div>
      <div class="row"><button class="chip on" id="slConnect">Verbinden</button><button class="chip" id="slCancel">Abbrechen</button></div>
      <p class="hint">Adresse und Schlüssel zeigt install.sh am Ende an. Unterwegs vorher WireGuard einschalten.</p>
    </div>
    <div id="printBody" style="display:none">
      <h3 class="slHead"><span>Slicen</span><span class="macStat"><span class="macDot"></span><span class="macTxt"></span></span><button class="srvInfo" type="button" aria-label="Orca-Server einrichten">ⓘ</button><button class="chip" id="slSettings" style="padding:4px 10px;font-size:13px">⚙ Verbindung</button></h3>
      <div id="printLocal"></div>
    </div>
  </div>`);

  // Status of the Mac service next to its configuration: green = connected, red = not reachable
  // (service stopped, or phone outside the home network), grey = not configured (no address). Checked
  // when the sheet opens and after every connection attempt, not in the background.
  document.head.insertAdjacentHTML('beforeend', `<style>
    .macStat { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 400; color: var(--muted, #8a8f98); }
    #lsIso { margin-top: 12px; padding: 12px 14px; border: 1px solid var(--accent); border-radius: 12px; font-size: 14px; }
    #lsIso p { margin: 6px 0 10px; }
    .slHead { display: flex; align-items: center; gap: 8px; }
    .slHead .macStat { margin-left: auto; line-height: 1.2; }
    .slHead .chip { white-space: nowrap; flex: none; }
    .srvInfo { background: none; border: 0; padding: 6px; margin: -6px -2px; font: 400 18px/1 system-ui, sans-serif; color: var(--muted, #8a8f98); cursor: pointer; flex: none; }
    #dlgText .srvHelp { margin: 8px 0; padding-left: 20px; line-height: 1.6; }
    #dlgText a { color: var(--accent); }
    .macDot { width: 10px; height: 10px; border-radius: 50%; background: #8a8f98; display: inline-block; flex: none; }
    .macStat[data-state=ok] .macDot { background: #3fbf74; }
    .macStat[data-state=down] .macDot { background: #e5484d; }
    .macStat[data-state=check] .macDot { background: #8a8f98; opacity: .5; }
  </style>`);
  let macState = 'check';
  function showMacState() {
    const st = !(slicer.url && slicer.token) ? 'none' : macState;
    const text = { ok: 'Orca-Server verbunden', down: 'Orca-Server nicht erreichbar', none: 'Orca-Server nicht eingerichtet', check: 'Orca-Server wird geprüft …' }[st];
    document.querySelectorAll('.macStat').forEach(el => {
      el.dataset.state = st;
      el.title = t(text);
      el.querySelector('.macTxt').textContent = t(text);
      el.querySelector('.macDot').setAttribute('aria-label', t(text));
    });
  }
  const setMacState = s => { macState = s; showMacState(); };

  // ---------- state ----------
  const KEY = storeKey('slicer');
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
    if (macState !== 'ok') setMacState('check');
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
    showMacState();
    await panel.open();
    if (slicer.url && slicer.token) connect(true);       // every time the sheet opens: is the Mac there?
  }

  $('#slConnect').onclick = async () => {
    slicer.url = $('#slUrl').value.trim();
    if (slicer.url && !/^https?:\/\//.test(slicer.url)) slicer.url = 'https://' + slicer.url;
    slicer.token = $('#slToken').value.trim();
    if (await connect()) { save(); showSetup(false); toast(t('Mit dem Orca-Server verbunden')); }
  };
  // Cancel always leads back to the settings – the phone can slice without the Mac.
  $('#slCancel').onclick = () => open();
  $('#slSettings').onclick = () => showSetup(true);

  // ⓘ: how to set up the server. A phone has no hover, so this is a dialog instead of a tooltip.
  const HELP_URL = `https://github.com/Koffeekooker/print-bridge/blob/main/server/README${LANG === 'de' ? '.de' : ''}.md`;
  function showServerHelp() {
    ctx.ask(t('Orca-Server einrichten'), '', [{ id: 'close', label: t('Schließen'), main: true }]);
    const code = s => `<code>${s}</code>`;
    $('#dlgText').innerHTML = `${t('Slict mit OrcaSlicer auf deinem Mac und sendet an deine Drucker.')}
      <ol class="srvHelp">
        <li>${t('Am Mac {f} ausführen', { f: code('server/install.sh') })}</li>
        <li>${t('Drucker in {f} eintragen', { f: code('config.toml') })}</li>
        <li>${t('Zertifikat am Handy installieren')}</li>
        <li>${t('Adresse und Schlüssel (Token) hier eingeben')}</li>
      </ol>
      ${t('Ohne Server geht „Hier slicen“ trotzdem.')}<br>
      <a href="${HELP_URL}" target="_blank" rel="noopener">${t('Ausführliche Anleitung')}</a>`;
  }
  document.querySelectorAll('.srvInfo').forEach(b => { b.onclick = showServerHelp; });

  showMacState();
  if (slicer.url && slicer.token) connect(true);   // fetch the Mac's printers quietly in the background
  return { open, invalidate: () => panel.invalidate(), newModel: () => panel.newModel() };
}
