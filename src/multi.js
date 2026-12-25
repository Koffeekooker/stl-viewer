// =====================================================================
//  Multi-colour 3MF files (OrcaSlicer, Bambu Studio) – Print Bridge only.
//
//  readMulti() finds out which colours ("extruder" numbers) a file has, how they are called, which
//  part of the viewer has which colour, and the slicing settings stored at the object. The file itself
//  goes unchanged to the Orca server, which puts the colours on the heads (server/multicolor.py);
//  for the slicer on the phone prepare-3mf.js does it.
//  Small helpers for colours are here, too.
// =====================================================================
import { strFromU8, unzipSync } from 'three/addons/libs/fflate.module.js';

const SETTINGS = 'Metadata/model_settings.config', PROJECT = 'Metadata/project_settings.config', MAIN = '3D/3dmodel.model';
const LAYERS = 'Metadata/custom_gcode_per_layer.xml';
const byName = (el, name) => [...el.getElementsByTagName('*')].filter(e => e.localName === name);
const num = v => parseInt(v, 10) || 0;

/** colours used in one paint_color string, see recode_paint() in server/multicolor.py */
function paintColours(text, out) {
  for (let i = text.length - 1; i >= 0; i--) {
    const d = parseInt(text[i], 16);
    if (d & 3) continue;                              // split triangle, its children follow
    let n = d >> 2;
    if (n === 3) { n = parseInt(text[--i], 16) + 3; if (n === 18) n = parseInt(text[--i], 16) + 18; }
    if (n > 0) out.add(n);
  }
}

/**
 * -> null (no colours in the file) or
 * { colours: [{ ex, name, colour|null }], partEx: [ex per part of the viewer] | null, painted, settings: { wall_loops … } }
 */
export function readMulti(buf) {
  const zip = new Uint8Array(buf);
  const files = unzipSync(zip, { filter: f => f.name === SETTINGS || f.name === PROJECT || f.name === MAIN || f.name === LAYERS });
  if (!files[SETTINGS] || !files[MAIN]) return null;
  const xml = f => new DOMParser().parseFromString(strFromU8(f), 'text/xml');
  const cfg = xml(files[SETTINGS]);
  const settings = {}, names = new Map(), exOf = new Map();       // names: ex -> Set of part names
  const use = (ex, name) => { if (!names.has(ex)) names.set(ex, new Set()); if (name) names.get(ex).add(name); };
  for (const obj of cfg.getElementsByTagName('object')) {
    const own = e => Object.fromEntries([...e.children].filter(c => c.localName === 'metadata').map(c => [c.getAttribute('key'), c.getAttribute('value')]));
    const o = own(obj), base = num(o.extruder) || 1;
    for (const [k, v] of Object.entries(o)) settings[k] ??= v;
    const parts = [...obj.children].filter(c => c.localName === 'part');
    if (!parts.length) use(base, o.name);
    for (const p of parts) {
      const m = own(p), ex = num(m.extruder) || base, solid = (p.getAttribute('subtype') || 'normal_part') === 'normal_part';
      if (solid || num(m.extruder)) use(ex, m.name);
      exOf.set(`${obj.getAttribute('id')}/${p.getAttribute('id')}`, ex);
    }
  }
  if (files[LAYERS]) for (const l of xml(files[LAYERS]).getElementsByTagName('layer')) if (l.getAttribute('type') === '2') use(num(l.getAttribute('extruder')) || 1);

  // painted triangles: only looked for in the raw text, the viewer does not show them
  const painted = new Set();
  const seen = new Set();
  for (const f of Object.values(unzipSync(zip, { filter: f => f.name.endsWith('.model') })))
    for (const m of strFromU8(f, true).matchAll(/paint_color="([0-9A-Fa-f]+)"/g))
      if (!seen.has(m[1])) { seen.add(m[1]); paintColours(m[1], painted); }
  painted.forEach(ex => use(ex));

  // part of the viewer -> colour: the loader makes one mesh per component, in the order of the build items
  const main = xml(files[MAIN]), objects = new Map(byName(main, 'object').map(o => [o.getAttribute('id'), o]));
  const partEx = [];
  for (const it of byName(main, 'item')) {
    const id = it.getAttribute('objectid'), comps = objects.has(id) ? byName(objects.get(id), 'component') : [];
    if (comps.length) for (const c of comps) partEx.push(exOf.get(`${id}/${c.getAttribute('objectid')}`) ?? null);
    else partEx.push([...exOf].find(([k]) => k.startsWith(id + '/'))?.[1] ?? null);
  }
  let hues = [];
  try { hues = [].concat(JSON.parse(strFromU8(files[PROJECT])).filament_colour || []); } catch { /* none stored */ }
  const colours = [...names].sort((a, b) => a[0] - b[0]).map(([ex, n]) => ({
    ex, name: n.size === 1 ? [...n][0].replace(/\.(stl|step|stp|obj)$/i, '') : '', colour: /^#[0-9a-f]{6}/i.test(hues[ex - 1] || '') ? hues[ex - 1].slice(0, 7) : null }));
  return { colours, partEx: partEx.includes(null) ? null : partEx, painted: painted.size > 0, settings };
}

const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
export const colourDistance = (a, b) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]));

/** German name of a colour, for "PLA pink" */
export function colourName(hex) {
  const [r, g, b] = rgb(hex), max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (max < 50) return 'schwarz';
  if (d < 28) return min > 225 ? 'weiß' : 'grau';
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const light = (max + min) / 510;
  if (h >= 12 && h < 45 && light < 0.36) return 'braun';
  if (h >= 25 && h < 60 && light > 0.75) return 'beige';
  return h < 12 || h >= 348 ? 'rot' : h < 40 ? 'orange' : h < 70 ? 'gelb' : h < 165 ? 'grün' : h < 195 ? 'türkis'
    : h < 255 ? 'blau' : h < 300 ? 'lila' : 'pink';
}
