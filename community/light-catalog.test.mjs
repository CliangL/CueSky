import assert from "node:assert/strict";
import test from "node:test";
import { bindLights, checkLightSamples, checkLightAtlas } from "../sky/light-catalog.js";

const seasonId = "a".repeat(64);
const width = 3840, height = 2160;
const map = {
  hash: "b".repeat(64), revision: "c".repeat(64), seasonId, width, height,
  manifest: { version: 2 },
};
const texture = {
  hash: "d".repeat(64), width: 768, height: 2, bytes: 460, encoding: "RGBA8",
};
const table = {
  version: 1, source: map.hash, revision: map.revision, seasonId,
  width, height, count: 257, raw: "e".repeat(64), texture,
};

test("a light attachment is bound to the exact v2 scene, revision and selected season", () => {
  assert.equal(bindLights(table, map, seasonId), table);
  for (const patch of [
    { version: 2 }, { width: height }, { height: width }, { source: map.revision },
    { revision: map.hash }, { seasonId: null }, { seasonId: map.hash },
    { count: 0 }, { count: 256 }, { count: 257.5 }, { count: 60001 },
    { raw: "" }, { raw: [table.raw] }, { raw: "A".repeat(64) }, { url: "" },
  ]) assert.throws(() => bindLights({ ...table, ...patch }, map, seasonId));
  assert.throws(() => bindLights(table, { ...map, manifest: { version: 1 } }, seasonId));
  assert.throws(() => bindLights(table, { ...map, seasonId: map.hash }, seasonId));
  assert.throws(() => bindLights(table, map, map.hash));
  const unbound = { ...map, seasonId: undefined };
  const probe = { ...table, seasonId: null };
  assert.equal(bindLights(probe, unbound, null), probe);
  assert.throws(() => bindLights(probe, map, null));
  assert.throws(() => bindLights(probe, unbound));
  assert.throws(() => bindLights({ ...probe, seasonId: undefined }, unbound));
});

test("lamp storage is fixed-width RGBA with a bounded last row and no extra fields", () => {
  for (const patch of [
    { hash: "invalid" }, { bytes: 0 }, { bytes: "200" }, { bytes: 2 ** 30 },
    { height: 3 }, { width: 256 }, { encoding: "RGB8" }, { filename: "external" },
  ]) assert.throws(() => bindLights({ ...table, texture: { ...texture, ...patch } }, map, seasonId));
  for (const count of [1, 256, 257, 60000]) {
    const d = { ...table, count, texture: { ...texture, height: Math.ceil(count / 256) } };
    assert.equal(bindLights(d, map, seasonId), d);
  }
});

test("emitters preserve subpixel positions and only declared light roles and slots", () => {
  const d = { ...table, count: 3, texture: { ...texture, height: 1 } };
  const bytes = Buffer.alloc(768 * 4 + 4).subarray(4);
  for (let role = 1; role <= 3; role++) {
    const i = 12 * (role - 1);
    bytes.writeUInt16LE(width * 8 - 1, i);
    bytes.writeUInt16LE(height * 8 - 1, i + 2);
    bytes.set([1, 255, role, 12, 0, 255, 1, 128], i + 4);
  }
  checkLightSamples(bindLights(d, map, seasonId), bytes);
  assert.throws(() => checkLightSamples(d, bytes.subarray(4)));
  for (const edit of [
    b => b.writeUInt16LE(width * 8, 0), b => b.writeUInt16LE(height * 8, 2),
    b => b[4] = 0, b => b[5] = 0, b => b[6] = 4, b => b[18] = 0,
    b => b[36] = 1, b => b[b.length - 1] = 1,
  ]) {
    const invalid = Buffer.from(bytes);
    edit(invalid);
    assert.throws(() => checkLightSamples(d, invalid));
  }
});

function pair() {
  const d = { ...table, version: 2, count: 2,
    texture: { ...texture, width: 1024, height: 1 },
    atlasRaw: "f".repeat(64), atlas: { ...texture, hash: "7".repeat(64), width: 4 },
  };
  const bytes = Buffer.alloc(1024 * 4 + 2).subarray(2);
  for (const [i, n] of [0, 3].entries()) {
    const offset = i * 16;
    bytes.writeUInt16LE(3835 + n, offset);
    bytes.writeUInt16LE(2158, offset + 2);
    bytes.writeUInt16LE(1, offset + 4);
    bytes.writeUInt16LE(2, offset + 6);
    bytes.writeUInt16LE(n, offset + 8);
    bytes.writeUInt16LE(60000, offset + 12);
    bytes[offset + 14] = i ? 8 : 1;
    bytes[offset + 15] = i ? 255 : 0;
  }
  const atlas = Buffer.alloc(8 * 4);
  atlas.set([255, 155, 20, 255]);
  atlas.set([10, 2, 8, 125], 16);
  atlas.set([10, 200, 5, 255], 28);
  return { d, bytes, atlas };
}

test("paired light maps keep a closed layout, binding and aggregate budget", () => {
  const { d } = pair();
  assert.equal(bindLights(d, map, seasonId), d);
  const unbound = { ...d, seasonId: null };
  assert.equal(bindLights(unbound, { ...map, seasonId: undefined }, null), unbound);
  assert.throws(() => bindLights(unbound, map, seasonId));
  for (const patch of [
    { version: 3 }, { version: 1 }, { source: map.revision }, { revision: map.hash },
    { count: 60001 }, { seasonId: map.hash }, { atlas: null }, { atlasRaw: "" },
    { atlasRaw: d.raw }, { texture: { ...d.texture, width: 768 } },
    { path: "any" }, { lights: table }, { atlasWidth: d.atlas.width },
  ]) assert.throws(() => bindLights({ ...d, ...patch }, map, seasonId));
  for (const patch of [
    { width: 0 }, { width: 4097 }, { width: 4096, height: 2049 },
    { width: 1, height: 1 }, { width: .2 }, { hash: d.texture.hash }, { hash: true },
    { bytes: 48 * 1024 ** 2 }, { bytes: 55 }, { encoding: "RGB8" }, { url: "x" },
  ]) assert.throws(() => bindLights({ ...d, atlas: { ...d.atlas, ...patch } }, map, seasonId));
});

test("one owner per atlas pixel and per emitting core with bounded regions", () => {
  const { d, bytes, atlas } = pair();
  checkLightSamples(d, bytes);
  checkLightAtlas(d, atlas);
  checkLightAtlas(d, atlas, bytes);
  for (const [offset, val] of [
    [0, width], [2, height - 1], [4, 0], [6, 0], [8, 4], [10, 1],
    [12, 0], [12, 60001], [14, 0], [14, 10], [24, 0], [32, 1], [4094, 1],
  ]) {
    const invalid = Buffer.from(bytes);
    invalid.writeUInt16LE(val, offset);
    assert.throws(() => checkLightSamples(d, invalid));
    assert.throws(() => checkLightAtlas(d, atlas, invalid));
  }
  assert.throws(() => checkLightSamples(d, bytes.subarray(4)));
  assert.throws(() => checkLightAtlas(d, atlas.subarray(4), bytes));
  assert.throws(() => checkLightAtlas(table, atlas, bytes));
  for (const patch of [
    x => x[4] = 200, x => x[7] = 1, x => x[3] = 254,
    x => x.fill(0, 28, 31), x => x.fill(0),
  ]) {
    const bad = Buffer.from(atlas);
    patch(bad);
    assert.throws(() => checkLightAtlas(d, bad, bytes));
  }
  bytes.writeUInt16LE(3835, 16);
  checkLightAtlas(d, atlas, bytes); // overlapping frames, distinct cores
  atlas.set([1, 1, 1, 255], 12);
  assert.throws(() => checkLightAtlas(d, atlas, bytes));
});

async function cityPass() {
  const { registerHooks } = await import("node:module");
  const { readFileSync } = await import("node:fs");
  const raw = registerHooks({
    load(url, context, next) {
      if (!url.endsWith(".glsl?raw")) return next(url, context);
      return {
        format: "module",
        source: "export default " + JSON.stringify(readFileSync(new URL(url), "utf8")),
        shortCircuit: true,
      };
    },
  });
  try {
    return await import("../web/landscape/city-atlas.js");
  } finally {
    raw.deregister();
  }
}

test("only explicitly marked v2 apertures opt into the red beacon filter", async () => {
  const { decodeApertures } = await cityPass();
  const { d, bytes, atlas } = pair();
  for (let role = 1; role <= 8; role++) {
    bytes[14] = role;
    const legacy = decodeApertures(d, atlas, bytes);
    assert.equal(legacy.pixels, atlas);
    assert.equal(legacy.values[6], role);
    assert.equal(legacy.values[10], 0);
  }
  bytes[14] = 9;
  checkLightSamples(d, bytes);
  checkLightAtlas(d, atlas, bytes);
  const original = Buffer.from(atlas);
  const { values, pixels } = decodeApertures(d, atlas, bytes);
  assert.deepEqual(atlas, original);
  assert.deepEqual([...pixels.slice(0, 4)], [255, 48, 31, 255]);
  assert.deepEqual([...pixels.slice(16, 20)], [10, 2, 1, 125]);
  assert.deepEqual([...pixels.slice(28)], [...atlas.slice(28)]);
  assert.equal(values[6], 4);
  assert.deepEqual([...values.slice(10, 12)], [.5, .5]);
  assert.equal(values[18], 8);
  assert.equal(values[22], 0);
});

test("two-second synchronized safety pulse has a nonzero trough and a static fallback", async () => {
  const { beaconGain } = await cityPass();
  const at = (time, extra, mode) => beaconGain({ motion: { time }, ...extra }, mode);
  assert.equal(at(2), 1);
  assert.equal(at(2.5), .09);
  assert.equal(at(3.5), .09);
  assert.equal(at(3), at(3, { quiet: true }));
  assert.equal(at(3, { reduced: true }), 1);
  assert.equal(at(3, {}, "peak"), 1);
  assert.equal(at(NaN), 1);
  assert.equal(beaconGain({}), 1);
  for (let frame = 1; frame <= 60; frame++) {
    const t = frame / 60;
    assert(at(t) > 0 && at(t) <= at((frame - 1) / 60));
    assert(Math.abs(at(t) - at(t + 2)) < 1e-12);
    assert(Math.abs(at(t) - at(2 - t)) < 1e-12);
  }
});

test("a sparse pulse restores steady neighbours sharing its field cell without drift", async () => {
  const { lightField } = await import("../web/landscape/city-irradiance.js");
  const d = { width: 8, height: 2, count: 4, atlas: { width: 4, height: 1 } };
  const values = new Float32Array([
    0,0,1,1,0,0,4,0,1,1,1,0,
    1,0,1,1,1,0,4,0,2,2,0,0,
    1,1,1,1,2,0,4,0,3,3,1,0,
    7,0,1,1,3,0,2,0,4,4,0,0,
  ]);
  const pixels = Uint8Array.from([255,48,31,255, 80,180,255,255, 175,30,20,255, 200,140,110,255]);
  const f = lightField(d, values, pixels);
  const reference = lightField(d, values, pixels);
  f.levels.fill(1);
  const snapshot = () => [[...f.field.buf], ...f.field.flux.map(v => [...v])];
  f.refresh(.2, "no-glow", 1);
  const peak = snapshot();
  f.pulse(.2, .09);
  const low = snapshot();
  assert(low[0][0] < peak[0][0]);
  assert.equal(low[0][3], peak[0][3]);
  assert.deepEqual(low[0].slice(4), peak[0].slice(4));
  assert.deepEqual(low[2], peak[2]);
  assert(!f.field.glow);
  for (let i=0; i<20; i++) f.pulse(.2, i % 2 ? .09 : 1);
  assert.deepEqual(snapshot(), low);
  f.pulse(.2, 1);
  assert.deepEqual(snapshot(), peak);
  f.levels[0] = 0;
  f.refresh(0, "direct", .09);
  f.pulse(0, 1);
  reference.levels.set([0,1,1,1]);
  reference.refresh(0, "direct", 1);
  assert.deepEqual(f.field.buf, reference.field.buf);
  assert.deepEqual(f.field.flux, reference.field.flux);
});

test("beacons follow the cached environment and safety schedule without changing membership", async () => {
  const { atlasPass, decodeApertures } = await cityPass();
  const { d, bytes, atlas } = pair();
  bytes[14] = 9;
  bytes[30] = 4;
  const data = { ...d, width: 8, height: 4 };
  for (let i = 0; i < 2; i++) {
    bytes.writeUInt16LE(i * 6, i * 16);
    bytes.writeUInt16LE(0, i * 16 + 2);
  }
  const state = { key: "safety", occupancy: Array(9).fill(1), brightness: Array(9).fill(1) };
  const peak = { climate: {}, motion: { time: 2 } };
  const low = { climate: {}, motion: { time: 2.5 } };
  const gl = new Proxy({}, { get: () => () => {} });
  const draws = [];
  const link = () => controls => draws.push(controls.visibility.slice());
  const make = diagnostic => atlasPass(gl, () => {}, link, {
    ...decodeApertures(data, atlas, bytes), data, diagnostic,
  });
  const pass = make();
  const status = {};
  assert(pass.update(peak, state, status));
  assert.equal(status.litByRole[3], 2);
  assert.equal(status.beaconCount, 1);
  const id = status.litSignature;
  pass.draw(peak, [8, 4]);
  const before = pass.field.revision;
  const baseRevision = pass.field.baseRevision;
  assert(baseRevision > 0 && pass.field.pulseCells.length > 0);
  assert(!pass.update(low, state, status));
  pass.draw(low, [8, 4], [0, 0, 1, 1]);
  assert.equal(pass.field.revision, before);
  assert.equal(status.beaconGain, 1);
  pass.draw(low, [8, 4]);
  assert.equal(status.beaconGain, .09);
  assert.equal(status.litSignature, id);
  assert.equal(pass.field.revision, before + 1);
  assert.equal(pass.field.baseRevision,baseRevision);
  assert.deepEqual(draws, [[0, 1, 1, 0], [0, .09, 1, 0]]);
  const off = make({ off: 1, mode: "no-glow" });
  off.update(low, state, status);
  off.draw(low, [8, 4]);
  assert.equal(status.litByRole[3], 1);
  assert.equal(status.beaconCount, 0);
  assert.equal(status.beaconGain, 0);
  assert.deepEqual(draws.at(-1), [0, 0, 0, 0]);
  pass.update(low, { ...state, key: "day", brightness: Array(9).fill(0) }, status);
  assert.equal(pass.field, null);
  assert.equal(status.beaconCount, 0);
});
