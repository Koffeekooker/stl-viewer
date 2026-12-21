// node test/mem-warning.test.mjs
import assert from 'node:assert/strict';
import { estimateGB, memoryWarning, triangleCount } from '../src/mem-warning.js';

assert.ok(Math.abs(estimateGB(1e6) - 1.58) < 0.01);
assert.ok(Math.abs(estimateGB(4e6) - 3.62) < 0.01);
assert.equal(memoryWarning(1e6, 4), null);            // 1.6 GB on a 4 GB device: fine (measured: A52s runs 1 M)
assert.ok(memoryWarning(2e6, 4));                      // 2.3 GB on a 4 GB device: warn
assert.equal(memoryWarning(3e6, 8), null);             // 2.9 GB of 8: fine
assert.ok(memoryWarning(4e6, 8));                      // 3.6 GB of 8: warn
assert.ok(memoryWarning(2e6, undefined));              // unknown device memory: assume 4
assert.equal(memoryWarning(52000, 4), null);           // small part
const b = new ArrayBuffer(84 + 50); new DataView(b).setUint32(80, 1, true);
assert.equal(triangleCount(b), 1);
assert.equal(triangleCount(new ArrayBuffer(10)), 0);
console.log('OK');
