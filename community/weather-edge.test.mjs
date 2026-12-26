import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildWorker } from "./build.mjs";
import { createCueServer } from "./server.mjs";
import { weatherEdge } from "../preview/full/weather-edge.js";
import { demoApi } from "../preview/full/runtime.js";
import { weatherStore, weatherReceivedAt } from "../web/weatherStore.js";

const hour = 3600000;
const base = Date.parse("2026-01-01T00:00:00Z");
const city = "30.27,120.16";
const other = "30.67,104.06";
const agent = "Test/1 (https://example.com/)";
const request = (grid = city, method = "GET") => {
  const [lat, lon] = grid.split(",");
  return new Request(
    "http://localhost/api/weather?lat=" + lat + "&lon=" + lon,
    { method },
  );
};
function model(start = base) {
  return {
    properties: {
      meta: { updated_at: new Date(start).toISOString() },
      timeseries: Array.from({ length: 24 }, (_, i) => ({
        time: new Date(start + i * hour).toISOString(),
        data: {
          instant: { details: { air_temperature: i } },
          next_1_hours: { summary: { symbol_code: "clearsky_day" } },
        },
      })),
    },
  };
}
function setup(t, provider, allowed = new Set([city, other])) {
  for (const key of ["CUESKY_USER_AGENT", "CUESKY_WEATHER_SOURCE", "CUESKY_PUBLIC_RELEASE"]) {
    const previous = process.env[key];
    delete process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  let now = base;
  t.mock.method(Date, "now", () => now);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push({ url, opts });
    return provider(url, opts);
  });
  return {
    calls,
    worker: weatherEdge(allowed, agent, "met-norway"),
    advance: (ms) => (now += ms),
  };
}
const reason = (res) => res.headers.get("X-CueSky-Weather");

test("MET requires contact and invalid contact, cities and methods stay offline", async (t) => {
  const { calls, worker } = setup(t, () => assert.fail());
  process.env.CUESKY_WEATHER_SOURCE = "met-norway";
  const local = weatherEdge(new Set([city]));
  assert.equal(local.enabled, false);
  assert.equal(reason(await local.fetch(request())), "missing-contact");
  const invalid = weatherEdge(new Set([city]), agent, "unknown");
  assert.equal(invalid.enabled, false);
  assert.equal(reason(await invalid.fetch(request())), "invalid-source");
  process.env.CUESKY_USER_AGENT = "bad\nvalue";
  for (const source of ["open-meteo", "met-norway"])
    assert.equal(reason(await weatherEdge(new Set([city]), agent, source).fetch(request())), "invalid-contact");
  assert.equal((await worker.fetch(request("0,0"))).status, 400);
  assert.equal((await worker.fetch(request(city, "HEAD"))).status, 405);
  assert.equal(calls.length, 0);
});

test("a malformed MET response keeps the provider minimum interval and then recovers", async (t) => {
  const { calls, worker, advance } = setup(t, (url) =>
    Response.json(url.hostname === "api.met.no" && calls.length > 1 ? model() : {}),
  );
  const broken = await worker.fetch(request());
  assert.equal(broken.status, 503);
  assert.equal(broken.headers.get("Retry-After"), "10800");
  advance(3 * hour - 1000);
  assert.equal((await worker.fetch(request())).headers.get("Retry-After"), "1");
  assert.equal(calls.length, 1);
  advance(1000);
  assert.equal((await (await worker.fetch(request())).json()).temperature_2m, 3);
});

test("release agent, shared requests, expiry and conditional revalidation preserve fresh hours", async (t) => {
  const modified = new Date(base).toUTCString();
  let forecasts = 0;
  const { calls, worker, advance } = setup(t, (url) => {
    if (url.hostname === "power.larc.nasa.gov")
      return Response.json({
        header: { time_standard: "UTC" },
        properties: {
          parameter: {
            T2M: Object.fromEntries(
              Array.from({ length: 24 }, (_, i) => [
                new Date(base - (32 - i) * hour)
                  .toISOString()
                  .slice(0, 13)
                  .replace(/[-T]/g, ""),
                3,
              ]),
            ),
          },
        },
      });
    if (forecasts++) return new Response(null, { status: 304 });
    return Response.json(model(), {
      headers: {
        "Last-Modified": modified,
        Expires: new Date(base + 4 * hour).toUTCString(),
      },
    });
  });
  assert.equal(worker.enabled, true);
  const pair = await Promise.all([
    worker.fetch(request()),
    worker.fetch(request()),
  ]);
  assert.deepEqual((await pair[0].json()).history, [
    { date: "2025-12-31", mean: 3 },
  ]);
  assert.equal((await pair[1].json()).temperature_2m, 0);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].opts.headers["User-Agent"], agent);
  assert.equal(calls[0].url.hostname, "api.met.no");
  assert.equal(calls[0].url.search, "?lat=30.27&lon=120.16");
  advance(3 * hour);
  assert.equal(
    (await (await worker.fetch(request())).json()).temperature_2m,
    3,
  );
  assert.equal(calls.length, 2);
  advance(hour);
  assert.equal(
    (await (await worker.fetch(request())).json()).temperature_2m,
    4,
  );
  assert.equal(calls[2].opts.headers["If-Modified-Since"], modified);
  advance(3 * hour - 1);
  assert.equal((await worker.fetch(request())).status, 200);
  assert.equal(calls.length, 3);
});

test("operator contact overrides default, and history failure never suppresses a forecast", async (t) => {
  const { calls } = setup(t, (url) =>
    url.hostname === "api.met.no"
      ? Response.json(model())
      : new Response(null, { status: 429 }),
  );
  process.env.CUESKY_USER_AGENT = "Operator/2 (https://example.com/)";
  process.env.CUESKY_WEATHER_SOURCE = "met-norway";
  const worker = weatherEdge(new Set([city, other]), agent);
  for (const grid of [city, other]) {
    const data = await (await worker.fetch(request(grid))).json();
    assert.equal(data.source, "met-norway");
    assert.equal(data.history, undefined);
  }
  assert.equal(
    calls[0].opts.headers["User-Agent"],
    process.env.CUESKY_USER_AGENT,
  );
  assert.equal(calls.length, 3);
});

test("429 blocks other cities, honors Retry-After, and does not request history", async (t) => {
  const { calls, worker, advance } = setup(
    t,
    () =>
      new Response(null, {
        status: 429,
        headers: { "Retry-After": new Date(base + 2 * hour).toUTCString() },
      }),
  );
  assert.equal((await worker.fetch(request())).status, 429);
  advance(hour);
  const res = await worker.fetch(request(other));
  assert.equal(reason(res), "upstream-429");
  assert.equal(res.headers.get("Retry-After"), "3600");
  assert.equal(calls.length, 1);
  advance(hour);
  await worker.fetch(request());
  assert.equal(calls.length, 2);
});

test("burst protection applies across cities and refuses redirects to other services", async (t) => {
  const grids = Array.from({ length: 5 }, (_, i) => 30 + i + ".00,120.00");
  const { calls, worker } = setup(
    t,
    () => Response.redirect("https://example.com/"),
    new Set(grids),
  );
  const replies = await Promise.all(
    grids.map((grid) => worker.fetch(request(grid))),
  );
  assert.equal(replies[4].status, 429);
  assert.equal(calls.length, 4);
  assert.ok(
    calls.every(
      ({ url, opts }) =>
        url.hostname === "api.met.no" && opts.redirect === "manual",
    ),
  );
});

test("upstream outage serves explicitly stale forecasts only while the model is usable", async (t) => {
  let first = true;
  const { worker, advance } = setup(t, () => {
    if (!first) throw Error("offline");
    first = false;
    return Response.json(model());
  });
  assert.equal((await worker.fetch(request())).status, 200);
  advance(3 * hour);
  const stale = await worker.fetch(request());
  assert.equal((await stale.json()).stale, true);
  assert.equal(stale.headers.get("Cache-Control"), "no-store");
  advance(16 * hour);
  assert.equal((await worker.fetch(request())).status, 503);
});

const flush = () => new Promise((ok) => setImmediate(ok));
test("disabled, missing contact and denied service do not loop on remount or online", async (t) => {
  let calls = 0,
    reason = "disabled";
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response(null, {
      status: 503,
      headers: { "X-CueSky-Weather": reason },
    });
  });
  const page = new EventTarget();
  page.defaultView = new EventTarget();
  const store = weatherStore((key) => demoApi("weather?" + key), page);
  for (const [key, label] of [
    ["disabled", "已关闭"],
    ["missing-contact", "未配置"],
    ["upstream-403", "请求被拒"],
  ]) {
    reason = key;
    const stop = store.subscribe(key, () => {});
    await flush();
    assert.equal(store.state(key).notice.label, label);
    assert.equal(store.snapshot(key), null);
    stop();
    t.after(store.subscribe(key, () => {}));
    page.defaultView.dispatchEvent(new Event("online"));
    await store.retry(key);
  }
  assert.equal(calls, 3);
});

test("a timed upstream-403 retries once per visible subscribed city at expiry", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: base });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1)
      return new Response(null, {
        status: 503,
        headers: { "X-CueSky-Weather": "upstream-403", "Retry-After": "10800" },
      });
    return Response.json({ source: "open-meteo", mode: "晴天", temperature_2m: 0 });
  });
  const page = new EventTarget();
  const store = weatherStore((key) => demoApi("weather?" + key), page);
  t.after(store.subscribe(city, () => {}));
  t.after(store.subscribe(city, () => {}));
  await flush();
  t.mock.timers.tick(3 * hour - 1);
  await store.retry(city);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(calls, 2);
  assert.equal(store.state(city).notice, undefined);
  assert.equal(store.snapshot(city).temperature_2m, 0);
});

test("the browser honors Retry-After, pauses after three retries, expires stale data and resumes manually", async (t) => {
  let now = base,
    calls = 0;
  const page = new EventTarget();
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1 || calls === 6)
      return Response.json({
        source: "met-norway",
        temperature_2m: 0,
        mode: "晴天",
      });
    return new Response(null, {
      status: 429,
      headers: { "Retry-After": "60" },
    });
  });
  const store = weatherStore(
    (key) => demoApi("weather?" + key),
    page,
    () => now,
  );
  t.after(store.subscribe(city, () => {}));
  await flush();
  await store.retry(city);
  assert.equal(store.snapshot(city).stale, true);
  assert.equal(weatherReceivedAt(store.snapshot(city)), base);
  assert.equal(store.state(city).notice.retry, false);
  await store.retry(city);
  assert.equal(calls, 2);
  for (let i = 0; i < 5; i++) {
    now += 20 * 60000;
    page.dispatchEvent(new Event("visibilitychange"));
    await flush();
  }
  assert.equal(calls, 5);
  assert.equal(store.state(city).live, null);
  assert.equal(store.state(city).notice.retry, true);
  await store.retry(city);
  assert.equal(store.state(city).notice, undefined);
  assert.equal(store.snapshot(city).temperature_2m, 0);
});

test("session rejection pauses weather until the desktop subscribes again after login", async (t) => {
  for (const status of [401, 403]) {
    let calls = 0;
    const store = weatherStore(async () => {
      if (!calls++) throw Object.assign(Error("sign in"), {status});
      return { mode: "晴天", temperature_2m: 0 };
    }, new EventTarget());
    const stop = store.subscribe(city, () => {});
    await flush();
    assert.equal(store.state(city).notice.label, "请登录");
    await store.retry(city);
    assert.equal(calls, 1);
    stop();
    t.after(store.subscribe(city, () => {}));
    await flush();
    assert.equal(calls, 2);
    assert.equal(store.snapshot(city).temperature_2m, 0);
    assert.equal(store.state(city).notice, undefined);
  }
});

test("the generated Pages module loads without Node globals and respects the build contact", async (t) => {
  const { calls } = setup(t, () => Response.json({
    timezone: "Asia/Shanghai",
    current: { weather_code: 1, temperature_2m: 0, time: "2026-01-01T08:00" },
  }));
  for (const release of [false, true]) {
    process.env.CUESKY_PUBLIC_RELEASE = release ? "1" : "0";
    const source = "const process = undefined, globalThis = {};\n" + await buildWorker();
    const { default: worker } = await import("data:text/javascript," + encodeURIComponent(source));
    assert.equal(worker.enabled, true);
    const reply = await worker.fetch(request());
    assert.equal((await reply.json()).source, "open-meteo");
    assert.equal(calls.length, release ? 2 : 1);
    const { url, opts } = calls.at(-1);
    assert.equal(url.origin, "https://api.open-meteo.com");
    assert.equal(opts.headers["User-Agent"].includes("github.com/CliangL/CueSky/issues"), release);
  }
});

test("both Compose variants inherit the worker default and forward explicit choices", async () => {
  for (const file of ["compose.yaml", "compose.release.yaml"]) {
    const compose = await readFile(new URL(file, import.meta.url), "utf8");
    assert.match(compose, /^ +CUESKY_WEATHER_SOURCE: "\$\{CUESKY_WEATHER_SOURCE:-\}"$/m);
    assert.match(compose, /^ +CUESKY_WEATHER: "\$\{CUESKY_WEATHER:-on\}"$/m);
  }
});

test("the standalone weather route preserves disabled, rate limit and retry metadata", async (t) => {
  const localFetch = globalThis.fetch;
  const { calls } = setup(
    t,
    () =>
      new Response(null, {
        status: 429,
        headers: { "Retry-After": "180" },
      }),
  );
  const root = await mkdtemp(join(tmpdir(), "cuesky-weather-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  // Standard packages provide their own contact. Neither desktop users
  // nor preview visitors should have to configure a provider.
  process.env.CUESKY_PUBLIC_RELEASE = "1";
  await writeFile(join(root, "package.json"), '{"type":"module"}');
  await writeFile(join(root, "_worker.js"), await buildWorker());
  for (const [weather, accountsEnabled] of [[false, true], [true, false], [true, true]]) {
    const server = await createCueServer({
      root,
      ...(weather ? {} : { weather: false }),
      accountsEnabled,
      dataDir: join(root, "data"),
      feed: "off",
      builtinFile: null,
      loadLibrary: async () => null,
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const origin = "http://127.0.0.1:" + server.address().port;
      if (accountsEnabled) {
        const system = await localFetch(origin + "/api/system");
        assert.equal((await system.json()).weather, weather);
      }
      const response = await localFetch(origin + "/api/weather?lat=30.27&lon=120.16");
      assert.equal(response.status, weather ? 429 : 503);
      assert.equal(reason(response), weather ? "upstream-429" : "disabled");
      assert.equal(response.headers.get("Retry-After"), weather ? "180" : null);
      assert.equal(
        response.headers.get("Cache-Control"),
        accountsEnabled && weather ? "private, no-store" : "no-store",
      );
      assert.equal((await response.json()).reason, reason(response));
      assert.equal(calls.length, Number(weather));
      if (weather) assert.equal(calls[0].url.hostname, "api.open-meteo.com");
    } finally {
      await new Promise((done) => server.close(done));
    }
  }
});

test("MET keeps raw symbols and separates an hourly amount from a six-hour summary", async () => {
  const { modelWeather } = await import("../preview/full/weather.js");
  for (const [symbol, mode] of [
    ["fair_night", "晴间多云"],
    ["partlycloudy_day", "多云"],
    ["unrecognised", "未知"],
    ["cloudy", "阴天"],
    ["heavyrain", "下雨"],
    ["snow", "下雪"],
    ["rainshowersandthunder_day", "闪电"],
    ["snowshowersandthunder_day", "下雪"],
    ["heavysnowandthunder", "下雪"],
    ["lightssnowshowersandthunder_night", "下雪"],
    ["lightssleetshowersandthunder_day", "下雪"],
  ]) {
    const body = model(),
      data = body.properties.timeseries[0].data;
    data.next_6_hours = {
      summary: { symbol_code: symbol },
      details: { precipitation_amount: 99 },
    };
    delete data.next_1_hours;
    const r = modelWeather(body, base);
    assert.equal(r.rawCode, symbol);
    assert.equal(r.mode, mode);
    assert.equal(r.validAtMs, base);
    assert.equal(r.summarySeconds, 21600);
    assert.equal(r.precipitation, undefined);
    assert.equal(r.accumulation, undefined);
    data.next_1_hours = {
      summary: { symbol_code: symbol },
      details: { precipitation_amount: 0 },
    };
    const hourly = modelWeather(body, base);
    assert.equal(hourly.summarySeconds, 3600);
    assert.equal(hourly.accumulation, "following");
    assert.equal(hourly.precipitation, 0);
  }
});

test("only 400/422 may downgrade the Open-Meteo query and cached results retain the detail", async (t) => {
  const failures = [400];
  const { calls, advance } = setup(t, () =>
    failures.length
      ? new Response(null, { status: failures.shift() })
      : Response.json({
          timezone: "Asia/Shanghai",
          current: { weather_code: 1, temperature_2m: 0, time: "2026-01-01T08:00" },
        }),
  );
  const worker = weatherEdge(new Set([city, other]), agent, "open-meteo");
  for (const [grid, detail] of [[city, "layers"], [other, "basic"]]) {
    advance(1001);
    if (detail === "basic") failures.push(422, 400);
    for (let i = 0; i < 2; i++)
      assert.equal((await (await worker.fetch(request(grid))).json()).detail, detail);
  }
  assert.equal(calls.length, 5);
  advance(900000);
  failures.push(500);
  const stale = await (await worker.fetch(request())).json();
  assert.equal(stale.stale, true);
  assert.equal(stale.detail, "layers");
  assert.equal(calls.length, 6);
});

test("a provider retry deadline takes precedence over a query downgrade", async (t) => {
  const { calls } = setup(t, () =>
    new Response(null, { status: 422, headers: { "Retry-After": "180" } }),
  );
  const worker = weatherEdge(new Set([city]), agent, "open-meteo");
  for (let i = 0; i < 2; i++) {
    const response = await worker.fetch(request());
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("Retry-After"), "180");
  }
  assert.equal(calls.length, 1);
});

test("unconfigured self-hosts use the full Open-Meteo model with cache, allowlist and no provider switching", async (t) => {
  const { calls, advance } = setup(t, (url, opts) => {
    assert.equal(url.origin, "https://api.open-meteo.com");
    assert.equal(opts.redirect, "manual");
    const fields = url.searchParams.get("current").split(",");
    for (const field of [
      "wind_direction_300hPa",
      "wind_speed_600hPa",
      "direct_radiation_instant",
      "visibility",
      "snow_depth",
    ])
      assert.ok(fields.includes(field));
    if (calls.length > 1)
      return new Response(null, {
        status: 429,
        headers: { "Retry-After": "3600" },
      });
    return Response.json({
      timezone: "Asia/Shanghai",
      current: {
        weather_code: 1,
        temperature_2m: 0,
        cloud_cover: 43,
        time: "2026-01-01T08:00",
        interval: 900,
        wind_speed_300hPa: 190,
      },
    });
  });
  const allowed = new Set([city, other]);
  const worker = weatherEdge(allowed);
  assert.equal((await worker.fetch(request("0,0"))).status, 400);
  assert.equal(
    (await weatherEdge(allowed, agent, "other").fetch(request())).status,
    503,
  );
  assert.equal(calls.length, 0);
  const [a, b] = await Promise.all([
    worker.fetch(request()),
    worker.fetch(request()),
  ]);
  const first = await a.json();
  assert.deepEqual(await b.json(), first);
  assert.equal(first.mode, "晴间多云");
  assert.equal(first.wind_speed_300hPa, 190);
  advance(14 * 60000);
  assert.deepEqual(await (await worker.fetch(request())).json(), first);
  assert.equal(calls.length, 1);
  advance(60000);
  assert.equal((await (await worker.fetch(request())).json()).stale, true);
  assert.equal((await worker.fetch(request(other))).status, 429);
  advance(45 * 60000);
  assert.notEqual((await worker.fetch(request())).status, 200);
  assert.equal(calls.length, 2);
});
