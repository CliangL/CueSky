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

test("split master reports a hit only for already cached, verified bytes", async (t) => {
  const { alpineSource } = await import("../web/alpine-source.js");
  const original = Object.getOwnPropertyDescriptor(globalThis, "caches");
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "caches", original);
    else delete globalThis.caches;
  });
  let stored = data.slice(), removed = 0;
  const cache = {
    match: async () => stored && new Response(stored),
    delete: async () => { removed++; },
    put: async () => {},
    keys: async () => [],
  };
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: { open: async () => cache },
  });
  const requests = transport(t, () => new Response(data, { headers: png }));
  const load = async (cached) => {
    const result = await alpineSource(spec(data), signal);
    assert.equal(result.cached, cached);
    assert.deepEqual(new Uint8Array(await result.image.arrayBuffer()), data);
  };
  await load(true);
  assert.equal(requests.length, 0);
  stored[0] ^= 1;
  await load(false);
  assert.equal(removed, 1);
  stored = null;
  await load(false);
  assert.equal(requests.length, 2);
});

test("a provisional master hint belongs only to a matched, live read of this image", async (t) => {
  const { alpineSource } = await import("../web/alpine-source.js");
  const { checkingMaster } = await import("../web/landscape/master-upload.js");
  const original = Object.getOwnPropertyDescriptor(globalThis, "caches");
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "caches", original);
    else delete globalThis.caches;
  });
  let read;
  const cache = {
    match: async () => read && { arrayBuffer: () => read.promise },
    delete: async () => {},
    put: async () => {},
    keys: async () => [],
  };
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: { open: async () => cache },
  });
  const image = {};
  const requests = transport(t, () => {
    assert.equal(checkingMaster(image), undefined, "clear before network fallback");
    return new Response(data, { headers: png });
  });
  const old = new AbortController();
  const first = read = Promise.withResolvers();
  const cancelled = alpineSource(spec(data), old.signal, image);
  assert.equal(checkingMaster(image), undefined, "a lookup is not a match");
  await turn();
  assert.equal(checkingMaster(image), spec(data).hash);
  assert.equal(checkingMaster({}), undefined);
  old.abort();
  assert.equal(checkingMaster(image), undefined);
  read = Promise.withResolvers();
  const current = alpineSource(spec(data), signal, image);
  await turn();
  first.resolve(data);
  await assert.rejects(cancelled, { name: "AbortError" });
  assert.equal(checkingMaster(image), spec(data).hash, "old read cannot clear new hint");
  read.resolve(data);
  assert.equal((await current).cached, true);
  assert.equal(checkingMaster(image), undefined);
  read = Promise.withResolvers();
  const corrupt = alpineSource(spec(data), signal, image);
  await turn();
  assert.equal(checkingMaster(image), spec(data).hash);
  read.resolve(new Uint8Array(data.length));
  assert.equal((await corrupt).cached, false);
  read = null;
  assert.equal((await alpineSource(spec(data), signal, image)).cached, false);
  assert.equal(requests.length, 2);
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

test("native head starts require observed cache hits or fast transfers; progress, misses, stalls and teardown are bounded", async () => {
  const { preferNative } = await import("../web/landscape/opening-index.js");
  const hit = { transferSize: 0, decodedBodySize: 256, responseStatus: 200 };
  const miss = { ...hit, transferSize: 556 };
  const setup = (
    program = hit,
    master = hit,
    changes = {},
    split = false,
    entry = program,
    uploading,
    cacheKey,
    firstPart,
  ) => {
    const signal = new AbortController();
    let callback,
      alarm,
      stops = 0,
      calls = 0,
      ms = 0,
      now = 0,
      timers = 0;
    const origin = "https://example.invalid";
    const options = {
      location: { origin },
      performance: {
        now: () => now,
        getEntriesByName: (url) => [
          url === origin + "/api/files/" + "a".repeat(64) + "-part6-0.bin"
            ? firstPart
            : url === origin + "/api/files/a.jpg"
              ? master
              : url === origin + "/app.js"
                ? program
                : entry,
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
        timers++;
        alarm = fn;
        ms = delay;
        return 1;
      },
      clearTimeout() {
        alarm = null;
      },
    };
    const stage = preferNative(
      split ? { staticMaster: 16384000, hash: "a".repeat(64) } : { path: "/api/files/a.jpg" },
      origin + "/app.js",
      signal.signal,
      () => calls++,
      { ...options, ...changes },
      uploading,
      cacheKey,
    );
    return {
      signal,
      calls: () => calls,
      stage: (time) => {
        now = time;
        stage?.();
      },
      stops: () => stops,
      ms: () => ms,
      timers: () => timers,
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
  // This is a network transfer, not a cache hit. Never use a short
  // response or a zero-duration entry as evidence of high throughput.
  const quick = {
    responseStatus: 200,
    requestStart: 10,
    responseStart: 11,
    responseEnd: 16,
    encodedBodySize: 524288,
    decodedBodySize: 837012,
    transferSize: 524588,
  };
  for (const change of [
    { requestStart: 0 },
    { responseStart: 9 },
    { responseEnd: 11 },
    { responseStart: 35, responseEnd: 36 },
    { responseEnd: 210 },
    { responseStatus: 206 },
    { encodedBodySize: 2400 },
    { transferSize: 300 },
    { decodedBodySize: 0 },
    { workerStart: 1 },
  ]) {
    assert.equal(setup({ ...quick, ...change }, quick).calls(), 1);
  }
  assert.equal(setup(quick, null).calls(), 1);
  assert.equal(setup(quick, { ...quick, responseEnd: 450 }).calls(), 1);
  assert.equal(setup(hit, quick).calls(), 1);
  const renderer = { ...quick, encodedBodySize: 55000, transferSize: 55300 };
  assert.equal(setup(renderer, quick, {}, false, hit).calls(), 1);
  assert.equal(setup(renderer, quick, {}, false, null).calls(), 1);
  assert.equal(
    setup({ ...renderer, responseEnd: 200 }, quick, {}, false, quick).calls(),
    1,
  );
  // The split master was verified before the lazy renderer arrived, but
  // the new JS responses aren't cache hits. No map has finished yet.
  const queuedCode = {
    ...renderer,
    requestStart: 151.5,
    responseStart: 180.8,
    responseEnd: 181.3,
    encodedBodySize: 59197,
    decodedBodySize: 59197,
    transferSize: 59497,
  };
  const cacheKey = "a".repeat(64);
  const reopened = (key, module = queuedCode) =>
    setup(module, null, {}, true, quick, undefined, key);
  const allHits = reopened(cacheKey);
  assert.equal(allHits.calls(), 0, "verified cached master gets cache-only head start");
  allHits.emit(hit);
  assert.equal(allHits.calls(), 0);
  allHits.emit(quick);
  assert.equal(allHits.calls(), 1, "even a fast network map is a miss");
  const stalled = reopened(cacheKey);
  assert.equal(stalled.ms(), 400);
  stalled.alarm();
  assert.equal(stalled.calls(), 1);
  assert.equal(reopened().calls(), 1);
  assert.equal(reopened("b".repeat(64)).calls(), 1);
  assert.equal(reopened(cacheKey, { ...queuedCode, workerStart: 2 }).calls(), 1);
  assert.equal(reopened(cacheKey, { ...queuedCode, responseStatus: 404 }).calls(), 1);
  assert.equal(setup(queuedCode, hit, {}, false, quick, undefined, cacheKey).calls(), 1);
  const fast = setup(renderer, quick, {}, false, quick);
  assert.equal(fast.calls(), 0);
  fast.emit(quick);
  fast.emit(hit);
  assert.equal(fast.calls(), 0);
  fast.emit({ ...quick, responseEnd: 180 });
  assert.equal(fast.calls(), 1);
  assert.equal(fast.stops(), 1);
  const tiny = {
    ...quick,
    requestStart: 20,
    responseStart: 20.4,
    responseEnd: 20.4,
    transferSize: 4618,
    encodedBodySize: 4318,
    decodedBodySize: 4318,
  };
  const precision = setup(quick, quick);
  precision.emit(quick);
  const timers = precision.timers();
  precision.emit(tiny);
  assert.equal(precision.calls(), 0);
  assert.equal(precision.timers(), timers);
  precision.alarm();
  assert.equal(precision.calls(), 1);
  // Ambiguous tiny responses never establish the hint or extend its lease.
  assert.equal(setup(tiny, quick, {}, false, quick).calls(), 1);
  assert.equal(setup(quick, tiny).calls(), 1);
  const warm = setup();
  warm.emit(tiny);
  assert.equal(warm.calls(), 1);
  for (const change of [
    { responseStatus: 500 },
    { workerStart: 8 },
    { encodedBodySize: 0 },
    { requestStart: 0 },
    { responseStart: 60, responseEnd: 60 },
    { responseEnd: 19 },
    { transferSize: 300 },
    { encodedBodySize: 524288, transferSize: 524588 },
  ]) {
    const invalid = setup(quick, quick);
    invalid.emit({ ...tiny, ...change });
    assert.equal(invalid.calls(), 1);
  }
  // One high-throughput map may queue for the first byte. It cannot
  // establish speed, reset the stall timer or excuse a second outlier.
  const queued = {
    ...quick,
    encodedBodySize: 3311164,
    decodedBodySize: 3311164,
    transferSize: 3311464,
    responseStart: 28.2,
    responseEnd: 52.7,
  };
  const burst = setup(quick, quick);
  burst.emit(quick);
  const lease = burst.timers();
  burst.emit(queued);
  assert.equal(burst.calls(), 0, "single queued map started a second canvas");
  assert.equal(burst.timers(), lease);
  burst.emit(quick);
  assert.equal(burst.timers(), lease + 1);
  burst.emit(queued);
  assert.equal(burst.calls(), 1);
  assert.equal(burst.stops(), 1);
  const late = setup(quick, quick);
  late.emit(quick);
  late.emit(queued);
  late.alarm();
  assert.equal(late.calls(), 1);
  for (const unproven of [setup(), setup(quick, quick)]) {
    unproven.emit(hit);
    unproven.emit(queued);
    assert.equal(unproven.calls(), 1);
  }
  for (const change of [
    { responseEnd: 112 }, // below the entry-rate threshold including RTT
    { responseEnd: 28.2 },
    { workerStart: 1 },
    { responseStatus: 206 },
    { transferSize: 300 },
    { requestStart: 0 },
    { decodedBodySize: 0 },
  ]) {
    const trial = setup(quick, quick);
    trial.emit(quick);
    trial.emit({ ...queued, ...change });
    assert.equal(trial.calls(), 1);
  }
  // Previous completed bytes must independently sustain the entry rate
  // through a later ambiguous response. Never count the latter as progress.
  const wire = (requestStart, responseStart, responseEnd, bytes) => ({
    ...quick, requestStart, responseStart, responseEnd,
    encodedBodySize: bytes, decodedBodySize: bytes, transferSize: bytes + 300,
  });
  const measured = wire(649.7, 651.1, 652.5, 351098);
  const sameTick = wire(653.4, 654, 654, 32433);
  const details = wire(458.8, 478.3, 479.8, 531056);
  const before = wire(433.3, 434.6, 441.4, 3451954);
  const witness = (first, second, path = "/runtime/map/next.png") => {
    const trial = setup(quick, quick);
    trial.emit(first, "/runtime/map/first.png", first.responseEnd);
    if (first === measured) trial.emit(wire(653.1, 653.8, 654, 10415), "/runtime/map/tiny.png", 654);
    const timers = trial.timers();
    trial.emit(second, path, second.responseEnd);
    assert.equal(trial.timers(), timers);
    return trial;
  };
  for (const [first, second] of [[measured, sameTick], [before, details]]) {
    const trial = witness(first, second);
    assert.equal(trial.calls(), 0, "previous measured transfer still covers the gap");
    trial.emit(queued);
    assert.equal(trial.calls(), 1, "a second uncertain response must start the opening");
    const timeout = witness(first, second);
    timeout.alarm();
    assert.equal(timeout.calls(), 1);
    assert.equal(witness(first, second, "/runtime/map/first.png").calls(), 1);
  }
  for (const [first, second] of [
    [wire(600, 601, 602, 351098), sameTick], // stale
    [wire(650, 651, 653.5, 351098), sameTick], // overlap
    [wire(650, 651, 652, 90000), sameTick], // too small to establish a rate
    [measured, wire(653, 654, 654, 524288)], // implausible unmeasured body
    [measured, wire(654, 654, 654, 32433)],
    [measured, wire(653, 654, 653.9, 32433)],
    [measured, { ...sameTick, responseStatus: 206 }],
    [measured, { ...sameTick, workerStart: 1 }],
    [measured, { ...sameTick, transferSize: 300 }],
    [before, wire(445, 478, 480, 531056)], // low even at the map rate
  ]) assert.equal(witness(first, second).calls(), 1);
  // A queued tiny module is not evidence of a fast connection. An actual
  // subsequent public source transfer can independently establish that rate.
  const delayed = wire(146.7, 162.8, 163.3, 59228);
  const part = wire(191, 192.2, 211.9, 6291456);
  const fromPart = (item, code = delayed, main = quick) =>
    setup(code, null, {}, true, main, undefined, undefined, item);
  // The PNG request can be queued before the small renderer finishes;
  // its wire bytes must arrive later and pay for the entire interval.
  const queuedPart = wire(160, 164.7, 191.5, 6291456);
  const concurrent = fromPart(queuedPart);
  assert.equal(concurrent.calls(), 0, "only the wait for headers overlaps");
  assert.equal(concurrent.ms(), 400);
  concurrent.emit(quick);
  assert.equal(concurrent.calls(), 0);
  concurrent.emit(miss);
  assert.equal(concurrent.calls(), 1);
  for (const invalid of [
    { responseStart: 163.2 }, // actual body overlap
    { responseStart: 176.1 }, // slow first byte
    { responseEnd: 340 }, // fast in isolation, slow including the renderer
    { decodedBodySize: 6291455 },
    { workerStart: 1 },
    { responseStatus: 206 },
    { transferSize: 0 },
  ]) assert.equal(fromPart({ ...queuedPart, ...invalid }).calls(), 1);
  assert.equal(fromPart(queuedPart, queuedCode).calls(), 1);
  assert.equal(fromPart(queuedPart, delayed, hit).calls(), 1);
  const proven = fromPart(part);
  assert.equal(proven.calls(), 0, "measured master arrived after delayed code");
  proven.emit(quick);
  assert.equal(proven.calls(), 0);
  proven.emit(miss);
  assert.equal(proven.calls(), 1);
  for (const invalid of [
    hit, { ...part, responseStatus: 206 }, { ...part, workerStart: 1 },
    { ...part, encodedBodySize: 300 }, { ...part, transferSize: 0 },
    { ...part, requestStart: 155 }, { ...part, responseEnd: 401 },
    wire(400, 401, 407, 6291456),
  ]) assert.equal(fromPart(invalid).calls(), 1);
  assert.equal(fromPart(part, delayed, hit).calls(), 1);
  assert.equal(fromPart(part, { ...delayed, workerStart: 1 }).calls(), 1);
  assert.equal(fromPart(part, queuedCode).calls(), 1);
  // Season downloads start only after the verified packet is staged. One
  // real transition counts, repeated render ticks cannot restart the clock.
  let active = false;
  const phases = setup(quick, quick, {}, false, quick, () => active);
  phases.emit(quick, "/runtime/map/details", 330);
  const beforeStage = phases.timers();
  phases.stage(360);
  assert.equal(phases.timers(), beforeStage);
  active = true;
  phases.stage(500);
  phases.stage(660);
  assert.equal(phases.timers(), beforeStage + 1);
  assert.equal(phases.ms(), 400);
  active = false;
  phases.emit(quick, "/runtime/map/season", 770);
  assert.equal(phases.ms(), 230);
  phases.stage(990);
  phases.alarm();
  assert.equal(phases.calls(), 1);
  active = true;
  phases.stage(1001);
  assert.equal(phases.calls(), 1);
  const failedSeason = setup(quick, quick, {}, false, quick, () => true);
  failedSeason.stage(390);
  failedSeason.emit(miss);
  assert.equal(failedSeason.calls(), 1);
  const mixed = setup(quick, hit);
  assert.equal(mixed.calls(), 0);
  mixed.signal.abort();
  mixed.alarm();
  assert.equal(mixed.calls(), 0);
  const split = setup(quick, null, {}, true);
  assert.equal(split.calls(), 0);
  assert(split.ms() > 0 && split.ms() <= 400);
  split.alarm();
  assert.equal(split.calls(), 1);
  const staging = setup(quick, quick, {}, false, quick, () => true);
  staging.emit(quick);
  staging.alarm();
  assert.equal(staging.calls(), 0);
  assert(staging.ms() > 0 && staging.ms() <= 400);
  staging.alarm();
  assert.equal(staging.calls(), 1);
  const stop = setup(hit, hit, {}, false, hit, () => true);
  stop.alarm();
  stop.signal.abort();
  stop.alarm();
  assert.equal(stop.calls(), 0);
  assert.equal(stop.stops(), 1);
  const slow = setup(miss, miss, {}, false, miss, () => true);
  assert.equal(slow.calls(), 1);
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

test("a verified full cache hit does not race the final GPU fence with an opening", async () => {
  const { preferNative } = await import("../web/landscape/opening-index.js");
  const origin = "https://example.invalid";
  const hash = "a".repeat(64);
  const part = 6 * 1024 ** 2;
  const map = { hash, staticMaster: 18000000,
    resources: { maps: { first: { hash, bytes: part + 42 } } },
  };
  function afterFence({ current = hash, seasonId, uploading = true, second, maps } = {}) {
    let timer, calls = 0;
    const hit = (decodedBodySize) => ({ responseStatus: 200, transferSize: 0, decodedBodySize });
    const lookup = new Map([
      [origin + "/app.js", hit(222)],
      [origin + "/runtime/map/" + hash + "-part6-0.bin", hit(part)],
      [origin + "/runtime/map/" + hash + "-part6-1.bin", second === undefined ? hit(42) : second],
    ]);
    const host = {
      location: { origin },
      performance: { now: () => 0, getEntriesByName: (path) => [lookup.get(path)] },
      PerformanceObserver: class { observe() {} disconnect() {} },
      setTimeout(fn) { timer = fn; return 1; },
      clearTimeout() { timer = null; },
    };
    const stage = preferNative(
      { ...map, seasonId, ...(maps && { resources: { maps } }) },
      origin + "/app.js", new AbortController().signal, () => calls++, host, () => uploading,
    );
    stage(current);
    timer?.();
    timer?.();
    return calls;
  }
  assert.equal(afterFence(), 0, "native cache hit displaced by slow GPU");
  for (const change of [
    { current: "different" }, { seasonId: "pending" }, { uploading: false },
    { maps: {} }, { maps: { invalid: { hash, bytes: -1 } } }, { second: null },
    { second: { responseStatus: 200, transferSize: 342, decodedBodySize: 42 } },
    { second: { responseStatus: 200, transferSize: 0, decodedBodySize: 41 } },
    { second: { responseStatus: 206, transferSize: 0, decodedBodySize: 42 } },
  ]) assert.equal(afterFence(change), 1, "partial or unproven cache must retain the fallback");
});

test("only measured high-throughput startup code can skip speculative loading", async () => {
  const { fastCatalogue } = await import("../web/landscape/opening-index.js");
  assert.equal(fastCatalogue({}), false);
  const fastEntry = {
    responseStatus: 200,
    requestStart: 1,
    responseStart: 2,
    responseEnd: 4,
    encodedBodySize: 512000,
    transferSize: 512300,
    decodedBodySize: 768000,
  };
  const timing = (entry) => ({ getEntriesByName: () => [entry] });
  assert.equal(fastCatalogue(timing(fastEntry)), true);
  assert.equal(fastCatalogue(timing({ ...fastEntry, responseEnd: 14 })), true);
  assert.equal(fastCatalogue(timing({ ...fastEntry, responseEnd: 24 })), false);
  assert.equal(
    fastCatalogue(timing({ ...fastEntry, responseEnd: 171 })),
    false,
  );
  assert.equal(fastCatalogue(timing({ ...fastEntry, transferSize: 0 })), false);
  assert.equal(
    fastCatalogue({
      getEntriesByName() {
        throw Error();
      },
    }),
    false,
  );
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
  for (const phase of ["gpu", "season", null]) {
    assert(keepPendingMaps(phase, false, hash, packet, master, true));
    assert(!keepPendingMaps(phase, false, "other", packet, master, true));
    assert(!keepPendingMaps(phase, false, hash, packet, { ...master, naturalWidth: 20 }, true));
    assert(!keepPendingMaps(phase, false, hash, packet, { ...master, complete: false }, true));
  }
  assert(retain(master, hash, packet, "surfaces"));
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

test("a fresh search intent or edit can yield the initial context probe, never the running renderer", async () => {
  const { firstProbe } = await import("../web/landscape/loader.js");
  for (const edit of [-Infinity, undefined, 10, 102]) {
    const defer = firstProbe();
    assert.equal(defer(() => edit, 100), false);
    assert.equal(defer(() => 110, 111), false);
  }
  assert.equal(firstProbe()(undefined, 100), false);
  const defer = firstProbe();
  assert.equal(defer(() => 85, 100), true);
  assert.equal(defer(() => { throw Error("should not read again"); }, 120), false);
  assert.equal(defer(() => 130, 131), false);
});

async function materialGraph() {
  // Only replace the bundler's raw-text import, not the material selector.
  const { registerHooks } = await import("node:module");
  const { readFileSync } = await import("node:fs");
  const hooks = registerHooks({
    load(url, context, next) {
      if (!url.endsWith(".glsl?raw")) return next(url, context);
      const text = readFileSync(new URL(url), "utf8");
      return { format: "module", shortCircuit: true, source: `export default ${JSON.stringify(text)}` };
    },
  });
  try {
    const { graph } = await import("../web/landscape/material.js");
    return { ...graph, riverLibrary: await import("../web/landscape/river-material.js") };
  } finally {
    hooks.deregister();
  }
}

test("registered water borrows a sky pass only with an enabled, visible river", async () => {
  const graph = await materialGraph();
  const river = {
    ...graph, directionalDusk: true, photoSky: true, riverLight: true, waterLight: true,
    channel: { water: { flow: {} }, resources: { camera: { horizon: 0.43 } } },
  };
  const gl = { bindBufferBase() {}, bufferData() {}, bindBuffer() {} };
  function probe(flags) {
    const sources = [];
    const selected = { ...river, ...flags }.configure();
    const pipeline = selected.create({
      gl, dispose: [], own: () => ({}), program: (src) => sources.push(src),
    });
    return {
      probes: sources.filter(src => src.includes("out vec4 skyBeforeExposure;")).length,
      river: sources.at(-1).includes("#define RIVER_SKY_LIGHT"),
      cpuReadback: !!pipeline.skyView,
    };
  }
  assert.deepEqual(probe({}), { probes: 1, river: true, cpuReadback: false });
  for (const name of ["channel", "directionalDusk", "photoSky", "waterLight", "riverLight"])
    assert.deepEqual(probe({ [name]: false }),
      { probes: 0, river: false, cpuReadback: false }, name);
  assert.deepEqual(probe({ sampleSky: true }), { probes: 1, river: true, cpuReadback: true });
  assert.deepEqual(probe({ directionalDusk: false, sampleSky: true, duskProbeOnly: true }),
    { probes: 0, river: false, cpuReadback: false });
});

test("V2 visibility redistributes baked air without replaying the calibrated receiver pass", async () => {
  const graph = await materialGraph();
  const photo = { ...graph, photoSky: true, distanceHaze: true, directionalDusk: true };
  const active = photo.configure();
  assert.match(active.sky, /#define DIRECTIONAL_DUSK/);
  assert.match(active.sky, /#define DEPTH_ONLY_AIR/);
  assert.doesNotMatch(active.sky, /#define PHOTO_AERIAL_SEGMENT/);
  const density = (visibility) => active.aerial.update({ visibility }, { mist: 0 }).airOptics[0];
  assert(density(3100) > density(24000));
  const calibrated = { update() {} };
  const full = { ...photo, aerial: calibrated }.configure();
  assert.equal(full.aerial, calibrated);
  assert.equal(full.distanceHaze, false);
  assert.doesNotMatch(full.sky, /#define DEPTH_ONLY_AIR/);
  assert.equal({ ...photo, photoSky: false }.configure().aerial, undefined);
  const fallback = graph.configure();
  assert.equal(fallback.aerial, undefined);
  assert.doesNotMatch(fallback.sky, /uniform (SkyScattering|GroundRadiance)|#define (DIRECTIONAL_DUSK|DEPTH_ONLY_AIR)/);
  assert.doesNotMatch(graph.sky, /#define DIRECTIONAL_DUSK/);
});

test("lake target selection precedes every shader and retains the non-float fallback", async () => {
  const graph = await materialGraph();
  function programs(flags, supported) {
    const sources = [], blocks = [], bindings = [];
    const neutral = {};
    let checks = 0;
    const gl = {
      UNIFORM_BUFFER: 0x8a11,
      STATIC_DRAW: 0x88e4,
      bindBufferBase(target, index, buffer) {
        assert.equal(target, this.UNIFORM_BUFFER);
        assert.equal(buffer, neutral);
        blocks.push(index);
      },
      bufferData(target, size, usage) {
        assert.equal(target, this.UNIFORM_BUFFER);
        assert.equal(usage, this.STATIC_DRAW);
        assert.equal(bindings.at(-1), neutral);
        assert.equal(size, 16384);
      },
      bindBuffer(target, buffer) {
        assert.equal(target, this.UNIFORM_BUFFER);
        bindings.push(buffer);
      },
      getExtension(name) {
        assert.equal(name, "EXT_color_buffer_float");
        assert.equal(sources.length, 0, "late float check");
        checks++;
        return supported ? {} : null;
      },
    };
    graph.create.call({ ...graph, ...flags }, {
      gl, dispose: [],
      own: (kind) => kind === "Buffer" ? neutral : {},
      program: (src) => sources.push(src),
    });
    assert.deepEqual(bindings, flags.directionalDusk ? [neutral, null] : []);
    assert.deepEqual(blocks, flags.directionalDusk ? [0, 1] : [],
      "only the directional sky needs scattering buffers");
    assert.equal(checks, flags.splitLake || flags.openRain ? 1 : 0);
    return sources;
  }
  const ordinary = programs({}, true);
  assert.equal(ordinary.length, 3);
  assert.equal(programs({ directionalDusk: true }, true).length, 3);
  for (const variant of ["openRain", "splitLake"]) {
    const flags = { [variant]: true };
    assert.deepEqual(programs(flags, false), ordinary);
    const enabled = programs(flags, true);
    assert.equal(enabled.length, 5);
    assert.deepEqual(enabled.slice(0, 2), ordinary.slice(0, 2));
    if (flags.openRain) {
      assert.equal(enabled[2], ordinary[2]);
      assert(enabled[4].startsWith("#define OPEN_RAIN_LAKE\n"));
    } else {
      assert(enabled[3].startsWith("#define LAKE_SPLIT\n"));
      assert(enabled[4].startsWith("#define LAKE_MIST\n"));
    }
  }
});

test("a verified master bitmap is borrowed once by its exact image and always released", async () => {
  const { primeMaster, uploadMaster } = await import("../web/landscape/master-upload.js");
  const image = { src: "blob:test", naturalWidth: 12, naturalHeight: 8 };
  const blob = new Blob([data], { type: "image/png" });
  let closed = 0;
  const bitmap = { width: 12, height: 8, close() { closed++; } };
  const decode = async (source) => {
    assert.equal(source, blob);
    return bitmap;
  };
  const read = (source) => source;
  const stop = primeMaster(image, image.src, blob, decode);
  await turn();
  assert.equal(uploadMaster(image, read), bitmap);
  assert.equal(closed, 1);
  stop();
  assert.equal(uploadMaster(image, read), image);
  assert.equal(closed, 1);
  primeMaster(image, image.src, blob, decode);
  await turn();
  assert.throws(() => uploadMaster(image, () => { throw Error("upload error"); }), /upload error/);
  assert.equal(closed, 2);
  for (const change of [{ src: "blob:next" }, { naturalHeight: 9 }, { currentSrc: "blob:other" }]) {
    const target = { ...image };
    primeMaster(target, target.src, blob, decode);
    await turn();
    Object.assign(target, change);
    assert.equal(uploadMaster(target, read), target);
  }
  assert.equal(closed, 5);
});

test("an optional decode cannot block native upload, survive cancellation or replace a newer source", async () => {
  const { primeMaster, uploadMaster } = await import("../web/landscape/master-upload.js");
  const img = { src: "blob:early", naturalWidth: 12, naturalHeight: 8 };
  const blob = new Blob([data], {type:"image/png"});
  let closed = 0;
  const decode = async () => ({ width: 12, height: 8, close() { closed++; } });
  const read = (source) => source;
  const cancel = primeMaster(img, img.src, blob, decode);
  cancel();
  await turn();
  assert.equal(closed, 1);
  primeMaster(img, img.src, blob, decode);
  assert.equal(uploadMaster(img, read), img);
  await turn();
  assert.equal(closed, 2);
  const old = primeMaster(img, img.src, blob, decode);
  img.src = "blob:late";
  const stop = primeMaster(img, img.src, blob, decode);
  await turn();
  old();
  assert.equal(closed, 3);
  assert.notEqual(uploadMaster(img, read), img);
  stop();
  assert.equal(closed, 4);
  for (const fail of [null, () => {throw Error("not supported");}, async () => {throw Error("decode");}]) {
    primeMaster(img, img.src, blob, fail)?.();
    await turn();
    assert.equal(uploadMaster(img, read), img);
  }
});

test("a verified bitmap expires even when a stalled renderer never uploads", async (t) => {
  const { primeMaster, uploadMaster } = await import("../web/landscape/master-upload.js");
  const img = { src: "blob:idle", naturalWidth: 12, naturalHeight: 8 };
  let closed = 0;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stop = primeMaster(img, img.src, new Blob([data]), async () => ({
    width: 12, height: 8, close() { closed++; },
  }));
  await turn();
  t.mock.timers.tick(2000);
  assert.equal(closed, 1);
  assert.equal(uploadMaster(img, (source) => source), img);
  stop();
  assert.equal(closed, 1);
});
