import test from "node:test";
import assert from "node:assert/strict";
import {
  duskWeight,
  sunIndex,
  interpolateSky,
  diffuseMeter,
  skyBlock,
} from "../web/landscape/dusk.js";
import {
  airToDeck,
  cloudBoundaries,
  cloudIrradiance,
} from "../web/landscape/cloud-irradiance.js";
import { cloudModel } from "../web/landscape/cloud-model.js";

test("solar-angle interpolation and both handoffs stay continuous", () => {
  const buf = new Float32Array(4096);
  assert.equal(buf.byteLength, 16384);
  let last = 0;
  for (let a = -12; a <= 17; a += 0.125) {
    const weight = duskWeight(a);
    assert(weight >= 0 && weight <= 1);
    assert(Math.abs(weight - last) < 0.04);
    last = weight;
    if (a >= 15 || a <= -10) assert.equal(weight, 0);
    if (a >= -5 && a <= 6) assert.equal(weight, 1);
    assert(sunIndex(a) > sunIndex(a - 0.01));
    if (!weight) continue;
    const data = interpolateSky(a, buf);
    assert(data.every((v) => Number.isFinite(v) && v >= 0));
    assert(diffuseMeter(data).every((v) => Number.isFinite(v) && v > 0));
  }
});
test("a setting sun leaves the low deck before high ice, without killing diffuse light", () => {
  const low = cloudIrradiance(1200, -2);
  const high = cloudIrradiance(9600, -2);
  assert.deepEqual(low.beam, [0, 0, 0]);
  assert(low.fill.some((x) => x > 0));
  assert(
    high.beam[0] > high.beam[1] &&
      high.beam[1] > high.beam[2] &&
      high.beam[2] > 0,
  );
  assert.equal(cloudIrradiance(9600, -4).visible, 0);
  const sight = airToDeck(cloudBoundaries());
  assert.equal(sight.length, 17 * 4);
  for (let i = 0; i < 3; i++)
    assert(sight[i] < sight[64 + i] && sight[i] >= 0 && sight[64 + i] <= 1);
});
test("legacy graphs stay unlit by the new uniforms, empty sight lines need no update", () => {
  const climate = {
    sun: { alt: 1 },
    moon: { alt: -30 },
    low: 0,
    mid: 0,
    high: 0,
  };
  const bare = cloudModel(null, climate, {});
  assert(!bare.cloudBeam);
  assert.deepEqual(cloudModel(null, climate, {}, 0), bare);
  const calls = [];
  const gl = {
    bindBuffer() {},
    bindBufferBase() {},
    bufferData() {},
    bufferSubData(t, o, bytes) {
      calls.push(bytes.byteLength);
    },
  };
  const update = skyBlock(gl, () => ({}));
  for (const x of [
    [20, true],
    [2, false],
    [-11, true],
  ])
    assert.equal(update(...x).amount, 0);
  assert.equal(calls.length, 0);
  update(1, true);
  update(1, true);
  assert.deepEqual(calls, [16384]);
});
