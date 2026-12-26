// =====================================================================
//  Web Worker for the mesh repair: runs in the background, so the app
//  stays responsive and can show progress. Bundled by build.sh into
//  ../repair-worker.js.
//  In:  { positions: Float32Array, simplify? }  (transferred, not copied);
//       simplify: tolerance in mm – reduce flat areas (simplify.js) instead
//  Out: { step, total }                  progress messages
//       { done: true, positions, report } result
//       { error: message }
// =====================================================================
import { repairMesh } from './repair.js';
import { simplifyFlat } from './simplify.js';

self.onmessage = e => {
  try {
    const { positions: input, simplify } = e.data;
    const onStep = (step, total) => self.postMessage({ step, total });
    const { positions, report } = simplify ? simplifyFlat(input, onStep, simplify) : repairMesh(input, onStep);
    self.postMessage({ done: true, positions, report }, [positions.buffer]);
  } catch (err) {
    self.postMessage({ error: err.message || String(err) });
  }
};
