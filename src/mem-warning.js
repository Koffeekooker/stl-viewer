// Warning before slicing very large models in the browser.
// Measured with the Mini-Slicer in WebAssembly (peak memory of the process, 20 Dec 2026):
//   1.0 M triangles 1.5 GB, 2.0 M 2.1 GB, 4.0 M 3.6 GB  ->  about 0.9 GB + 0.68 GB per million triangles.
// Copies share the mesh, they cost by the length of their G-code. Measured on the CORE One, 0.2 mm, 25 Dec 2026
// (per extra copy): 20 mm cube 0.007 GB, Benchy 0.12 GB, hex box 0.08 GB, bunny (350 cm3) 1.0 GB
//   ->  about 0.0025 GB per cm3 + 0.0003 GB per cm2 of surface.
// Supports, fine layers and big parts need more on top (a 52 k triangle part with organic supports at 0.15 mm
// needed 2.1 GB), so the estimate is a lower bound.

/** Lower bound of the memory a slice needs, in GB. */
export const estimateGB = triangles => 0.9 + 0.68 * triangles / 1e6;

/**
 * Returns { gb, deviceGB } if slicing is likely to run out of memory, else null.
 * deviceGB: navigator.deviceMemory (coarse, at most 8; unknown in some browsers, then 4 is assumed).
 * The slicer may use about 45 % of the device memory before the browser tab is in danger.
 */
export function memoryWarning(triangles, deviceGB, copies = 1, stl = null) {
  const dev = deviceGB > 0 ? deviceGB : 4;
  const gb = estimateGB(triangles) + (copies > 1 ? (copies - 1) * copyGB(stl) : 0);
  return gb > 0.45 * dev ? { gb, deviceGB: dev } : null;
}

/** Memory of one more copy, from volume and surface of the binary STL. */
export function copyGB(stl) {
  const dv = new DataView(stl), n = dv.getUint32(80, true);
  let area = 0, volume = 0;
  for (let i = 0, o = 96; i < n; i++, o += 50) {
    const [a, b, c] = [0, 1, 2].map(v => [0, 1, 2].map(k => dv.getFloat32(o + 12 * v + 4 * k, true)));
    const u = [0, 1, 2].map(k => b[k] - a[k]), w = [0, 1, 2].map(k => c[k] - a[k]);
    area += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return 0.0025 * Math.abs(volume) / 1000 + 0.0003 * area / 100;
}

/** Triangle count from the header of a binary STL. */
export const triangleCount = buf => (buf.byteLength >= 84 ? new DataView(buf).getUint32(80, true) : 0);
