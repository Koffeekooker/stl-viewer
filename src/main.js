// =====================================================================
//  STL Viewer – offline web app (PWA) for viewing STL / 3MF / OBJ /
//  STEP / IGES files on the phone. Everything happens locally in the
//  browser; files are never uploaded anywhere.
//
//  Built with three.js. This file is bundled into ../app.js with esbuild
//  (see build.sh), so the app works offline without any CDN.
//  STEP/IGES are converted to triangles by OpenCascade (occt-import-js,
//  WebAssembly) in a Web Worker – files in vendor/occt/.
//
//  Coordinate system: like slicers and CAD, Z points UP. The build plate
//  lies in the X/Y plane, front of the printer is -Y.
// =====================================================================

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshBVH } from 'three-mesh-bvh';   // fast ray casting for the thin-wall check

// Must be set BEFORE cameras/lights/controls are created: makes Z the "up" axis.
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

// ---------------------------------------------------------------------
//  Static data: printers (build volume in mm) and filament densities
// ---------------------------------------------------------------------
const PRINTERS = [
  { id: 'coreone', name: 'Prusa CORE One',  x: 250, y: 220, z: 270 },
  { id: 'mk35',    name: 'Prusa MK3.5',     x: 250, y: 210, z: 220 },
  { id: 'mini',    name: 'Prusa MINI',      x: 180, y: 180, z: 180 },
  { id: 'v0',      name: 'Voron 0',         x: 120, y: 120, z: 120 },
  { id: 'u1',      name: 'Snapmaker U1',    x: 270, y: 270, z: 270 },
];

// Densities in g/cm³ (typical manufacturer values)
const MATERIALS = [
  { id: 'petg', name: 'PETG', rho: 1.27 },
  { id: 'pla',  name: 'PLA',  rho: 1.24 },
  { id: 'asa',  name: 'ASA',  rho: 1.07 },
  { id: 'abs',  name: 'ABS',  rho: 1.04 },
  { id: 'tpu',  name: 'TPU',  rho: 1.21 },
  { id: 'pa',   name: 'PA/Nylon', rho: 1.14 },
  { id: 'pc',   name: 'PC',   rho: 1.20 },
];

// Highlight colours of the checks (linear RGB 0..1)
const COL_OVER_START = new THREE.Color(1.0, 0.80, 0.05); // just past the limit: yellow
const COL_OVER_END   = new THREE.Color(0.85, 0.05, 0.05); // nearly horizontal: red
const COL_THIN       = new THREE.Color(0.10, 0.40, 1.00); // too thin: blue

// ---------------------------------------------------------------------
//  Persistent settings (localStorage). Wrapped in try/catch because
//  storage can be unavailable in some browser modes.
// ---------------------------------------------------------------------
const settings = Object.assign({
  color: '#ff8a1f', printer: 'coreone', material: 'petg', dia: '1.75',
  bed: true, edges: false, ortho: false, wire: false,
  overOn: false, overAngle: 45, thinLimit: 0.72,
}, loadSettings());

function loadSettings() {
  try { return JSON.parse(localStorage.getItem('stlviewer.settings') || '{}'); }
  catch { return {}; }
}
function saveSettings() {
  try { localStorage.setItem('stlviewer.settings', JSON.stringify(settings)); } catch { /* ignore */ }
}

// Small DOM helpers
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

// German number formatting, e.g. 12,3
const fmt = (x, d = 1) => x.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });

// =====================================================================
//  Scene, cameras, renderer
// =====================================================================
const container = $('#view');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); // cap at 2x to save battery
renderer.localClippingEnabled = true;                          // needed for the section cut
renderer.setClearColor(0x14171c);
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();

// Two cameras: perspective (default) and orthographic (for checking straight edges)
const perspCam = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10000);
let camera = settings.ortho ? orthoCam : perspCam;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = false;    // we render on demand only, so no damping loop
controls.screenSpacePanning = true;
controls.zoomToCursor = true;      // pinch zooms towards the fingers
controls.addEventListener('change', requestRender);

// Light: soft sky/ground light plus a "headlight" that follows the camera,
// so the side you are looking at is always lit.
const hemi = new THREE.HemisphereLight(0xffffff, 0x404858, 1.6);
scene.add(hemi);
const headLight = new THREE.DirectionalLight(0xffffff, 1.8);
scene.add(headLight, headLight.target);

// ---------------------------------------------------------------------
//  Render on demand: only draw a frame when something changed.
//  Keeps the phone cool and the battery happy.
// ---------------------------------------------------------------------
let renderPending = false;
function requestRender() {
  if (renderPending) return;
  renderPending = true;
  requestAnimationFrame(render);
}
function render() {
  renderPending = false;
  // Headlight sits slightly above/right of the camera and looks at the orbit target
  const offset = new THREE.Vector3(0.3, 0.3, 0.6).applyQuaternion(camera.quaternion).multiplyScalar(0.2);
  headLight.position.copy(camera.position).add(offset.multiplyScalar(camera.position.distanceTo(controls.target)));
  headLight.target.position.copy(controls.target);
  renderer.render(scene, camera);
  updateMeasureLabel();
}

function resize() {
  const w = container.clientWidth, h = container.clientHeight;
  renderer.setSize(w, h);
  perspCam.aspect = w / h;
  perspCam.updateProjectionMatrix();
  updateOrthoFrustum();
  requestRender();
}
window.addEventListener('resize', resize);

// The ortho camera gets its frustum size from the current orbit distance,
// so switching between the two cameras keeps the model roughly the same size.
function updateOrthoFrustum() {
  const w = container.clientWidth, h = container.clientHeight;
  const dist = camera.position.distanceTo(controls.target) || 200;
  const halfH = dist * Math.tan(THREE.MathUtils.degToRad(perspCam.fov / 2));
  orthoCam.left = -halfH * w / h; orthoCam.right = halfH * w / h;
  orthoCam.top = halfH; orthoCam.bottom = -halfH;
  orthoCam.updateProjectionMatrix();
}

function setOrtho(on) {
  const from = camera;
  const to = on ? orthoCam : perspCam;
  to.position.copy(from.position);
  to.up.copy(from.up);
  to.near = from.near; to.far = from.far;
  to.zoom = 1;
  camera = to;
  controls.object = to;
  updateOrthoFrustum();
  to.updateProjectionMatrix();
  controls.update();
  settings.ortho = on; saveSettings();
  $('#tglOrtho').classList.toggle('on', on);
  requestRender();
}

// =====================================================================
//  Build plate (bed) with grid and build-volume outline
// =====================================================================
const bedGroup = new THREE.Group();
scene.add(bedGroup);
let printer = PRINTERS.find(p => p.id === settings.printer) || PRINTERS[0];
let volumeBox = null; // wireframe of the build volume, turns red if model is too big

function buildBed() {
  // Dispose old geometry so we do not leak GPU memory
  bedGroup.children.forEach(o => { o.geometry?.dispose(); o.material?.dispose(); });
  bedGroup.clear();
  const { x: W, y: D, z: H } = printer;

  // Bed surface, a hair below z=0 so it never z-fights with the model's bottom
  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(W, D),
    new THREE.MeshBasicMaterial({ color: 0x20252d })
  );
  plate.position.set(W / 2, D / 2, -0.05);
  bedGroup.add(plate);

  // 10 mm grid, every 50 mm a bit brighter
  const fine = [], coarse = [];
  for (let x = 0; x <= W + 1e-6; x += 10) (x % 50 === 0 ? coarse : fine).push(x, 0, 0, x, D, 0);
  for (let y = 0; y <= D + 1e-6; y += 10) (y % 50 === 0 ? coarse : fine).push(0, y, 0, W, y, 0);
  const lines = (arr, color) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color }));
  };
  bedGroup.add(lines(fine, 0x2c333d), lines(coarse, 0x3b4452));

  // Small marker at the front edge (-Y side) so you know where "front" is
  const tri = new THREE.Mesh(
    new THREE.CircleGeometry(Math.min(W, D) * 0.03, 3),
    new THREE.MeshBasicMaterial({ color: 0x55606f })
  );
  tri.rotation.z = -Math.PI / 2; // point towards the viewer standing in front
  tri.position.set(W / 2, -Math.min(W, D) * 0.05, 0);
  bedGroup.add(tri);

  // Build-volume outline
  volumeBox = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(W, D, H)),
    new THREE.LineBasicMaterial({ color: 0x3b4452, transparent: true, opacity: 0.6 })
  );
  volumeBox.position.set(W / 2, D / 2, H / 2);
  bedGroup.add(volumeBox);

  bedGroup.visible = settings.bed;
}

// =====================================================================
//  The model
//  content = group holding all parts of the loaded file.
//  Each part has:
//    front – normal shading, colours come from a per-vertex colour
//            attribute (base colour, overhang and thin-wall highlights)
//    back  – only the inside faces in dark red, visible when the
//            section cut opens the model
//    wire  – wireframe overlay (toggle, and while "lay flat" is active)
//    edges – optional black feature edges (computed on demand)
// =====================================================================
let content = null;          // THREE.Group of the current model
let parts = [];              // see makePart()
let currentFile = null;      // { name, size, format }

const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e6); // keeps everything with z <= constant
const frontMat = new THREE.MeshStandardMaterial({
  color: 0xffffff, vertexColors: true, roughness: 0.55, metalness: 0.05,
  clippingPlanes: [cutPlane], polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
});
const backMat = new THREE.MeshBasicMaterial({ color: 0x7a1c1c, side: THREE.BackSide, clippingPlanes: [cutPlane] });
const edgeMat = new THREE.LineBasicMaterial({ color: 0x111111, clippingPlanes: [cutPlane] });
const wireMat = new THREE.MeshBasicMaterial({
  color: 0x000000, wireframe: true, transparent: true, opacity: 0.4, depthWrite: false, clippingPlanes: [cutPlane],
});

/** Turn whatever a loader returned into clean, flat-shaded parts with all
 *  transforms baked in (3MF and OBJ can contain nested groups).
 *  Returns [{ name, geom }]. */
function collectParts(object) {
  const out = [];
  object.updateMatrixWorld(true);
  object.traverse(o => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    // Keep only positions; normals are recomputed as flat face normals
    for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
    g.applyMatrix4(o.matrixWorld);
    g.computeVertexNormals(); // on non-indexed geometry this gives flat shading
    if (g.attributes.position.count) out.push({ name: o.name || o.parent?.name || '', geom: g });
  });
  out.forEach((p, i) => (p.name ||= `Teil ${i + 1}`));
  return out;
}

function disposeModel() {
  if (!content) return;
  for (const p of parts) {
    p.geom.boundsTree = null;
    p.geom.dispose();
    p.edges?.geometry.dispose();
  }
  scene.remove(content);
  content = null; parts = [];
  clearMeasure();
}

function buildModel(list) {
  disposeModel();
  content = new THREE.Group();
  parts = list.map(({ name, geom }) => {
    // colour attribute, filled by updateColors()
    geom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geom.attributes.position.count * 3), 3));
    const front = new THREE.Mesh(geom, frontMat);
    const back = new THREE.Mesh(geom, backMat);
    back.raycast = () => {};            // never pick the inside
    const wire = new THREE.Mesh(geom, wireMat);
    wire.raycast = () => {};
    wire.visible = false;
    content.add(front, back, wire);
    return { name, geom, front, back, wire, edges: null, visible: true,
             color: new THREE.Color(), stats: computeStats(geom), thick: null };
  });
  assignPartColors();
  scene.add(content);
  if (settings.edges) setEdges(true);
  updateWire();
  renderPartsList();
}

/** One part: base colour from the picker. Several parts: each gets its own
 *  hue, stepped by the golden ratio so neighbours look clearly different. */
function assignPartColors() {
  const base = new THREE.Color(settings.color);
  const hsl = base.getHSL({});
  parts.forEach((p, i) => {
    if (i === 0 || parts.length === 1) p.color.copy(base);
    else p.color.setHSL((hsl.h + i * 0.381966) % 1, Math.max(hsl.s, 0.55), Math.min(Math.max(hsl.l, 0.45), 0.6));
  });
  updateColors();
}

/** Volume, surface, triangle count and open-edge check for one part.
 *  Volume uses the "signed tetrahedron" trick: sum of p1·(p2×p3)/6. */
function computeStats(g) {
  let vol = 0, area = 0, tris = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3();
  const p = g.attributes.position.array;
  for (let i = 0; i < p.length; i += 9) {
    a.set(p[i], p[i + 1], p[i + 2]); b.set(p[i + 3], p[i + 4], p[i + 5]); c.set(p[i + 6], p[i + 7], p[i + 8]);
    vol += a.dot(ab.copy(b).cross(c)) / 6;
    area += ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() / 2;
    tris++;
  }
  // Open / non-manifold edges: in a closed solid every edge belongs to exactly 2 triangles.
  // Skipped for huge meshes because it costs memory and time.
  let openEdges = null, badEdges = null;
  if (tris <= 1_500_000) {
    openEdges = 0; badEdges = 0;
    const m = mergeVertices(new THREE.BufferGeometry().setAttribute('position', g.attributes.position), 1e-4);
    const idx = m.index.array, n = m.attributes.position.count;
    const count = new Map();
    for (let i = 0; i < idx.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const u = idx[i + k], v = idx[i + (k + 1) % 3];
        const key = u < v ? u * n + v : v * n + u;
        count.set(key, (count.get(key) || 0) + 1);
      }
    }
    for (const cnt of count.values()) { if (cnt === 1) openEdges++; else if (cnt > 2) badEdges++; }
    m.dispose();
  }
  return { vol: Math.abs(vol), area, tris, openEdges, badEdges };
}

const visibleParts = () => parts.filter(p => p.visible);

/** Bounding box of the visible parts (or of all parts with all=true). */
function modelBox(all = false) {
  const box = new THREE.Box3();
  for (const p of all ? parts : visibleParts()) box.union(new THREE.Box3().setFromObject(p.front, true));
  if (box.isEmpty()) box.set(new THREE.Vector3(), new THREE.Vector3());
  return box;
}

/** Center the model on the bed (X/Y) and put its lowest point on z = 0.
 *  Uses ALL parts, so hiding a part does not make the others jump.
 *  Called after loading and after every rotation. */
function placeModel() {
  content.position.set(0, 0, 0);
  content.updateMatrixWorld(true);
  const box = modelBox(true);
  const ctr = box.getCenter(new THREE.Vector3());
  content.position.set(printer.x / 2 - ctr.x, printer.y / 2 - ctr.y, -box.min.z);
  content.updateMatrixWorld(true);
  clearMeasure();
  if (lastJob) { lastJob = null; $('#slResult').style.display = 'none'; } // slice no longer matches
  setCut(null);          // reset section when the model moves
  updateColors();        // overhangs depend on the orientation
  updateDims();
  updateInfo();
  requestRender();
}

// ---------------------------------------------------------------------
//  Wireframe overlay and feature edges
// ---------------------------------------------------------------------
function updateWire() {
  const show = settings.wire || tapMode === 'flat';
  for (const p of parts) p.wire.visible = show && p.visible;
  $('#tglWire').classList.toggle('on', settings.wire);
  requestRender();
}

function setEdges(on) {
  settings.edges = on; saveSettings();
  $('#tglEdges').classList.toggle('on', on);
  if (on && parts.reduce((s, p) => s + p.stats.tris, 0) > 400_000) toast('Kanten bei großen Modellen dauern etwas …');
  for (const p of parts) {
    if (on && !p.edges) {
      p.edges = new THREE.LineSegments(new THREE.EdgesGeometry(p.geom, 25), edgeMat);
      content.add(p.edges);
    }
    if (p.edges) p.edges.visible = on && p.visible;
  }
  requestRender();
}

// =====================================================================
//  Checks: overhangs and thin walls, shown as vertex colours
// =====================================================================
let thinOn = false;

/** Rewrite the colour attribute of every part:
 *  base colour, then overhang gradient, then thin walls (strongest). */
function updateColors() {
  if (!content) return;
  content.updateMatrixWorld(true);
  const q = content.quaternion, zOff = content.position.z;
  const limit = settings.overAngle;                    // degrees from vertical
  const n = new THREE.Vector3(), v = new THREE.Vector3(), col = new THREE.Color();
  let overArea = 0, thinArea = 0, thinMin = Infinity;

  for (const p of parts) {
    const pos = p.geom.attributes.position.array;
    const nor = p.geom.attributes.normal.array;
    const out = p.geom.attributes.color.array;
    const triCount = pos.length / 9;
    for (let t = 0; t < triCount; t++) {
      const i = t * 9;
      col.copy(p.color);

      if (settings.overOn) {
        n.set(nor[i], nor[i + 1], nor[i + 2]).applyQuaternion(q);
        if (n.z < 0) {
          // angle of the surface measured from the vertical: 0° = wall, 90° = ceiling
          const fromVertical = 90 - THREE.MathUtils.radToDeg(Math.acos(Math.min(1, -n.z)));
          if (fromVertical > limit && !onBed(pos, i, q, zOff, v)) {
            const k = (fromVertical - limit) / Math.max(1, 90 - limit);
            col.copy(COL_OVER_START).lerp(COL_OVER_END, Math.min(1, k));
            overArea += triArea(pos, i);
          }
        }
      }
      if (thinOn && p.thick && p.visible) {
        const d = p.thick[t];
        if (d < settings.thinLimit) { col.copy(COL_THIN); thinArea += triArea(pos, i); }
        if (d < thinMin) thinMin = d;
      }
      for (let k = 0; k < 9; k += 3) { out[i + k] = col.r; out[i + k + 1] = col.g; out[i + k + 2] = col.b; }
    }
    p.geom.attributes.color.needsUpdate = true;
  }

  $('#overInfo').textContent = settings.overOn
    ? `Überhangfläche: ${fmt(overArea / 100, 2)} cm²` : '';
  $('#thinInfo').textContent = thinOn && parts.some(p => p.thick)
    ? `Zu dünn: ${fmt(thinArea / 100, 2)} cm² · dünnste Stelle ≈ ${isFinite(thinMin) ? fmt(thinMin, 2) + ' mm' : '–'}` : '';
  requestRender();
}

// A downward face lying on the bed (z ≈ 0) is not an overhang.
function onBed(pos, i, q, zOff, v) {
  for (let k = 0; k < 9; k += 3) {
    v.set(pos[i + k], pos[i + k + 1], pos[i + k + 2]).applyQuaternion(q);
    if (v.z + zOff > 0.05) return false;
  }
  return true;
}
const _ta = new THREE.Vector3(), _tb = new THREE.Vector3();
function triArea(p, i) {
  _ta.set(p[i + 3] - p[i], p[i + 4] - p[i + 1], p[i + 5] - p[i + 2]);
  _tb.set(p[i + 6] - p[i], p[i + 7] - p[i + 1], p[i + 8] - p[i + 2]);
  return _ta.cross(_tb).length() / 2;
}

/** Wall thickness per triangle: shoot a ray from the triangle's centre
 *  straight into the material (against the normal) and measure the
 *  distance to the opposite surface. A BVH makes this fast.
 *  Thickness does not change when the model is rotated, so it is
 *  computed once per file. Runs in chunks so the UI stays responsive. */
async function computeThickness() {
  const todo = parts.filter(p => !p.thick);
  if (!todo.length) return;
  const total = todo.reduce((s, p) => s + p.stats.tris, 0);
  let done = 0;
  const busy = $('#busy');
  busy.style.display = 'grid';
  const ray = new THREE.Ray(), eps = 1e-3;
  try {
    for (const p of todo) {
      busy.textContent = 'Wandstärken: Suchbaum …';
      await new Promise(r => setTimeout(r, 20));
      const bvh = new MeshBVH(p.geom);
      const pos = p.geom.attributes.position.array, nor = p.geom.attributes.normal.array;
      const n = pos.length / 9;
      const thick = new Float32Array(n);
      let lastPaint = performance.now();
      for (let t = 0; t < n; t++) {
        const i = t * 9;
        const nx = nor[i], ny = nor[i + 1], nz = nor[i + 2];
        // start a hair inside the surface, so the ray does not hit its own triangle
        ray.origin.set(
          (pos[i] + pos[i + 3] + pos[i + 6]) / 3 - nx * eps,
          (pos[i + 1] + pos[i + 4] + pos[i + 7]) / 3 - ny * eps,
          (pos[i + 2] + pos[i + 5] + pos[i + 8]) / 3 - nz * eps);
        ray.direction.set(-nx, -ny, -nz);
        const hit = bvh.raycastFirst(ray, THREE.DoubleSide);
        thick[t] = hit ? hit.distance + eps : Infinity;   // Infinity = open mesh, ray escaped
        // every ~60 ms give the browser a chance to repaint the progress
        if ((t & 1023) === 0 && performance.now() - lastPaint > 60) {
          busy.textContent = `Wandstärken prüfen … ${Math.round((done + t) / total * 100)} %`;
          await new Promise(r => setTimeout(r, 0));
          lastPaint = performance.now();
        }
      }
      p.thick = thick;
      done += n;
    }
  } finally {
    busy.style.display = 'none';
    busy.textContent = 'Lade Modell …';
  }
}

async function setThin(on) {
  if (on && content) await computeThickness();
  thinOn = on && !!content;
  $('#tglThin').classList.toggle('on', thinOn);
  updateColors();
}
function setOver(on) {
  settings.overOn = on; saveSettings();
  $('#tglOver').classList.toggle('on', on);
  updateColors();
}

// =====================================================================
//  Parts list (only shown when the file has more than one part)
// =====================================================================
function renderPartsList() {
  const box = $('#partsBox');
  box.style.display = parts.length > 1 ? 'block' : 'none';
  if (parts.length < 2) return;
  const ul = $('#partsList');
  ul.innerHTML = '';
  parts.forEach(p => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="dot" style="background:#${p.color.getHexString()}"></span>
      <span class="n">${escapeHtml(p.name)}<small>${p.stats.tris.toLocaleString('de-DE')} Dreiecke · ${fmt(p.stats.vol / 1000, 2)} cm³</small></span>
      <input type="checkbox" ${p.visible ? 'checked' : ''}>`;
    li.querySelector('input').onchange = e => setPartVisible(p, e.target.checked);
    li.querySelector('.n').onclick = () => {        // tap the name: show only this part
      parts.forEach(o => setPartVisible(o, o === p, false));
      afterVisibilityChange();
    };
    ul.appendChild(li);
  });
}

function setPartVisible(p, on, refresh = true) {
  p.visible = on;
  p.front.visible = p.back.visible = on;
  if (p.edges) p.edges.visible = on && settings.edges;
  if (refresh) afterVisibilityChange();
}
function afterVisibilityChange() {
  if (lastJob) { lastJob = null; $('#slResult').style.display = 'none'; }
  updateWire();
  clearMeasure();
  updateColors();
  updateDims();
  updateInfo();
  renderPartsList();
  requestRender();
}

// =====================================================================
//  Camera views
// =====================================================================
const VIEWS = {
  iso:    new THREE.Vector3(1, -1.2, 0.9),
  front:  new THREE.Vector3(0, -1, 0),
  right:  new THREE.Vector3(1, 0, 0),
  top:    new THREE.Vector3(0, -1e-4, 1),   // tiny Y offset avoids a gimbal flip
  bottom: new THREE.Vector3(0, -1e-4, -1),
};

function setView(name = 'iso') {
  const box = content ? modelBox() : new THREE.Box3(
    new THREE.Vector3(0, 0, 0), new THREE.Vector3(printer.x, printer.y, 10));
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const r = Math.max(sphere.radius, 1);
  // Use the narrower of the two field-of-view angles (portrait phones!)
  const vFov = THREE.MathUtils.degToRad(perspCam.fov);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * perspCam.aspect);
  const dist = (r / Math.sin(Math.min(vFov, hFov) / 2)) * 1.05;

  controls.target.copy(sphere.center);
  camera.position.copy(sphere.center).add(VIEWS[name].clone().normalize().multiplyScalar(dist));
  camera.up.set(0, 0, 1);
  for (const cam of [perspCam, orthoCam]) { cam.near = dist / 200; cam.far = dist * 50; cam.zoom = 1; }
  perspCam.updateProjectionMatrix();
  updateOrthoFrustum();
  controls.update();
  requestRender();
}

// =====================================================================
//  Loading files
// =====================================================================
const CAD_FORMATS = { step: 'step', stp: 'step', iges: 'iges', igs: 'iges', brep: 'brep', brp: 'brep' };

/** Guess the format from file name, falling back to the first bytes. */
function detectFormat(name, buf) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (['stl', '3mf', 'obj'].includes(ext)) return ext;
  if (CAD_FORMATS[ext]) return CAD_FORMATS[ext];
  const head = new Uint8Array(buf, 0, Math.min(buf.byteLength, 200));
  if (head[0] === 0x50 && head[1] === 0x4b) return '3mf';               // "PK" = zip
  const txt = new TextDecoder().decode(head);
  if (txt.startsWith('ISO-10303-21')) return 'step';
  if (/^\s*(#|v |o |g |mtllib)/.test(txt)) return 'obj';
  return 'stl';                                                       // binary or ASCII STL
}

/** STEP / IGES / BREP: OpenCascade (WebAssembly) triangulates the solids.
 *  Runs in a Web Worker, so the screen does not freeze meanwhile.
 *  The 7.6 MB wasm file is cached by the service worker for offline use. */
function readCad(buf, format) {
  return new Promise((resolve, reject) => {
    const w = new Worker('vendor/occt/occt-import-js-worker.js');
    w.onmessage = e => { w.terminate(); e.data?.success ? resolve(e.data) : reject(new Error(`${format.toUpperCase()} konnte nicht gelesen werden`)); };
    w.onerror = e => { w.terminate(); reject(new Error(e.message || 'CAD-Import fehlgeschlagen')); };
    const params = {
      linearUnit: 'millimeter',
      linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, // fine tessellation
      angularDeflection: 0.35,
    };
    const data = new Uint8Array(buf);
    w.postMessage({ format, buffer: data, params }, [data.buffer]);
  });
}

function cadToGroup(result) {
  const group = new THREE.Group();
  result.meshes.forEach((m, i) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.attributes.position.array, 3));
    g.setIndex(m.index.array);
    const mesh = new THREE.Mesh(g);
    mesh.name = m.name || `Körper ${i + 1}`;
    group.add(mesh);
  });
  return group;
}

async function loadFile(blob, name, { remember = true } = {}) {
  $('#busy').style.display = 'grid';
  await new Promise(r => setTimeout(r, 30)); // let the "loading" overlay paint first
  try {
    const buf = await blob.arrayBuffer();
    const fmtName = detectFormat(name, buf);
    let list;
    if (fmtName === 'stl') {
      list = collectParts(new THREE.Mesh(new STLLoader().parse(buf)));
      if (list.length === 1) list[0].name = name.replace(/\.[^.]+$/, '');
    } else if (fmtName === '3mf') {
      list = collectParts(new ThreeMFLoader().parse(buf));
    } else if (fmtName === 'obj') {
      list = collectParts(new OBJLoader().parse(new TextDecoder().decode(buf)));
    } else {
      $('#busy').textContent = `${fmtName.toUpperCase()} wird umgerechnet …`;
      list = collectParts(cadToGroup(await readCad(buf, fmtName)));
    }
    if (!list.length) throw new Error('Keine Geometrie in der Datei gefunden.');

    thinOn = false; $('#tglThin').classList.remove('on');
    lastJob = null; $('#slResult').style.display = 'none';
    buildModel(list);
    currentFile = { name, size: blob.size, format: fmtName };
    $('#fileName').innerHTML = `${escapeHtml(name)}<small>${fmtName.toUpperCase()} · ${fmtBytes(blob.size)}${parts.length > 1 ? ` · ${parts.length} Teile` : ''}</small>`;
    document.title = name + ' – STL Viewer';
    $('#empty').style.display = 'none';
    $$('#bar button').forEach(b => (b.disabled = false));
    placeModel();
    setView('iso');
    closeSheets();
    if (fmtName === 'obj') toast('OBJ: Achsen ggf. mit „Ausrichten“ drehen');
    if (remember) {
      render(); // draw synchronously so we can grab a thumbnail from the canvas
      const thumb = makeThumbnail();
      saveRecent(blob, name, thumb).then(refreshRecent);
    }
  } catch (err) {
    console.error(err);
    toast('Fehler: ' + (err.message || err));
  } finally {
    $('#busy').style.display = 'none';
    $('#busy').textContent = 'Lade Modell …';
  }
}

/** Small JPEG of the current canvas for the "recent files" list.
 *  Works without preserveDrawingBuffer because it runs right after render(). */
function makeThumbnail() {
  try {
    const src = renderer.domElement, s = 96;
    const c = document.createElement('canvas'); c.width = c.height = s;
    const side = Math.min(src.width, src.height);
    c.getContext('2d').drawImage(src, (src.width - side) / 2, (src.height - side) / 2, side, side, 0, 0, s, s);
    return c.toDataURL('image/jpeg', 0.7);
  } catch { return null; }
}

// =====================================================================
//  Recent files, stored in IndexedDB (the files themselves, so they open
//  offline even if the original download was deleted)
// =====================================================================
const MAX_RECENT = 20;
let dbPromise = null;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('stlviewer', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath: 'id', autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
// Tiny promise wrapper around one IndexedDB transaction
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('files', mode);
    const result = fn(t.objectStore('files'));
    t.oncomplete = () => resolve(result?.result ?? result);
    t.onerror = () => reject(t.error);
  });
}
const allRecent = () => tx('readonly', s => s.getAll());

async function saveRecent(blob, name, thumb) {
  try {
    const list = await allRecent();
    // same file opened again -> replace the old entry
    const old = list.filter(f => f.name === name && f.size === blob.size).map(f => f.id);
    // keep the list short: drop the oldest entries
    const sorted = list.filter(f => !old.includes(f.id)).sort((a, b) => b.date - a.date);
    const drop = sorted.slice(MAX_RECENT - 1).map(f => f.id);
    await tx('readwrite', s => {
      [...old, ...drop].forEach(id => s.delete(id));
      s.add({ name, size: blob.size, date: Date.now(), thumb, blob });
    });
  } catch (e) { console.warn('recent files not saved', e); }
}

async function refreshRecent() {
  const ul = $('#recentList');
  let list = [];
  try { list = (await allRecent()).sort((a, b) => b.date - a.date); } catch { /* ignore */ }
  ul.innerHTML = list.length ? '' : '<li class="hint">Noch keine Dateien.</li>';
  for (const f of list) {
    const li = document.createElement('li');
    li.innerHTML = `
      ${f.thumb ? `<img src="${f.thumb}" width="48" height="48" style="border-radius:8px">` : ''}
      <div class="n">${escapeHtml(f.name)}<small>${fmtBytes(f.size)} · ${new Date(f.date).toLocaleDateString('de-DE')}</small></div>
      <button title="Entfernen">✕</button>`;
    li.querySelector('.n').onclick = () => loadFile(f.blob, f.name);
    if (li.querySelector('img')) li.querySelector('img').onclick = () => loadFile(f.blob, f.name);
    li.querySelector('button').onclick = async () => { await tx('readwrite', s => s.delete(f.id)); refreshRecent(); };
    ul.appendChild(li);
  }
}

// =====================================================================
//  Rotation / lay flat
// =====================================================================
function rotateModel(q) {
  if (!content) return;
  content.quaternion.premultiply(q);
  placeModel();
  setView('iso');
}

/** Rotate so that the tapped face points straight down onto the bed. */
function layFlat(hit) {
  const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  setTapMode(null);
  rotateModel(new THREE.Quaternion().setFromUnitVectors(n, new THREE.Vector3(0, 0, -1)));
  toast('Fläche liegt auf dem Bett');
}

// =====================================================================
//  Section cut along Z
// =====================================================================
let cutZ = null; // null = no cut
function setCut(z) {
  cutZ = z;
  cutPlane.constant = z == null ? 1e6 : z;
  const max = content ? modelBox().max.z : 0;
  $('#cutVal').textContent = z == null ? 'aus' : `${fmt(z, 2)} mm`;
  $('#cutRange').value = z == null || max <= 0 ? 1000 : Math.round((z / max) * 1000);
  $('#bCut').classList.toggle('on', z != null);
  requestRender();
}

// =====================================================================
//  Measuring: tap two points on the surface (snaps to nearby corners)
// =====================================================================
let measurePts = [];
const measureGroup = new THREE.Group();
scene.add(measureGroup);

function clearMeasure() {
  measureGroup.children.forEach(o => o.geometry?.dispose());
  measureGroup.clear();
  measurePts = [];
  $('#measureLabel').style.display = 'none';
  requestRender();
}

/** If the tap is close (on screen) to a corner of the hit triangle, use the corner. */
function snapToVertex(hit, px, py) {
  const pos = hit.object.geometry.attributes.position;
  const rect = renderer.domElement.getBoundingClientRect();
  let best = hit.point.clone(), bestD = 16; // pixels
  for (const i of [hit.face.a, hit.face.b, hit.face.c]) {
    const v = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(hit.object.matrixWorld);
    const s = v.clone().project(camera);
    const sx = (s.x + 1) / 2 * rect.width, sy = (1 - s.y) / 2 * rect.height;
    const d = Math.hypot(sx - px, sy - py);
    if (d < bestD) { bestD = d; best = v; }
  }
  return best;
}

function addMeasurePoint(p) {
  if (measurePts.length >= 2) clearMeasure();
  measurePts.push(p);
  const size = modelBox().getSize(new THREE.Vector3()).length();
  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(size * 0.008, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0x00e0ff, depthTest: false })
  );
  dot.renderOrder = 10;
  dot.position.copy(p);
  measureGroup.add(dot);
  if (measurePts.length === 2) {
    const g = new THREE.BufferGeometry().setFromPoints(measurePts);
    const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x00e0ff, depthTest: false }));
    line.renderOrder = 10;
    measureGroup.add(line);
  }
  requestRender();
}

function updateMeasureLabel() {
  const el = $('#measureLabel');
  if (measurePts.length !== 2) { el.style.display = 'none'; return; }
  const [a, b] = measurePts;
  const d = a.distanceTo(b);
  const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y), dz = Math.abs(b.z - a.z);
  const mid = a.clone().add(b).multiplyScalar(0.5).project(camera);
  const rect = renderer.domElement.getBoundingClientRect();
  el.style.left = `${(mid.x + 1) / 2 * rect.width}px`;
  el.style.top = `${(1 - mid.y) / 2 * rect.height}px`;
  el.innerHTML = `${fmt(d, 2)} mm<br><span style="font-weight:400;font-size:11px">ΔX ${fmt(dx, 2)} · ΔY ${fmt(dy, 2)} · ΔZ ${fmt(dz, 2)}</span>`;
  el.style.display = 'block';
}

// =====================================================================
//  Tap handling on the canvas (a tap = short touch without moving).
//  Normal drags still go to OrbitControls.
// =====================================================================
let tapMode = null; // null | 'flat' | 'measure'
let down = null;
const raycaster = new THREE.Raycaster();

function setTapMode(mode) {
  if (tapMode === 'measure' && mode !== 'measure') clearMeasure();
  tapMode = mode;
  $('#bMeasure').classList.toggle('on', mode === 'measure');
  $('#btnLayFlat').classList.toggle('on', mode === 'flat');
  updateWire();   // the wireframe helps to pick the right face for "lay flat"
}

renderer.domElement.addEventListener('pointerdown', e => {
  down = e.isPrimary ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
});
renderer.domElement.addEventListener('pointerup', e => {
  if (!down || !e.isPrimary) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  const quick = performance.now() - down.t < 450;
  down = null;
  if (moved > 8 || !quick) return; // that was a drag, not a tap

  if (!tapMode) { closeSheets(); return; }
  if (!content) return;

  const rect = renderer.domElement.getBoundingClientRect();
  const px = e.clientX - rect.left, py = e.clientY - rect.top;
  raycaster.setFromCamera(new THREE.Vector2(px / rect.width * 2 - 1, -(py / rect.height) * 2 + 1), camera);
  // only visible parts, and ignore hits above the section plane (they are cut away)
  const hit = raycaster.intersectObjects(visibleParts().map(p => p.front), false)
    .find(h => cutZ == null || h.point.z <= cutZ + 1e-6);
  if (!hit) return;

  if (tapMode === 'flat') layFlat(hit);
  else if (tapMode === 'measure') addMeasurePoint(snapToVertex(hit, px, py));
});

// =====================================================================
//  Info texts
// =====================================================================
function updateDims() {
  const el = $('#dims');
  if (!content) { el.style.display = 'none'; return; }
  const s = modelBox().getSize(new THREE.Vector3());
  const fits = s.x <= printer.x && s.y <= printer.y && s.z <= printer.z;
  const fitsRot = !fits && s.y <= printer.x && s.x <= printer.y && s.z <= printer.z;
  el.innerHTML = `X ${fmt(s.x)} · Y ${fmt(s.y)} · Z ${fmt(s.z)} mm<br>` +
    `<span class="fit ${fits || fitsRot ? 'ok' : 'bad'}">${fits ? '✓ passt' : fitsRot ? '✓ passt um 90° gedreht' : '✗ zu groß'} für ${printer.name}</span>`;
  el.style.display = 'block';
  volumeBox.material.color.set(fits || fitsRot ? 0x3b4452 : 0xff5a5a);
}

function updateInfo() {
  if (!content) return;
  const vis = visibleParts();
  const sum = k => vis.reduce((s, p) => s + p.stats[k], 0);
  const vol = sum('vol'), area = sum('area'), tris = sum('tris');
  const unchecked = vis.some(p => p.stats.openEdges == null);
  const open = sum('openEdges'), bad = sum('badEdges');
  const s = modelBox().getSize(new THREE.Vector3());
  const rows = [
    ['Breite (X)', `${fmt(s.x, 2)} mm`],
    ['Tiefe (Y)', `${fmt(s.y, 2)} mm`],
    ['Höhe (Z)', `${fmt(s.z, 2)} mm`],
    ['Volumen', `${fmt(vol / 1000, 2)} cm³`],
    ['Oberfläche', `${fmt(area / 100, 1)} cm²`],
    ['Dreiecke', tris.toLocaleString('de-DE')],
    ['Mesh', unchecked ? 'nicht geprüft (sehr groß)'
      : open === 0 && bad === 0 ? '✓ geschlossen'
      : `⚠ ${open} offene, ${bad} mehrfache Kanten`],
  ];
  if (parts.length > 1) rows.unshift(['Teile', `${vis.length} von ${parts.length} sichtbar`]);
  $('#infoTable').innerHTML = rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');

  const mat = MATERIALS.find(m => m.id === settings.material) || MATERIALS[0];
  const r = parseFloat(settings.dia) / 2;
  const grams = vol / 1000 * mat.rho;
  const meters = vol / (Math.PI * r * r) / 1000;
  $('#matTable').innerHTML =
    `<tr><td>Gewicht ${mat.name} (ρ ${fmt(mat.rho, 2)})</td><td>${fmt(grams, 1)} g</td></tr>` +
    `<tr><td>Filamentlänge</td><td>${fmt(meters, 2)} m</td></tr>`;
}

// =====================================================================
//  UI wiring
// =====================================================================
const sheets = { bView: '#sheetView', bCheck: '#sheetCheck', bInfo: '#sheetInfo', bCut: '#sheetCut', bOpen: '#sheetRecent', bPrint: '#sheetPrint' };
function closeSheets() {
  $$('.sheet').forEach(s => s.classList.remove('open'));
  Object.keys(sheets).forEach(id => $('#' + id).classList.remove('on'));
  $('#bCut').classList.toggle('on', cutZ != null);
  $('#bCheck').classList.toggle('on', settings.overOn || thinOn);
}
for (const [btn, sel] of Object.entries(sheets)) {
  $('#' + btn).onclick = () => {
    const wasOpen = $(sel).classList.contains('open');
    closeSheets();
    if (tapMode) setTapMode(null);
    if (!wasOpen) {
      $(sel).classList.add('open'); $('#' + btn).classList.add('on');
      if (btn === 'bOpen') refreshRecent();
      if (btn === 'bInfo') updateInfo();
      if (btn === 'bCut' && cutZ == null && content) setCut(modelBox().max.z);
      if (btn === 'bPrint') openPrintSheet();
    }
  };
}

$('#bMeasure').onclick = () => {
  if (tapMode === 'measure') { setTapMode(null); return; }
  closeSheets(); setTapMode('measure');
  toast('Zwei Punkte antippen (rastet an Ecken ein)');
};

// File opening
const openPicker = () => $('#fileInput').click();
$('#btnOpenBig').onclick = openPicker;
$('#btnOpen2').onclick = openPicker;
$('#fileInput').onchange = e => {
  const f = e.target.files[0];
  if (f) loadFile(f, f.name);
  e.target.value = ''; // allow opening the same file again
};
$('#btnClearRecent').onclick = async () => { await tx('readwrite', s => s.clear()); refreshRecent(); };

// Drag & drop (desktop browsers)
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f) loadFile(f, f.name);
});

// View sheet
$$('[data-view]').forEach(b => (b.onclick = () => setView(b.dataset.view)));
$('#btnFit').onclick = () => setView('iso');
$('#tglWire').onclick = () => { settings.wire = !settings.wire; saveSettings(); updateWire(); };
$('#tglEdges').onclick = () => setEdges(!settings.edges);
$('#tglBed').onclick = () => {
  settings.bed = !settings.bed; saveSettings();
  bedGroup.visible = settings.bed;
  $('#tglBed').classList.toggle('on', settings.bed);
  requestRender();
};
$('#tglOrtho').onclick = () => setOrtho(!settings.ortho);
$('#colorPick').oninput = e => {
  settings.color = e.target.value; saveSettings();
  assignPartColors();
  renderPartsList();
};
$('#partsAll').onclick = () => { parts.forEach(p => setPartVisible(p, true, false)); afterVisibilityChange(); };
const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
$$('[data-rot]').forEach(b => (b.onclick = () =>
  rotateModel(new THREE.Quaternion().setFromAxisAngle(AXES[b.dataset.rot], Math.PI / 2))));
$('#btnLayFlat').onclick = () => {
  if (tapMode === 'flat') { setTapMode(null); return; }   // second tap cancels
  closeSheets(); setTapMode('flat');
  toast('Fläche antippen, die unten liegen soll');
};
$('#btnResetRot').onclick = () => { if (content) { content.quaternion.identity(); placeModel(); setView('iso'); } };

// Check sheet: overhangs
const showOverAngle = () => { $('#overVal').textContent = `${settings.overAngle}°`; $('#overRange').value = settings.overAngle; };
$('#tglOver').onclick = () => setOver(!settings.overOn);
$('#overRange').oninput = e => { settings.overAngle = +e.target.value; showOverAngle(); setOver(true); };
$$('[data-over]').forEach(b => (b.onclick = () => { settings.overAngle = +b.dataset.over; showOverAngle(); setOver(true); }));

// Check sheet: thin walls
const showThin = () => { $('#thinVal').textContent = `${fmt(settings.thinLimit, 2)} mm`; $('#thinRange').value = settings.thinLimit; };
$('#tglThin').onclick = () => setThin(!thinOn);
$('#thinRange').oninput = e => { settings.thinLimit = +e.target.value; saveSettings(); showThin(); if (thinOn) updateColors(); };
$('#thinRange').onchange = () => { if (!thinOn) setThin(true); };   // released the slider
$$('[data-thin]').forEach(b => (b.onclick = () => { settings.thinLimit = +b.dataset.thin; saveSettings(); showThin(); setThin(true); }));

// Info sheet: printer / material / diameter
$('#printerSel').innerHTML = PRINTERS.map(p => `<option value="${p.id}">${p.name} (${p.x}×${p.y}×${p.z})</option>`).join('');
$('#matSel').innerHTML = MATERIALS.map(m => `<option value="${m.id}">${m.name}</option>`).join('');
$('#printerSel').value = printer.id;
$('#matSel').value = settings.material;
$('#diaSel').value = settings.dia;
$('#printerSel').onchange = e => {
  printer = PRINTERS.find(p => p.id === e.target.value);
  settings.printer = printer.id; saveSettings();
  buildBed();
  if (content) placeModel();
  setView('iso');
};
$('#matSel').onchange = e => { settings.material = e.target.value; saveSettings(); updateInfo(); };
$('#diaSel').onchange = e => { settings.dia = e.target.value; saveSettings(); updateInfo(); };

// Cut sheet: slider and ±0.2 mm steps (one layer)
$('#cutRange').oninput = e => {
  if (!content) return;
  setCut(modelBox().max.z * e.target.value / 1000);
};
const stepCut = d => {
  if (!content) return;
  const max = modelBox().max.z;
  const z = Math.min(max, Math.max(0, Math.round(((cutZ ?? max) + d) / 0.2) * 0.2));
  setCut(z);
};
$('#cutDown').onclick = () => stepCut(-0.2);
$('#cutUp').onclick = () => stepCut(0.2);
$('#cutOff').onclick = () => { setCut(null); closeSheets(); };

// Toggle states from saved settings
$('#tglBed').classList.toggle('on', settings.bed);
$('#tglEdges').classList.toggle('on', settings.edges);
$('#tglOrtho').classList.toggle('on', settings.ortho);
$('#tglWire').classList.toggle('on', settings.wire);
$('#tglOver').classList.toggle('on', settings.overOn);
$('#colorPick').value = settings.color;
showOverAngle();
showThin();


// =====================================================================
//  Printing: slice on the Mac (STL-Slicer service with OrcaSlicer) and
//  send the G-code to a printer. See server/ in this repository.
// =====================================================================
const slicer = Object.assign({ url: '', token: '', last: {} }, loadJSON('stlviewer.slicer'));
let slicerInfo = null;     // answer of /api/info
let lastJob = null;        // result of the last slice
const printOpts = { supports: 'profile', brim: 'profile' };

function loadJSON(key) { try { return JSON.parse(localStorage.getItem(key) || '{}'); } catch { return {}; } }
function saveSlicer() { try { localStorage.setItem('stlviewer.slicer', JSON.stringify(slicer)); } catch { /* ignore */ } }

/** fetch() against the Mac with the secret token; throws readable errors */
async function slicerFetch(path, options = {}) {
  const url = slicer.url.replace(/\/+$/, '') + path;
  let res;
  try {
    res = await fetch(url, { ...options, headers: { 'X-Token': slicer.token, ...(options.headers || {}) } });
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

function showPrintSetup(on) {
  $('#printSetup').style.display = on ? 'block' : 'none';
  $('#printMain').style.display = on ? 'none' : 'block';
  if (on) { $('#slUrl').value = slicer.url; $('#slToken').value = slicer.token; }
}

async function openPrintSheet() {
  if (!slicer.url || !slicer.token) { showPrintSetup(true); return; }
  showPrintSetup(false);
  if (!slicerInfo) {
    try { slicerInfo = await (await slicerFetch('/api/info')).json(); fillPrinters(); }
    catch (e) { toast('Slicer: ' + e.message); showPrintSetup(true); }
  }
}

$('#slConnect').onclick = async () => {
  slicer.url = $('#slUrl').value.trim();
  if (slicer.url && !/^https?:\/\//.test(slicer.url)) slicer.url = 'https://' + slicer.url;
  slicer.token = $('#slToken').value.trim();
  try {
    slicerInfo = await (await slicerFetch('/api/info')).json();
    saveSlicer(); fillPrinters(); showPrintSetup(false);
    toast('Mit dem Mac verbunden');
  } catch (e) { toast('Verbindung fehlgeschlagen: ' + e.message); }
};
$('#slCancel').onclick = () => { if (slicerInfo) showPrintSetup(false); else closeSheets(); };
$('#slSettings').onclick = () => showPrintSetup(true);

const opt = (v, sel) => `<option ${v === sel ? 'selected' : ''}>${escapeHtml(v)}</option>`;
function fillPrinters() {
  const ps = slicerInfo.printers.filter(p => !p.error);
  $('#slPrinter').innerHTML = ps.map(p => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
  if (slicer.last.printer && ps.some(p => p.id === slicer.last.printer)) $('#slPrinter').value = slicer.last.printer;
  fillPresets();
}
function fillPresets() {
  const p = slicerInfo.printers.find(x => x.id === $('#slPrinter').value);
  if (!p) return;
  const mem = slicer.last[p.id] || {};       // remember the last choice per printer
  const proc = p.processes.includes(mem.process) ? mem.process : p.default_process;
  const fil = p.filaments.includes(mem.filament) ? mem.filament : p.default_filament;
  $('#slProcess').innerHTML = p.processes.map(x => opt(x, proc)).join('');
  $('#slFilament').innerHTML = p.filaments.map(x => opt(x, fil)).join('');
  $('#slSendPrint').style.display = $('#slSend').style.display = p.upload === 'none' ? 'none' : '';
  $('#slResult').style.display = 'none';
  lastJob = null;
}
$('#slPrinter').onchange = () => { slicer.last.printer = $('#slPrinter').value; saveSlicer(); fillPresets(); };
const rememberPresets = () => {
  slicer.last[$('#slPrinter').value] = { process: $('#slProcess').value, filament: $('#slFilament').value };
  saveSlicer();
};
$('#slProcess').onchange = rememberPresets;
$('#slFilament').onchange = rememberPresets;

function markChips() {
  $$('[data-sup]').forEach(b => b.classList.toggle('on', b.dataset.sup === printOpts.supports));
  $$('[data-brim]').forEach(b => b.classList.toggle('on', b.dataset.brim === printOpts.brim));
}
$$('[data-sup]').forEach(b => (b.onclick = () => { printOpts.supports = b.dataset.sup; markChips(); }));
$$('[data-brim]').forEach(b => (b.onclick = () => { printOpts.brim = b.dataset.brim; markChips(); }));
markChips();

/** The model as binary STL, exactly as shown: visible parts, current
 *  orientation. Format: 80-byte header, triangle count, then per triangle
 *  normal + 3 vertices (12 floats) + 2 spare bytes. */
function exportVisibleSTL() {
  const vis = visibleParts();
  const tris = vis.reduce((s, p) => s + p.geom.attributes.position.count / 3, 0);
  const buf = new ArrayBuffer(84 + tris * 50);
  const dv = new DataView(buf);
  new TextEncoder().encodeInto('STL Viewer export', new Uint8Array(buf, 0, 80));
  dv.setUint32(80, tris, true);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  let off = 84;
  content.updateMatrixWorld(true);
  for (const p of vis) {
    const pos = p.geom.attributes.position, m = p.front.matrixWorld;
    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i).applyMatrix4(m);
      b.fromBufferAttribute(pos, i + 1).applyMatrix4(m);
      c.fromBufferAttribute(pos, i + 2).applyMatrix4(m);
      n.subVectors(c, b).cross(new THREE.Vector3().subVectors(a, b)).normalize();
      for (const v of [n, a, b, c]) {
        dv.setFloat32(off, v.x, true); dv.setFloat32(off + 4, v.y, true); dv.setFloat32(off + 8, v.z, true);
        off += 12;
      }
      off += 2;
    }
  }
  return new Blob([buf], { type: 'model/stl' });
}

const fmtTime = s => {
  if (s == null) return '–';
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
};

$('#slSlice').onclick = async () => {
  if (!content) return;
  const fd = new FormData();
  fd.append('model', exportVisibleSTL(), 'model.stl');
  fd.append('name', currentFile?.name || 'modell');
  fd.append('printer', $('#slPrinter').value);
  fd.append('process', $('#slProcess').value);
  fd.append('filament', $('#slFilament').value);
  fd.append('supports', printOpts.supports);
  fd.append('brim', printOpts.brim);
  fd.append('infill', $('#slInfill').value);
  fd.append('walls', $('#slWalls').value);
  const busy = $('#busy'), t0 = Date.now();
  busy.style.display = 'grid';
  const tick = setInterval(() => { busy.textContent = `Slicen auf dem Mac … ${Math.round((Date.now() - t0) / 1000)} s`; }, 500);
  try {
    lastJob = await (await slicerFetch('/api/slice', { method: 'POST', body: fd })).json();
    const r = lastJob;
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
    console.error(e);
  } finally {
    clearInterval(tick);
    busy.style.display = 'none'; busy.textContent = 'Lade Modell …';
  }
};

async function sendJob(print) {
  if (!lastJob) return;
  try {
    const r = await (await slicerFetch(`/api/jobs/${lastJob.job}/send`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ print }),
    })).json();
    toast(r.started ? `Druck auf ${r.printer} gestartet` : `Auf ${r.printer} geladen`);
  } catch (e) { toast('Senden fehlgeschlagen: ' + e.message); }
}
$('#slSend').onclick = () => sendJob(false);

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
  sendJob(true);
};
$('#slDownload').onclick = async () => {
  if (!lastJob) return;
  try {
    const blob = await (await slicerFetch(`/api/jobs/${lastJob.job}/gcode`)).blob();
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: lastJob.file });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch (e) { toast('Download fehlgeschlagen: ' + e.message); }
};

// ---------------------------------------------------------------------
//  Misc helpers
// ---------------------------------------------------------------------
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
function fmtBytes(n) {
  return n > 1048576 ? `${fmt(n / 1048576, 1)} MB` : `${fmt(n / 1024, 0)} KB`;
}
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// =====================================================================
//  Start-up
// =====================================================================
buildBed();
resize();
setView('iso');
refreshRecent();

// Files arriving from other apps:
// 1) Android "Share" -> the service worker stores the file in the cache
//    and redirects here with ?shared=1
// 2) File Handling API (desktop Chrome "Open with")
(async () => {
  const params = new URLSearchParams(location.search);
  if (params.has('shared')) {
    history.replaceState(null, '', location.pathname); // clean URL
    try {
      const cache = await caches.open('stlviewer-shared');
      const res = await cache.match('shared-file');
      if (res) {
        const name = decodeURIComponent(res.headers.get('X-File-Name') || 'geteilt.stl');
        await loadFile(await res.blob(), name);
        await cache.delete('shared-file');
      } else toast('Geteilte Datei nicht gefunden');
    } catch (e) { toast('Teilen fehlgeschlagen: ' + e.message); }
  }
})();
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async params => {
    if (!params.files?.length) return;
    const f = await params.files[0].getFile();
    loadFile(f, f.name);
  });
}

// Register the service worker (offline + share target)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW failed', e));
}

// Expose a few things for debugging in the browser console
window.__stlviewer = { THREE, scene, loadFile, setView, setCut, get parts() { return parts; } };
