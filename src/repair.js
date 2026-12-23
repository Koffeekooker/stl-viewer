// =====================================================================
//  Mesh repair – fixes the typical STL problems the check finds.
//
//  Input: flat triangle list (x,y,z for every corner, 9 numbers per
//  triangle). Output: the repaired triangle list plus a report.
//
//  Steps (in this order, each one makes the next possible):
//   1. weld corners that lie on the same spot (0.1 µm tolerance)
//   2. delete duplicate triangles, and those without area if they are only junk
//   3. separate bodies that only touch along an edge (non-manifold):
//      the shared corners get one copy per body
//   4. orient all triangles consistently, walking from neighbour to
//      neighbour; a body whose faces all point inwards is turned around
//   5. close holes whose rim lies roughly in one plane (ear clipping);
//      big, strongly curved holes are left alone and reported
// =====================================================================

import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const KEYBASE = 2 ** 26;   // edge key = low * KEYBASE + high (safe below 2^53)
const edgeKey = (a, b) => (a < b ? a * KEYBASE + b : b * KEYBASE + a);

/** onStep(step, total) is called before each of the 5 steps (for a progress bar). */
export function repairMesh(positions, onStep = () => {}) {
  const report = { removed: 0, separated: 0, flipped: 0, holes: 0, holesLeft: 0 };

  // ---------- 1. weld ----------
  onStep(1, 5);
  const g0 = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const merged = mergeVertices(g0, 1e-4);
  const P = Array.from(merged.attributes.position.array);   // grows when we add corners
  const src = merged.index.array;
  merged.dispose();

  const cross = (a, b, c) => {          // |(b-a) x (c-a)|²
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    return x * x + y * y + z * z;
  };

  // ---------- 2. degenerate + duplicate triangles ----------
  onStep(2, 5);
  let T = [];                            // triangles as [a, b, c]
  const thin = new Set();                // those without area (three different corners in a line)
  const seen = new Set();
  for (let i = 0; i < src.length; i += 3) {
    const a = src[i], b = src[i + 1], c = src[i + 2];
    if (a === b || b === c || a === c) { report.removed++; continue; }
    const s = [a, b, c].sort((x, y) => x - y).join(',');
    if (seen.has(s)) { report.removed++; continue; }
    seen.add(s);
    const tri = [a, b, c];
    if (cross(a, b, c) < 4e-16) thin.add(tri);
    T.push(tri);
  }
  // Triangles without area usually close the surface between their neighbours: removing them would
  // tear holes. Remove them only if the mesh is better off without (same rule as computeStats).
  if (thin.size) {
    const problems = list => {
      const count = new Map();
      for (const t of list) for (let k = 0; k < 3; k++) {
        const key = edgeKey(t[k], t[(k + 1) % 3]);
        count.set(key, (count.get(key) || 0) + 1);
      }
      let n = 0;
      for (const c of count.values()) if (c !== 2) n++;
      return n;
    };
    const without = T.filter(t => !thin.has(t));
    if (problems(without) < problems(T)) { report.removed += thin.size; T = without; }
  }

  // edge -> list of triangle numbers
  const buildEdges = () => {
    const E = new Map();
    T.forEach((t, i) => {
      for (let k = 0; k < 3; k++) {
        const key = edgeKey(t[k], t[(k + 1) % 3]);
        const l = E.get(key);
        if (l) l.push(i); else E.set(key, [i]);
      }
    });
    return E;
  };

  // union-find over triangles, joined across edges with exactly 2 triangles
  const components = E => {
    const parent = T.map((_, i) => i);
    const find = x => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
    for (const l of E.values()) if (l.length === 2) parent[find(l[0])] = find(l[1]);
    return T.map((_, i) => find(i));
  };

  // ---------- 3. separate bodies touching along non-manifold edges ----------
  onStep(3, 5);
  let E = buildEdges();
  const nmVerts = new Set();
  let nmBefore = 0;
  for (const [key, l] of E) {
    if (l.length > 2) {
      nmBefore++;
      const a = Math.floor(key / KEYBASE);
      nmVerts.add(a); nmVerts.add(key - a * KEYBASE);
    }
  }
  if (nmVerts.size) {
    const comp = components(E);
    const firstCopy = P.length / 3;      // corners from here on are copies
    const copy = new Map();              // "component:vertex" -> new vertex
    const firstComp = new Map();         // the first body keeps the original corner
    T.forEach((t, i) => {
      for (let k = 0; k < 3; k++) {
        const v = t[k];
        if (!nmVerts.has(v)) continue;
        const c = comp[i];
        if (!firstComp.has(v)) firstComp.set(v, c);
        if (firstComp.get(v) === c) continue;
        const key = c + ':' + v;
        let nv = copy.get(key);
        if (nv === undefined) {
          nv = P.length / 3;
          P.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
          copy.set(key, nv);
        }
        t[k] = nv;
      }
    });
    // STL files have no shared corners – any program would weld the copies
    // back together. So move every copy 1 µm into its own body (towards the
    // centres of its triangles): invisible, but the bodies stay apart.
    const shift = new Map();             // copy -> [sum x, y, z, count]
    for (const t of T) {
      const cx = (P[t[0] * 3] + P[t[1] * 3] + P[t[2] * 3]) / 3;
      const cy = (P[t[0] * 3 + 1] + P[t[1] * 3 + 1] + P[t[2] * 3 + 1]) / 3;
      const cz = (P[t[0] * 3 + 2] + P[t[1] * 3 + 2] + P[t[2] * 3 + 2]) / 3;
      for (const v of t) {
        if (v < firstCopy) continue;
        const acc = shift.get(v) || [0, 0, 0, 0];
        acc[0] += cx; acc[1] += cy; acc[2] += cz; acc[3]++;
        shift.set(v, acc);
      }
    }
    for (const [v, [sx, sy, sz, n]] of shift) {
      const dx = sx / n - P[v * 3], dy = sy / n - P[v * 3 + 1], dz = sz / n - P[v * 3 + 2];
      const len = Math.hypot(dx, dy, dz) || 1;
      P[v * 3] += dx / len * 0.001; P[v * 3 + 1] += dy / len * 0.001; P[v * 3 + 2] += dz / len * 0.001;
    }
    E = buildEdges();
    let nmAfter = 0;
    for (const l of E.values()) if (l.length > 2) nmAfter++;
    report.separated = nmBefore - nmAfter;
  }

  // ---------- 4. consistent orientation ----------
  onStep(4, 5);
  const dirOf = (t, a, b) => {           // +1 if t runs a->b, -1 if b->a
    for (let k = 0; k < 3; k++) {
      if (t[k] === a && t[(k + 1) % 3] === b) return 1;
      if (t[k] === b && t[(k + 1) % 3] === a) return -1;
    }
    return 0;
  };
  const flip = new Int8Array(T.length).fill(-1);   // -1 = not visited, 0 keep, 1 flip
  for (let start = 0; start < T.length; start++) {
    if (flip[start] !== -1) continue;
    // breadth-first walk over one body
    const body = [start];
    flip[start] = 0;
    for (let qi = 0; qi < body.length; qi++) {
      const i = body[qi], t = T[i];
      for (let k = 0; k < 3; k++) {
        const a = t[k], b = t[(k + 1) % 3];
        const l = E.get(edgeKey(a, b));
        if (l.length !== 2) continue;
        const n = l[0] === i ? l[1] : l[0];
        if (flip[n] !== -1) continue;
        // neighbours must run along the shared edge in opposite directions
        const same = dirOf(t, a, b) === dirOf(T[n], a, b);
        flip[n] = flip[i] ^ (same ? 1 : 0);
        body.push(n);
      }
    }
    // keep the majority, flip the minority (fewest changes)
    let nFlip = 0;
    for (const i of body) nFlip += flip[i];
    if (nFlip * 2 > body.length) for (const i of body) flip[i] ^= 1;
    for (const i of body) if (flip[i]) { const t = T[i]; [t[1], t[2]] = [t[2], t[1]]; }
    // whole body pointing inwards? (negative signed volume) -> turn it around
    let vol = 0;
    for (const i of body) {
      const [a, b, c] = T[i];
      vol += P[a * 3] * (P[b * 3 + 1] * P[c * 3 + 2] - P[b * 3 + 2] * P[c * 3 + 1])
           - P[a * 3 + 1] * (P[b * 3] * P[c * 3 + 2] - P[b * 3 + 2] * P[c * 3])
           + P[a * 3 + 2] * (P[b * 3] * P[c * 3 + 1] - P[b * 3 + 1] * P[c * 3]);
    }
    if (vol < 0) {
      for (const i of body) { const t = T[i]; [t[1], t[2]] = [t[2], t[1]]; flip[i] ^= 1; }
    }
    for (const i of body) report.flipped += flip[i];
  }

  // ---------- 5. close holes ----------
  onStep(5, 5);
  // A boundary edge a->b (used by one triangle only) belongs to a hole whose
  // rim runs b->a. Following these reversed edges gives closed loops.
  const out = new Map();                 // vertex -> list of next rim vertices
  for (const t of T) {
    for (let k = 0; k < 3; k++) {
      const a = t[k], b = t[(k + 1) % 3];
      if (E.get(edgeKey(a, b)).length === 1) {
        const l = out.get(b);
        if (l) l.push(a); else out.set(b, [a]);
      }
    }
  }
  const loops = [];
  for (const [s] of out) {
    while (out.get(s)?.length) {
      const loop = [s];
      let cur = out.get(s).pop();
      while (cur !== s && loop.length < 5000) {
        loop.push(cur);
        const l = out.get(cur);
        if (!l || !l.length) break;
        cur = l.pop();
      }
      if (cur === s && loop.length >= 3) loops.push(loop);
      else report.holesLeft++;
    }
  }
  for (const loop of loops) {
    const tris = fillHole(loop, P);
    if (tris) { T.push(...tris); report.holes++; }
    else report.holesLeft++;
  }

  // ---------- result ----------
  const res = new Float32Array(T.length * 9);
  T.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      res[i * 9 + k * 3] = P[t[k] * 3]; res[i * 9 + k * 3 + 1] = P[t[k] * 3 + 1]; res[i * 9 + k * 3 + 2] = P[t[k] * 3 + 2];
    }
  });
  return { positions: res, report };
}

/** Triangulate one hole rim (vertex numbers in rim order). Returns
 *  triangles in the same winding as the rim (so they fit the surrounding
 *  faces) or null if the hole is too big/curved to close sensibly. */
function fillHole(loop, P) {
  const n = loop.length;
  if (n > 400) return null;
  const pt = i => new THREE.Vector3(P[loop[i] * 3], P[loop[i] * 3 + 1], P[loop[i] * 3 + 2]);
  const pts = loop.map((_, i) => pt(i));
  if (n === 3) return [[loop[0], loop[1], loop[2]]];

  // best-fit plane normal of the rim (Newell's method) and centre
  const nrm = new THREE.Vector3(), ctr = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    nrm.x += (a.y - b.y) * (a.z + b.z);
    nrm.y += (a.z - b.z) * (a.x + b.x);
    nrm.z += (a.x - b.x) * (a.y + b.y);
    ctr.add(a);
  }
  ctr.divideScalar(n);
  if (nrm.lengthSq() < 1e-20) return null;
  nrm.normalize();

  // planarity: rim must stay close to that plane (relative to hole size)
  let diam = 0, dev = 0;
  for (const p of pts) {
    diam = Math.max(diam, p.distanceTo(ctr) * 2);
    dev = Math.max(dev, Math.abs(p.clone().sub(ctr).dot(nrm)));
  }
  if (dev > 0.15 * diam) return null;

  // 2D coordinates in that plane; the rim is counter-clockwise there
  const u = new THREE.Vector3().crossVectors(Math.abs(nrm.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), nrm).normalize();
  const v = new THREE.Vector3().crossVectors(nrm, u);
  const q = pts.map(p => { const d = p.clone().sub(ctr); return [d.dot(u), d.dot(v)]; });

  // ear clipping
  const idx = loop.map((_, i) => i);
  const tris = [];
  const area2 = (a, b, c) => (q[b][0] - q[a][0]) * (q[c][1] - q[a][1]) - (q[b][1] - q[a][1]) * (q[c][0] - q[a][0]);
  const inside = (p, a, b, c) => area2(a, b, p) >= 0 && area2(b, c, p) >= 0 && area2(c, a, p) >= 0;
  let guard = 0;
  while (idx.length > 3 && guard++ < 4 * n * n) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const a = idx[(k + idx.length - 1) % idx.length], b = idx[k], c = idx[(k + 1) % idx.length];
      if (area2(a, b, c) <= 1e-12) continue;               // not convex here
      if (idx.some(p => p !== a && p !== b && p !== c && inside(p, a, b, c))) continue;
      tris.push([loop[a], loop[b], loop[c]]);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) {
    tris.push(idx.map(i => loop[i]));
    return tris;
  }
  // ear clipping got stuck (odd shape): fan from a new centre point instead
  const c = P.length / 3;
  P.push(ctr.x, ctr.y, ctr.z);
  return loop.map((a, i) => [a, loop[(i + 1) % n], c]);
}
