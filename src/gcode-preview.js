// =====================================================================
//  G-code preview for the sheet "Slicen" (Print Bridge only), in 3D and turned, moved and zoomed
//  like the model in the viewer.
//
//  The whole figure shows through, the chosen layer is drawn with its real lines on top:
//    colours:   "Farbe" (filament of each head, only for G-code with several heads) or "Linientyp"
//    "Nur Schicht": only the chosen layer is solid; "Aufbau": everything up to it, the rest shows through
//
//  Reads OrcaSlicer's G-code comments ;LAYER_CHANGE, ;Z:, ;TYPE: and tool changes (T0 …).
//  Extrusion = a move with positive E. Arcs (G2/G3 with I/J) are split into short lines.
//
//  Big prints have more than a million lines. So nothing is built per line on the CPU: the lines are
//  instances of one small box, the shader cuts them at the chosen height, and only the skin of the
//  figure (outer walls, top faces, tower, supports) is drawn for the layers that show through.
// =====================================================================
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ICONS } from './icons.js';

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
const OTHER = 6;
// Part of the skin: WALL = both sides and the top of the line, FLAT = its top only, INNER = only if there is
// room for it (closes small gaps on slopes), NONE = inside
const NONE = 0, WALL = 1, FLAT = 2, INNER = 3;
const TYPES = {
  'Outer wall': [0, WALL], 'Overhang wall': [0, WALL],
  'Inner wall': [1, INNER],
  'Sparse infill': [2, NONE],
  'Internal solid infill': [3, INNER], 'Solid infill': [3, INNER], 'Internal Bridge': [3, NONE],
  'Top surface': [3, FLAT], 'Bottom surface': [3, FLAT], 'Bridge': [3, FLAT], 'Gap infill': [3, FLAT], 'Ironing': [3, NONE],
  'Support': [4, WALL], 'Support transition': [4, WALL], 'Support interface': [4, FLAT],
  'Brim': [5, FLAT], 'Skirt': [5, FLAT],
  'Prime tower': [OTHER, WALL],
};
const SKIN_MAX = 450000;            // lines of the skin; above this only every 2nd, 3rd … layer of walls is drawn, but taller
const INNER_MAX = 250000;
const SMOOTH = 200000;              // above this the picture gets coarser while a finger moves it
const MOVE_MAX = 80000;             // lines of the skin while a finger moves the figure (coarseOf), if it has more
const MOVE_JOIN = 0.25;             // mm: short lines that bend less than this become one
const REST = 150;                   // ms without movement until everything is drawn again

/** typed array that grows */
class Buf {
  constructor(Type, n) { this.a = new Type(n); this.n = 0; }
  room(k) { if (this.n + k > this.a.length) { const b = new this.a.constructor(this.a.length * 2); b.set(this.a); this.a = b; } }
  done() { return this.a.slice(0, this.n); }
}

/**
 * G-code (Uint8Array or text) -> { count, seg: Float32Array (x0,y0,x1,y1 per line), info: Uint8Array (group, tool, skin, 0 per line),
 *   start: first line of each layer (+ end), z: top of each layer, box, tools: [used tool numbers], colours: [per tool] }
 * Only extrusions after the first ;LAYER_CHANGE (the purge line of the start G-code is left out).
 */
export function parseGcode(bytes) {
  const text = typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes);      // text: from the server
  const seg = new Buf(Float32Array, 1 << 20), info = new Buf(Uint8Array, 1 << 20), start = [], z = [];
  let x = 0, y = 0, group = OTHER, skin = NONE, tool = 0, relE = true, lastE = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x0, y0, x1, y1) => {
    seg.room(4); info.room(4);
    const s = seg.a, i = seg.n;
    s[i] = x0; s[i + 1] = y0; s[i + 2] = x1; s[i + 3] = y1;
    seg.n += 4;
    info.a[info.n] = group; info.a[info.n + 1] = tool; info.a[info.n + 2] = skin;
    info.n += 4;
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
      if (text.startsWith(';LAYER_CHANGE', i)) { start.push(seg.n / 4); z.push(z.length ? z[z.length - 1] : 0); }
      else if (text.startsWith(';Z:', i)) { if (z.length) z[z.length - 1] = parseFloat(text.slice(i + 3, j)); }
      else if (text.startsWith(';TYPE:', i)) [group, skin] = TYPES[text.slice(i + 6, j).trim()] || [OTHER, NONE];
      else if (text.startsWith('; CONFIG_BLOCK_START', i)) break;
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
        if (start.length && de > 0) {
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
    } else if (c === 84) {                                      // 'T': tool change
      const t = parseInt(text.slice(i + 1, i + 4), 10);
      if (t >= 0 && t < 16) tool = t;
    }
    i = j + 1;
  }
  const count = seg.n / 4;
  while (start.length && start[start.length - 1] === count) { start.pop(); z.pop(); }      // no empty layers at the end
  start.push(count);
  const box = isFinite(minX) ? { minX, minY, maxX, maxY } : { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  const out = { count, seg: seg.done(), info: info.done(), start, z, box, colours: [] };
  out.tools = [...out.info.reduce((s, v, i) => (i % 4 === 1 ? s.add(v) : s), new Set())].sort((a, b) => a - b);
  const col = text.slice(-400000).match(/^; filament_colour = (.*)$/m);
  if (col) out.colours = col[1].split(';').map(c => (/^#[0-9a-f]{6}/i.test(c.trim()) ? c.trim().slice(0, 7) : '#cccccc'));
  return out;
}

/** The skin of the figure as instance data: { seg, z: (bottom, top per line), info, count } */
export function skinOf(d) {
  let walls = 0, flats = 0, inner = 0;
  for (let i = 2; i < d.info.length; i += 4) { const k = d.info[i]; if (k === WALL) walls++; else if (k === FLAT) flats++; else if (k === INNER) inner++; }
  const withInner = walls + flats + inner <= INNER_MAX;
  const step = Math.max(1, Math.ceil(walls / Math.max(SKIN_MAX - flats, SKIN_MAX / 3)));
  const max = walls + flats + (withInner ? inner : 0);
  const seg = new Float32Array(max * 4), z = new Float32Array(max * 2), info = new Uint8Array(max * 4);
  let n = 0;
  const layers = d.z.length;
  for (let l = 0; l < layers; l++) {
    const lo = l ? d.z[l - 1] : 0, hi = d.z[l], tall = d.z[Math.min(layers - 1, l + step - 1)];
    for (let i = d.start[l]; i < d.start[l + 1]; i++) {
      const k = d.info[i * 4 + 2];
      if (k === NONE || (k === INNER && !withInner) || (k === WALL && l % step)) continue;
      seg.set(d.seg.subarray(i * 4, i * 4 + 4), n * 4);
      info.set(d.info.subarray(i * 4, i * 4 + 4), n * 4);
      z[n * 2] = Math.min(lo, hi); z[n * 2 + 1] = k === WALL ? tall : hi;
      n++;
    }
  }
  return { seg: seg.subarray(0, n * 4), z: z.subarray(0, n * 2), info: info.subarray(0, n * 4), count: n, step };
}

/** The skin with fewer lines, for turning and zooming: short lines of a curve joined, then only every 2nd, 3rd … layer of walls, but taller */
export function coarseOf(skin, max = MOVE_MAX, join = MOVE_JOIN) {
  const { seg: S, z: Z, info: I, count } = skin;
  const seg = new Float32Array(count * 4), z = new Float32Array(count * 2), info = new Uint8Array(count * 4), layer = new Uint32Array(count);
  const tops = [];                                               // top of the walls of each layer
  let n = 0, walls = 0, l = -1, lo = NaN, first = 0;
  // may the lines first … last become one? All points between must lie close to it
  const straight = last => {
    const x0 = S[first * 4], y0 = S[first * 4 + 1], dx = S[last * 4 + 2] - x0, dy = S[last * 4 + 3] - y0, len = Math.hypot(dx, dy);
    if (len < 1e-6) return false;
    for (let i = first; i < last; i++) {
      const px = S[i * 4 + 2] - x0, py = S[i * 4 + 3] - y0, along = (px * dx + py * dy) / len;
      if (Math.abs(px * dy - py * dx) / len > join || along < 0 || along > len) return false;
    }
    return true;
  };
  const put = last => {
    seg[n * 4] = S[first * 4]; seg[n * 4 + 1] = S[first * 4 + 1]; seg[n * 4 + 2] = S[last * 4 + 2]; seg[n * 4 + 3] = S[last * 4 + 3];
    z[n * 2] = Z[first * 2]; z[n * 2 + 1] = Z[first * 2 + 1];
    info.set(I.subarray(first * 4, first * 4 + 4), n * 4);
    layer[n] = l;
    if (I[first * 4 + 2] === WALL) { walls++; tops[l] = Math.max(tops[l], Z[first * 2 + 1]); }
    n++;
  };
  for (let i = 0; i < count; i++) {
    if (Z[i * 2] !== lo) { lo = Z[i * 2]; l++; tops[l] = 0; }
    first = i;
    let j = i;
    while (j + 1 < count && j - i < 24 && Z[j * 2 + 2] === lo && Z[j * 2 + 3] === Z[i * 2 + 1] && I[j * 4 + 4] === I[i * 4] && I[j * 4 + 5] === I[i * 4 + 1]
      && I[j * 4 + 6] === I[i * 4 + 2] && S[j * 4 + 4] === S[j * 4 + 2] && S[j * 4 + 5] === S[j * 4 + 3] && straight(j + 1)) j++;
    put(j);
    i = j;
  }
  const step = Math.max(1, Math.ceil(walls / Math.max(max - (n - walls), max / 2)));
  if (step > 1) {
    // layers with walls, in groups of "step": the first one of each group stands for all of them
    const withWalls = [];
    tops.forEach((t, k) => { if (t) withWalls.push(k); });
    const top = new Map();
    for (let k = 0; k < withWalls.length; k += step) top.set(withWalls[k], tops[withWalls[Math.min(withWalls.length - 1, k + step - 1)]]);
    let m = 0;
    for (let i = 0; i < n; i++) {
      const wall = info[i * 4 + 2] === WALL;
      if (wall && !top.has(layer[i])) continue;
      seg.copyWithin(m * 4, i * 4, i * 4 + 4); info.copyWithin(m * 4, i * 4, i * 4 + 4);
      z[m * 2] = z[i * 2]; z[m * 2 + 1] = wall ? top.get(layer[i]) : z[i * 2 + 1];
      m++;
    }
    n = m;
  }
  return { seg: seg.slice(0, n * 4), z: z.slice(0, n * 2), info: info.slice(0, n * 4), count: n, step };
}

// ---------- drawing ----------
// One line = a box without ends and bottom: position = (along 0/1, side -1/+1, bottom/top 0/1), face 0 = side, 1 = top
const BOX = (() => {
  const p = [], f = [];
  const quad = (a, b, c, d, face) => { for (const v of [a, b, c, a, c, d]) { p.push(...v); f.push(face); } };
  quad([0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1], 0);
  quad([0, -1, 0], [1, -1, 0], [1, -1, 1], [0, -1, 1], 0);
  quad([0, 1, 1], [1, 1, 1], [1, -1, 1], [0, -1, 1], 1);
  return { p: new THREE.Float32BufferAttribute(p, 3), f: new THREE.Float32BufferAttribute(f, 1) };
})();
const VERT = `
  attribute float face; attribute vec4 seg; attribute vec2 zz; attribute vec4 info;
  uniform vec4 pal[16]; uniform float byTool, from, to, width, layerZ;
  varying vec3 vCol;
  invariant gl_Position;
  void main() {
    vec4 c = pal[int(byTool > 0.5 ? info.y : info.x)];
    float lo = max(zz.x, from), hi = min(zz.y, to);
    bool flat_ = info.z > 1.5;                       // tops only
    if (layerZ >= 0.0) { hi = layerZ; lo = hi - 1.0; flat_ = true; }
    vec2 d = seg.zw - seg.xy; float len = max(length(d), 1e-5); d /= len;
    vec2 n = vec2(d.y, -d.x);
    // a side stands on the middle of the line (no gaps between layers), the top covers its width
    float w = face > 0.5 ? width : 0.0, ext = layerZ >= 0.0 ? width * 0.7 : 0.0;
    vec2 p = mix(seg.xy - d * ext, seg.zw + d * ext, position.x) + n * position.y * w;
    bool off = c.a < 0.5 || hi <= lo + 1e-4 || (flat_ && (face < 0.5 || zz.y > to + 1e-4) && !(layerZ >= 0.0 && face > 0.5));
    vec3 nn = face > 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(n * position.y, 0.0);
    float s = 0.58 + 0.42 * (dot(nn, normalize(vec3(0.35, -0.7, 0.62))) * 0.5 + 0.5);
    vCol = c.rgb * s;
    gl_Position = off ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(p, mix(lo, hi, position.z), 1.0);
  }`;
const FRAG = `
  uniform float alpha; varying vec3 vCol;
  void main() { gl_FragColor = vec4(vCol, alpha); }`;

const CSS = `
#gcPrev { position: fixed; inset: 0; z-index: 20; background: var(--bg); display: none; flex-direction: column; }
#gcPrev.show { display: flex; }
#gcPrev header { display: flex; align-items: center; gap: 8px; padding: calc(var(--safe-t, 0px) + 10px) 12px 8px; }
#gcPrev header b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#gcPrev header .ic svg { width: 19px; height: 19px; }
#gcPrev #gcView { flex: 1; min-height: 0; position: relative; }
#gcPrev canvas { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; display: block; }
#gcPrev .ctl { padding: 12px 14px calc(var(--safe-b, 0px) + 12px); background: var(--panel); border-top: 1px solid var(--line); border-radius: 16px 16px 0 0; }
#gcPrev .ctl .row { margin-bottom: 8px; flex-wrap: nowrap; }
#gcPrev .ctl .seg { flex: 1 1 0; min-width: 0; }
#gcPrev .lay { font: 600 13px ui-monospace, Menlo, monospace; white-space: nowrap; min-width: 0; flex: 1; text-align: center; }
#gcPrev .legend { display: flex; flex-wrap: wrap; gap: 6px; }
#gcPrev .legend button { border: 1px solid var(--line); background: var(--panel2); color: var(--text); border-radius: 999px;
  padding: 4px 10px; font-size: 12.5px; display: flex; align-items: center; gap: 6px; }
#gcPrev .legend button.off { opacity: .4; }
#gcPrev .legend i { width: 11px; height: 11px; border-radius: 50%; display: inline-block; box-shadow: 0 0 0 1px #0003; }
`;

/**
 * The preview overlay (created on first use).
 * ctx: $, t, fmt, bedCopy() – the bed as shown in the viewer, clearColor() – background of the viewer.
 * Returns { show(parsed, title, heads) }; heads = [{ head, label, colour }] for the legend, if there are several.
 */
export function initGcodePreview(ctx) {
  const { t, fmt } = ctx;
  const $id = id => document.getElementById(id);
  document.head.insertAdjacentHTML('beforeend', `<style>${CSS}</style>`);
  document.body.insertAdjacentHTML('beforeend', `
  <div id="gcPrev">
    <header><b id="gcTitle">Vorschau</b><button class="chip" id="gcFit" type="button" aria-label="Einpassen"><span class="ic">${ICONS.fit}</span></button><button class="chip" id="gcClose" type="button" aria-label="Schließen">✕</button></header>
    <div id="gcView"></div>
    <div class="ctl">
      <div class="row"><div class="seg" id="gcColourSeg"><button class="chip" type="button" data-gccol="1">Farbe</button><button class="chip" type="button" data-gccol="0">Linientyp</button></div>
        <div class="seg"><button class="chip" type="button" data-gcbuild="0">Nur Schicht</button><button class="chip" type="button" data-gcbuild="1">Aufbau</button></div></div>
      <div class="row"><button class="chip" id="gcDown" type="button">◀</button><span class="lay" id="gcLayer"></span><button class="chip" id="gcUp" type="button">▶</button></div>
      <div class="row"><input type="range" id="gcRange" min="1" max="1" value="1"></div>
      <div class="legend" id="gcLegend"></div>
    </div>
  </div>`);
  const root = $id('gcPrev'), view = $id('gcView'), range = $id('gcRange');
  let data = null, skin = null, heads = [], layer = 0, byTool = false, build = false;
  const hidden = { tool: new Set(), type: new Set() };
  let gl = null;            // { renderer, scene, camera, controls, meshes … }, only while the preview is open

  const colours = tools => Array.from({ length: 16 }, (_, i) => {
    const c = new THREE.Color(tools ? data.colours[i] || '#cccccc' : (GROUPS[i] || GROUPS[OTHER])[1]).convertLinearToSRGB();
    return new THREE.Vector4(c.r, c.g, c.b, hidden[tools ? 'tool' : 'type'].has(i) ? 0 : 1);
  });
  const plain = (r, g, b, like) => like.map(v => new THREE.Vector4(r, g, b, v.w));

  function material(opts = {}) {
    return new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, ...opts,
      uniforms: { pal: { value: colours(false) }, byTool: { value: 0 }, from: { value: -1 }, to: { value: 1e6 },
        width: { value: 0.27 }, layerZ: { value: -1 }, alpha: { value: 1 } },
    });
  }
  function geometry(seg, z, info, count) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', BOX.p.clone());     // own copies: dispose() of one geometry deletes its buffers
    g.setAttribute('face', BOX.f.clone());
    g.setAttribute('seg', new THREE.InstancedBufferAttribute(seg, 4));
    g.setAttribute('zz', z ? new THREE.InstancedBufferAttribute(z, 2) : new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2));
    g.setAttribute('info', new THREE.InstancedBufferAttribute(info, 4));
    g.instanceCount = count;
    return g;
  }

  function open3d() {
    const canvas = document.createElement('canvas');
    canvas.id = 'gcCanvas';
    view.replaceChildren(canvas);
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setClearColor(ctx.clearColor());
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
    camera.up.set(0, 0, 1);
    scene.add(ctx.bedCopy());
    // the same handling as in the viewer
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = false;
    controls.screenSpacePanning = true;
    controls.zoomToCursor = true;
    controls.addEventListener('change', draw);
    const c = skin.count > MOVE_MAX ? skin.coarse ||= coarseOf(skin) : null;
    if (c) {
      controls.addEventListener('start', () => moving(true));
      controls.addEventListener('end', () => moving(false));
    }
    const g = geometry(skin.seg, skin.z, skin.info, skin.count);
    const mesh = (mat, order, geo = g) => { const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = order; scene.add(m); return m; };
    gl = {
      renderer, scene, camera, controls, geo: g, coarse: c && geometry(c.seg, c.z, c.info, c.count), full: true,
      solid: mesh(material(), 1),
      // all of these count as transparent for three.js, so that renderOrder alone decides
      rim: mesh(material({ transparent: true, depthTest: false }), 6), lines: mesh(material({ transparent: true, depthTest: false }), 7),
      // skin that shows through: first only its depth, then the nearest surface once – so it is evenly transparent
      pre: mesh(material({ transparent: true, colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 8 }), 4),
      ghost: mesh(material({ transparent: true, depthWrite: false }), 5),
    };
    gl.ghost.material.uniforms.alpha.value = 0.3;
  }
  /** fewer lines while the figure moves, all of them again shortly after (a mouse wheel ends after every notch) */
  let rest = 0;
  function moving(on) {
    clearTimeout(rest);
    if (!on) { rest = setTimeout(() => detail(true), REST); return; }
    detail(false);
  }
  function detail(full) {
    if (!gl || gl.full === full) return;
    gl.full = full;
    for (const k of ['solid', 'pre', 'ghost']) gl[k].geometry = full ? gl.geo : gl.coarse;
    if (skin.count > SMOOTH) sharp(full);
    draw();
  }
  function close3d() {
    clearTimeout(rest);
    if (!gl) return;
    gl.controls.dispose();
    for (const k of ['solid', 'rim', 'lines', 'pre', 'ghost']) gl[k].material.dispose();
    gl.geo.dispose(); gl.coarse?.dispose(); gl.lines.geometry.dispose();
    gl.renderer.dispose();
    gl.renderer.forceContextLoss();       // gives the memory back at once
    gl = null;
    view.replaceChildren();
  }

  function sharp(on) {
    gl.renderer.setPixelRatio(on ? Math.min(window.devicePixelRatio || 1, 2) : 1);
    gl.renderer.setSize(view.clientWidth, view.clientHeight, false);
  }
  function resize() {
    if (!gl) return;
    gl.camera.aspect = view.clientWidth / Math.max(1, view.clientHeight);
    gl.camera.updateProjectionMatrix();
    sharp(gl.full || skin.count <= SMOOTH);
    draw();
  }
  function fit() {
    const b = data.box, h = data.z[data.z.length - 1] || 1;
    const c = new THREE.Vector3((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, h / 2);
    const r = Math.max(1, Math.hypot(b.maxX - b.minX, b.maxY - b.minY, h) / 2);
    const v = THREE.MathUtils.degToRad(gl.camera.fov) / 2, a = Math.min(v, Math.atan(Math.tan(v) * gl.camera.aspect));
    const dist = r / Math.sin(a) * 0.9;
    gl.controls.target.copy(c);
    gl.camera.position.copy(c).add(new THREE.Vector3(1, -1.6, 1.05).normalize().multiplyScalar(dist));
    gl.camera.near = dist / 200; gl.camera.far = dist * 50;
    gl.camera.updateProjectionMatrix();
    gl.controls.update();
    draw();
  }

  let pending = false;
  function draw() {
    if (pending || !gl) return;
    pending = true;
    requestAnimationFrame(render);
  }
  function render() {
    pending = false;
    if (!gl) return;
    // lines at least about 1.5 pixels wide, with a rim, so that white lines on a white figure can be seen
    const px = 2 * Math.tan(THREE.MathUtils.degToRad(gl.camera.fov) / 2) * gl.camera.position.distanceTo(gl.controls.target) / Math.max(1, view.clientHeight);
    const w = Math.max(0.2, 0.75 * px);
    gl.lines.material.uniforms.width.value = w;
    gl.rim.material.uniforms.width.value = w + Math.min(0.9 * px, 0.5);
    gl.renderer.render(gl.scene, gl.camera);
  }

  /** colours, mode and chosen layer -> uniforms and the lines of that layer */
  function update() {
    const z = data.z[layer], pal = colours(byTool), dark = document.documentElement.dataset.theme !== 'light';
    const s = data.start[layer], e = data.start[layer + 1];
    gl.lines.geometry !== gl.geo && gl.lines.geometry.dispose();
    gl.lines.geometry = gl.rim.geometry = geometry(data.seg.subarray(s * 4, e * 4), null, data.info.subarray(s * 4, e * 4), e - s);
    for (const [m, p] of [[gl.solid, pal], [gl.lines, pal], [gl.rim, dark ? plain(0.62, 0.66, 0.72, pal) : plain(0.22, 0.2, 0.17, pal)],
      [gl.pre, pal], [gl.ghost, pal]]) {
      m.material.uniforms.pal.value = p;
      m.material.uniforms.byTool.value = byTool ? 1 : 0;
    }
    // line types: the figure in one grey, and complete even if a type is switched off
    if (!byTool) for (const m of [gl.pre, gl.ghost]) m.material.uniforms.pal.value = Array(16).fill(dark ? new THREE.Vector4(0.62, 0.66, 0.72, 1) : new THREE.Vector4(0.5, 0.49, 0.46, 1));
    gl.solid.visible = build;
    gl.solid.material.uniforms.to.value = z;
    for (const m of [gl.pre, gl.ghost]) m.material.uniforms.from.value = build ? z : -1;
    for (const [m, order] of [[gl.rim, 2], [gl.lines, 3]]) {      // "Aufbau": on top of the solid part, behind the rest
      m.material.uniforms.layerZ.value = z + (build ? 0.02 * (order - 1) : 0);
      m.material.depthTest = m.material.depthWrite = build;
      m.renderOrder = build ? order : order + 4;
    }
    $id('gcLayer').textContent = t('Schicht {n} / {m} · Z {z} mm', { n: layer + 1, m: data.z.length, z: fmt(z, 2) });
    draw();
  }
  function setLayer(i) {
    layer = Math.max(0, Math.min(data.z.length - 1, i));
    range.value = layer + 1;
    update();
  }

  function legend() {
    const el = $id('gcLegend');
    let items;
    if (byTool) items = data.tools.map(i => [i, `${i + 1} ${heads.filter(h => h.head === i + 1).map(h => h.label).join(', ')}`.trim(), data.colours[i] || '#cccccc']);
    else {
      const used = new Set();
      for (let i = 0; i < data.info.length; i += 4) used.add(data.info[i]);
      items = GROUPS.map(([name, col], i) => [i, t(name), col]).filter(([i]) => used.has(i));
    }
    const off = hidden[byTool ? 'tool' : 'type'];
    el.replaceChildren(...items.map(([i, name, col]) => {
      const b = document.createElement('button'), dot = document.createElement('i');
      b.type = 'button'; b.dataset.g = i; b.classList.toggle('off', off.has(i));
      dot.style.background = col;
      b.append(dot, name);
      b.onclick = () => { off.has(i) ? off.delete(i) : off.add(i); b.classList.toggle('off', off.has(i)); update(); };
      return b;
    }));
  }
  function modes() {
    root.querySelectorAll('[data-gccol]').forEach(b => b.classList.toggle('on', (b.dataset.gccol === '1') === byTool));
    root.querySelectorAll('[data-gcbuild]').forEach(b => b.classList.toggle('on', (b.dataset.gcbuild === '1') === build));
  }

  // ---------- controls ----------
  root.querySelectorAll('[data-gccol]').forEach(b => { b.onclick = () => { byTool = b.dataset.gccol === '1'; modes(); legend(); update(); resize(); }; });
  root.querySelectorAll('[data-gcbuild]').forEach(b => { b.onclick = () => { build = b.dataset.gcbuild === '1'; modes(); update(); }; });
  range.oninput = () => setLayer(+range.value - 1);
  $id('gcDown').onclick = () => setLayer(layer - 1);
  $id('gcUp').onclick = () => setLayer(layer + 1);
  $id('gcFit').onclick = fit;
  $id('gcClose').onclick = () => { root.classList.remove('show'); close3d(); data = skin = null; };
  window.addEventListener('resize', resize);

  root.preview = { render, get gl() { return gl; }, get skin() { return skin; } };       // for the app test
  return {
    /** parsed = parseGcode(...); starts in the middle, where the inside of the figure shows */
    show(parsed, title, headLabels = []) {
      if (!parsed.z.length) return;
      close3d();
      data = parsed; heads = headLabels;
      skin = parsed.skin ||= skinOf(parsed);
      for (const h of headLabels) if (h.colour) parsed.colours[h.head - 1] = h.colour;      // the real ones, see distinct_colours() of the server
      hidden.tool.clear(); hidden.type.clear();
      const many = data.tools.length > 1;
      byTool = many;
      $id('gcColourSeg').style.display = many ? '' : 'none';
      $id('gcTitle').textContent = title;
      root.classList.add('show');
      range.max = data.z.length;
      open3d();
      modes(); legend();
      setLayer(Math.floor(data.z.length / 2));
      resize();
      fit();
    },
  };
}
