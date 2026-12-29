import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { setImmediate as turn } from "node:timers/promises";
import { loadMaps } from "../web/landscape/assets.js";
import { winterNeeded } from "../web/landscape/winter.js";
import { winterAtlas } from "../web/landscape/winter-demand.js";

const warm = { temperature: 20, winter: 1, ground: [0, 0, 0, 0] };
const cold = { ...warm, temperature: -1 };

test("winter detail follows thermal evidence, never calendar tint alone", () => {
  assert(!winterNeeded(warm));
  for (const field of [
    { ice: 0.01 }, { snowing: 0.2 }, { snowCover: 0.02 },
    { ground: [0, 0.2, 0, 0] }, cold,
  ]) assert(winterNeeded({ ...warm, ...field }));
  assert(winterNeeded(warm, { snowfall: 1 }));
  assert(winterNeeded(warm, { temperature_2m: 1 }));
  assert(!winterNeeded(warm, { temperature_2m: null }));
});

function fixture(t) {
  function chunk(type, data) {
    const dataChunk = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4), crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(dataChunk));
    return Buffer.concat([len, dataChunk, crc]);
  }
  const byHash = new Map(), requests = [];
  function descriptor(value) {
    const bytes = Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      chunk("IHDR", Buffer.from("00000001000000010806000000", "hex")),
      chunk("IDAT", deflateSync(Buffer.from([0, value, 0, 0, 255]))),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    const hash = createHash("sha256").update(bytes).digest("hex");
    byHash.set(hash, bytes);
    return { hash, bytes: bytes.length, width: 1, height: 1 };
  }
  const maps = { surface: descriptor(1), optics: descriptor(2), winter: descriptor(3) };
  const resources = {
    version: 2, maps,
    registration: {
      width: 1, height: 1, manifest: { version: 1, capabilities: { winter: true } },
    },
    demand: { climate: warm, flags: { winterAtlas: true } },
  };
  t.mock.method(globalThis, "fetch", async (url) => {
    const hash = url.match(/[0-9a-f]{64}/)[0];
    requests.push(hash);
    return new Response(byHash.get(hash), { headers: { "content-type": "image/png" } });
  });
  let closes = 0;
  const old = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() { closes++; } });
  t.after(() => {
    if (old) globalThis.createImageBitmap = old;
    else delete globalThis.createImageBitmap;
  });
  return { resources, byHash, requests, get closes() { return closes; } };
}

test("warm V1 skips winter bytes, authenticates late requests and shares the decoder", async (t) => {
  const f = fixture(t);
  const { winter, surface } = f.resources.maps;
  const packet = await loadMaps(f.resources);
  assert.equal(f.requests.length, 2);
  assert(!f.requests.includes(winter.hash));
  assert(!packet.maps.winter);
  packet.close();
  const a = new AbortController(), b = new AbortController();
  const first = packet.winterSource(a.signal), second = packet.winterSource(b.signal);
  a.abort();
  await assert.rejects(first, { name: "AbortError" });
  const borrowed = await second;
  assert.equal(f.requests.filter(x => x === winter.hash).length, 1);
  borrowed.close();
  assert.equal(f.closes, 3);
  const damaged = f.byHash.get(winter.hash);
  damaged[0] ^= 1;
  await assert.rejects(packet.winterSource(b.signal), /校验失败/);
  f.resources.maps.winter = surface;
  const alias = await loadMaps(f.resources);
  assert(alias.maps.surface);
  assert(!alias.maps.winter);
  alias.close();
});

test("cold startup and legacy tools load the registered map immediately", async (t) => {
  const f = fixture(t);
  f.resources.demand.climate = cold;
  const packet = await loadMaps(f.resources);
  assert(packet.maps.winter && packet.winterSource);
  packet.close();
  delete f.resources.demand;
  const legacy = await loadMaps(f.resources);
  assert(legacy.maps.winter);
  assert(!legacy.winterSource);
  legacy.close();
  assert.equal(f.closes, 6);
});

function target(t, initial) {
  let now = 0, bound, lost = false, id = 0, closes = 0;
  t.mock.method(performance, "now", () => now);
  const removed = [], requests = [];
  const gl = {
    isContextLost: () => lost, createTexture: () => ++id,
    deleteTexture: (texture) => removed.push(texture),
    getParameter: () => 7, activeTexture(slot) { assert.equal(slot, 7); },
    texParameteri() {}, getError: () => 0, NO_ERROR: 0,
  };
  const atlas = winterAtlas({
    gl, initial, idleMs: 8000, neutral: 0, bind(tex) { bound = tex; },
    upload(slot) { assert.equal(slot, 14); },
    load(signal) {
      return new Promise(resolve => requests.push({ signal, finish() {
        resolve({ bitmap: {}, close() { closes++; } });
      } }));
    },
  });
  return {
    ...atlas, requests, removed, get bound() { return bound; },
    get closes() { return closes; }, lose() { lost = true; },
    render(climate, at) { now = at; return atlas.update({ climate }); },
  };
}

test("cold startup retains the map, warm intervals retire only the winter texture", (t) => {
  const s = target(t, {});
  assert.equal(s.render(cold, 0), 1);
  assert.equal(s.render(warm, 7999), 1);
  assert.equal(s.render(cold, 8000), 1);
  assert.equal(s.render(warm, 16001), 0);
  assert.equal(s.bound, 0);
  s.close();
  assert.deepEqual(s.removed, [1]);
});

test("late detail fades in, superseded uploads cannot bind after cancellation or context loss", async (t) => {
  const s = target(t);
  assert.equal(s.render(cold, 0), 0);
  await turn();
  s.requests[0].finish();
  await turn();
  assert.equal(s.render(cold, 10), 0);
  assert.equal(s.render(cold, 335), 0.5);
  assert.equal(s.render(cold, 660), 1);
  assert.equal(s.render(warm, 8661), 0);
  assert.equal(s.render(cold, 8662), 0);
  await turn();
  s.render(warm, 8663);
  assert(s.requests[1].signal.aborted);
  s.requests[1].finish();
  s.render(cold, 8664);
  await turn();
  s.lose();
  s.close();
  s.requests[2].finish();
  await turn();
  assert.equal(s.closes, 3);
  assert.equal(s.bound, 0);
  assert.deepEqual(s.removed, [1]);
});
