// Warning before slicing very large models in the browser.
// Measured with the Mini-Slicer in WebAssembly (peak memory of the process, 20 Dec 2026):
//   1.0 M triangles 1.5 GB, 2.0 M 2.1 GB, 4.0 M 3.6 GB  ->  about 0.9 GB + 0.68 GB per million triangles.
// Supports, fine layers and big parts need more on top (a 52 k triangle part with organic supports at 0.15 mm
// needed 2.1 GB), so the estimate is a lower bound.

/** Lower bound of the memory a slice needs, in GB. */
export const estimateGB = triangles => 0.9 + 0.68 * triangles / 1e6;

/**
 * Returns { gb, deviceGB } if slicing is likely to run out of memory, else null.
 * deviceGB: navigator.deviceMemory (coarse, at most 8; unknown in some browsers, then 4 is assumed).
 * The slicer may use about 45 % of the device memory before the browser tab is in danger.
 */
export function memoryWarning(triangles, deviceGB) {
  const dev = deviceGB > 0 ? deviceGB : 4;
  const gb = estimateGB(triangles);
  return gb > 0.45 * dev ? { gb, deviceGB: dev } : null;
}

/** Triangle count from the header of a binary STL. */
export const triangleCount = buf => (buf.byteLength >= 84 ? new DataView(buf).getUint32(80, true) : 0);
