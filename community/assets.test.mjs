import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setImmediate as turn } from "node:timers/promises";
import { download } from "../web/landscape/assets.js";

const data = Uint8Array.from([1, 2, 3, 4, 5, 6]);
function spec(bytes) {
  return {
    bytes: bytes.length,
    hash: createHash("sha256").update(bytes).digest("hex"),
  };
}
const tag = '"' + spec(data).hash + '"';
const png = { "content-type": "image/png", etag: tag };
const signal = new AbortController().signal;

test("HTTP NAS pages verify scene maps even without WebCrypto", async (t) => {
  t.mock.getter(globalThis, "crypto", () => ({}));
  const corrupted = data.slice();
  corrupted[0] ^= 1;
  transport(t, (n) => new Response(n === 1 ? data : corrupted, { headers: png }));
  assert.deepEqual(await download(spec(data), signal), data);
  await assert.rejects(download(spec(data), signal), /场景贴图校验失败/);
});

// The real reader and abort signals run normally. Only advance wall timers.
function transport(t, reply) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url, ...init });
    return reply(requests.length);
  });
  return requests;
}

test("slow but progressing maps keep a single full, cacheable request", async (t) => {
  let body;
  const requests = transport(
    t,
    () =>
      new Response(
        new ReadableStream({
          start(c) {
            body = c;
          },
        }),
        { headers: png },
      ),
  );
  const pending = download(spec(data), signal);
  for (const byte of data) {
    await turn();
    t.mock.timers.tick(35000);
    body.enqueue(Uint8Array.of(byte));
  }
  body.close();
  assert.deepEqual(await pending, data);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].cache, "default");
  assert.equal(requests[0].headers.Range, undefined);
});

test("stalled unpartitioned map resumes once without caching the tail", async (t) => {
  const requests = transport(t, (n) =>
    n === 1
      ? new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(data.slice(0, 2));
            },
          }),
          { headers: png },
        )
      : new Response(data.slice(2), {
          status: 206,
          headers: { ...png, "content-range": "bytes 2-5/6" },
        }),
  );
  const pending = download(spec(data), signal);
  await turn();
  t.mock.timers.tick(45000);
  await turn();
  assert.equal(requests[0].signal.reason.name, "TimeoutError");
  t.mock.timers.tick(400);
  assert.deepEqual(await pending, data);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].cache, "no-store");
  assert.equal(requests[1].headers.Range, "bytes=2-");
  assert.equal(requests[1].headers["If-Range"], tag);
});

test("network reset keeps completed parts and the interrupted part prefix", async (t) => {
  const boundary = 6 * 1024 ** 2;
  const all = new Uint8Array(boundary + data.length);
  all.set(data, boundary);
  const headers = { "content-type": "application/octet-stream" };
  let body;
  const requests = transport(t, (n) => {
    if (n === 1) return new Response(all.subarray(0, boundary), { headers });
    if (n === 2)
      return new Response(
        new ReadableStream({
          start(c) {
            body = c;
            c.enqueue(data.slice(0, 2));
          },
        }),
        { headers },
      );
    return new Response(data.slice(2), {
      status: 206,
      headers: {
        ...headers,
        "content-range": "bytes 2-5/6",
      },
    });
  });
  const pending = download(spec(all), signal);
  await turn();
  body.error(new TypeError("interrupted"));
  await turn();
  t.mock.timers.tick(400);
  assert.deepEqual(await pending, all);
  assert.deepEqual(
    requests.map((r) => r.url.slice(-5)),
    ["0.bin", "1.bin", "1.bin"],
  );
  assert.equal(requests[2].headers.Range, "bytes=2-");
});

for (const mode of [
  "full",
  "wrong range",
  "changed tag",
  "corrupt",
  "unauthorized",
  "short again",
]) {
  test("short response retry: " + mode, async (t) => {
    const requests = transport(t, (n) => {
      if (n === 1) return new Response(data.slice(0, 2), { headers: png });
      if (mode === "full") return new Response(data, { headers: png });
      if (mode === "unauthorized") return new Response(null, { status: 401 });
      const tail = data.slice(2, mode === "short again" ? 5 : 6);
      if (mode === "corrupt") tail[0] ^= 1;
      return new Response(tail, {
        status: 206,
        headers: {
          ...png,
          etag: mode === "changed tag" ? '"other"' : tag,
          "content-range":
            mode === "wrong range" ? "bytes 0-3/6" : "bytes 2-5/6",
        },
      });
    });
    const pending = download(spec(data), signal);
    await turn();
    t.mock.timers.tick(400);
    if (mode === "full") assert.deepEqual(await pending, data);
    else
      await assert.rejects(
        pending,
        mode === "corrupt"
          ? /校验失败/
          : mode === "short again"
            ? /不完整/
            : /响应无效/,
      );
    assert.equal(requests.length, 2);
    assert.equal(requests[1].headers.Range, "bytes=2-");
  });
}

test("cancel during retry delay stops immediately", async (t) => {
  const requests = transport(t, () => new Response(null, { status: 503 }));
  const abort = new AbortController();
  const pending = download(spec(data), abort.signal);
  await turn();
  abort.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(requests.length, 1);
});

test("web opening checks content, semantic binding, decoded bounds and the plate dimensions before display", async () => {
  const sha = (value) => spec(value).hash;
  const { decodeOpening } = await import("../web/landscape/opening-data.js");
  const { gzipSync } = await import("node:zlib");
  const hash = sha("test"),
    revision = sha("rev"),
    binding = sha("bound");
  const map = {
    hash,
    revision,
    width: 8,
    height: 4,
    manifest: { id: hash, coordinates: "xy", capabilities: { water: true } },
  };
  const scene = {
    id: hash,
    source: hash,
    revision,
    width: 8,
    height: 4,
    coordinates: "xy",
    seasonId: null,
    binding,
  };
  const grid = Buffer.concat([
    Buffer.from(binding, "hex"),
    Buffer.from([2, 0]),
  ]);
  const img = Buffer.alloc(32);
  img.write("RIFF");
  img.writeUInt32LE(24, 4);
  img.write("WEBPVP8 ", 8);
  img.writeUInt32LE(12, 16);
  img.writeUIntLE(0x2a019d, 23, 3);
  img.writeUInt16LE(8, 26);
  img.writeUInt16LE(4, 28);
  function run({ header = {}, cells = grid, w = 8, patch = {} } = {}) {
    const json = {
      v: 1,
      scene,
      photo: null,
      phase: "day",
      base: hash,
      width: 8,
      height: 4,
      grid: sha(cells),
      current: null,
      ...header,
    };
    const plate = Buffer.from(img);
    plate.writeUInt16LE(w, 26);
    const raw = Buffer.concat([
      Buffer.from(JSON.stringify(json) + "\n"),
      cells,
      plate,
    ]);
    const b = gzipSync(raw),
      ref = {
        hash: sha(b),
        binding,
        bytes: b.length,
        raw: raw.length,
        photo: null,
        phase: "day",
        ...patch,
      };
    return decodeOpening(
      b,
      ref,
      map,
      null,
      "day",
      new AbortController().signal,
    );
  }
  assert.deepEqual([...(await run()).cells], [2, 0]);
  for (const input of [
    { w: 12000 },
    { header: { base: sha("other") } },
    { header: { phase: "night" } },
    { header: { scene: { ...scene, revision: hash } } },
    { patch: { raw: 2 ** 20 + 1 } },
    { patch: { hash: hash } },
    { cells: Buffer.alloc(34) },
    { cells: Buffer.concat([grid.subarray(0, 32), Buffer.from([1, 0])]) },
  ])
    await assert.rejects(run(input));
});

test("only the active, verified scene and phase may request an opening; unknown ice, snow, night and unmeasured weather do not start lake waves", async () => {
  const { openingChoice } = await import("../web/landscape/opening-index.js");
  const map = {
    hash: "h",
    revision: "r",
    native: true,
    waterType: "lake",
    manifest: { capabilities: { water: true, basin: true } },
  };
  const env = {
    observation: { source: "preview" },
    phase: "twilight",
    value: {
      sun: { alt: -1 },
      ice: 0,
      windEast: 3,
      windNorth: 2,
      bearing: 125,
      beamFlux: 0,
      diffuseFlux: 0,
      snowCover: 0,
    },
  };
  const ref = { photo: null, phase: "day" };
  const index = { r: [ref] };
  const choose = (changes = {}, state = {}, c = {}) =>
    openingChoice(
      index,
      { ...map, ...changes },
      { ...env, ...state, value: { ...env.value, ...c } },
    );
  assert.equal(choose().ref, ref);
  for (const change of [
    { revision: "other" },
    { native: false },
    { draft: true },
    { sceneIssue: "fault" },
    { seasonId: "other" },
    { waterType: "river" },
    { manifest: { capabilities: { water: true, window: true } } },
  ])
    assert.equal(choose(change), undefined);
  for (const change of [
    { ice: 0.001 },
    { ice: undefined },
    { snowCover: 0.1 },
    { windEast: NaN },
    { beamFlux: undefined },
  ])
    assert.equal(choose({}, {}, change), undefined);
  for (const change of [
    { phase: "night" },
    { phase: "invalid" },
    { observation: { source: "ambient" } },
  ])
    assert.equal(choose({}, change), undefined);
  const river = {
    ...map,
    waterType: "river",
    seasonId: "s",
    manifest: { capabilities: { water: true, river: true } },
  };
  const phases = [
    { photo: "summer", phase: "day" },
    { photo: "autumn", phase: "twilight" },
    { photo: "summer", phase: "twilight" },
  ];
  const season = {
    choose: (_, manual) => ({ selectedPhoto: manual }),
    stills: [{ ...phases[2], hash: "verified" }],
  };
  const pick = (manual) =>
    openingChoice({ r: phases }, river, env, season, manual);
  assert.equal(pick("summer").ref, phases[2]);
  assert.equal(pick("summer").base, "verified");
  assert.equal(pick("autumn"), undefined);
  assert.equal(pick("winter"), undefined);
});

test("only a witnessed resource hit can give the native path a head start; progress, misses, stalls and teardown are bounded", async () => {
  const { preferNative } = await import("../web/landscape/opening-index.js");
  const hit = { transferSize: 0, decodedBodySize: 256, responseStatus: 200 };
  const miss = { ...hit, transferSize: 556 };
  const setup = (program = hit, master = hit, changes = {}) => {
    const signal = new AbortController();
    let callback,
      alarm,
      stops = 0,
      calls = 0,
      ms = 0,
      now = 0;
    const origin = "https://example.invalid";
    const options = {
      location: { origin },
      performance: {
        now: () => now,
        getEntriesByName: (url) => [
          url === origin + "/api/files/a.jpg" ? master : program,
        ],
      },
      PerformanceObserver: class {
        constructor(fn) {
          callback = fn;
        }
        observe() {}
        disconnect() {
          stops++;
        }
      },
      setTimeout(fn, delay) {
        alarm = fn;
        ms = delay;
        return 1;
      },
      clearTimeout() {
        alarm = null;
      },
    };
    preferNative(
      { path: "/api/files/a.jpg" },
      "module",
      signal.signal,
      () => calls++,
      { ...options, ...changes },
    );
    return {
      signal,
      calls: () => calls,
      stops: () => stops,
      ms: () => ms,
      alarm: () => alarm?.(),
      emit: (entry, path = "/runtime/map/a.png", time = 0) => {
        now = time;
        callback({ getEntries: () => [{ name: origin + path, ...entry }] });
      },
    };
  };
  for (const e of [
    miss,
    { ...hit, decodedBodySize: 0 },
    { ...hit, responseStatus: 404 },
    null,
  ]) {
    assert.equal(setup(e).calls(), 1);
    assert.equal(setup(hit, e).calls(), 1);
  }
  assert.equal(setup(hit, hit, { PerformanceObserver: null }).calls(), 1);
  assert.equal(setup(hit, hit, { performance: {} }).calls(), 1);
  const a = setup();
  assert.equal(a.calls(), 0);
  a.emit(miss, "/api/weather");
  assert.equal(a.calls(), 0);
  a.emit(miss);
  a.alarm();
  assert.equal(a.calls(), 1);
  assert.equal(a.stops(), 1);
  const b = setup();
  b.emit(hit);
  const initial = b.ms();
  assert(initial > 0 && initial < 1000);
  b.emit(hit, "/runtime/map/b.png", 950);
  assert(b.ms() <= 50);
  b.alarm();
  assert.equal(b.calls(), 1);
  const c = setup();
  c.signal.abort();
  c.alarm();
  c.emit(miss);
  assert.equal(c.calls(), 0);
  assert.equal(c.stops(), 1);
});

test("an image that became complete before its load event must not restart a pending authenticated map set", async () => {
  const { keepPendingMaps } = await import("../web/landscape/loader.js");
  const hash = "a".repeat(64);
  const packet = {
    hash,
    width: 3840,
    height: 2402,
    native: true,
    revision: "b".repeat(64),
    resources: { version: 2 },
  };
  const master = {
    complete: true,
    naturalWidth: 3840,
    naturalHeight: 2402,
    dataset: { originalKey: hash },
    src: "blob:one",
  };
  const retain = (
    img = master,
    old = hash,
    map = packet,
    phase = "maps",
    pending = true,
  ) => keepPendingMaps(phase, pending, old, map, img);
  assert(retain());
  assert(retain(master, hash, packet, "image"));
  assert(retain({ ...master, dataset: {}, src: "local" }, "local"));
  assert(!retain({ ...master, dataset: {}, src: "replacement" }, "local"));
  assert(
    !retain({ ...master, dataset: { originalKey: hash, originalPending: "" } }),
  );
  assert(!retain({ ...master, naturalHeight: 10 }));
  assert(!retain({ ...master, complete: false }));
  assert(!retain(master, hash, { ...packet, hash: "other" }));
  assert(!retain(master, hash, { ...packet, draft: true }));
  assert(!retain({ ...master, dataset: {} }, master.src, { ...packet, hash: null }));
  assert(!retain(master, hash, { ...packet, resources: { version: 1 } }));
  assert(!retain(master, hash, packet, "maps", false));
  assert(!retain(master, hash, packet, "image", false));
  assert(!retain(master, hash, null));
  assert(!retain(master, hash, { ...packet, revision: undefined }));
  assert(!retain(master, hash, { ...packet, native: false }));
  assert(
    !retain({ ...master, dataset: {}, src: "", currentSrc: "new" }, "old"),
  );
  for (const phase of [null, "gpu", "season"])
    assert(!retain(master, hash, packet, phase));
});
