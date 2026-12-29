import test from "node:test";
import assert from "node:assert/strict";
import { groundBlock, groundSlice } from "../web/landscape/prague/view.js";

function sample(alt, km) {
  const data = new Float32Array(4096);
  const exposure = groundSlice(alt, km, data);
  assert(Number.isFinite(exposure) && exposure > 0);
  assert(
    data.every((v, k) =>
      k % 4 === 3 ? v === 0 : Number.isFinite(v) && v >= 0,
    ),
  );
  return data;
}
test("ground radiance interpolates in elevation and reciprocal visibility", () => {
  const a = sample(1, 20),
    b = sample(1, 50);
  assert.notDeepEqual(a, b);
  const midpoint = sample(1, 2 / (1 / 20 + 1 / 50));
  const between = sample(0.75, 20),
    low = sample(0.5, 20);
  for (const [k, v] of a.entries()) {
    assert(Math.abs(midpoint[k] - (v + b[k]) / 2) < 1e-5);
    assert(Math.abs(between[k] - (v + low[k]) / 2) < 1e-5);
  }
  assert.deepEqual(sample(-4.2, 20), sample(-5, 10));
  assert.deepEqual(sample(12, 130), sample(25, 500));
  // Same view elevation, rays toward the sun and far to the side.
  const near = 4 * (32 * 9),
    side = near + 4 * 22;
  assert(a[near] > a[side] && a[near] > a[near + 2]);
  const open = 4 * (32 * 18 + 22);
  assert(a[open + 2] > a[open]);
});
test("one additional 16 KiB UBO, no upload while inactive or stationary", () => {
  let uploads = 0;
  const gl = {
    UNIFORM_BUFFER: 3,
    bindBufferBase(t, slot, id) {
      assert.deepEqual([t, slot, id], [3, 1, "Buffer"]);
    },
    bufferData(t, n) {
      assert.equal(n, 16384);
    },
    bindBuffer() {},
    bufferSubData(t, offset, data) {
      uploads++;
      assert.equal(offset, 0);
      assert.equal(data.byteLength, 16384);
    },
  };
  const update = groundBlock(gl, (k) => k);
  for (const a of [-7, -4.2, 12, 40]) assert.equal(update(a, 50).weight, 0);
  assert.equal(update(1, 20, false).weight, 0);
  assert.equal(uploads, 0);
  assert.equal(update(1).weight, 1);
  const first = update(1, 20).exposure;
  assert.equal(uploads, 1);
  assert.notEqual(update(1, 100).exposure, first);
  assert.equal(uploads, 2);
  for (const a of [-4.19, -3, 9, 11.99]) {
    const { weight } = update(a, 24);
    assert(weight > 0 && weight < 1);
  }
});
