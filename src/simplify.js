// =====================================================================
//  Simplify flat areas: many triangles that lie in one plane become few.
//  The shape changes by no more than about the tolerance, superfluous corners go.
//
//  Input: flat triangle list (9 numbers per triangle). Output: the new list.
//  A corner is removed by moving it onto a neighbour (edge collapse) if it
//  lies inside one flat area, or on a straight edge between two flat areas.
//  Corners at holes, non-manifold spots and real shape corners stay.
// =====================================================================

const BASE = 2 ** 26;
const key = (a, b) => (a < b ? a * BASE + b : b * BASE + a);

/** tol (mm): how far a corner may be from a flat area and still count as flat */
export function simplifyFlat(positions, onStep = () => {}, tol = 0.001) {
  const flat = tol > 0.001 ? 0.985 : 0.999;            // largest angle inside one area (cos)
  onStep(1, 3);
  // ---------- weld identical corners ----------
  const ids = new Map(), P = [], T = [];
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    const k = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let id = ids.get(k);
    if (id === undefined) { id = P.length / 3; ids.set(k, id); P.push(x, y, z); }
    T.push(id);
  }
  const nv = P.length / 3, nt = T.length / 3;

  /** unit normal and twice the area of the triangle a, b, c */
  const normal = (a, b, c) => {
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l, l];
  };
  const longest = (a, b, c) => Math.max(...[[a, b], [b, c], [c, a]].map(([p, q]) =>
    Math.hypot(P[p * 3] - P[q * 3], P[p * 3 + 1] - P[q * 3 + 1], P[p * 3 + 2] - P[q * 3 + 2])));

  const around = Array.from({ length: nv }, () => []);   // corner -> triangles
  const edges = new Map();                               // edge -> triangles
  for (let t = 0; t < nt; t++) {
    for (let k = 0; k < 3; k++) {
      const a = T[t * 3 + k], b = T[t * 3 + (k + 1) % 3], e = key(a, b);
      around[a].push(t);
      if (!edges.has(e)) edges.set(e, []);
      edges.get(e).push(t);
    }
  }

  // ---------- flat areas: grow from the biggest triangles ----------
  const N = [], area = new Float64Array(nt), region = new Int32Array(nt).fill(-1), planes = [];
  for (let t = 0; t < nt; t++) {
    const n = normal(T[t * 3], T[t * 3 + 1], T[t * 3 + 2]);
    N.push(n);
    area[t] = n[3] || 0;
  }
  const order = [...Array(nt).keys()].sort((a, b) => area[b] - area[a]);
  for (const seed of order) {
    if (region[seed] >= 0 || !(area[seed] > 1e-8)) continue;
    const [x, y, z] = N[seed], o = T[seed * 3] * 3, d = x * P[o] + y * P[o + 1] + z * P[o + 2];
    const r = planes.push([x, y, z]) - 1;
    region[seed] = r;
    const todo = [seed];
    while (todo.length) {
      const t = todo.pop();
      for (let k = 0; k < 3; k++) {
        for (const u of edges.get(key(T[t * 3 + k], T[t * 3 + (k + 1) % 3]))) {
          if (region[u] >= 0 || !(area[u] > 1e-8)) continue;
          if (N[u][0] * x + N[u][1] * y + N[u][2] * z < flat) continue;
          if ([0, 1, 2].some(i => {
            const p = T[u * 3 + i] * 3;
            return Math.abs(x * P[p] + y * P[p + 1] + z * P[p + 2] - d) > tol;
          })) continue;
          region[u] = r;
          todo.push(u);
        }
      }
    }
  }

  // ---------- remove superfluous corners ----------
  onStep(2, 3);
  const dead = new Uint8Array(nt);
  const gone = new Map();                  // straight edge -> corners already removed from it
  const has = (t, v) => T[t * 3] === v || T[t * 3 + 1] === v || T[t * 3 + 2] === v;

  /** distance of corner p from the segment a-b; Infinity if it is not between them */
  const offLine = (p, a, b) => {
    const d = [0, 1, 2].map(i => P[b * 3 + i] - P[a * 3 + i]), q = [0, 1, 2].map(i => P[p * 3 + i] - P[a * 3 + i]);
    const s = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2);
    if (!(s > 0 && s < 1)) return Infinity;
    return Math.hypot(q[0] - s * d[0], q[1] - s * d[1], q[2] - s * d[2]);
  };

  function tryRemove(v) {
    const list = around[v];
    if (list.length < 3) return false;
    // closed, manifold fan: every neighbour shares exactly two triangles with v
    const nb = new Map();
    for (const t of list) {
      if (region[t] < 0) return false;
      for (let k = 0; k < 3; k++) {
        const w = T[t * 3 + k];
        if (w === v) continue;
        if (!nb.has(w)) nb.set(w, []);
        nb.get(w).push(t);
      }
    }
    const crease = [];
    for (const [w, ts] of nb) {
      if (ts.length !== 2) return false;
      if (region[ts[0]] !== region[ts[1]]) crease.push(w);
    }
    let targets = [...nb.keys()], line = null;
    if (crease.length === 2) {
      const [a, b] = crease;
      line = [v, ...(gone.get(key(a, v)) || []), ...(gone.get(key(v, b)) || [])];
      if (line.some(p => offLine(p, a, b) > tol)) return false;
      targets = crease;
    } else if (crease.length) return false;

    let best = null, bestQ = 0;
    for (const u of targets) {
      const shared = nb.get(u);
      const tips = shared.map(t => [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]].find(w => w !== v && w !== u));
      // link condition: u and v have no other common neighbour (stays manifold)
      let ok = tips[0] !== tips[1];
      for (const t of around[u]) {
        for (let k = 0; ok && k < 3; k++) {
          const w = T[t * 3 + k];
          if (w !== u && w !== v && nb.has(w) && !tips.includes(w)) ok = false;
        }
      }
      let quality = Infinity;
      for (const t of list) {
        if (!ok) break;
        if (has(t, u)) continue;
        const c = [0, 1, 2].map(k => (T[t * 3 + k] === v ? u : T[t * 3 + k]));
        const n = normal(...c), pl = planes[region[t]], len = longest(...c);
        const height = n[3] / len;                   // smallest height of the new triangle
        if (!(height > 1e-4) || n[0] * pl[0] + n[1] * pl[1] + n[2] * pl[2] < flat) ok = false;
        else quality = Math.min(quality, height / len);
      }
      if (ok && quality > bestQ) { best = u; bestQ = quality; }
    }
    if (best === null) return false;

    if (line) {
      const [a, b] = crease;
      gone.set(key(a, b), line);
    }
    for (const t of list) {
      if (has(t, best)) {
        dead[t] = 1;
        for (let k = 0; k < 3; k++) {
          const w = T[t * 3 + k];
          if (w !== v) around[w] = around[w].filter(x => x !== t);
        }
      } else {
        for (let k = 0; k < 3; k++) if (T[t * 3 + k] === v) T[t * 3 + k] = best;
        around[best].push(t);
      }
    }
    around[v] = [];
    return true;
  }

  for (let pass = 0, changed = 1; changed && pass < 20; pass++) {
    changed = 0;
    for (let v = 0; v < nv; v++) if (tryRemove(v)) changed++;
  }

  onStep(3, 3);
  let left = 0;
  for (let t = 0; t < nt; t++) if (!dead[t]) left++;
  const out = new Float32Array(left * 9);
  for (let t = 0, j = 0; t < nt; t++) {
    if (dead[t]) continue;
    for (let k = 0; k < 3; k++) for (let i = 0; i < 3; i++) out[j++] = P[T[t * 3 + k] * 3 + i];
  }
  return { positions: out, report: { before: nt, after: left } };
}
