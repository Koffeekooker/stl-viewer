// =====================================================================
//  Web Worker for the mesh repair: runs in the background, so the app
//  stays responsive and can show progress. Bundled by build.sh into
//  ../repair-worker.js.
//  In:  { positions: Float32Array }      (transferred, not copied)
//  Out: { step, total }                  progress messages
//       { done: true, positions, report } result
//       { error: message }
// =====================================================================
import { repairMesh } from './repair.js';

self.onmessage = e => {
  try {
    const { positions, report } = repairMesh(e.data.positions, (step, total) => self.postMessage({ step, total }));
    self.postMessage({ done: true, positions, report }, [positions.buffer]);
  } catch (err) {
    self.postMessage({ error: err.message || String(err) });
  }
};
