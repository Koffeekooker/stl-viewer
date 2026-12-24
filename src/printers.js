// =====================================================================
//  Printers – only in the "Print Bridge" build.
//
//  - The user's printers (model, address, login), kept on the phone and edited in the settings.
//    Printers from the server's config.toml appear too, as long as the app has none of that model.
//  - Their status (ready, printing with % and time left, paused, finished, error): in the slice
//    sheet, as a chip above the model and in the overview sheet.
//  - Sending G-code and starting a print.
//
//  Everything goes through the Orca server: the browser may not talk to PrusaLink itself (no CORS,
//  see server/printers.py). Login data goes only to the user's own server, over HTTPS.
// =====================================================================
import { addTranslations } from './i18n.js';
import { colourDistance, colourName } from './multi.js';
import { storeKey } from './storage.js';

const KEY = storeKey('printers');
const POLL_BUSY = 10000, POLL_IDLE = 30000;      // ms, only while the app is visible
// sliced by the server only
const SERVER_ONLY = [['Snapmaker U1 (0.4 nozzle)', 'Snapmaker U1'], ['Prusa CORE One INDX 4T HF 0.4 nozzle', 'CORE One INDX 4T'],
  ['Prusa CORE One INDX 8T HF 0.4 nozzle', 'CORE One INDX 8T']];
const HEADS_BY_HAND = /INDX/;                    // several heads, but the printer does not report what is loaded
const KLIPPER = /^(Voron|Snapmaker)/;

const en = () => ({
  'Drucker': 'Printers', '+ Hinzufügen': '+ Add', 'Drucker hinzufügen': 'Add printer', 'Drucker bearbeiten': 'Edit printer',
  'Modell': 'Model', 'Name': 'Name', 'Anschluss': 'Connection', 'IP-Adresse': 'IP address', 'Benutzer': 'User', 'Passwort': 'Password',
  'Löschen': 'Delete', 'Testen': 'Test', 'Speichern': 'Save', 'Zurück': 'Back',
  'Bei Klipper genügt die IP-Adresse.': 'For Klipper the IP address is enough.',
  'Passwort am Drucker: Einstellungen → Netzwerk → PrusaLink.': 'Password on the printer: Settings → Network → PrusaLink.',
  'Noch kein Drucker eingerichtet.': 'No printer set up yet.', 'aus config.toml': 'from config.toml',
  'bereit': 'ready', 'druckt': 'printing', 'pausiert': 'paused', 'fertig': 'finished', 'Fehler': 'error', 'beschäftigt': 'busy',
  'nicht erreichbar': 'not reachable', 'noch {d}': '{d} left', 'fertig um {z}': 'done at {z}',
  'Bitte Adresse eintragen.': 'Please enter the address.', 'Prüfe …': 'Checking …',
  'Verbunden: {s}': 'Connected: {s}', 'Drucker löschen?': 'Delete printer?', '„{p}“ wird aus der App entfernt.': '“{p}” is removed from the app.',
  'Zum Testen und Drucken erst den Orca-Server verbinden.': 'To test and print, connect the Orca server first.',
  'Der Orca-Server ist zu alt. Bitte am Mac aktualisieren (server/install.sh).': 'The Orca server is too old. Please update it on the Mac (server/install.sh).',
  'Kein Drucker eingerichtet': 'No printer set up',
  'Für {m} ist noch kein Drucker eingetragen.': 'No {m} has been added yet.', 'Einrichten': 'Set up',
  'Auf welchem Drucker?': 'On which printer?',
  'Auf {p} drucken?': 'Print on {p}?', 'Ist das Druckbett frei und sauber? Der Druck startet sofort.': 'Is the print bed empty and clean? Printing starts at once.',
  '{p} ist gerade nicht bereit: {s}. Senden ohne Druckstart geht trotzdem.': '{p} is not ready: {s}. You can still send the file without printing.',
  'Köpfe eintragen': 'Enter heads', '{f} → Kopf {n}': '{f} → head {n}', 'leer': 'empty', 'jetzt {x}': 'now {x}', 'umgelegt': 'remapped',
  'So kann der Druck nicht starten. Bitte Filament laden oder andere Köpfe wählen und neu slicen.':
    'The print cannot start like this. Please load filament or choose other heads and slice again.',
  'Kopf ist am Drucker umgelegt: Bitte die Zuordnung am Drucker zurücksetzen.': 'The head is remapped on the printer: please reset the assignment there.',
  'Die Farbe passt nicht zum Slicen, gedruckt wird mit der geladenen.': 'The colour differs from slicing; the loaded one is printed.',
  'Der Drucker meldet seine Köpfe nicht. Stimmt die Liste?': 'The printer does not report its heads. Is the list right?',
  'schwarz': 'black', 'weiß': 'white', 'grau': 'grey', 'rot': 'red', 'pink': 'pink', 'orange': 'orange', 'gelb': 'yellow', 'grün': 'green',
  'türkis': 'turquoise', 'blau': 'blue', 'lila': 'purple', 'braun': 'brown', 'beige': 'beige',
  'Nur senden': 'Send only', 'Drucken': 'Print', 'Abbrechen': 'Cancel',
});

/**
 * ctx: viewer helpers (see print.js); srv: the server connection from print.js;
 * onStatus(): called when printers or their status changed; editHeads(machine): opens the list of heads.
 */
export function initPrinters(ctx, srv, onStatus, editHeads) {
  const { $, $$, toast, t, escapeHtml: esc, fmt, ask } = ctx;
  addTranslations('en', en());

  // ---------- the user's printers: { id, machine, name, type, host, user, password } ----------
  let own = [];
  try { own = JSON.parse(localStorage.getItem(KEY) || '[]').filter(p => p?.id && p.machine); } catch { /* none */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(own)); } catch { /* ignore */ } };

  /** all printers: [{ ref, name, machine, own? , id? }] */
  function list() {
    const mine = own.map(p => ({ ref: 'app:' + p.id, name: p.name, machine: p.machine, own: p }));
    const fromServer = (srv.info()?.printers || [])
      .filter(p => !p.error && p.upload !== 'none' && !own.some(o => o.machine === p.machine))
      .map(p => ({ ref: 'srv:' + p.id, name: p.name, machine: p.machine, id: p.id }));
    return mine.concat(fromServer);
  }
  const forMachine = m => list().filter(p => p.machine === m);
  const ask1 = p => p.own ? { ref: p.ref, machine: p.machine, ...connection(p.own) } : { ref: p.ref, id: p.id };
  const connection = o => ({ type: o.type, host: o.host, user: o.user, password: o.password });

  // ---------- status ----------
  const states = new Map();          // ref -> { state, progress, remaining_s, file, message }
  const seen = new Set();            // finished prints and errors the user has already looked at
  let timer = null, asking = false;

  const dur = s => {
    const m = Math.max(1, Math.round(s / 60)), h = Math.floor(m / 60);
    return h ? `${h} h ${m % 60} min` : `${m} min`;
  };
  const clock = s => new Date(Date.now() + s * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  /** short: for the slice sheet and the chip; long: for the overview */
  function text(s, long = false) {
    if (!s) return '';
    const pct = s.progress != null ? `${fmt(Math.floor(s.progress), 0)} %` : '';
    const left = s.remaining_s != null ? t('noch {d}', { d: dur(s.remaining_s) }) : '';
    switch (s.state) {
      case 'idle': return t('bereit');
      case 'printing': return long
        ? [`${t('druckt')} ${pct}`.trim(), left, s.remaining_s != null ? t('fertig um {z}', { z: clock(s.remaining_s) }) : ''].filter(Boolean).join(' · ')
        : [pct || t('druckt'), left].filter(Boolean).join(' · ');
      case 'paused': return [t('pausiert'), pct].filter(Boolean).join(' · ');
      case 'finished': return [t('fertig'), long && s.file].filter(Boolean).join(' · ');
      case 'error': return long && s.message ? `${t('Fehler')}: ${s.message}` : t('Fehler');
      case 'busy': return t('beschäftigt');
      default: return long && s.message ? s.message : t('nicht erreichbar');
    }
  }
  const dot = s => `<span class="pDot" data-s="${esc(s?.state || '')}"></span>`;
  const bar = s => ['printing', 'paused'].includes(s?.state) && s.progress != null
    ? `<div class="pBar"><i style="width:${Math.min(100, Math.max(0, Number(s.progress) || 0))}%"></i></div>` : '';

  async function poll() {
    clearTimeout(timer); timer = null;
    const ps = list();
    if (asking || document.hidden || !ps.length || !srv.configured() || !srv.can('status')) { plan(); return; }
    asking = true;
    try {
      const r = await srv.postJson('/api/status', { printers: ps.map(ask1) });
      states.clear();
      for (const p of ps) if (r[p.ref]) {
        states.set(p.ref, r[p.ref]);
        // printing or ready again: the next end or error is news, also for the same file
        if (['printing', 'idle'].includes(r[p.ref].state)) for (const k of seen) if (k.startsWith(p.ref + '|')) seen.delete(k);
      }
    } catch {
      states.clear();                // server gone: rather no status than an old one
    }
    asking = false;
    show();
    plan();
  }
  function plan() {
    clearTimeout(timer);
    if (document.hidden || !srv.configured()) return;
    const busy = [...states.values()].some(s => ['printing', 'paused', 'busy'].includes(s.state)) || $('#sheetPrint').classList.contains('open');
    timer = setTimeout(poll, busy ? POLL_BUSY : POLL_IDLE);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

  // ---------- chip above the model: the most important printer ----------
  const RANK = { error: 0, printing: 1, paused: 2, finished: 3 };
  const pill = document.createElement('button');
  pill.id = 'prPill';
  pill.type = 'button';
  pill.onclick = () => {
    active().forEach(p => seen.add(doneKey(p)));
    ctx.openSheet('#sheetPrinters');
    show();
  };
  const doneKey = p => { const s = states.get(p.ref) || {}; return `${p.ref}|${s.state}|${s.file || ''}|${s.message || ''}`; };
  function active() {
    return list().filter(p => RANK[states.get(p.ref)?.state] !== undefined && !(['finished', 'error'].includes(states.get(p.ref).state) && seen.has(doneKey(p))))
      .sort((a, b) => RANK[states.get(a.ref).state] - RANK[states.get(b.ref).state]);
  }
  /** called by the viewer whenever it redraws the row of chips */
  function decorate(row) {
    const a = active();
    if (!a.length) { pill.remove(); return; }
    const s = states.get(a[0].ref);
    pill.innerHTML = `${dot(s)}<span>${esc(a[0].name)} · ${esc(text(s))}${a.length > 1 ? ` · +${a.length - 1}` : ''}</span>`;
    row.append(pill);
  }

  // ---------- sheets ----------
  document.head.insertAdjacentHTML('beforeend', `<style>
    #activeBar #prPill { display: inline-flex; align-items: center; gap: 8px; border-color: var(--line); order: 9; }
    #dlgButtons .chip { padding: 9px 11px; }
    #prMsg { min-height: 1.4em; }
    .hcRow { display: flex; align-items: center; gap: 9px; padding: 8px 0; border-top: 1px solid var(--line); color: var(--text); }
    .hcRow i { width: 14px; height: 14px; border-radius: 50%; box-shadow: 0 0 0 1px #0003; flex: none; }
    .hcRow span { flex: 1; min-width: 0; } .hcRow b { font-weight: 400; color: var(--muted); }
    .hcRow b[data-s=ok] { color: #1f8f4d; } .hcRow b[data-s=bad] { color: #d0312d; } .hcRow b[data-s=warn] { color: #c26a00; }
    .hcRows + div { margin-top: 12px; }
  </style>`);
  document.body.insertAdjacentHTML('beforeend', `
  <div class="sheet" id="sheetPrinters"><h3>Drucker</h3><div id="prOver"></div></div>
  <div class="sheet" id="sheetPrinter">
    <h3 class="nHead"><button class="nBack" type="button" data-back="#sheetSettings" aria-label="Zurück">‹</button><span id="prTitle"></span></h3>
    <div class="ng"><span>Modell</span><select id="prModel"></select>
      <span>Name</span><input class="txt" id="prName" maxlength="40" autocomplete="off">
      <span>Anschluss</span><div class="seg"><button class="chip" type="button" data-prtype="prusalink">PrusaLink</button><button class="chip" type="button" data-prtype="moonraker">Klipper</button></div>
      <span>IP-Adresse</span><input class="txt" id="prHost" placeholder="192.168.178.XX" inputmode="url" autocapitalize="off" autocomplete="off">
      <span class="prLogin">Benutzer</span><input class="txt prLogin" id="prUser" autocapitalize="off" autocomplete="off">
      <span class="prLogin">Passwort</span><input class="txt prLogin" id="prPass" type="password" autocomplete="new-password"></div>
    <button class="nRow" type="button" id="prHeads" style="margin-top:10px"><span class="nMain">Köpfe eintragen</span><i>›</i></button>
    <div class="row nBtns"><button class="chip" id="prDel">Löschen</button><button class="chip" id="prTest">Testen</button><button class="chip on" id="prSave">Speichern</button></div>
    <p class="hint" id="prMsg"></p>
  </div>`);

  const row = (p, sub, s, extra = '') => `<button class="nRow" type="button" data-prref="${esc(p.ref)}" ${p.own ? '' : 'disabled'}>${dot(s)}
    <span class="nMain">${esc(p.name)}<small>${esc(sub)}</small>${extra}</span>${p.own ? '<i>›</i>' : ''}</button>`;
  let drawn = '';
  function show() {
    const ps = list(), none = `<p class="hint">${esc(t('Noch kein Drucker eingerichtet.'))}</p>`;
    const settings = ps.map(p => row(p, p.own ? `${p.own.type === 'moonraker' ? 'Klipper' : 'PrusaLink'} · ${p.own.host}` : t('aus config.toml'), states.get(p.ref))).join('') || none;
    const over = ps.map(p => row(p, text(states.get(p.ref), true), states.get(p.ref), bar(states.get(p.ref)))).join('') || none;
    if (settings + over !== drawn) {         // not on every poll: a tap must not hit a replaced button
      drawn = settings + over;
      $('#prList').innerHTML = settings;
      $('#prOver').innerHTML = over;
      $$('[data-prref]').forEach(b => { b.onclick = () => edit(own.find(o => 'app:' + o.id === b.dataset.prref)); });
    }
    ctx.updateActive();
    onStatus();
  }

  // ---------- edit ----------
  let editing = null, type = 'prusalink';
  const setType = v => {
    type = v;
    $$('[data-prtype]').forEach(b => b.classList.toggle('on', b.dataset.prtype === v));
    $$('.prLogin').forEach(e => { e.style.display = v === 'prusalink' ? '' : 'none'; });
    $('#prMsg').textContent = t(v === 'prusalink' ? 'Passwort am Drucker: Einstellungen → Netzwerk → PrusaLink.' : 'Bei Klipper genügt die IP-Adresse.');
  };
  $$('[data-prtype]').forEach(b => { b.onclick = () => setType(b.dataset.prtype); });
  /** [[Orca machine, name]] of everything that can be sliced */
  async function models() {
    const S = await import(new URL('vendor/slicer/slicer-settings.js', document.baseURI).href);
    return Object.values(S.PRINTERS).map(P => [P.machine, P.label.replace(/ · .*/, '')]).concat(SERVER_ONLY);
  }
  async function edit(p, machine) {
    const ms = await models();
    editing = p || null;
    const m = p?.machine || (ms.some(x => x[0] === machine) ? machine : ms[0][0]);
    $('#prTitle').textContent = t(p ? 'Drucker bearbeiten' : 'Drucker hinzufügen');
    $('#prModel').innerHTML = ms.map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join('');
    $('#prModel').value = m;
    const nameOf = k => ms.find(x => x[0] === k)?.[1] || '';
    $('#prName').value = p?.name ?? nameOf(m);
    $('#prHost').value = p?.host ?? '';
    $('#prUser').value = p?.user || 'maker';
    $('#prPass').value = p?.password ?? '';
    $('#prDel').style.display = p ? '' : 'none';
    setType(p?.type || (KLIPPER.test(m) ? 'moonraker' : 'prusalink'));
    const heads = k => { $('#prHeads').style.display = HEADS_BY_HAND.test(k) ? '' : 'none'; };
    heads(m);
    $('#prModel').onchange = () => {
      const k = $('#prModel').value;
      heads(k);
      if (ms.some(x => x[1] === $('#prName').value) || !$('#prName').value) $('#prName').value = nameOf(k);
      setType(KLIPPER.test(k) ? 'moonraker' : 'prusalink');
    };
    if (!$('#sheetPrinter').classList.contains('open')) ctx.openSheet('#sheetPrinter');
  }
  const form = () => ({
    id: editing?.id || Math.random().toString(36).slice(2, 10), machine: $('#prModel').value,
    name: $('#prName').value.trim() || $('#prModel').selectedOptions[0].textContent, type,
    host: $('#prHost').value.trim().replace(/^http:\/\//i, '').replace(/\/+$/, ''),
    user: type === 'prusalink' ? $('#prUser').value.trim() || 'maker' : '', password: type === 'prusalink' ? $('#prPass').value : '',
  });
  $('#prHeads').onclick = () => editHeads($('#prModel').value);
  $('#prAdd').onclick = () => edit();
  $('#prSave').onclick = () => {
    const p = form();
    if (!p.host) { $('#prMsg').textContent = t('Bitte Adresse eintragen.'); return; }
    if (editing) own[own.indexOf(editing)] = p; else own.push(p);
    save();
    refresh();
    ctx.openSheet('#sheetSettings');
  };
  $('#prDel').onclick = async () => {
    const yes = await ask(t('Drucker löschen?'), t('„{p}“ wird aus der App entfernt.', { p: editing.name }),
      [{ id: 'cancel', label: t('Abbrechen') }, { id: 'delete', label: t('Löschen'), main: true }]);
    if (yes !== 'delete') return;
    own = own.filter(o => o !== editing);
    save();
    refresh();
    ctx.openSheet('#sheetSettings');
  };
  /** false + message if the server cannot be used for printers */
  async function ready() {
    if (!srv.configured()) return t('Zum Testen und Drucken erst den Orca-Server verbinden.');
    if (!srv.info() && !(await srv.connect(true))) return t('Orca-Server nicht erreichbar – WLAN/VPN an? Zertifikat installiert?');
    return srv.can('connection') ? '' : t('Der Orca-Server ist zu alt. Bitte am Mac aktualisieren (server/install.sh).');
  }
  $('#prTest').onclick = async () => {
    const p = form(), msg = m => { $('#prMsg').textContent = m; };
    if (!p.host) { msg(t('Bitte Adresse eintragen.')); return; }
    msg(t('Prüfe …'));
    const no = await ready();
    if (no) { msg(no); return; }
    try {
      const s = (await srv.postJson('/api/status', { printers: [{ ref: 'test', ...connection(p) }] })).test;
      msg(s.state === 'offline' ? s.message : t('Verbunden: {s}', { s: text(s, true) }));
    } catch (e) { msg(e.message); }
  };

  // ---------- print ----------
  /** Is on the heads what the G-code was sliced for? rows: [{ label, head, type, colour }] from slicing;
   *  reported: heads from the printer's status, null if it does not tell. -> { html, bad, note } */
  function checkHeads(rows, reported) {
    let bad = false, note = reported ? '' : 'Der Drucker meldet seine Köpfe nicht. Stimmt die Liste?';
    const html = rows.map(r => {
      const h = reported ? reported[r.head - 1] || { loaded: false } : null, what = x => `${x.type} ${t(colourName(x.color))}`;
      let s = '', text = what({ type: r.type, color: r.colour });
      if (h) {
        s = 'ok';
        if (!h.loaded) { s = 'bad'; text = t('leer'); }
        else if (h.mapped) { s = 'bad'; text = t('umgelegt'); note = 'Kopf ist am Drucker umgelegt: Bitte die Zuordnung am Drucker zurücksetzen.'; }
        else if (h.type.toUpperCase() !== r.type.toUpperCase()) { s = 'bad'; text = t('jetzt {x}', { x: h.type }); }
        else if (colourDistance(h.color, r.colour) > 60) { s = 'warn'; text = t('jetzt {x}', { x: what(h) }); note ||= 'Die Farbe passt nicht zum Slicen, gedruckt wird mit der geladenen.'; }
        bad ||= s === 'bad';
      }
      return `<div class="hcRow"><i style="background:${esc(r.colour)}"></i><span>${esc(t('{f} → Kopf {n}', { f: r.label, n: r.head }))}</span><b data-s="${s}">${{ ok: '✓ ', bad: '✕ ', warn: '! ' }[s] || ''}${esc(text)}</b></div>`;
    }).join('');
    return { html: `<div class="hcRows">${html}</div>`, bad, note };
  }

  /** Asks where and whether to print. rows: heads of a multi-head G-code, see checkHeads.
   *  -> { printer, start } or null */
  async function choose(machine, model, rows = null) {
    let ps = forMachine(machine);
    if (!ps.length && srv.configured() && !srv.info()) { await srv.connect(true); ps = forMachine(machine); }
    if (!ps.length) {
      if (await ask(t('Kein Drucker eingerichtet'), t('Für {m} ist noch kein Drucker eingetragen.', { m: model }),
        [{ id: 'cancel', label: t('Abbrechen') }, { id: 'add', label: t('Einrichten'), main: true }]) === 'add') edit(null, machine);
      return null;
    }
    const no = srv.can('connection') || !ps[0].own ? (srv.configured() ? '' : await ready()) : await ready();
    if (no) { toast(no); if (!srv.configured()) srv.showSetup(); return null; }
    let p = ps[0];
    if (ps.length > 1) {
      const id = await ask(t('Auf welchem Drucker?'), '', ps.map(x => ({ id: x.ref, label: x.name })).concat({ id: 'cancel', label: t('Abbrechen') }));
      p = ps.find(x => x.ref === id);
      if (!p) return null;
    }
    let s = states.get(p.ref);
    if (rows) {                      // the heads as they are now, not as of the last poll
      try { s = (await srv.postJson('/api/status', { printers: [ask1(p)] }))[p.ref]; } catch (e) { toast(e.message); return null; }
      if (s.state === 'offline') { toast(text(s, true)); return null; }
    }
    const free = !s || ['idle', 'finished'].includes(s.state);
    const check = rows && free ? checkHeads(rows, s.heads || null) : null;
    const withRows = answer => {     // ask() shows plain text: put the list of heads above it
      if (check) $('#dlgText').innerHTML = `${check.html}<div>${esc($('#dlgText').textContent)}</div>`;
      return answer;
    };
    const more = check?.note ? t(check.note) + ' ' : '';
    if (check?.bad) {
      await withRows(ask(t('Auf {p} drucken?', { p: p.name }), check.note.startsWith('Kopf ist') ? t(check.note)
        : t('So kann der Druck nicht starten. Bitte Filament laden oder andere Köpfe wählen und neu slicen.'),
        [{ id: 'close', label: t('Schließen'), main: true }]));
      return null;
    }
    const a = await withRows(ask(t('Auf {p} drucken?', { p: p.name }),
      free ? more + t('Ist das Druckbett frei und sauber? Der Druck startet sofort.')
        : t('{p} ist gerade nicht bereit: {s}. Senden ohne Druckstart geht trotzdem.', { p: p.name, s: text(s, true) }),
      [{ id: 'cancel', label: t('Abbrechen') }, { id: 'send', label: t('Nur senden'), main: !free }].concat(free ? [{ id: 'print', label: t('Drucken'), main: true }] : [])));
    return a === 'print' || a === 'send' ? { printer: p, start: a === 'print' } : null;
  }
  /** body for POST /api/jobs/{job}/send */
  const sendBody = ({ printer: p, start }) => p.own
    ? { print: start, connection: connection(p.own), machine: p.machine, name: p.name } : { print: start, printer: p.id };

  function refresh() { show(); poll(); }
  return {
    refresh, poll, decorate, choose, sendBody,
    /** heads as the printer reports them: [{ loaded, type, color, filament }] or null */
    heads: machine => forMachine(machine).map(p => states.get(p.ref)?.heads).find(Boolean) || null,
    /** status of the printer for this Orca machine, for the slice sheet: { html, bar } */
    summary(machine) {
      const p = forMachine(machine)[0], s = p && states.get(p.ref);
      return s ? { html: `${dot(s)}${esc(text(s))}`, bar: bar(s) } : null;
    },
  };
}
