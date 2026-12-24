import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readStartup, startupContext, eligibleMotion } from "./startup.mjs";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const path = (b, type) => `/runtime/startup/${sha(b)}.${type}`;
const capabilities = { sky: true, water: true, river: true, window: false };
function fixture(options = {}) {
  const hash = "a".repeat(64),
    revision = "b".repeat(64),
    seasonId = "c".repeat(64);
  const map = {
    width: 12,
    height: 8,
    hash,
    revision,
    seasonId,
    manifest: {
      version: 2,
      id: hash,
      coordinates: "upright-top-left-xy-0..1",
      capabilities: { ...capabilities, ...options },
    },
    resources: {
      camera: { bearing: 15, horizon: 0.5, fov: 75, relief: 0.1 },
      maps: { river: { width: 3, height: 2, hash: "d".repeat(64), bytes: 59 } },
    },
  };
  const season = {
    id: seasonId,
    pack: {
      width: 12,
      height: 8,
      source: hash,
      revision,
      layers: [{ id: "x", rect: [4, 0, 4, 8] }],
    },
  };
  const scene = startupContext(map, season);
  const data = Buffer.concat([
    Buffer.from(scene.binding, "hex"),
    Buffer.from([1, 0, 1, 2, 0, 2]),
  ]);
  const spec = {
    v: 1,
    reader: 1,
    scene,
    mode: "derived",
    reason: null,
    regions: ["sky", "river"],
    roles: [
      {
        id: "cells",
        format: "interior-u8-v1",
        width: 3,
        height: 2,
        bytes: data.length,
        hash: sha(data),
        matrix: [4, 0, 0, 0, 4, 0],
        needs: [],
      },
      {
        id: "river",
        format: "map-rgba8",
        ...map.resources.maps.river,
        needs: ["cells"],
      },
    ],
  };
  const input = () => {
    const json = Buffer.from(JSON.stringify(spec));
    const files = new Map([[path(json, "json"), json]]);
    if (spec.mode === "derived") files.set(path(data, "cells"), data);
    return { format: 1, files };
  };
  const read = (params = input()) => readStartup(map, season, params);
  return { map, season, spec, data, read, input };
}
test("old inventory is opt-in, never an automatic fallback for new work", () => {
  const { read, input } = fixture();
  const old = { format: 0, files: new Map() };
  assert.equal(read(old).mode, "legacy");
  for (const params of [
    { ...old, required: true },
    { ...old, format: 1 },
    { ...input(), format: 0 },
    { ...input(), format: 2 },
    { files: new Map() },
  ])
    assert.throws(() => read(params));
});
test("new seasonal scene: exact inventory, decoded cost and fail-closed conditions", () => {
  const { read, input, spec } = fixture();
  const result = read();
  assert.equal(
    result.bytes,
    [...input().files.values()].reduce((s, b) => s + b.length, 0),
  );
  assert.equal(result.decoded, 30);
  assert.equal(result.gpu, 30);
  const state = {
    binding: spec.scene.binding,
    layer: "x",
    baseReady: true,
    lightReady: true,
    windReady: true,
    ice: 0,
  };
  assert.deepEqual(eligibleMotion(result, state), ["sky", "river"]);
  for (const ice of [0.01, 1, undefined, NaN])
    assert.deepEqual(eligibleMotion(result, { ...state, ice }), ["sky"]);
  for (const change of [
    { binding: "other" },
    { layer: "y" },
    { baseReady: false },
    { lightReady: false },
    { windReady: false },
  ])
    assert.deepEqual(eligibleMotion(result, { ...state, ...change }), []);
});
test("non-seasonal reuse binds only to existing numeric inputs and counts shared bytes once", () => {
  const { read, map, spec, season } = fixture({ river: false, water: false });
  delete map.seasonId;
  map.manifest.version = 1;
  delete map.resources.maps.river;
  const roles = ["zones", "details"];
  const common = { width: 12, height: 8, hash: "e".repeat(64), bytes: 86 };
  for (const id of roles) map.resources.maps[id] = common;
  Object.assign(spec, {
    mode: "reuse",
    scene: startupContext(map, null),
    regions: ["sky"],
    roles: roles.map((id) => ({
      id,
      format: "map-rgba8",
      ...common,
      needs: [],
    })),
  });
  const p = Buffer.from(JSON.stringify(spec));
  const params = { format: 1, files: new Map([[path(p, "json"), p]]) };
  const out = readStartup(map, null, params);
  assert.equal(out.bytes, p.length);
  assert.equal(out.reused, 86);
  assert.equal(out.decoded, 384);
  assert.equal(out.gpu, 768);
  assert.throws(() => readStartup(map, season, params));
  assert.throws(() => read(params));
});
test("no active region needs an explicit, applicable reason", () => {
  const f = fixture({ window: true });
  assert.throws(() => f.read());
  Object.assign(f.spec, {
    mode: "none",
    reason: "window-depth",
    roles: [],
    regions: [],
  });
  assert.equal(f.read().mode, "none");
  for (const reason of [null, "", "no-region", "https://example.invalid"]) {
    f.spec.reason = reason;
    assert.throws(() => f.read());
  }
  const g = fixture({ sky: false, water: false, river: false });
  Object.assign(g.spec, {
    mode: "none",
    reason: "no-region",
    roles: [],
    regions: [],
  });
  assert.equal(g.read().mode, "none");
});
test("exact budget includes embedded data, descriptor and header; reject overflow and invalid counters", () => {
  const { read, input } = fixture();
  const n = 1048576 - read().bytes;
  assert.equal(read({ ...input(), embeddedBytes: n }).bytes, 1048576);
  for (const embeddedBytes of [n + 1, -1, 0.1, Infinity, "0"])
    assert.throws(() => read({ ...input(), embeddedBytes }));
});
for (const [name, alter] of Object.entries({
  version: (f) => f.spec.v++,
  reader: (f) => f.spec.reader++,
  foreign: (f) => (f.spec.scene.id = "f".repeat(64)),
  master: (f) => (f.map.hash = "e".repeat(64)),
  revision: (f) => (f.map.revision = "e".repeat(64)),
  season: (f) => (f.season.id = "e".repeat(64)),
  layer: (f) => (f.season.pack.layers[0].id = "z"),
  crop: (f) => f.season.pack.layers[0].rect[0]++,
  camera: (f) => f.map.resources.camera.fov++,
  coordinates: (f) => (f.map.manifest.coordinates = "other"),
  size: (f) => f.spec.roles[0].width++,
  matrix: (f) => (f.spec.roles[0].matrix[2] = 1),
  missing: (f) => f.spec.roles.pop(),
  duplicate: (f) => f.spec.roles.push(f.spec.roles[1]),
  cycle: (f) => (f.spec.roles[0].needs = ["river"]),
  url: (f) => (f.spec.roles[1].url = "https://example.invalid"),
  digest: (f) => (f.spec.roles[1].hash = "f".repeat(64)),
  bytes: (f) => f.spec.roles[0].bytes++,
  encoding: (f) => (f.spec.roles[1].format = "rgb"),
  unsupported: (f) => f.spec.regions.push("snow"),
  mismatch: (f) => f.spec.regions.pop(),
  downgrade: (f) => (f.spec.mode = "reuse"),
}))
  test("reject " + name, () => {
    const f = fixture();
    alter(f);
    assert.throws(() => f.read());
  });
test("reject even rehashed cells from another scene, outside the crop, or with unknown labels", () => {
  for (const [offset, value] of [
    [0, null],
    [33, 1],
    [32, 3],
  ]) {
    const f = fixture();
    f.data[offset] = value ?? f.data[offset] ^ 1;
    f.spec.roles[0].hash = sha(f.data);
    assert.throws(() => f.read());
  }
});
test("reject missing, corrupted, renamed and unexpected files independently", () => {
  for (const action of ["drop", "corrupt", "extra", "rename"])
    for (const i of [0, 1]) {
      const { read, input } = fixture();
      const p = input(),
        [key, body] = [...p.files][i];
      if (action === "drop" || action === "rename") p.files.delete(key);
      if (action === "corrupt") body[0] ^= 1;
      if (action === "rename" || action === "extra")
        p.files.set("/runtime/other", body);
      assert.throws(() => read(p));
    }
});
