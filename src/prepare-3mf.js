// =====================================================================
//  Multi-head slicing on the phone (Print Bridge only): prepares the user's 3MF for the Mini-Slicer.
//
//  The same steps as server/multicolor.py of the Print Bridge does for "Am Server slicen" (its comments explain why);
//  whoever changes one changes the other. slicer/web/app-test.py slices the same files both ways.
//    * colours ("extruder" numbers of the file) -> heads chosen in the app, also in painted triangles
//    * the rotation from the app goes into the placement of the objects
//    * settings the app shows itself, and the project settings of the file, are removed
// =====================================================================
import { strFromU8, strToU8, unzipSync, zipSync } from 'three/addons/libs/fflate.module.js';

const SETTINGS = 'Metadata/model_settings.config', LAYERS = 'Metadata/custom_gcode_per_layer.xml', MAIN = '3D/3dmodel.model';
const DROP = /^Metadata\/(project_settings\.config|slice_info\.config|filament_settings_\d+\.config|process_settings_\d+\.config|machine_settings_\d+\.config|.*\.(png|gcode|md5|json))$/i;
const FILAMENT_KEYS = new Set(['extruder', 'support_filament', 'support_interface_filament', 'wall_filament', 'wall_filament_id',
  'outer_wall_filament', 'inner_wall_filament', 'sparse_infill_filament', 'solid_infill_filament',
  'top_solid_infill_filament', 'bottom_solid_infill_filament', 'wipe_tower_filament']);

/** painted triangles, see recode_paint() in server/multicolor.py */
export function recodePaint(text, change) {
  const d = [...text].reverse().map(c => parseInt(c, 16)), out = [];
  for (let i = 0; i < d.length;) {
    const v = d[i++];
    if (v & 3) { out.push(v); continue; }
    let n = v >> 2;
    if (n === 3) { n = d[i++] + 3; if (n === 18) n = d[i++] + 18; }
    if (Number.isNaN(n)) throw new Error('Die Bemalung in der 3MF ist beschädigt');
    if (n) n = change(n);
    if (n < 3) out.push(n << 2); else if (n <= 17) out.push(12, n - 3); else out.push(12, 15, n - 18);
  }
  return out.reverse().map(v => v.toString(16).toUpperCase()).join('');
}

// 3MF writes points as rows, p' = p * M, 12 numbers (3 x 3, then the shift)
const parseTransform = text => {
  const v = text ? text.trim().split(/\s+/).map(Number) : [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  if (v.length !== 12 || v.some(Number.isNaN)) throw new Error('Ungültige Lage eines Objekts in der 3MF');
  return v;
};
function rotationRows([x, y, z, w]) {
  const n = Math.hypot(x, y, z, w);
  x /= n; y /= n; z /= n; w /= n;
  return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
          [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
          [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]];
}
const rotateTransform = (m, r) => [0, 1, 2].flatMap(i => [0, 1, 2].map(k => r[k][0] * m[3 * i] + r[k][1] * m[3 * i + 1] + r[k][2] * m[3 * i + 2])).concat(m.slice(9));
const compose = (a, b) => [0, 1, 2, 3].flatMap(i => [0, 1, 2].map(j =>
  a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j] + (i === 3 ? b[9 + j] : 0)));
const local = (el, name) => [...el.getElementsByTagName('*')].filter(e => e.localName === name);
const attr = (e, name) => [...e.attributes].find(a => a.localName === name)?.value ?? null;

/** object id -> [min, max] of its vertices */
function boxes(text) {
  const out = {};
  for (const m of text.matchAll(/<object\b[^>]*?\bid="(\d+)"[^>]*>([\s\S]*?)<\/object>/g)) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const v of m[2].matchAll(/<vertex\s+x="([^"]+)"\s+y="([^"]+)"\s+z="([^"]+)"/g))
      for (let i = 0; i < 3; i++) { const f = Number(v[i + 1]); if (f < lo[i]) lo[i] = f; if (f > hi[i]) hi[i] = f; }
    if (hi[0] >= lo[0]) out[m[1]] = [lo, hi];
  }
  return out;
}

/** x/y range of the whole plate as it lies in the file, null if it cannot be told */
function footprint(read, root) {
  const files = {}, objects = new Map(local(root, 'object').map(o => [o.getAttribute('id'), o]));
  const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  const add = (path, id, m, depth = 0) => {
    const box = (files[path] ||= boxes(read(path)))[id];
    if (box) {
      for (let c = 0; c < 8; c++) {
        const p = [0, 1, 2].map(i => box[c >> i & 1][i]);
        for (let j = 0; j < 2; j++) {
          const v = p[0] * m[j] + p[1] * m[3 + j] + p[2] * m[6 + j] + m[9 + j];
          lo[j] = Math.min(lo[j], v); hi[j] = Math.max(hi[j], v);
        }
      }
    } else if (path === MAIN && objects.has(id) && depth < 8)
      for (const c of local(objects.get(id), 'component'))
        add((attr(c, 'path') || MAIN).replace(/^\/+/, ''), c.getAttribute('objectid'), compose(parseTransform(c.getAttribute('transform')), m), depth + 1);
  };
  try {
    for (const it of local(root, 'item')) if (it.getAttribute('printable') !== '0')
      add((attr(it, 'path') || MAIN).replace(/^\/+/, ''), it.getAttribute('objectid'), parseTransform(it.getAttribute('transform')));
  } catch { return null; }
  return hi[0] >= lo[0] ? [...lo, ...hi] : null;
}

/**
 * buf: the 3MF; map: { colour of the file: head }; ownKeys: Set of settings the app sends itself; rotation: [x, y, z, w] or null;
 * bed: [x0, y0, x1, y1] -> { data: Uint8Array, keepLayout, copies }
 */
export function prepare3mf(buf, map, ownKeys, rotation, bed, copies = 1) {
  const files = unzipSync(new Uint8Array(buf), { filter: f => !f.name.endsWith('/') && !DROP.test(f.name) });
  if (!files[MAIN] || !files[SETTINGS]) throw new Error('Die 3MF enthält keine Farben von Orca oder Bambu Studio');
  const head = n => { if (!map[n]) throw new Error(`Für Farbe ${n} ist kein Kopf gewählt`); return map[n]; };
  const xml = text => new DOMParser().parseFromString(text, 'text/xml');

  const cfg = xml(strFromU8(files[SETTINGS])), top = cfg.documentElement;
  const kids = (e, name) => [...e.children].filter(c => c.localName === name);
  if (kids(top, 'plate').length > 1) throw new Error('Die 3MF hat mehrere Platten. Bitte jede Platte als eigene Datei speichern.');
  for (const e of [...kids(top, 'plate'), ...kids(top, 'assemble')]) e.remove();
  const int = v => parseInt(v, 10) || 0;
  for (const obj of kids(top, 'object')) {
    let ex = kids(obj, 'metadata').filter(m => m.getAttribute('key') === 'extruder').pop();
    if (!ex) { ex = cfg.createElement('metadata'); ex.setAttribute('key', 'extruder'); obj.append(ex); }
    ex.setAttribute('value', String(int(ex.getAttribute('value')) || 1));
    const parts = kids(obj, 'part'), solids = parts.filter(p => (p.getAttribute('subtype') ?? 'normal_part') === 'normal_part');
    const partEx = p => int(kids(p, 'metadata').find(x => x.getAttribute('key') === 'extruder')?.getAttribute('value'));
    for (const node of [obj, ...parts]) for (const m of kids(node, 'metadata')) {
      const key = m.getAttribute('key'), val = m.getAttribute('value') || '';
      if (ownKeys.has(key) && (node === obj || solids.includes(node))) m.remove();       // modifiers keep theirs
      else if (FILAMENT_KEYS.has(key) && /^\d+$/.test(val) && int(val)) {
        const unused = node === obj && key === 'extruder' && solids.length && solids.every(partEx);
        m.setAttribute('value', String(unused ? map[int(val)] ?? Object.values(map)[0] : head(int(val))));
      }
    }
  }

  // Latin-1 keeps every byte as it is, the meshes are not parsed as XML
  const text = {}, read = name => (text[name] ??= strFromU8(files[name], true));
  const root = xml(strFromU8(strToU8(read(MAIN).replace(/<mesh\b[\s\S]*?<\/mesh>/g, ''), true)));
  const items = local(root, 'item').filter(e => e.getAttribute('printable') !== '0');
  let keepLayout = false;
  const changed = rotation || copies > 1;       // the main file is written from text
  if (rotation) {
    const r = rotationRows(rotation);
    text[MAIN] = read(MAIN).replace(/<item\b[^>]*>/g, m => {
      const t = m.match(/\btransform="([^"]*)"/);
      const v = rotateTransform(parseTransform(t?.[1]), r).map(x => String(Number(x.toPrecision(9)))).join(' ');
      return t ? m.replace(t[0], `transform="${v}"`) : m.slice(0, 5) + ` transform="${v}"` + m.slice(5);
    });
  } else if (copies === 1 && items.length > 1 && bed) {
    const f = footprint(read, root);
    keepLayout = !!f && f[0] >= bed[0] && f[1] >= bed[1] && f[2] <= bed[2] && f[3] <= bed[3];
  }

  // every printable object n times; Orca arranges them
  if (copies > 1) text[MAIN] = read(MAIN).replace(/<item\b[^>]*?(?:\/>|>[\s\S]*?<\/item>)/g,
    m => (/\bprintable="0"/.test(m) ? m : m.repeat(copies)));

  const cache = new Map();
  const paint = c => { if (!cache.has(c)) cache.set(c, recodePaint(c, head)); return cache.get(c); };
  const out = {};
  for (const name of Object.keys(files)) {
    if (name === SETTINGS) out[name] = strToU8('<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(top));
    else if (name === LAYERS) out[name] = strToU8(read(name).replace(/<layer\b[^>]*>/g, m => (m.includes('type="2"')
      ? m.replace(/(\bextruder=")(\d+)"/, (_, a, n) => `${a}${head(int(n))}"`) : m)), true);
    else if (name.endsWith('.model') && read(name).includes('paint_color='))
      out[name] = strToU8(read(name).replace(/(paint_color=")([0-9A-Fa-f]+)"/g, (_, a, c) => `${a}${paint(c)}"`), true);
    else out[name] = name === MAIN && changed ? strToU8(text[MAIN], true) : files[name];
    delete text[name]; delete files[name];
  }
  return { data: zipSync(out, { level: 1 }), keepLayout, copies: items.length };
}

/**
 * A 3MF with n copies of one object, for every model without colours: stl is the binary STL of the app, name the
 * object name (as the file name of the STL, for the object labels in the G-code), head the extruder, from 1.
 * The phone and the server get the same file; Orca arranges the copies.
 */
export function copies3mf(stl, name, copies, head = 1) {
  const dv = new DataView(stl), n = dv.getUint32(80, true);
  const ids = new Map(), points = [], faces = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0, o = 96; i < n; i++, o += 50) {            // skip the 12-byte normal of each triangle
    const face = [0, 1, 2].map(v => {
      const p = [0, 1, 2].map(k => dv.getFloat32(o + 12 * v + 4 * k, true));
      const key = p.join(' ');
      let id = ids.get(key);
      if (id === undefined) {
        ids.set(key, id = points.length);
        points.push(p);
        for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
      }
      return id;
    });
    if (face[0] !== face[1] && face[1] !== face[2] && face[0] !== face[2]) faces.push(face);
  }
  const mid = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]];
  const num = v => String(Number(v.toPrecision(9)));
  const escape = s => s.replace(/[\x00-\x1f]/g, '_').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // in pieces: one string for a large mesh would be too long
  const pieces = [], add = (list, line) => { for (let i = 0; i < list.length; i += 20000) pieces.push(strToU8(list.slice(i, i + 20000).map(line).join(''))); };
  const put = s => pieces.push(strToU8(s));
  const head3mf = '<?xml version="1.0" encoding="UTF-8"?>';
  put(head3mf + '<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021">'
    + '<metadata name="Application">OrcaSlicer-2.5.3</metadata><metadata name="BambuStudio:3mfVersion">1</metadata><resources><object id="1" type="model"><mesh><vertices>');
  add(points, p => `<vertex x="${num(p[0] - mid[0])}" y="${num(p[1] - mid[1])}" z="${num(p[2] - mid[2])}"/>`);
  put('</vertices><triangles>');
  add(faces, f => `<triangle v1="${f[0]}" v2="${f[1]}" v3="${f[2]}"/>`);
  put('</triangles></mesh></object></resources><build>'
    + '<item objectid="1" transform="1 0 0 0 1 0 0 0 1 100 100 0" printable="1"/>'.repeat(copies) + '</build></model>');
  const model = new Uint8Array(pieces.reduce((a, p) => a + p.length, 0));
  pieces.reduce((at, p) => { model.set(p, at); return at + p.length; }, 0);
  const types = 'http://schemas.openxmlformats.org/package/2006/';
  return zipSync({
    '[Content_Types].xml': strToU8(`${head3mf}<Types xmlns="${types}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`),
    '_rels/.rels': strToU8(`${head3mf}<Relationships xmlns="${types}relationships"><Relationship Target="/${MAIN}" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`),
    [MAIN]: model,
    [SETTINGS]: strToU8(`${head3mf}<config><object id="1"><metadata key="name" value="${escape(name)}"/><metadata key="extruder" value="${head}"/></object></config>`),
  }, { level: 1 });
}

/** Orca drops the prime tower when all heads have the same profile and colour: see distinct_colours() in multicolor.py */
export function distinctColours(colours) {
  const out = [];
  for (let c of colours) {
    c = /^#[0-9a-f]{6}$/i.test(c || '') ? c.toUpperCase() : '#FFFFFF';
    while (out.includes(c)) {
      const b = parseInt(c.slice(5), 16);
      c = c.slice(0, 5) + (b > 127 ? b - 1 : b + 1).toString(16).toUpperCase().padStart(2, '0');
    }
    out.push(c);
  }
  return out;
}
