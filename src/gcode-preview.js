// =====================================================================
//  G-code preview for the sheet "Slicen" (Print Bridge only): one layer at a
//  time, seen from above, line types in colour. The three layers below are
//  drawn in grey, fainter the deeper they are, for orientation. Pinch or mouse wheel zooms, one finger pans,
//  double tap fits the part again.
//
//  Reads OrcaSlicer's G-code comments: ;LAYER_CHANGE, ;Z:, ;TYPE:.
//  Extrusion = a move with positive E (relative E, M83, as Orca writes it
//  for the Prusa printers). Arcs (G2/G3 with I/J) are split into short lines.
// =====================================================================

// Opacity of the layers below the shown one (1, 2, 3 layers down)
const BELOW = [0.45, 0.25, 0.12];

// Line type groups: label, colour. Orca's ;TYPE names map onto them.
const GROUPS = [
  ['Außenwand', '#ff8a1f'],
  ['Innenwand', '#ffd08a'],
  ['Infill', '#d9483b'],
  ['Massiv', '#a970d6'],
  ['Stützen', '#38a3d9'],
  ['Brim', '#3fbf74'],
  ['Sonstiges', '#8a8f98'],
];
const TYPE_GROUP = {
  'Outer wall': 0, 'Overhang wall': 0,
  'Inner wall': 1,
  'Sparse infill': 2,
  'Internal solid infill': 3, 'Solid infill': 3, 'Top surface': 3, 'Bottom surface': 3,
  'Bridge': 3, 'Internal Bridge': 3, 'Gap infill': 3, 'Ironing': 3,
  'Support': 4, 'Support interface': 4, 'Support transition': 4,
  'Brim': 5, 'Skirt': 5,
};
const OTHER = 6;

/**
 * G-code (Uint8Array or text) -> { layers: [{ z, seg: Float32Array (x0,y0,x1,y1)…, grp: Uint8Array }], box }
 * Only extrusions after the first ;LAYER_CHANGE (the purge line of the start G-code is left out).
 */
export function parseGcode(bytes) {
  const text = typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes);      // text: from the server
  const layers = [];
  let seg = null, grp = null, cur = null;
  let x = 0, y = 0, group = OTHER, relE = true, lastE = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const finish = () => { if (cur) { cur.seg = Float32Array.from(seg); cur.grp = Uint8Array.from(grp); } };
  const add = (x0, y0, x1, y1) => {
    seg.push(x0, y0, x1, y1); grp.push(group);
    if (group !== OTHER) {
      if (x1 < minX) minX = x1; if (x1 > maxX) maxX = x1;
      if (y1 < minY) minY = y1; if (y1 > maxY) maxY = y1;
    }
  };
  const n = text.length;
  for (let i = 0; i < n;) {
    let j = text.indexOf('\n', i);
    if (j < 0) j = n;
    const c = text.charCodeAt(i);
    if (c === 59) {                                             // ';' comment line
      if (text.startsWith(';LAYER_CHANGE', i)) {
        finish();
        cur = { z: 0 }; seg = []; grp = [];
        layers.push(cur);
      } else if (text.startsWith(';Z:', i)) {
        if (cur) cur.z = parseFloat(text.slice(i + 3, j));
      } else if (text.startsWith(';TYPE:', i)) {
        group = TYPE_GROUP[text.slice(i + 6, j).trim()] ?? OTHER;
      }
    } else if (c === 71) {                                      // 'G'
      let line = text.slice(i, j);
      const k = line.indexOf(';');
      if (k >= 0) line = line.slice(0, k);
      const code = parseInt(line.slice(1), 10);
      if (code >= 0 && code <= 3) {
        let nx = x, ny = y, e = null, I = 0, J = 0;
        for (const w of line.split(' ')) {
          const v = parseFloat(w.slice(1));
          switch (w.charCodeAt(0)) {
            case 88: nx = v; break;   // X
            case 89: ny = v; break;   // Y
            case 69: e = v; break;    // E
            case 73: I = v; break;    // I
            case 74: J = v; break;    // J
          }
        }
        let de = 0;
        if (e !== null) { de = relE ? e : e - lastE; lastE = relE ? lastE : e; }
        if (cur && de > 0) {
          if (code <= 1) {
            if (nx !== x || ny !== y) add(x, y, nx, ny);
          } else {                                              // arc around (x+I, y+J)
            const cx = x + I, cy = y + J, r = Math.hypot(I, J);
            const a0 = Math.atan2(y - cy, x - cx);
            let a1 = Math.atan2(ny - cy, nx - cx);
            if (code === 2) { while (a1 >= a0) a1 -= 2 * Math.PI; }   // clockwise
            else { while (a1 <= a0) a1 += 2 * Math.PI; }
            const steps = Math.max(2, Math.min(64, Math.ceil(Math.abs(a1 - a0) * r / 0.5)));
            let px = x, py = y;
            for (let s = 1; s <= steps; s++) {
              const a = a0 + (a1 - a0) * s / steps;
              const qx = s === steps ? nx : cx + r * Math.cos(a), qy = s === steps ? ny : cy + r * Math.sin(a);
              add(px, py, qx, qy); px = qx; py = qy;
            }
          }
        }
        x = nx; y = ny;
      } else if (code === 92) {                                 // G92 E0
        lastE = 0;
      }
    } else if (c === 77) {                                      // 'M'
      if (text.startsWith('M83', i)) relE = true;
      else if (text.startsWith('M82', i)) relE = false;
    }
    i = j + 1;
  }
  finish();
  // no empty layers at the end
  while (layers.length && layers[layers.length - 1].seg.length === 0) layers.pop();
  const box = isFinite(minX) ? { minX, minY, maxX, maxY } : { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  return { layers, box };
}

const CSS = `
#gcPrev { position: fixed; inset: 0; z-index: 20; background: var(--bg); display: none; flex-direction: column; }
#gcPrev.show { display: flex; }
#gcPrev header { display: flex; align-items: center; gap: 8px; padding: calc(var(--safe-t, 0px) + 10px) 12px 8px; }
#gcPrev header b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#gcPrev canvas { flex: 1; min-height: 0; width: 100%; touch-action: none; display: block; }
#gcPrev .ctl { padding: 8px 12px calc(var(--safe-b, 0px) + 12px); background: var(--panel); border-top: 1px solid var(--line); }
#gcPrev .ctl .row { margin-bottom: 6px; flex-wrap: nowrap; }
#gcPrev .lay { font: 600 13px ui-monospace, Menlo, monospace; white-space: nowrap; min-width: 0; flex: 1; text-align: center; }
#gcPrev .legend { display: flex; flex-wrap: wrap; gap: 6px; }
#gcPrev .legend button { border: 1px solid var(--line); background: var(--panel2); color: var(--text); border-radius: 999px;
  padding: 4px 10px; font-size: 12.5px; display: flex; align-items: center; gap: 6px; }
#gcPrev .legend button.off { opacity: .4; }
#gcPrev .legend i { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
`;

/**
 * The preview overlay (created on first use).
 * ctx: $, t, fmt. Returns { show(parsed, title, bed) } with bed = { x, y } in mm (or null).
 */
export function initGcodePreview(ctx) {
  const { t, fmt } = ctx;
  document.head.insertAdjacentHTML('beforeend', `<style>${CSS}</style>`);
  document.body.insertAdjacentHTML('beforeend', `
  <div id="gcPrev">
    <header><b id="gcTitle">Vorschau</b><button class="chip" id="gcClose">✕</button></header>
    <canvas id="gcCanvas"></canvas>
    <div class="ctl">
      <div class="row"><button class="chip" id="gcDown">◀</button><span class="lay" id="gcLayer"></span><button class="chip" id="gcUp">▶</button></div>
      <div class="row"><input type="range" id="gcRange" min="1" max="1" value="1"></div>
      <div class="legend" id="gcLegend"></div>
    </div>
  </div>`);
  const root = document.getElementById('gcPrev');
  const canvas = document.getElementById('gcCanvas');
  const range = document.getElementById('gcRange');
  const g2d = canvas.getContext('2d');
  let data = null, layer = 0;
  const hidden = new Set();
  const view = { s: 1, tx: 0, ty: 0 };          // screen = (x*s + tx, -y*s + ty) in CSS pixels

  // The printer's bed and its coordinate system at the origin (front left), as in Orca: X red,
  // Y green, Z (pointing at the viewer) blue. The view starts on the whole bed, so the origin shows;
  // a double tap switches between the bed and the part.
  let bed = null, fitBed = true;
  const AXIS = { X: '#e53935', Y: '#43a047', Z: '#1e88e5' };

  function fit() {
    const { minX, minY, maxX, maxY } = bed && fitBed ? { minX: 0, minY: 0, maxX: bed.x, maxY: bed.y } : data.box;
    const w = canvas.clientWidth, h = canvas.clientHeight, pad = 24;
    view.s = Math.min((w - 2 * pad) / Math.max(maxX - minX, 1), (h - 2 * pad) / Math.max(maxY - minY, 1));
    view.tx = w / 2 - (minX + maxX) / 2 * view.s;
    view.ty = h / 2 + (minY + maxY) / 2 * view.s;
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(canvas.clientWidth * dpr);
    canvas.height = Math.round(canvas.clientHeight * dpr);
  }

  function strokeLayer(L, color, width, alpha, onlyGroup) {
    const { seg, grp } = L;
    g2d.globalAlpha = alpha;
    g2d.strokeStyle = color;
    g2d.lineWidth = width;
    g2d.beginPath();
    let px = NaN, py = NaN;
    for (let k = 0, q = 0; k < seg.length; k += 4, q++) {
      const gq = grp[q];
      if (onlyGroup >= 0 ? gq !== onlyGroup : hidden.has(gq)) continue;
      const x0 = seg[k] * view.s + view.tx, y0 = -seg[k + 1] * view.s + view.ty;
      const x1 = seg[k + 2] * view.s + view.tx, y1 = -seg[k + 3] * view.s + view.ty;
      if (x0 !== px || y0 !== py) g2d.moveTo(x0, y0);
      g2d.lineTo(x1, y1);
      px = x1; py = y1;
    }
    g2d.stroke();
  }

  function draw() {
    if (!data) return;
    const dpr = window.devicePixelRatio || 1;
    g2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    g2d.clearRect(0, 0, canvas.width, canvas.height);
    g2d.lineCap = 'round'; g2d.lineJoin = 'round';
    const width = Math.max(1, 0.42 * view.s);
    // the three layers below in grey, the deeper the fainter (drawn deepest first)
    for (let d = BELOW.length; d >= 1; d--) {
      const below = data.layers[layer - d];
      if (below) strokeLayer(below, '#8a8a8a', width, BELOW[d - 1], -1);
    }
    const L = data.layers[layer];
    for (let gq = 0; gq < GROUPS.length; gq++) if (!hidden.has(gq)) strokeLayer(L, GROUPS[gq][1], width, 1, gq);
    g2d.globalAlpha = 1;
    drawBed();
    document.getElementById('gcLayer').textContent =
      t('Schicht {n} / {m} · Z {z} mm', { n: layer + 1, m: data.layers.length, z: fmt(L.z, 2) });
  }

  function drawBed() {
    if (!bed) return;
    const ox = view.tx, oy = view.ty;                           // screen position of the origin
    g2d.save();
    g2d.strokeStyle = '#8a8f98'; g2d.globalAlpha = 0.5; g2d.lineWidth = 1; g2d.setLineDash([4, 4]);
    g2d.strokeRect(ox, oy - bed.y * view.s, bed.x * view.s, bed.y * view.s);
    g2d.restore();
    const len = Math.max(28, Math.round(Math.min(bed.x, bed.y) * 0.14 / 5) * 5 * view.s);   // about 14 % of the bed, at least 28 px
    g2d.save();
    g2d.lineWidth = 2.5; g2d.lineCap = 'round';
    g2d.font = 'bold 13px system-ui, sans-serif'; g2d.textAlign = 'center'; g2d.textBaseline = 'middle';
    for (const [name, dx, dy] of [['X', 1, 0], ['Y', 0, -1]]) {
      g2d.strokeStyle = g2d.fillStyle = AXIS[name];
      g2d.beginPath(); g2d.moveTo(ox, oy); g2d.lineTo(ox + dx * len, oy + dy * len); g2d.stroke();
      g2d.fillText(name, ox + dx * (len + 11), oy + dy * (len + 11));
    }
    // Z points out of the screen: a circle with a dot, diagonally next to the origin
    const zx = ox - 14, zy = oy + 14;
    g2d.strokeStyle = g2d.fillStyle = AXIS.Z;
    g2d.beginPath(); g2d.arc(zx, zy, 6, 0, 2 * Math.PI); g2d.stroke();
    g2d.beginPath(); g2d.arc(zx, zy, 2, 0, 2 * Math.PI); g2d.fill();
    g2d.fillText('Z', zx - 13, zy + 4);
    g2d.restore();
  }

  function setLayer(i) {
    layer = Math.max(0, Math.min(data.layers.length - 1, i));
    range.value = layer + 1;
    draw();
  }

  function legend() {
    const used = new Set();
    for (const L of data.layers) for (const gq of L.grp) used.add(gq);
    const el = document.getElementById('gcLegend');
    el.innerHTML = GROUPS.map(([name, col], gq) => used.has(gq)
      ? `<button data-g="${gq}" class="${hidden.has(gq) ? 'off' : ''}"><i style="background:${col}"></i>${t(name)}</button>` : '').join('');
    el.querySelectorAll('button').forEach(b => (b.onclick = () => {
      const gq = +b.dataset.g;
      hidden.has(gq) ? hidden.delete(gq) : hidden.add(gq);
      b.classList.toggle('off', hidden.has(gq));
      draw();
    }));
  }

  // ---------- controls ----------
  range.oninput = () => setLayer(+range.value - 1);
  document.getElementById('gcDown').onclick = () => setLayer(layer - 1);
  document.getElementById('gcUp').onclick = () => setLayer(layer + 1);
  document.getElementById('gcClose').onclick = () => { root.classList.remove('show'); data = null; };
  window.addEventListener('resize', () => { if (data) { resize(); fit(); draw(); } });

  // zoom around a point (CSS pixels)
  const zoomAt = (px, py, f) => {
    view.tx = px - (px - view.tx) * f; view.ty = py - (py - view.ty) * f; view.s *= f;
  };
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
    draw();
  }, { passive: false });
  const ptrs = new Map();
  let lastTap = 0, pinch = null;
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) {
      const now = Date.now();
      if (now - lastTap < 300) { fitBed = !fitBed; fit(); draw(); }
      lastTap = now;
    }
    pinch = null;
  });
  canvas.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    const r = canvas.getBoundingClientRect();
    if (ptrs.size === 1) {
      view.tx += e.clientX - p.x; view.ty += e.clientY - p.y;
    } else if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      const before = Math.hypot(a.x - b.x, a.y - b.y);
      p.x = e.clientX; p.y = e.clientY;
      const after = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
      if (pinch) { view.tx += mx - pinch.x; view.ty += my - pinch.y; }
      if (before > 0) zoomAt(mx, my, after / before);
      pinch = { x: mx, y: my };
      draw();
      return;
    }
    p.x = e.clientX; p.y = e.clientY;
    draw();
  });
  const up = e => { ptrs.delete(e.pointerId); pinch = null; };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);

  return {
    /** parsed = parseGcode(...); starts at the first layer */
    show(parsed, title, bedSize = null) {
      data = parsed;
      bed = bedSize && bedSize.x && bedSize.y ? { x: bedSize.x, y: bedSize.y } : null;
      fitBed = true;
      document.getElementById('gcTitle').textContent = title;
      root.classList.add('show');
      if (!data.layers.length) return;
      range.max = data.layers.length;
      resize(); fit(); legend();
      setLayer(0);
    },
  };
}
