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
import { readMulti } from './multi.js';      // colours of a 3MF, Print Bridge build only
import { initPrint } from './print.js';     // only kept in the Print Bridge build
import { APP_ID, DB_NAME, storeKey, takeOverRecent } from './storage.js';
import { t, LOCALE, savedLang, setLang, startTranslating } from './i18n.js';
import { repairMesh } from './repair.js';
import { simplifyFlat } from './simplify.js';
import { ICONS } from './icons.js';

// __PRINT__ is set by build.sh: false = STL Viewer, true = Print Bridge.
// With false, esbuild drops the printing code completely.
const APP_NAME = __PRINT__ ? 'Print Bridge' : 'STL Viewer';
const CACHE_PREFIX = APP_ID;
const SHARE_CACHE = CACHE_PREFIX + '-shared';
let printApi = null;                         // set in the Print Bridge build
const modelChanged = () => printApi?.invalidate();   // slice results get stale

// Must be set BEFORE cameras/lights/controls are created: makes Z the "up" axis.
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

// ---------------------------------------------------------------------
//  Static data: printers (build volume in mm) and filament densities
// ---------------------------------------------------------------------
// Build volumes (X × Y × Z) from the manufacturers' data sheets,
// cross-checked with OrcaSlicer's printer profiles (Dec 2026).
// Grouped by manufacturer for the drop-down; your own printers are added
// from the settings (settings.customPrinters).
const PRINTER_GROUPS = [
  { vendor: 'Snapmaker', models: [
    { id: 'u1', name: 'U1', x: 270, y: 270, z: 270 },
  ] },
  { vendor: 'Prusa Research', models: [
    { id: 'coreone',  name: 'CORE One / One+',  x: 250, y: 220, z: 270 },
    { id: 'coreonel', name: 'CORE One L',       x: 300, y: 300, z: 330 },
    { id: 'mk4s',     name: 'MK4 / MK4S',       x: 250, y: 210, z: 220 },
    { id: 'mk35',     name: 'MK3S+ / MK3.5',    x: 250, y: 210, z: 210 },
    { id: 'mini',     name: 'MINI / MINI+',     x: 180, y: 180, z: 180 },
    { id: 'xl',       name: 'XL / XL+',         x: 360, y: 360, z: 360 },
  ] },
  { vendor: 'Voron', models: [
    { id: 'v0',     name: 'V0.2',              x: 120, y: 120, z: 120 },
    { id: 'vt250',  name: 'Trident 250',       x: 250, y: 250, z: 250 },
    { id: 'vt300',  name: 'Trident 300',       x: 300, y: 300, z: 250 },
    { id: 'vt350',  name: 'Trident 350',       x: 350, y: 350, z: 250 },
    { id: 'v24350', name: 'V2.4 350',          x: 350, y: 350, z: 330 },
  ] },
  { vendor: 'Bambu Lab', models: [
    { id: 'a1mini', name: 'A1 mini',           x: 180, y: 180, z: 180 },
    { id: 'a1',     name: 'A1',                x: 256, y: 256, z: 256 },
    { id: 'a2l',    name: 'A2L',               x: 330, y: 320, z: 325 },
    { id: 'p1s',    name: 'P1S / P1P',         x: 256, y: 256, z: 256 },
    { id: 'p2s',    name: 'P2S',               x: 256, y: 256, z: 256 },
    { id: 'x1c',    name: 'X1 Carbon / X1E',   x: 256, y: 256, z: 256 },
    { id: 'h2s',    name: 'H2S',               x: 340, y: 320, z: 340 },
    { id: 'h2d',    name: 'H2D (eine Düse)',   x: 325, y: 320, z: 325 },
  ] },
  { vendor: 'Anycubic', models: [
    { id: 'kobra2neo', name: 'Kobra 2 Neo',    x: 220, y: 220, z: 250 },
    { id: 'kobra3',    name: 'Kobra 3',        x: 250, y: 250, z: 260 },
    { id: 'kobra3max', name: 'Kobra 3 Max',    x: 420, y: 420, z: 500 },
    { id: 'kobras1',   name: 'Kobra S1',       x: 250, y: 250, z: 250 },
    { id: 'kobras1max',name: 'Kobra S1 Max',   x: 350, y: 350, z: 350 },
  ] },
  { vendor: 'Elegoo', models: [
    { id: 'centauri', name: 'Centauri Carbon', x: 256, y: 256, z: 256 },
    { id: 'neptune4', name: 'Neptune 4 / 4 Pro', x: 225, y: 225, z: 265 },
    { id: 'neptune4max', name: 'Neptune 4 Max', x: 420, y: 420, z: 480 },
  ] },
  { vendor: 'Creality', models: [
    { id: 'ender3v3se', name: 'Ender-3 V3 SE',  x: 220, y: 220, z: 250 },
    { id: 'ender3v3',   name: 'Ender-3 V3',     x: 220, y: 220, z: 250 },
    { id: 'ender3v3ke', name: 'Ender-3 V3 KE',  x: 220, y: 220, z: 240 },
    { id: 'ender3v3plus', name: 'Ender-3 V3 Plus', x: 300, y: 300, z: 330 },
    { id: 'k1',         name: 'K1 / K1C',       x: 220, y: 220, z: 250 },
    { id: 'k1max',      name: 'K1 Max',         x: 300, y: 300, z: 300 },
    { id: 'k2',         name: 'K2',             x: 260, y: 260, z: 260 },
    { id: 'k2pro',      name: 'K2 Pro',         x: 300, y: 300, z: 300 },
    { id: 'k2plus',     name: 'K2 Plus',        x: 350, y: 350, z: 350 },
  ] },
  { vendor: 'QIDI', models: [
    { id: 'q1pro',  name: 'Q1 Pro',            x: 245, y: 245, z: 240 },
    { id: 'q2',     name: 'Q2',                x: 270, y: 270, z: 256 },
    { id: 'plus4',  name: 'Plus4',             x: 305, y: 305, z: 280 },
    { id: 'plus5',  name: 'Plus 5',            x: 320, y: 320, z: 300 },
    { id: 'max4',   name: 'Max4',              x: 390, y: 390, z: 340 },
  ] },
];

/** All printers incl. your own ones, each with a display name "Vendor Model". */
function allPrinters() {
  const list = [];
  for (const g of PRINTER_GROUPS) for (const m of g.models) list.push({ ...m, vendor: g.vendor, name: `${g.vendor} ${t(m.name)}` });
  for (const c of settings.customPrinters || []) list.push({ ...c, custom: true, name: `${c.vendor} ${c.model}` });
  return list;
}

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
// mesh errors (index = triangle flag): hole red, non-manifold magenta, flipped yellow
const COL_ERR = [null, new THREE.Color(1, 0.12, 0.12), new THREE.Color(1, 0.2, 0.95), new THREE.Color(1, 0.88, 0.1)];

// ---------------------------------------------------------------------
//  Persistent settings (localStorage). Wrapped in try/catch because
//  storage can be unavailable in some browser modes.
// ---------------------------------------------------------------------
const DEFAULT_COLOR = '#ff8a1f';      // orange
const settings = Object.assign({
  color: DEFAULT_COLOR, printer: 'coreone', material: 'petg', dia: '1.75',
  bed: true, edges: false, ortho: false, wire: false,
  overOn: false, overAngle: 45, thinLimit: 0.72, rotStep: 90, simplifyStep: 0,
}, loadSettings());

function loadSettings() {
  try { return JSON.parse(localStorage.getItem(storeKey('settings')) || '{}'); }
  catch { return {}; }
}
function saveSettings() {
  try { localStorage.setItem(storeKey('settings'), JSON.stringify(settings)); } catch { /* ignore */ }
}

// Small DOM helpers
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

// German number formatting, e.g. 12,3
// Number formatting in the user's language: 12,3 (de) or 12.3 (en)
const fmt = (x, d = 1) => x.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d });

// =====================================================================
//  Progress card ("busy") and a small question dialog
// =====================================================================
// Wait until the browser has really painted (two animation frames) –
// otherwise a heavy job that starts right away blocks the overlay.
const nextPaint = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
const busy = {
  /** Show the card; frac (0..1) shows a progress bar, null = spinner only. */
  async show(text, frac = null) { busy.set(text, frac); $('#busy').classList.add('show'); await nextPaint(); },
  set(text, frac = null) {
    if (text != null) $('#busyText').textContent = text;
    $('#busy .bar').classList.toggle('on', frac != null);
    if (frac != null) $('#busyBar').style.width = `${Math.round(frac * 100)}%`;
  },
  hide() { $('#busy').classList.remove('show'); },
};

/** Ask a question with buttons; resolves with the id of the chosen button. */
function ask(title, text, buttons) {
  return new Promise(resolve => {
    $('#dlgTitle').textContent = title;
    $('#dlgText').textContent = text;
    const row = $('#dlgButtons');
    row.innerHTML = '';
    for (const { id, label, main } of buttons) {
      const b = document.createElement('button');
      b.className = 'chip' + (main ? ' on' : '');
      b.textContent = label;
      b.dataset.id = id;               // stable hook for tests (the label depends on the language)
      b.onclick = () => { $('#dialog').classList.remove('show'); resolve(id); };
      row.appendChild(b);
    }
    $('#dialog').classList.add('show');
  });
}

// =====================================================================
//  Colour scheme: "system" (follows the phone), "dark" or "light".
//  CSS does the page (see :root[data-theme=light] in index.html); the
//  3D scene gets its colours from SCENE_COLORS.
// =====================================================================
const SCENE_COLORS = {
  dark:  { clear: 0x14171c, plate: 0x20252d, fine: 0x2c333d, coarse: 0x3b4452, box: 0x3b4452, mark: 0x55606f },
  light: { clear: 0xe6e2da, plate: 0xd7d2c7, fine: 0xc6c0b3, coarse: 0xaaa395, box: 0x9d9688, mark: 0x857e70 },
};
const prefersLight = matchMedia('(prefers-color-scheme: light)');
const effectiveTheme = () => {
  const th = settings.theme || 'system';
  return th === 'system' ? (prefersLight.matches ? 'light' : 'dark') : th;
};
let sceneColors = SCENE_COLORS[effectiveTheme()];

// =====================================================================
//  Scene, cameras, renderer
// =====================================================================
const container = $('#view');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); // cap at 2x to save battery
renderer.localClippingEnabled = true;                          // needed for the section cut
renderer.setClearColor(0x14171c);   // replaced by applyTheme() below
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
  if (typeof updateViewOffset === 'function') updateViewOffset();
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
let printer = allPrinters().find(p => p.id === settings.printer) || allPrinters().find(p => p.id === 'coreone');
let volumeBox = null; // wireframe of the build volume, turns red if model is too big

function buildBed() {
  // Dispose old geometry so we do not leak GPU memory
  bedGroup.children.forEach(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
  bedGroup.clear();
  const { x: W, y: D, z: H } = printer;

  // Bed surface, a hair below z=0 so it never z-fights with the model's bottom
  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(W, D),
    new THREE.MeshBasicMaterial({ color: sceneColors.plate })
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
  bedGroup.add(lines(fine, sceneColors.fine), lines(coarse, sceneColors.coarse));

  // Small marker at the front edge (-Y side) so you know where "front" is
  const tri = new THREE.Mesh(
    new THREE.CircleGeometry(Math.min(W, D) * 0.03, 3),
    new THREE.MeshBasicMaterial({ color: sceneColors.mark })
  );
  tri.rotation.z = -Math.PI / 2; // point towards the viewer standing in front
  tri.position.set(W / 2, -Math.min(W, D) * 0.05, 0);
  bedGroup.add(tri);

  // Build-volume outline
  volumeBox = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(W, D, H)),
    new THREE.LineBasicMaterial({ color: sceneColors.box, transparent: true, opacity: 0.6 })
  );
  volumeBox.position.set(W / 2, D / 2, H / 2);
  bedGroup.add(volumeBox);
  addAxes(W, D);

  bedGroup.visible = settings.bed;
}

/** The printer's coordinate system at the origin of the bed (front left), as in Orca:
 *  X red to the right, Y green to the back, Z blue up; short axes with a letter at the tip.
 *  Its size follows the bed (about 14 % of the shorter side). */
function addAxes(W, D) {
  const L = Math.max(15, Math.round(Math.min(W, D) * 0.14 / 5) * 5), r = Math.max(0.7, L / 40);
  const axes = [['X', 0xe53935, [0, 0, -Math.PI / 2], [L / 2, 0, 0], [L + L * 0.22, 0, 0]],
                ['Y', 0x43a047, [0, 0, 0], [0, L / 2, 0], [0, L + L * 0.22, 0]],
                ['Z', 0x1e88e5, [Math.PI / 2, 0, 0], [0, 0, L / 2], [0, 0, L + L * 0.22]]];
  for (const [name, color, rot, mid, tip] of axes) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, L, 8), new THREE.MeshBasicMaterial({ color }));
    bar.rotation.set(...rot);
    bar.position.set(...mid);
    bar.userData.axis = name;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.font = 'bold 46px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#' + color.toString(16).padStart(6, '0');
    g.fillText(name, 32, 34);
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
    label.scale.setScalar(L * 0.4);
    label.position.set(...tip);
    label.renderOrder = 5;
    label.userData.axis = name;
    bedGroup.add(bar, label);
  }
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
  out.forEach((p, i) => (p.name ||= t('Teil {n}', { n: i + 1 })));
  return out;
}

function disposeModel() {
  if (!content) return;
  for (const p of parts) {
    p.geom.boundsTree = null;
    p.geom.dispose();
    p.edges?.geometry.dispose();
    p.errors.traverse(o => o.geometry?.dispose());
  }
  scene.remove(content);
  content = null; parts = [];
  clearGhost();
  clearMeasure();
}

function buildModel(list) {
  disposeModel();
  headColors = null;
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
    const stats = computeStats(geom);
    const errors = makeErrorMarkers(stats);
    content.add(front, back, wire, errors);
    return { name, geom, front, back, wire, errors, edges: null, visible: true,
             color: new THREE.Color(), stats, thick: null };
  });
  assignPartColors();
  scene.add(content);
  if (settings.edges) setEdges(true);
  updateWire();
  renderPartsList();
}

/** One part: base colour from the picker. Several parts: each gets its own
 *  hue, stepped by the golden ratio so neighbours look clearly different. */
let headColors = null;       // Print Bridge: colour per part = the filament it is printed with
function assignPartColors() {
  if (headColors?.length === parts.length) {
    parts.forEach((p, i) => p.color.set(headColors[i]));
    updateColors();
    return;
  }
  const base = new THREE.Color(settings.color);
  const hsl = base.getHSL({});
  parts.forEach((p, i) => {
    if (i === 0 || parts.length === 1) p.color.copy(base);
    else p.color.setHSL((hsl.h + i * 0.381966) % 1, Math.max(hsl.s, 0.55), Math.min(Math.max(hsl.l, 0.45), 0.6));
  });
  updateColors();
}

/** Volume, surface, triangle count and mesh check for one part.
 *  Volume uses the "signed tetrahedron" trick: sum of p1·(p2×p3)/6
 *  (negative for a closed mesh whose faces point inwards).
 *
 *  Mesh check – in a clean, closed solid every edge belongs to exactly two
 *  triangles, and these two run along the edge in opposite directions:
 *    open edge     – only 1 triangle   -> hole in the surface
 *    non-manifold  – 3 or more         -> faces touching in a "fan"
 *    flipped       – 2, same direction -> one face is turned inside out
 *    degenerate    – triangle without area. Harmless as long as the surface is closed: only a
 *                    note, no error (e.g. the original Benchy has 11 of them)
 *  The problem edges are returned as line segments so they can be drawn. */
function computeStats(g) {
  let vol = 0, area = 0, tris = 0, degenerate = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3();
  const p = g.attributes.position.array;
  const degPts = [];
  for (let i = 0; i < p.length; i += 9) {
    a.set(p[i], p[i + 1], p[i + 2]); b.set(p[i + 3], p[i + 4], p[i + 5]); c.set(p[i + 6], p[i + 7], p[i + 8]);
    vol += a.dot(ab.copy(b).cross(c)) / 6;
    const ar = ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() / 2;
    area += ar;
    if (ar < 1e-8) {
      degenerate++;
      degPts.push((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3);
    }
    tris++;
  }
  const res = { vol: Math.abs(vol), inverted: false, area, tris, degenerate,
                openEdges: null, badEdges: null, flipped: null, err: null };
  // Skipped for huge meshes because it costs memory and time.
  if (tris > 1_500_000) return res;

  const m = mergeVertices(new THREE.BufferGeometry().setAttribute('position', g.attributes.position), 1e-4);
  const idx = m.index.array, n = m.attributes.position.count, pos = m.attributes.position.array;
  // per undirected edge: how many triangles use it, and the sum of their
  // directions (+1 = low->high vertex index, -1 = high->low)
  let count, dir;
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  const skip = new Uint8Array(tris);           // 1 = two corners are the same point, 2 = without area
  let thin = 0;
  for (let i = 0; i < idx.length; i += 3) {
    if (idx[i] === idx[i + 1] || idx[i + 1] === idx[i + 2] || idx[i] === idx[i + 2]) { skip[i / 3] = 1; continue; }
    const i0 = idx[i] * 3, i1 = idx[i + 1] * 3, i2 = idx[i + 2] * 3;
    e1.set(pos[i1] - pos[i0], pos[i1 + 1] - pos[i0 + 1], pos[i1 + 2] - pos[i0 + 2]);
    e2.set(pos[i2] - pos[i0], pos[i2 + 1] - pos[i0 + 1], pos[i2 + 2] - pos[i0 + 2]);
    if (e1.cross(e2).lengthSq() < 4e-16) { skip[i / 3] = 2; thin++; }
  }
  // Counts the edges, leaving out triangles with skip >= limit; returns the number of problem edges
  const countEdges = limit => {
    count = new Map(); dir = new Map();
    for (let i = 0; i < idx.length; i += 3) {
      const s = skip[i / 3];
      if (s === 1 || s >= limit) continue;
      for (let k = 0; k < 3; k++) {
        const u = idx[i + k], v = idx[i + (k + 1) % 3];
        const key = u < v ? u * n + v : v * n + u;
        count.set(key, (count.get(key) || 0) + 1);
        dir.set(key, (dir.get(key) || 0) + (u < v ? 1 : -1));
      }
    }
    let problems = 0;
    for (const [key, cnt] of count) if (cnt !== 2 || dir.get(key) !== 0) problems++;
    return problems;
  };
  // A triangle without area usually closes the surface between its neighbours, so it has to be
  // counted – leaving it out would look like a hole. It can also be loose junk on a closed surface;
  // then the mesh is fine without it. The reading with fewer problems is the right one.
  let limit = 3;
  const withThin = countEdges(3);
  if (thin && withThin) {
    limit = 2;
    if (countEdges(2) >= withThin) { limit = 3; countEdges(3); }
  }
  // flag every triangle that touches a problem edge, so it can be coloured
  // (index = triangle number in the original, unmerged geometry)
  const triFlag = new Uint8Array(tris);       // 0 ok, 1 hole, 2 non-manifold, 3 flipped
  const rank = [0, 3, 2, 1];                   // which flag wins if several apply
  for (let i = 0; i < idx.length; i += 3) {
    if (skip[i / 3] === 1 || skip[i / 3] >= limit) continue;
    for (let k = 0; k < 3; k++) {
      const u = idx[i + k], v = idx[i + (k + 1) % 3];
      if (u === v) continue;
      const key = u < v ? u * n + v : v * n + u;
      const cnt = count.get(key);
      const f = cnt === 1 ? 1 : cnt > 2 ? 2 : cnt === 2 && dir.get(key) !== 0 ? 3 : 0;
      if (f && rank[f] > rank[triFlag[i / 3]]) triFlag[i / 3] = f;
    }
  }
  const open = [], bad = [], flip = [];
  const seg = (arr, key) => {
    const u = Math.floor(key / n), v = key - u * n;
    arr.push(pos[u * 3], pos[u * 3 + 1], pos[u * 3 + 2], pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
  };
  for (const [key, cnt] of count) {
    if (cnt === 1) seg(open, key);
    else if (cnt > 2) seg(bad, key);
    else if (dir.get(key) !== 0) seg(flip, key);
  }
  m.dispose();
  res.openEdges = open.length / 6;
  res.badEdges = bad.length / 6;
  res.flipped = flip.length / 6;
  // all faces consistently pointing inwards: closed, but negative volume
  res.inverted = vol < 0 && !res.openEdges && !res.badEdges && !res.flipped;
  res.err = { open, bad, flip, deg: degPts };
  res.triFlag = triFlag.some(f => f) ? triFlag : null;
  return res;
}

/** Error markers for one part: red = holes, magenta = non-manifold,
 *  yellow = flipped faces, cyan dots = degenerate triangles.
 *  Drawn on top of everything so they are visible through the model. */
const errMats = {
  open: new THREE.LineBasicMaterial({ color: 0xff2d2d, depthTest: false, transparent: true }),
  bad:  new THREE.LineBasicMaterial({ color: 0xff3df5, depthTest: false, transparent: true }),
  flip: new THREE.LineBasicMaterial({ color: 0xffe11a, depthTest: false, transparent: true }),
  deg:  new THREE.PointsMaterial({ color: 0x22e5ff, size: 7, sizeAttenuation: false, depthTest: false, transparent: true }),
};
function makeErrorMarkers(stats) {
  const grp = new THREE.Group();
  if (!stats.err) return grp;
  for (const [k, arr] of Object.entries(stats.err)) {
    if (!arr.length) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    const obj = k === 'deg' ? new THREE.Points(geo, errMats.deg) : new THREE.LineSegments(geo, errMats[k]);
    obj.renderOrder = 20;
    obj.raycast = () => {};
    grp.add(obj);
  }
  stats.err = null;   // the arrays now live in the GPU buffers
  return grp;
}
// triangles without area alone are no error (see computeStats)
const hasMeshErrors = st => (st.openEdges || 0) + (st.badEdges || 0) + (st.flipped || 0) > 0 || st.inverted;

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
  modelChanged();
  updateOrientInfo();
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
  if (on && parts.reduce((s, p) => s + p.stats.tris, 0) > 400_000) toast(t('Kanten bei großen Modellen dauern etwas …'));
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
      if (errorsOn && p.stats.triFlag?.[t]) col.copy(COL_ERR[p.stats.triFlag[t]]);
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
    ? t('Überhangfläche: {a} cm²', { a: fmt(overArea / 100, 2) }) : '';
  $('#thinInfo').textContent = thinOn && parts.some(p => p.thick)
    ? t('Zu dünn: {a} cm² · dünnste Stelle ≈ {d}', { a: fmt(thinArea / 100, 2), d: isFinite(thinMin) ? fmt(thinMin, 2) + ' mm' : '–' }) : '';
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
  await busy.show(t('Wandstärken: Suchbaum …'), 0);
  const ray = new THREE.Ray(), eps = 1e-3;
  try {
    for (const p of todo) {
      busy.set(t('Wandstärken: Suchbaum …'), done / total);
      await nextPaint();
      const bvh = new MeshBVH(p.geom);
      const pos = p.geom.attributes.position.array, nor = p.geom.attributes.normal.array;
      const n = pos.length / 9;
      const thick = new Float32Array(n);
      let lastPaint = performance.now();
      for (let tri = 0; tri < n; tri++) {
        const i = tri * 9;
        const nx = nor[i], ny = nor[i + 1], nz = nor[i + 2];
        // start a hair inside the surface, so the ray does not hit its own triangle
        ray.origin.set(
          (pos[i] + pos[i + 3] + pos[i + 6]) / 3 - nx * eps,
          (pos[i + 1] + pos[i + 4] + pos[i + 7]) / 3 - ny * eps,
          (pos[i + 2] + pos[i + 5] + pos[i + 8]) / 3 - nz * eps);
        ray.direction.set(-nx, -ny, -nz);
        const hit = bvh.raycastFirst(ray, THREE.DoubleSide);
        thick[tri] = hit ? hit.distance + eps : Infinity;   // Infinity = open mesh, ray escaped
        // every ~60 ms give the browser a chance to repaint the progress
        if ((tri & 1023) === 0 && performance.now() - lastPaint > 60) {
          busy.set(t('Wandstärken prüfen … {p} %', { p: Math.round((done + tri) / total * 100) }), (done + tri) / total);
          await new Promise(r => setTimeout(r, 0));
          lastPaint = performance.now();
        }
      }
      p.thick = thick;
      done += n;
    }
  } finally {
    busy.hide();
  }
}

async function setThin(on) {
  if (on && content) await computeThickness();
  thinOn = on && !!content;
  $('#tglThin').classList.toggle('on', thinOn);
  updateColors();
  updateActive();
}
function setOver(on) {
  settings.overOn = on; saveSettings();
  $('#tglOver').classList.toggle('on', on);
  updateColors();
  updateActive();
}

// =====================================================================
//  Mesh errors: summary text, show/hide markers, warning after loading
// =====================================================================
let errorsOn = false;

/** Text for the result of the mesh check; note = also mention harmless triangles without area */
function meshSummary(list = visibleParts(), note = true) {
  const sum = k => list.reduce((s, p) => s + (p.stats[k] || 0), 0);
  const items = [
    [sum('openEdges'), 'offene Kante (Loch)', 'offene Kanten (Löcher)'],
    [sum('badEdges'), 'non-manifold Kante', 'non-manifold Kanten'],
    [sum('flipped'), 'Kante an verdrehter Fläche', 'Kanten an verdrehten Flächen'],
  ].filter(([n]) => n > 0).map(([n, one, many]) => `${n.toLocaleString(LOCALE)} ${t(n === 1 ? one : many)}`);
  if (list.some(p => p.stats.inverted)) items.push(t('Flächen zeigen nach innen'));
  const deg = note ? sum('degenerate') : 0;
  return (items.length ? '⚠ ' + items.join(', ') : t('✓ geschlossen, keine Fehler')) +
    (deg ? ` · ${deg.toLocaleString(LOCALE)} ${t(deg === 1 ? 'Dreieck ohne Fläche (harmlos)' : 'Dreiecke ohne Fläche (harmlos)')}` : '');
}

function setErrors(on) {
  errorsOn = on;
  for (const p of parts) p.errors.visible = on && p.visible;
  $('#tglErrors').classList.toggle('on', on);
  updateColors();
  updateActive();
}

/** "Reparieren": repair every part that has errors, swap in the new
 *  geometry and report what was done (see repair.js). */
async function repairModel() {
  const todo = parts.filter(p => hasMeshErrors(p.stats));
  if (!todo.length) { toast(t('Keine Fehler gefunden – nichts zu reparieren.')); return; }
  if (todo.some(p => p.stats.tris > 1_500_000)) { toast(t('Modell zu groß für die Reparatur am Handy.')); return; }
  const STEPS = ['Punkte verschweißen …', 'Müll-Dreiecke entfernen …', 'Körper trennen …', 'Flächen ausrichten …', 'Löcher schließen …'];
  await busy.show(t('Repariere Mesh …'), 0);
  const sum = { removed: 0, separated: 0, flipped: 0, holes: 0, holesLeft: 0 };
  try {
    for (const [n, p] of todo.entries()) {
      const { positions, report } = await repairInWorker(p.geom.attributes.position.array, (step, total) => {
        const label = todo.length > 1 ? `${t(STEPS[step - 1])} (${n + 1}/${todo.length})` : t(STEPS[step - 1]);
        busy.set(label, (n + (step - 1) / total) / todo.length);
      });
      for (const k in sum) sum[k] += report[k];
      replaceGeometry(p, positions);
    }
  } catch (e) {
    console.error(e);
    toast(t('Reparatur fehlgeschlagen: {e}', { e: e.message }));
    return;
  } finally {
    busy.hide();
  }
  forgetSimplify();
  markDirty();
  currentFile.repaired = true;
  repairTried = true;
  const done = [
    [sum.holes, 'Loch geschlossen', 'Löcher geschlossen'],
    [sum.flipped, 'Fläche gedreht', 'Flächen gedreht'],
    [sum.removed, 'Dreieck entfernt', 'Dreiecke entfernt'],
    [sum.separated, 'Kante getrennt', 'Kanten getrennt'],
  ].filter(([n]) => n > 0).map(([n, one, many]) => `${n.toLocaleString(LOCALE)} ${t(n === 1 ? one : many)}`);
  const left = parts.some(p => hasMeshErrors(p.stats));
  setErrors(left);
  updateMeshInfo();
  updateDims();
  updateInfo();
  modelChanged();
  updateMeshBanner();
  toast(t('Repariert: {s}', { s: done.join(', ') || '–' }) + ' – ' +
        (left ? t('noch übrig: {s}', { s: meshSummary(parts, false).slice(2) }) : t('keine Fehler mehr.')), 7000);
}

/** "Flächen vereinfachen": fewer triangles in flat areas, same shape
 *  (see simplify.js). The old geometry is kept for one "undo". */
let simplified = [];                                  // [{ p, positions }]
const SIMPLIFY_TOL = [0.001, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2];   // mm, the slider steps
function forgetSimplify() { simplified = []; $('#btnUnsimplify').style.display = 'none'; }
async function simplifyModel() {
  const todo = visibleParts();
  if (!todo.length) return;
  if (todo.some(p => p.stats.tris > 1_500_000)) { toast(t('Modell zu groß zum Vereinfachen am Handy.')); return; }
  const tol = SIMPLIFY_TOL[settings.simplifyStep];
  const old = [], results = [];
  let before = 0, after = 0;
  await busy.show(t('Vereinfache Flächen …'), 0);
  try {
    for (const [n, p] of todo.entries()) {
      // always from the original, so the slider can be moved back and forth
      const source = simplified.find(s => s.p === p)?.positions || p.geom.attributes.position.array;
      const { positions, report } = await repairInWorker(source,
        (step, total) => busy.set(t('Vereinfache Flächen …'), (n + (step - 1) / total) / todo.length), tol);
      before += report.before;
      after += report.after;
      const changed = report.after < report.before;
      if (changed || simplified.some(s => s.p === p)) {
        old.push({ p, positions: new Float32Array(source) });
        results.push(changed ? positions : new Float32Array(source));
      }
    }
  } catch (e) {
    console.error(e);
    toast(t('Vereinfachen fehlgeschlagen: {e}', { e: e.message }));
    return;
  } finally {
    busy.hide();
  }
  if (!old.length) { toast(t('Keine ebenen Flächen zum Vereinfachen gefunden.')); return; }
  old.forEach(({ p }, i) => replaceGeometry(p, results[i]));
  simplified = [...simplified.filter(s => !old.some(o => o.p === s.p)), ...old];
  $('#btnUnsimplify').style.display = '';
  markDirty();
  currentFile.simplified = true;
  refreshMesh();
  toast(t('Dreiecke: {a} → {b}', { a: before.toLocaleString(LOCALE), b: after.toLocaleString(LOCALE) }), 6000);
}
function showSimplifyTol() {
  $('#simplifyVal').textContent = `${fmt(SIMPLIFY_TOL[settings.simplifyStep], 3)} mm`;
  $('#simplifyRange').value = settings.simplifyStep;
}
function undoSimplify() {
  for (const { p, positions } of simplified) replaceGeometry(p, positions);
  forgetSimplify();
  currentFile.simplified = false;
  refreshMesh();
}
function refreshMesh() {
  setErrors(errorsOn && parts.some(p => hasMeshErrors(p.stats)));
  updateMeshInfo();
  updateDims();
  updateInfo();
  modelChanged();
  updateMeshBanner();
}

/** Run repair.js in a Web Worker (repair-worker.js) so the screen stays
 *  alive. Falls back to the main thread if workers are not available. */
function repairInWorker(positions, onStep, simplify = 0) {
  const copy = new Float32Array(positions);           // the original stays with the part
  if (typeof Worker === 'undefined') return Promise.resolve(simplify ? simplifyFlat(copy, onStep, simplify) : repairMesh(copy, onStep));
  return new Promise((resolve, reject) => {
    const w = new Worker('repair-worker.js');
    w.onmessage = e => {
      const d = e.data;
      if (d.step) onStep(d.step, d.total);
      else if (d.done) { w.terminate(); resolve(d); }
      else if (d.error) { w.terminate(); reject(new Error(d.error)); }
    };
    w.onerror = e => { w.terminate(); reject(new Error(e.message || 'Worker')); };
    w.postMessage({ positions: copy, simplify }, [copy.buffer]);
  });
}

/** Put new triangles into a part (keeps colour, visibility, position). */
function replaceGeometry(p, positions) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.computeVertexNormals();
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(positions.length), 3));
  for (const m of [p.front, p.back, p.wire]) m.geometry = g;
  p.geom.boundsTree = null;
  p.geom.dispose();
  p.geom = g;
  p.thick = null;                                   // wall thickness must be measured again
  p.stats = computeStats(g);
  p.errors.traverse(o => o.geometry?.dispose());
  content.remove(p.errors);
  p.errors = makeErrorMarkers(p.stats);
  content.add(p.errors);
  if (p.edges) { p.edges.geometry.dispose(); p.edges.geometry = new THREE.EdgesGeometry(g, 25); }
  if (thinOn) { thinOn = false; $('#tglThin').classList.remove('on'); }
}

function updateMeshInfo() {
  const unchecked = parts.some(p => p.stats.openEdges == null);
  $('#meshInfo').textContent = !content ? '' : unchecked ? t('Sehr großes Modell – nicht geprüft.') : meshSummary();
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
      <span class="n">${escapeHtml(p.name)}<small>${t('{n} Dreiecke · {v} cm³', { n: p.stats.tris.toLocaleString(LOCALE), v: fmt(p.stats.vol / 1000, 2) })}</small></span>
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
  p.errors.visible = on && errorsOn;
  if (refresh) afterVisibilityChange();
}
function afterVisibilityChange() {
  modelChanged();
  updateOrientInfo();
  updateMeshInfo();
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
  // fit into the part of the screen that is not covered by an open sheet
  const { x: sx, y: sy } = viewShift();
  const visW = Math.max(0.3, 1 - 2 * sx / container.clientWidth);
  const visH = Math.max(0.3, 1 - 2 * sy / container.clientHeight);
  const vFov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(perspCam.fov) / 2) * visH);
  const hFov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(perspCam.fov) / 2) * perspCam.aspect * visW);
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
    w.onmessage = e => { w.terminate(); e.data?.success ? resolve(e.data) : reject(new Error(t('{f} konnte nicht gelesen werden', { f: format.toUpperCase() }))); };
    w.onerror = e => { w.terminate(); reject(new Error(e.message || t('CAD-Import fehlgeschlagen'))); };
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
    mesh.name = m.name || t('Körper {n}', { n: i + 1 });
    group.add(mesh);
  });
  return group;
}

async function loadFile(blob, name, { remember = true } = {}) {
  if (!(await confirmDiscard())) return;               // unsaved changes? ask first
  await busy.show(t('Lade Modell …'));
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
      busy.set(t('{f} wird umgerechnet …', { f: fmtName.toUpperCase() }));
      list = collectParts(cadToGroup(await readCad(buf, fmtName)));
    }
    if (!list.length) throw new Error(t('Keine Geometrie in der Datei gefunden.'));

    thinOn = false; $('#tglThin').classList.remove('on');
    buildModel(list);
    // orientation saved for this file the last time it was open?
    const saved = await findRecent(name, blob.size);
    if (saved?.quat) content.quaternion.fromArray(saved.quat);
    currentFile = { name, size: blob.size, format: fmtName };
    if (__PRINT__ && fmtName === '3mf') {
      currentFile.blob = blob;
      try { currentFile.multi = readMulti(buf); } catch (e) { console.warn('colours of the 3MF not read', e); }
    }
    $('#fileName').innerHTML = `${escapeHtml(name)}<small>${fmtName.toUpperCase()} · ${fmtBytes(blob.size)}${parts.length > 1 ? t(' · {n} Teile', { n: parts.length }) : ''}</small>`;
    document.title = `${name} – ${APP_NAME}`;
    $('#empty').style.display = 'none';
    $$('#bar button').forEach(b => (b.disabled = false));
    placeModel();
    setView('iso');
    closeSheets();
    printApi?.newModel();                 // the slicer settings go back to the profile values
    const bad = parts.some(p => hasMeshErrors(p.stats));
    setErrors(bad);
    updateMeshInfo();
    undoStack.length = 0; $('#btnUndo').disabled = true;
    dirty = false;
    forgetSimplify();
    bannerHidden = false; repairTried = false;
    updateMeshBanner();
    updateActive();
    if (bad) { /* the banner says it */ }
    else if (saved?.quat && !content.quaternion.equals(new THREE.Quaternion())) toast(t('Gespeicherte Ausrichtung übernommen'));
    else if (fmtName === 'obj') toast(t('OBJ: Achsen ggf. mit „Ausrichten“ drehen'));
    if (remember) {
      render(); // draw synchronously so we can grab a thumbnail from the canvas
      const thumb = makeThumbnail();
      saveRecent(blob, name, thumb, content.quaternion.toArray()).then(refreshRecent);
    }
  } catch (err) {
    console.error(err);
    toast(t('Fehler: {e}', { e: err.message || err }));
  } finally {
    busy.hide();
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
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath: 'id', autoIncrement: true });
    req.onsuccess = () => takeOverRecent(req.result).then(() => resolve(req.result));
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

async function findRecent(name, size) {
  try { return (await allRecent()).find(f => f.name === name && f.size === size) || null; }
  catch { return null; }
}

/** Remember the current orientation for the open file (quaternion x,y,z,w). */
async function saveOrientation() {
  if (!currentFile) return;
  try {
    const f = await findRecent(currentFile.name, currentFile.size);
    if (!f) return;
    f.quat = content.quaternion.toArray();
    await tx('readwrite', s => s.put(f));
  } catch (e) { console.warn('orientation not saved', e); }
}

async function saveRecent(blob, name, thumb, quat = null) {
  try {
    const list = await allRecent();
    // same file opened again -> replace the old entry
    const old = list.filter(f => f.name === name && f.size === blob.size).map(f => f.id);
    // keep the list short: drop the oldest entries
    const sorted = list.filter(f => !old.includes(f.id)).sort((a, b) => b.date - a.date);
    const drop = sorted.slice(MAX_RECENT - 1).map(f => f.id);
    await tx('readwrite', s => {
      [...old, ...drop].forEach(id => s.delete(id));
      s.add({ name, size: blob.size, date: Date.now(), thumb, blob, quat });
    });
  } catch (e) { console.warn('recent files not saved', e); }
}

async function refreshRecent() {
  const ul = $('#recentList');
  let list = [];
  try { list = (await allRecent()).sort((a, b) => b.date - a.date); } catch { /* ignore */ }
  ul.innerHTML = list.length ? '' : `<li class="hint">${t('Noch keine Dateien.')}</li>`;
  for (const f of list) {
    const li = document.createElement('li');
    li.innerHTML = `
      ${f.thumb ? `<img src="${f.thumb}" width="48" height="48" style="border-radius:8px">` : ''}
      <div class="n">${escapeHtml(f.name)}<small>${fmtBytes(f.size)} · ${new Date(f.date).toLocaleDateString(LOCALE)}</small></div>
      <button title="${t('Entfernen')}">✕</button>`;
    li.querySelector('.n').onclick = () => loadFile(f.blob, f.name);
    if (li.querySelector('img')) li.querySelector('img').onclick = () => loadFile(f.blob, f.name);
    li.querySelector('button').onclick = async () => { await tx('readwrite', s => s.delete(f.id)); refreshRecent(); };
    ul.appendChild(li);
  }
  // start screen: the last 6 files as tiles
  const tiles = $('#emptyRecent');
  tiles.innerHTML = '';
  for (const f of list.slice(0, 6)) {
    const b = document.createElement('button');
    b.innerHTML = `${f.thumb ? `<img src="${f.thumb}" alt="">` : '<img alt="">'}<span>${escapeHtml(f.name)}</span>`;
    b.onclick = () => loadFile(f.blob, f.name);
    tiles.appendChild(b);
  }
}

// =====================================================================
//  Export: visible parts in their current orientation as binary STL
//  (80-byte header, triangle count, then per triangle normal + 3 vertices
//  as 12 little-endian floats + 2 spare bytes). Used by "Als STL speichern"
//  and by the Print Bridge build for slicing.
// =====================================================================
function exportVisibleSTL() {
  const vis = visibleParts();
  const tris = vis.reduce((s, p) => s + p.geom.attributes.position.count / 3, 0);
  const buf = new ArrayBuffer(84 + tris * 50), dv = new DataView(buf);
  new TextEncoder().encodeInto(`${APP_NAME} export`, new Uint8Array(buf, 0, 80));
  dv.setUint32(80, tris, true);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const n = new THREE.Vector3(), t = new THREE.Vector3();
  let off = 84;
  content.updateMatrixWorld(true);
  for (const p of vis) {
    const pos = p.geom.attributes.position, m = p.front.matrixWorld;
    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i).applyMatrix4(m);
      b.fromBufferAttribute(pos, i + 1).applyMatrix4(m);
      c.fromBufferAttribute(pos, i + 2).applyMatrix4(m);
      n.subVectors(c, b).cross(t.subVectors(a, b)).normalize();
      for (const v of [n, a, b, c]) {
        dv.setFloat32(off, v.x, true); dv.setFloat32(off + 4, v.y, true); dv.setFloat32(off + 8, v.z, true);
        off += 12;
      }
      off += 2;
    }
  }
  return new Blob([buf], { type: 'model/stl' });
}

// =====================================================================
//  Rotation / lay flat
// =====================================================================
function rotateModel(q) {
  if (!content) return;
  pushUndo();
  markDirty();
  content.quaternion.premultiply(q);
  placeModel();
  setView('iso');
  saveOrientation();        // next time this file opens in the same position
}

/** Rotate so that the tapped face points straight down onto the bed. */
function layFlat(hit) {
  const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  setTapMode(null);
  rotateModel(new THREE.Quaternion().setFromUnitVectors(n, new THREE.Vector3(0, 0, -1)));
  toast(t('Fläche liegt auf dem Bett') + ' · ' + $('#orientOver').textContent);
}

// =====================================================================
//  Section cut along Z
// =====================================================================
// The cut removes everything on the side TOWARDS the viewer of the chosen
// direction, so you look straight at the cut face:
//   Z    – from above  (keeps everything below the height)
//   X    – from the right
//   Y    – from the front
//   view – across the current viewing direction (frozen when chosen)
// Internally: keep all points p with  dir·p <= value.
let cut = null;   // null = no cut, else { axis, dir: Vector3, min, max, value }
const CUT_DIRS = { z: [0, 0, 1], x: [1, 0, 0], y: [0, -1, 0] };
const CUT_LABEL = { z: 'Höhe', x: 'X ab links', y: 'Y ab hinten', view: 'Tiefe ab hinten' };

/** Choose the cut direction; the cut starts in the middle of the model. */
function setCutAxis(axis, start = 0.5) {
  if (!content) return;
  const dir = axis === 'view'
    ? camera.position.clone().sub(controls.target).normalize()   // points towards the viewer
    : new THREE.Vector3(...CUT_DIRS[axis]);
  // extent of the model along that direction (all 8 box corners)
  const b = modelBox();
  let min = Infinity, max = -Infinity;
  for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
    const d = dir.x * x + dir.y * y + dir.z * z;
    min = Math.min(min, d); max = Math.max(max, d);
  }
  cut = { axis, dir, min, max, value: min + (max - min) * start };
  applyCut();
}

function setCutValue(v) {
  if (!cut) return;
  cut.value = Math.min(cut.max, Math.max(cut.min, v));
  applyCut();
}

/** Compatibility: setCut(null) switches the cut off (used after moving the model). */
function setCut(v) {
  if (v == null) { cut = null; applyCut(); } else { if (!cut) setCutAxis('z', 1); setCutValue(v); }
}

function applyCut() {
  if (cut) {
    cutPlane.normal.copy(cut.dir).negate();   // plane keeps  -dir·p + value >= 0
    cutPlane.constant = cut.value;
  } else {
    cutPlane.normal.set(0, 0, -1);
    cutPlane.constant = 1e6;                  // far away = nothing cut
  }
  const span = cut ? cut.max - cut.min : 0;
  $('#cutLbl').textContent = t(cut ? CUT_LABEL[cut.axis] : 'Position');
  $('#cutVal').textContent = cut ? `${fmt(cut.value - cut.min, 2)} mm` : t('aus');
  $('#cutRange').value = cut && span > 0 ? Math.round((cut.value - cut.min) / span * 1000) : 1000;
  $$('[data-cutaxis]').forEach(b => b.classList.toggle('on', !!cut && b.dataset.cutaxis === cut.axis));
  updateActive();
  requestRender();
}

/** Is this point still visible (not cut away)? */
const notCut = p => !cut || cut.dir.dot(p) <= cut.value + 1e-6;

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
  updateActive();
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
    .find(h => notCut(h.point));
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
    `<span class="fit ${fits || fitsRot ? 'ok' : 'bad'}">${t(fits ? '✓ passt für {p}' : fitsRot ? '✓ passt um 90° gedreht für {p}' : '✗ zu groß für {p}', { p: printer.name })}</span>` +
    (parts.some(p => p.visible && hasMeshErrors(p.stats)) ? `<br><span class="fit bad">${t('⚠ Mesh-Fehler – siehe „Prüfen“')}</span>` : '');
  el.style.display = 'block';
  if (typeof placeActiveBar === 'function') placeActiveBar();
  volumeBox.material.color.set(fits || fitsRot ? sceneColors.box : 0xff5a5a);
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
    [t('Breite (X)'), `${fmt(s.x, 2)} mm`],
    [t('Tiefe (Y)'), `${fmt(s.y, 2)} mm`],
    [t('Höhe (Z)'), `${fmt(s.z, 2)} mm`],
    [t('Volumen'), `${fmt(vol / 1000, 2)} cm³`],
    [t('Oberfläche'), `${fmt(area / 100, 1)} cm²`],
    [t('Dreiecke'), tris.toLocaleString(LOCALE)],
    [t('Mesh'), unchecked ? t('nicht geprüft (sehr groß)') : meshSummary(vis)],
  ];
  if (parts.length > 1) rows.unshift([t('Teile'), t('{v} von {n} sichtbar', { v: vis.length, n: parts.length })]);
  $('#infoTable').innerHTML = rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');

  const mat = MATERIALS.find(m => m.id === settings.material) || MATERIALS[0];
  const r = parseFloat(settings.dia) / 2;
  const grams = vol / 1000 * mat.rho;
  const meters = vol / (Math.PI * r * r) / 1000;
  $('#matTable').innerHTML =
    `<tr><td>${t('Gewicht {m} (ρ {r})', { m: mat.name, r: fmt(mat.rho, 2) })}</td><td>${fmt(grams, 1)} g</td></tr>` +
    `<tr><td>${t('Filamentlänge')}</td><td>${fmt(meters, 2)} m</td></tr>`;
}

// =====================================================================
//  UI wiring
// =====================================================================
if (__PRINT__) {
  // Restart after the very first start (service worker): remember the model for this tab only
  const REOPEN = storeKey('reopen');
  let reopen = null;
  try { reopen = JSON.parse(sessionStorage.getItem(REOPEN)); sessionStorage.removeItem(REOPEN); } catch { /* ignore */ }
  printApi = initPrint({
    restart: () => {
      try { sessionStorage.setItem(REOPEN, JSON.stringify({ name: currentFile?.name, size: currentFile?.size })); } catch { /* ignore */ }
      location.reload();
    },
    restarted: () => !!reopen,
    $, $$, toast, fmt, escapeHtml, closeSheets, openSheet, updateActive, t, busy, ask,
    content: () => content,
    visibleParts,
    partCount: () => parts.length,
    updateView: updateViewOffset,
    bedCopy: () => bedGroup.clone(),
    clearColor: () => sceneColors.clear,
    setPartColors: list => { if (String(list) !== String(headColors)) { headColors = list; assignPartColors(); } },
    exportSTL: exportVisibleSTL,
    currentFile: () => currentFile,
    overAngle: () => settings.overAngle,
    // the printer chosen for slicing also defines the bed shown here
    setPrinterBed: ({ name, x, y, z }) => {
      printer = { id: 'slicer', name, x, y, z };
      buildBed();
      if (content) { placeModel(); setView('iso'); } else setView('iso');
    },
  });
  if (reopen?.name) (async () => {
    const f = await findRecent(reopen.name, reopen.size);
    if (f) { await loadFile(f.blob, f.name); $('#bPrint').click(); }
  })();
}
// Bottom bar: one sheet per working step. Info and settings are opened
// from the top (dimensions badge, ⚙ button).
const sheets = { bOpen: '#sheetFile', bView: '#sheetView', bOrient: '#sheetOrient', bCheck: '#sheetCheck' };
if (__PRINT__) sheets.bPrint = '#sheetPrint';

function closeSheets() {
  $$('.sheet').forEach(s => s.classList.remove('open'));
  Object.keys(sheets).forEach(id => $('#' + id).classList.remove('on'));
  updateViewOffset();
}
/** Open a sheet (or close it if it is already open). */
function openSheet(sel, btn) {
  const wasOpen = $(sel).classList.contains('open');
  closeSheets();
  if (tapMode) setTapMode(null);
  if (wasOpen) return;
  $(sel).classList.add('open');
  if (btn) $('#' + btn).classList.add('on');
  if (sel === '#sheetFile') refreshRecent();
  if (sel === '#sheetInfo') updateInfo();
  if (sel === '#sheetPrint') printApi.open();
  updateViewOffset();
}
for (const [btn, sel] of Object.entries(sheets)) $('#' + btn).onclick = () => openSheet(sel, btn);
$('#dims').onclick = () => openSheet('#sheetInfo');
$('#btnSettings').onclick = () => openSheet('#sheetSettings');

// Tabs in "Prüfen": Mesh · Überhang · Wände · Schnitt
function showTab(tab) {
  $$('#checkTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  $$('#sheetCheck .pane').forEach(p => p.classList.toggle('on', p.dataset.pane === tab));
  updateViewOffset();      // the sheet height changes with the tab
}
$$('#checkTabs button').forEach(b => (b.onclick = () => showTab(b.dataset.tab)));
showTab('mesh');

// ---------------------------------------------------------------------
//  Keep the model visible: while a sheet is open, the camera image is
//  shifted so the model sits in the free area above the sheet (portrait)
//  or left of it (landscape, sheets on the right).
// ---------------------------------------------------------------------
const landscape = () => matchMedia('(orientation: landscape) and (max-height: 600px)').matches;
function viewShift() {
  const open = $('.sheet.open');
  if (!open) return { x: 0, y: 0 };
  return landscape() ? { x: open.offsetWidth / 2, y: 0 }
                     : { x: 0, y: (open.offsetHeight + $('#bar').offsetHeight) / 2 };
}
function updateViewOffset() {
  const w = container.clientWidth, h = container.clientHeight, { x, y } = viewShift();
  for (const cam of [perspCam, orthoCam]) {
    if (x || y) cam.setViewOffset(w, h, x, y, w, h); else cam.clearViewOffset();
  }
  requestRender();
}

// ---------------------------------------------------------------------
//  Active-mode chips (top right): everything that is switched on, one tap = off
// ---------------------------------------------------------------------
/** The chips sit in their own row right below the dimensions badge. */
function placeActiveBar() {
  const d = $('#dims');
  const below = d.style.display === 'none' ? 62 : d.getBoundingClientRect().bottom + 6;
  $('#activeBar').style.top = `${below}px`;
}
function updateActive() {
  const items = [];
  if (content) {
    if (cut) items.push([t('Schnitt {a}', { a: cut.axis === 'view' ? t('Ansicht') : cut.axis.toUpperCase() }), () => setCut(null)]);
    if (settings.overOn) items.push([t('Überhang {n}°', { n: settings.overAngle }), () => setOver(false)]);
    if (thinOn) items.push([t('Wände < {d} mm', { d: fmt(settings.thinLimit, 2) }), () => setThin(false)]);
    if (errorsOn) items.push([t('Mesh-Fehler markiert'), () => setErrors(false)]);
    if (tapMode === 'measure') items.push([t('Messen'), () => setTapMode(null)]);
    if (tapMode === 'flat') items.push([t('Fläche aufs Bett'), () => setTapMode(null)]);
  }
  const bar = $('#activeBar');
  placeActiveBar();
  bar.innerHTML = '';
  for (const [label, off] of items) {
    const b = document.createElement('button');
    b.innerHTML = `${escapeHtml(label)}<b>✕</b>`;
    b.onclick = off;
    bar.appendChild(b);
  }
  if (__PRINT__) printApi?.decorateActive(bar);
}

// ---------------------------------------------------------------------
//  Persistent mesh warning with a repair button
// ---------------------------------------------------------------------
let bannerHidden = false, repairTried = false;
function updateMeshBanner() {
  const bad = content && parts.some(p => hasMeshErrors(p.stats));
  $('#meshBanner').classList.toggle('show', !!bad && !bannerHidden);
  if (!bad) return;
  const s = meshSummary(parts, false).slice(2);
  $('#meshBannerText').textContent = repairTried ? t('Nicht automatisch reparierbar: {s}', { s }) : t('Mesh-Fehler: {s}', { s });
  $('#bannerRepair').style.display = repairTried ? 'none' : '';
}
$('#bannerRepair').onclick = () => repairModel();
$('#bannerClose').onclick = () => { bannerHidden = true; updateMeshBanner(); };

// ---------------------------------------------------------------------
//  Undo for orientation changes
// ---------------------------------------------------------------------
const undoStack = [];
function pushUndo() {
  setGhost();
  undoStack.push(content.quaternion.clone());
  if (undoStack.length > 30) undoStack.shift();
  $('#btnUndo').disabled = false;
}

// The state before the last rotation / alignment, as a grey see-through copy behind the model, so
// the change is easy to see on a small screen. It stays until the next change (Lastenheft 1.2).
const ghostMat = new THREE.MeshBasicMaterial({ color: 0x9aa3ad, transparent: true, opacity: 0.3, depthWrite: false });
let ghost = null;
function clearGhost() {
  if (ghost) scene.remove(ghost);
  ghost = null;
}
function setGhost() {
  clearGhost();
  if (!content) return;
  content.updateMatrixWorld(true);
  ghost = new THREE.Group();
  for (const p of visibleParts()) {
    const m = new THREE.Mesh(p.geom, ghostMat);    // same geometry, no copy
    m.matrixAutoUpdate = false;
    m.matrix.copy(p.front.matrixWorld);
    m.matrixWorldNeedsUpdate = true;
    m.raycast = () => {};
    m.renderOrder = 2;
    ghost.add(m);
  }
  scene.add(ghost);
}
$('#btnUndo').onclick = () => {
  const q = undoStack.pop();
  $('#btnUndo').disabled = !undoStack.length;
  if (!q || !content) return;
  setGhost();
  content.quaternion.copy(q);
  placeModel(); setView('iso'); saveOrientation();
};

// ---------------------------------------------------------------------
//  "Beste Lage": try the big flat faces (and the 6 axis directions) as
//  bottom face and take the one with the least overhang area (same limit
//  as the overhang check). Ties: more contact with the bed wins.
// ---------------------------------------------------------------------
/** Overhang area (mm²) of the visible parts for orientation q, with the
 *  limit angle from the settings. Faces lying on the bed don't count.
 *  step > 1 samples every n-th triangle (very large meshes).
 *  value = what "Beste Lage" minimises (overhang, ties: more bed contact). */
function overhangScore(q, step = 1, vis = visibleParts()) {
  const sinL = Math.sin(THREE.MathUtils.degToRad(settings.overAngle));
  const e = new THREE.Matrix4().makeRotationFromQuaternion(q).elements;
  const zr = (x, y, z) => e[2] * x + e[6] * y + e[10] * z;   // rotated z only
  let minZ = Infinity;
  for (const p of vis) {
    const pos = p.geom.attributes.position.array;
    for (let i = 0; i < pos.length; i += 3) minZ = Math.min(minZ, zr(pos[i], pos[i + 1], pos[i + 2]));
  }
  let over = 0, bed = 0;
  for (const p of vis) {
    const pos = p.geom.attributes.position.array, nor = p.geom.attributes.normal.array;
    for (let i = 0; i < pos.length; i += 9 * step) {
      const nz = zr(nor[i], nor[i + 1], nor[i + 2]);
      if (nz >= -sinL) continue;                       // not an overhang
      const onBed = zr(pos[i], pos[i + 1], pos[i + 2]) - minZ < 0.05 &&
                    zr(pos[i + 3], pos[i + 4], pos[i + 5]) - minZ < 0.05 &&
                    zr(pos[i + 6], pos[i + 7], pos[i + 8]) - minZ < 0.05;
      if (onBed) bed += triArea(pos, i); else over += triArea(pos, i);
    }
  }
  return { over: over * step, value: over - 0.05 * bed };
}

/** Overhang of the current orientation, shown under "Ausrichten". */
function currentOverhang() {
  if (!content) return null;
  const tris = visibleParts().reduce((s, p) => s + p.stats.tris, 0);
  return overhangScore(content.quaternion, Math.max(1, Math.ceil(tris / 1_000_000))).over;
}
function updateOrientInfo() {
  const a = currentOverhang();
  $('#orientOver').textContent = a == null ? '' :
    t('Überhangfläche: {a} cm² (ab {w}°)', { a: fmt(a / 100, 2), w: settings.overAngle });
}

async function bestOrientation() {
  if (!content) return;
  await busy.show(t('Suche beste Lage …'));
  try {
    const vis = visibleParts();
    const total = vis.reduce((s, p) => s + p.stats.tris, 0);
    const step = Math.max(1, Math.ceil(total / 400_000));    // sample very large meshes
    // 1) candidate directions: normals of large flat areas (normals rounded to ~3°)
    const buckets = new Map();
    for (const p of vis) {
      const pos = p.geom.attributes.position.array, nor = p.geom.attributes.normal.array;
      for (let i = 0; i < pos.length; i += 9 * step) {
        const a = triArea(pos, i);
        const key = [nor[i], nor[i + 1], nor[i + 2]].map(v => Math.round(v * 20)).join(',');
        const b = buckets.get(key) || { x: 0, y: 0, z: 0, a: 0 };
        b.x += nor[i] * a; b.y += nor[i + 1] * a; b.z += nor[i + 2] * a; b.a += a;
        buckets.set(key, b);
      }
    }
    const dirs = [...buckets.values()].sort((u, v) => v.a - u.a).slice(0, 15)
      .map(b => new THREE.Vector3(b.x, b.y, b.z).normalize());
    for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) dirs.push(new THREE.Vector3(...d));
    const down = new THREE.Vector3(0, 0, -1);
    const candidates = [content.quaternion.clone(), ...dirs.map(d => new THREE.Quaternion().setFromUnitVectors(d, down))];

    // 2) score every candidate
    const results = candidates.map(q => ({ q, ...overhangScore(q, step, vis) }));
    const current = results[0];
    const best = results.reduce((a, b) => (b.value < a.value - 1e-6 ? b : a));
    if (best === current) {
      toast(t('Die aktuelle Lage ist schon die beste (Überhang {a} cm²).', { a: fmt(current.over / 100, 2) }));
      return;
    }
    pushUndo(); markDirty();
    content.quaternion.copy(best.q);
    placeModel(); setView('iso'); saveOrientation();
    toast(t('Beste Lage: Überhang {a} cm² (vorher {b} cm²)', { a: fmt(best.over / 100, 2), b: fmt(current.over / 100, 2) }), 5000);
  } finally {
    busy.hide();
  }
}
$('#btnBest').onclick = bestOrientation;

// ---------------------------------------------------------------------
//  Save / share the model as it is shown
// ---------------------------------------------------------------------
function exportName() {
  const base = (currentFile?.name || 'modell').replace(/\.[^.]+$/, '');
  return `${base}${currentFile?.repaired ? '_repariert' : currentFile?.simplified ? '_vereinfacht' : '_ausgerichtet'}.stl`;
}
// ---------------------------------------------------------------------
//  Unsaved changes: repaired or re-oriented models are "dirty" until saved
//  or shared. Before another file replaces them, the app asks.
// ---------------------------------------------------------------------
let dirty = false;
function markDirty() { if (content) dirty = true; }
async function confirmDiscard() {
  if (!dirty || !content) return true;
  const what = currentFile?.repaired ? t('repariert und/oder neu ausgerichtet')
    : currentFile?.simplified ? t('vereinfacht und/oder neu ausgerichtet') : t('neu ausgerichtet');
  const choice = await ask(t('Änderungen speichern?'),
    t('„{f}“ wurde {w}. Als STL speichern, bevor das neue Modell geladen wird?', { f: currentFile?.name || '', w: what }),
    [{ id: 'cancel', label: t('Abbrechen') }, { id: 'discard', label: t('Verwerfen') }, { id: 'save', label: t('Speichern'), main: true }]);
  if (choice === 'cancel') return false;
  if (choice === 'save') downloadSTL();
  dirty = false;
  return true;
}
// closing the app / tab with unsaved changes: browser asks (where supported)
window.addEventListener('beforeunload', e => { if (dirty && content) { e.preventDefault(); e.returnValue = ''; } });

function downloadSTL() {
  dirty = false;
  const a = Object.assign(document.createElement('a'),
    { href: URL.createObjectURL(exportVisibleSTL()), download: exportName() });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
$('#btnShare').onclick = async () => {
  if (!content) return;
  const file = new File([exportVisibleSTL()], exportName(), { type: 'model/stl' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: file.name }); dirty = false; }
    catch (e) { if (e.name !== 'AbortError') toast(t('Teilen fehlgeschlagen: {e}', { e: e.message })); }
  } else {
    // Chrome on Android only shares images, PDFs, text … – not STL files
    downloadSTL();
    toast(t('Der Browser kann STL-Dateien nicht direkt teilen – liegt jetzt in „Downloads“, von dort teilen.'), 6000);
  }
};

$('#bMeasure').onclick = () => {
  if (tapMode === 'measure') { setTapMode(null); return; }
  closeSheets(); setTapMode('measure');
  toast(t('Zwei Punkte antippen (rastet an Ecken ein)'));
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
function setModelColor(c) {
  settings.color = c; saveSettings();
  $('#colorPick').value = c;
  $('#colorOrange').classList.toggle('on', c.toLowerCase() === DEFAULT_COLOR);
  assignPartColors();
  renderPartsList();
}
$('#colorPick').oninput = e => setModelColor(e.target.value);
$('#colorOrange').onclick = () => setModelColor(DEFAULT_COLOR);    // the default colour, in one tap
$('#partsAll').onclick = () => { parts.forEach(p => setPartVisible(p, true, false)); afterVisibilityChange(); };
const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
// Rotation step: 22.5°, 45°, 90° or a free angle (remembered); X/Y/Z −/+ rotate by it
const ROT_STEPS = [22.5, 45, 90];
function markRotStep() {
  const free = !ROT_STEPS.includes(settings.rotStep);
  $$('[data-rstep]').forEach(b => b.classList.toggle('on', +b.dataset.rstep === settings.rotStep));
  $('#rotFree').classList.toggle('on', free);
  if (free) $('#rotFree').value = fmt(settings.rotStep, 1);
}
$$('[data-rstep]').forEach(b => (b.onclick = () => {
  settings.rotStep = +b.dataset.rstep; saveSettings();
  $('#rotFree').value = ''; markRotStep();
}));
$('#rotFree').onchange = () => {
  const v = parseFloat($('#rotFree').value.replace(',', '.'));
  if (v > 0 && v <= 360) { settings.rotStep = v; saveSettings(); }
  if (!(v > 0 && v <= 360) || ROT_STEPS.includes(v)) $('#rotFree').value = '';   // a step value marks its chip
  markRotStep();
};
markRotStep();
$$('[data-rot]').forEach(b => (b.onclick = () => rotateModel(new THREE.Quaternion()
  .setFromAxisAngle(AXES[b.dataset.rot], +b.dataset.dir * THREE.MathUtils.degToRad(settings.rotStep)))));
$('#btnLayFlat').onclick = () => {
  if (tapMode === 'flat') { setTapMode(null); return; }   // second tap cancels
  closeSheets(); setTapMode('flat');
  toast(t('Fläche antippen, die unten liegen soll'));
};
$('#btnResetRot').onclick = () => {
  if (!content) return;
  pushUndo(); markDirty();
  content.quaternion.identity(); placeModel(); setView('iso'); saveOrientation();
};
$('#btnSaveStl').onclick = () => {
  if (!content) return;
  downloadSTL();
  toast(t('STL in „Downloads“ gespeichert'));
};
$('#tglErrors').onclick = () => setErrors(!errorsOn);
$('#btnRepair').onclick = repairModel;
$('#btnSimplify').onclick = simplifyModel;
$('#btnUnsimplify').onclick = undoSimplify;
$('#simplifyRange').oninput = e => { settings.simplifyStep = +e.target.value; showSimplifyTol(); };
$('#simplifyRange').onchange = () => { saveSettings(); if (simplified.length) simplifyModel(); };
showSimplifyTol();

// Check sheet: overhangs
// The overhang limit is shared by "Prüfen → Überhang" and "Ausrichten"
const showOverAngle = () => {
  for (const id of ['#overVal', '#orientVal']) $(id).textContent = `${settings.overAngle}°`;
  for (const id of ['#overRange', '#orientRange']) $(id).value = settings.overAngle;
  $$('[data-over]').forEach(b => b.classList.toggle('on', +b.dataset.over === settings.overAngle));
};
function setOverAngle(v) {
  settings.overAngle = v; saveSettings();
  showOverAngle();
  if (settings.overOn) updateColors();
  updateOrientInfo();
  updateActive();
}
$('#tglOver').onclick = () => setOver(!settings.overOn);
// in "Prüfen" changing the angle also switches the colouring on
$('#overRange').oninput = e => { setOverAngle(+e.target.value); setOver(true); };
$$('#sheetCheck [data-over]').forEach(b => (b.onclick = () => { setOverAngle(+b.dataset.over); setOver(true); }));
// in "Ausrichten" it only changes what is counted
$('#orientRange').oninput = e => setOverAngle(+e.target.value);
$$('#sheetOrient [data-over]').forEach(b => (b.onclick = () => setOverAngle(+b.dataset.over)));

// Check sheet: thin walls
const showThin = () => { $('#thinVal').textContent = `${fmt(settings.thinLimit, 2)} mm`; $('#thinRange').value = settings.thinLimit; };
$('#tglThin').onclick = () => setThin(!thinOn);
$('#thinRange').oninput = e => { settings.thinLimit = +e.target.value; saveSettings(); showThin(); if (thinOn) updateColors(); };
$('#thinRange').onchange = () => { if (!thinOn) setThin(true); };   // released the slider
$$('[data-thin]').forEach(b => (b.onclick = () => { settings.thinLimit = +b.dataset.thin; saveSettings(); showThin(); setThin(true); }));

// Info sheet: printer / material / diameter
// Printer drop-down, grouped by manufacturer; your own printers are listed
// under their manufacturer too (marked ★), plus "Eigener Drucker …" at the end.
function fillPrinterSel() {
  const groups = new Map(PRINTER_GROUPS.map(g => [g.vendor, g.models.map(m => ({ ...m, label: m.name }))]));
  for (const c of settings.customPrinters || []) {
    if (!groups.has(c.vendor)) groups.set(c.vendor, []);
    groups.get(c.vendor).push({ ...c, label: `★ ${c.model}` });
  }
  let html = '';
  for (const [vendor, models] of groups) {
    html += `<optgroup label="${escapeHtml(vendor)}">` +
      models.map(m => `<option value="${m.id}">${escapeHtml(t(m.label))} (${m.x}×${m.y}×${m.z})</option>`).join('') +
      '</optgroup>';
  }
  html += `<optgroup label="—"><option value="__custom">${escapeHtml(t('Eigener Drucker …'))}</option></optgroup>`;
  $('#printerSel').innerHTML = html;
  $('#printerSel').value = printer.id;
  $('#btnDelPrinter').style.display = printer.custom ? '' : 'none';
}

function choosePrinter(p) {
  printer = p;
  settings.printer = p.id; saveSettings();
  buildBed();
  if (content) placeModel();
  setView('iso');
  fillPrinterSel();
}

fillPrinterSel();
$('#matSel').innerHTML = MATERIALS.map(m => `<option value="${m.id}">${m.name}</option>`).join('');
$('#matSel').value = settings.material;
$('#diaSel').value = settings.dia;
$('#printerSel').onchange = e => {
  if (e.target.value === '__custom') {          // show the form for an own printer
    $('#customPrinter').style.display = 'block';
    $('#cpVendor').focus();
    e.target.value = printer.id;
    updateViewOffset();
    return;
  }
  choosePrinter(allPrinters().find(p => p.id === e.target.value));
};

// Own printer: manufacturer, model, bed X/Y and height – saved in the settings
$('#cpSave').onclick = () => {
  const vendor = $('#cpVendor').value.trim(), model = $('#cpModel').value.trim();
  const x = +$('#cpX').value, y = +$('#cpY').value, z = +$('#cpZ').value;
  if (!vendor || !model || !(x > 0 && y > 0 && z > 0)) { toast(t('Bitte Hersteller, Modell und alle drei Maße angeben.')); return; }
  const p = { id: 'own-' + Date.now().toString(36), vendor, model, x, y, z };
  settings.customPrinters = [...(settings.customPrinters || []), p];
  $('#customPrinter').style.display = 'none';
  for (const id of ['#cpVendor', '#cpModel', '#cpX', '#cpY', '#cpZ']) $(id).value = '';
  choosePrinter({ ...p, custom: true, name: `${vendor} ${model}` });
  toast(t('Drucker gespeichert'));
};
$('#cpCancel').onclick = () => { $('#customPrinter').style.display = 'none'; updateViewOffset(); };
$('#btnDelPrinter').onclick = () => {
  if (!printer.custom) return;
  settings.customPrinters = (settings.customPrinters || []).filter(c => c.id !== printer.id);
  choosePrinter(allPrinters().find(p => p.id === 'coreone'));
  toast(t('Eigener Drucker gelöscht'));
};
$('#matSel').onchange = e => { settings.material = e.target.value; saveSettings(); updateInfo(); };
$('#diaSel').onchange = e => { settings.dia = e.target.value; saveSettings(); updateInfo(); };

// Cut sheet: slider and ±0.2 mm steps (one layer)
$('#cutRange').oninput = e => {
  if (!cut) return;
  setCutValue(cut.min + (cut.max - cut.min) * e.target.value / 1000);
};
// ±0.2 mm = one layer; Z snaps to the layer grid from the bed
const stepCut = d => {
  if (!cut) return;
  let v = cut.value + d;
  if (cut.axis === 'z') v = cut.min + Math.round((v - cut.min) / 0.2) * 0.2;
  setCutValue(v);
};
$('#cutDown').onclick = () => stepCut(-0.2);
$('#cutUp').onclick = () => stepCut(0.2);
$$('[data-cutaxis]').forEach(b => (b.onclick = () => setCutAxis(b.dataset.cutaxis)));
$('#cutReset').onclick = () => { setCut(null); closeSheets(); };

// Toggle states from saved settings
$('#tglBed').classList.toggle('on', settings.bed);
$('#tglEdges').classList.toggle('on', settings.edges);
$('#tglOrtho').classList.toggle('on', settings.ortho);
$('#tglWire').classList.toggle('on', settings.wire);
$('#tglOver').classList.toggle('on', settings.overOn);
$('#colorPick').value = settings.color;
$('#colorOrange').classList.toggle('on', settings.color.toLowerCase() === DEFAULT_COLOR);
showOverAngle();
showThin();

// ---------------------------------------------------------------------
//  Misc helpers
// ---------------------------------------------------------------------
let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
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
$$('.appname').forEach(e => (e.textContent = APP_NAME));
$$('[data-icon]').forEach(e => (e.innerHTML = ICONS[e.dataset.icon] || ''));

// colour scheme
function applyTheme() {
  const th = effectiveTheme();
  document.documentElement.dataset.theme = th;
  sceneColors = SCENE_COLORS[th];
  renderer.setClearColor(sceneColors.clear);
  $('meta[name="theme-color"]').setAttribute('content', th === 'light' ? '#efece5' : '#14171c');
  $$('[data-themesel]').forEach(b => b.classList.toggle('on', b.dataset.themesel === (settings.theme || 'system')));
  buildBed();
  if (content) updateDims();
  requestRender();
}
$$('[data-themesel]').forEach(b => (b.onclick = () => { settings.theme = b.dataset.themesel; saveSettings(); applyTheme(); }));
prefersLight.addEventListener('change', () => { if ((settings.theme || 'system') === 'system') applyTheme(); });
applyTheme();

// splash screen: app icon, name and version for a moment (tap = away)
$('#splashVer').textContent = `${t('Version')} ${__VERSION__}`;
const hideSplash = () => $('#splash').classList.add('hide');
setTimeout(hideSplash, 1400);
$('#splash').onclick = hideSplash;
startTranslating();                        // fixed texts in the page -> chosen language
$('#langSel').value = savedLang();
$('#btnUndo').disabled = true;
$('#langSel').onchange = e => setLang(e.target.value);
document.title = APP_NAME;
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
      const cache = await caches.open(SHARE_CACHE);
      const res = await cache.match('shared-file');
      if (res) {
        const name = decodeURIComponent(res.headers.get('X-File-Name') || 'geteilt.stl');
        await loadFile(await res.blob(), name);
        await cache.delete('shared-file');
      } else toast(t('Geteilte Datei nicht gefunden'));
    } catch (e) { toast(t('Teilen fehlgeschlagen: {e}', { e: e.message })); }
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
  navigator.serviceWorker.addEventListener('controllerchange', showAppVersion);
}

/** Which version is really running on this phone: ask the service worker
 *  for its cache name (e.g. "stlviewer-v5" -> "v5"), fall back to the
 *  cache storage. Shown at the bottom of the Info sheet. */
async function showAppVersion() {
  let v = null;
  const ctrl = navigator.serviceWorker?.controller;
  if (ctrl) {
    v = await new Promise(resolve => {
      const ch = new MessageChannel();
      ch.port1.onmessage = e => resolve(e.data);
      ctrl.postMessage('version', [ch.port2]);
      setTimeout(() => resolve(null), 1000);
    });
  }
  if (!v && 'caches' in window) {
    try {
      v = (await caches.keys()).filter(k => k.startsWith(CACHE_PREFIX + '-') && k !== SHARE_CACHE).sort().pop() || null;
    } catch { /* ignore */ }
  }
  $('#appVersion').textContent = `${APP_NAME} · ${t('Version')} ${v ? v.replace(CACHE_PREFIX + '-', '') : '–'}`;
}
showAppVersion();

// Test hook for the app test (opt-in: localStorage 'stlviewer.test' = '1'); nothing is exposed otherwise
try {
  if (localStorage.getItem('stlviewer.test') === '1') {
    window.__stlviewer = { THREE, scene, get ghost() { return ghost; } };
  }
} catch { /* storage unavailable */ }
