// =====================================================================
//  STL Viewer – offline web app (PWA) for viewing STL / 3MF / OBJ files
//  on the phone. Everything happens locally in the browser; files are
//  never uploaded anywhere.
//
//  Built with three.js. This file is bundled into ../app.js with esbuild
//  (see build.sh), so the app works offline without any CDN.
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

// ---------------------------------------------------------------------
//  Persistent settings (localStorage). Wrapped in try/catch because
//  storage can be unavailable in some browser modes.
// ---------------------------------------------------------------------
const settings = Object.assign({
  color: '#ff8a1f', printer: 'coreone', material: 'petg', dia: '1.75',
  bed: true, edges: false, ortho: false,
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
//  content  = group holding all meshes of the loaded file
//  Each part has a front mesh (normal shading) and a back mesh that only
//  draws inside faces in dark red – visible when the section cut opens it.
// =====================================================================
let content = null;          // THREE.Group of the current model
let frontMeshes = [];        // meshes used for raycasting
let stats = null;            // volume, area, triangles ... (computed once per file)
let currentFile = null;      // { name, size }

const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e6); // keeps everything with z <= constant
const frontMat = new THREE.MeshStandardMaterial({
  color: settings.color, roughness: 0.55, metalness: 0.05,
  clippingPlanes: [cutPlane], polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
});
const backMat = new THREE.MeshBasicMaterial({ color: 0x7a1c1c, side: THREE.BackSide, clippingPlanes: [cutPlane] });
const edgeMat = new THREE.LineBasicMaterial({ color: 0x111111, clippingPlanes: [cutPlane] });

/** Turn whatever the loader returned into clean, flat-shaded geometries
 *  with all transforms baked in (3MF and OBJ can contain nested groups). */
function collectGeometries(object) {
  const out = [];
  object.updateMatrixWorld(true);
  object.traverse(o => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    // Keep only positions; normals are recomputed as flat face normals
    for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
    g.applyMatrix4(o.matrixWorld);
    g.computeVertexNormals(); // on non-indexed geometry this gives flat shading
    out.push(g);
  });
  return out;
}

function disposeModel() {
  if (!content) return;
  content.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  scene.remove(content);
  content = null; frontMeshes = []; stats = null;
  clearMeasure();
}

function buildModel(geometries) {
  disposeModel();
  content = new THREE.Group();
  for (const g of geometries) {
    const front = new THREE.Mesh(g, frontMat);
    const back = new THREE.Mesh(g, backMat);
    back.raycast = () => {}; // never pick the inside
    content.add(front, back);
    frontMeshes.push(front);
  }
  scene.add(content);
  stats = computeStats(geometries);
  if (settings.edges) setEdges(true);
}

/** Volume, surface, triangle count and open-edge check.
 *  Volume uses the "signed tetrahedron" trick: sum of p1·(p2×p3)/6. */
function computeStats(geometries) {
  let vol = 0, area = 0, tris = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3();
  for (const g of geometries) {
    const p = g.attributes.position.array;
    for (let i = 0; i < p.length; i += 9) {
      a.set(p[i], p[i + 1], p[i + 2]); b.set(p[i + 3], p[i + 4], p[i + 5]); c.set(p[i + 6], p[i + 7], p[i + 8]);
      vol += a.dot(ab.copy(b).cross(c)) / 6;
      area += ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() / 2;
      tris++;
    }
  }
  // Open / non-manifold edges: in a closed solid every edge belongs to exactly 2 triangles.
  // Skipped for huge meshes because it costs memory and time.
  let openEdges = null, badEdges = null;
  if (tris <= 1_500_000) {
    openEdges = 0; badEdges = 0;
    for (const g of geometries) {
      const m = mergeVertices(g.clone().deleteAttribute('normal'), 1e-4);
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
  }
  return { vol: Math.abs(vol), area, tris, openEdges, badEdges };
}

/** Center the model on the bed (X/Y) and put its lowest point on z = 0.
 *  Called after loading and after every rotation. */
function placeModel() {
  content.position.set(0, 0, 0);
  content.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(content, true);
  const ctr = box.getCenter(new THREE.Vector3());
  content.position.set(printer.x / 2 - ctr.x, printer.y / 2 - ctr.y, -box.min.z);
  content.updateMatrixWorld(true);
  clearMeasure();
  setCut(null);          // reset section when the model moves
  updateDims();
  updateInfo();
  requestRender();
}

function modelBox() {
  return new THREE.Box3().setFromObject(content, true);
}

// ---------------------------------------------------------------------
//  Optional black feature edges (only computed when switched on)
// ---------------------------------------------------------------------
function setEdges(on) {
  settings.edges = on; saveSettings();
  $('#tglEdges').classList.toggle('on', on);
  if (!content) return;
  // remove existing edge lines
  content.children.filter(o => o.isLineSegments).forEach(o => { o.geometry.dispose(); content.remove(o); });
  if (on) {
    if (stats && stats.tris > 400_000) toast('Kanten bei großen Modellen dauern etwas …');
    for (const m of frontMeshes) content.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 25), edgeMat));
  }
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

/** Guess the format from file name, falling back to the first bytes. */
function detectFormat(name, buf) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (['stl', '3mf', 'obj'].includes(ext)) return ext;
  const head = new Uint8Array(buf, 0, Math.min(buf.byteLength, 80));
  if (head[0] === 0x50 && head[1] === 0x4b) return '3mf';               // "PK" = zip
  const txt = new TextDecoder().decode(head);
  if (/^\s*(#|v |o |g |mtllib)/.test(txt)) return 'obj';
  return 'stl';                                                       // binary or ASCII STL
}

async function loadFile(blob, name, { remember = true } = {}) {
  $('#busy').style.display = 'grid';
  await new Promise(r => setTimeout(r, 30)); // let the "loading" overlay paint first
  try {
    const buf = await blob.arrayBuffer();
    const fmtName = detectFormat(name, buf);
    let geometries;
    if (fmtName === 'stl') {
      geometries = collectGeometries(new THREE.Mesh(new STLLoader().parse(buf)));
    } else if (fmtName === '3mf') {
      geometries = collectGeometries(new ThreeMFLoader().parse(buf));
    } else {
      geometries = collectGeometries(new OBJLoader().parse(new TextDecoder().decode(buf)));
    }
    if (!geometries.length || !geometries.some(g => g.attributes.position.count)) throw new Error('Keine Geometrie in der Datei gefunden.');

    buildModel(geometries);
    currentFile = { name, size: blob.size, format: fmtName };
    $('#fileName').innerHTML = `${escapeHtml(name)}<small>${fmtName.toUpperCase()} · ${fmtBytes(blob.size)}</small>`;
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
  // ignore hits that lie above the section plane (they are cut away)
  const hit = raycaster.intersectObjects(frontMeshes, false).find(h => cutZ == null || h.point.z <= cutZ + 1e-6);
  if (!hit) return;

  if (tapMode === 'flat') { tapMode = null; layFlat(hit); }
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
  if (!content || !stats) return;
  const s = modelBox().getSize(new THREE.Vector3());
  const rows = [
    ['Breite (X)', `${fmt(s.x, 2)} mm`],
    ['Tiefe (Y)', `${fmt(s.y, 2)} mm`],
    ['Höhe (Z)', `${fmt(s.z, 2)} mm`],
    ['Volumen', `${fmt(stats.vol / 1000, 2)} cm³`],
    ['Oberfläche', `${fmt(stats.area / 100, 1)} cm²`],
    ['Dreiecke', stats.tris.toLocaleString('de-DE')],
    ['Mesh', stats.openEdges == null ? 'nicht geprüft (sehr groß)'
      : stats.openEdges === 0 && stats.badEdges === 0 ? '✓ geschlossen'
      : `⚠ ${stats.openEdges} offene, ${stats.badEdges} mehrfache Kanten`],
  ];
  $('#infoTable').innerHTML = rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');

  const mat = MATERIALS.find(m => m.id === settings.material) || MATERIALS[0];
  const r = parseFloat(settings.dia) / 2;
  const grams = stats.vol / 1000 * mat.rho;
  const meters = stats.vol / (Math.PI * r * r) / 1000;
  $('#matTable').innerHTML =
    `<tr><td>Gewicht ${mat.name} (ρ ${fmt(mat.rho, 2)})</td><td>${fmt(grams, 1)} g</td></tr>` +
    `<tr><td>Filamentlänge</td><td>${fmt(meters, 2)} m</td></tr>`;
}

// =====================================================================
//  UI wiring
// =====================================================================
const sheets = { bView: '#sheetView', bInfo: '#sheetInfo', bCut: '#sheetCut', bOpen: '#sheetRecent' };
function closeSheets() {
  $$('.sheet').forEach(s => s.classList.remove('open'));
  Object.keys(sheets).forEach(id => $('#' + id).classList.remove('on'));
  $('#bCut').classList.toggle('on', cutZ != null);
}
for (const [btn, sel] of Object.entries(sheets)) {
  $('#' + btn).onclick = () => {
    const wasOpen = $(sel).classList.contains('open');
    closeSheets();
    if (tapMode === 'measure') setMeasureMode(false);
    if (!wasOpen) {
      $(sel).classList.add('open'); $('#' + btn).classList.add('on');
      if (btn === 'bOpen') refreshRecent();
      if (btn === 'bInfo') updateInfo();
      if (btn === 'bCut' && cutZ == null && content) setCut(modelBox().max.z);
    }
  };
}

function setMeasureMode(on) {
  tapMode = on ? 'measure' : null;
  $('#bMeasure').classList.toggle('on', on);
  if (!on) clearMeasure(); else { closeSheets(); toast('Zwei Punkte antippen (rastet an Ecken ein)'); }
}
$('#bMeasure').onclick = () => setMeasureMode(tapMode !== 'measure');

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
$('#tglWire').onclick = () => {
  frontMat.wireframe = !frontMat.wireframe;
  $('#tglWire').classList.toggle('on', frontMat.wireframe);
  requestRender();
};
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
  frontMat.color.set(settings.color);
  requestRender();
};
const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
$$('[data-rot]').forEach(b => (b.onclick = () =>
  rotateModel(new THREE.Quaternion().setFromAxisAngle(AXES[b.dataset.rot], Math.PI / 2))));
$('#btnLayFlat').onclick = () => {
  if (tapMode === 'measure') setMeasureMode(false);
  tapMode = 'flat'; closeSheets(); toast('Jetzt auf die Fläche tippen, die unten liegen soll');
};
$('#btnResetRot').onclick = () => { if (content) { content.quaternion.identity(); placeModel(); setView('iso'); } };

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
  if (content) { placeModel(); setView('iso'); } else setView('iso');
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
$('#colorPick').value = settings.color;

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
window.__stlviewer = { THREE, scene, loadFile, setView, setCut };
