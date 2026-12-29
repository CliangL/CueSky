import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createEnvironment,
  createEnvironmentTrack,
} from "../web/environment.js";
import { climate } from "../web/landscape/climate.js";
import { calendarDay, previewReading } from "../web/previewConditions.js";
import {
  createCitySchedule,
  cityInstant,
} from "../web/landscape/city-schedule.js";

const M = 60000;
const H = 60 * M;
const site = (lat, lon, zone = "Asia/Shanghai") => ({ lat, lon, zone });
const west = site(39.47, 75.99);
const east = site(30.67, 104.06);
const instant = (date) => Date.parse(date + "+08:00");
const sample = createCitySchedule();
const at = (cityClock, timeMs, lead) => sample({ cityClock, timeMs }, lead);
function functional(s, value = 1) {
  for (const kind of [2, 3, 4]) {
    assert.equal(s.occupancy[kind], value);
    assert.equal(s.brightness[kind], value);
  }
}
function full(s) {
  for (let k = 1; k <= 8; k++) {
    assert.equal(s.occupancy[k], 1);
    assert.equal(s.brightness[k], 1);
  }
}
test("preview time and target civil zone are independent, including a held forecast", () => {
  const config = { lat: 40.71, lon: -74, city: "Test" };
  const preview = previewReading(
    { weather: "clear", minute: 11 * 60 },
    calendarDay(config, "2026-06-21"),
  );
  const service = createEnvironment();
  const live = { mode: "晴天", timezone: "America/New_York" };
  const track = createEnvironmentTrack();
  const read = (input) => {
    const { options, profile } = service.update({ config, live, ...input });
    return track(options, profile, null, preview.now, 0, true);
  };
  const frame = read({ preview });
  assert.equal(frame.localTime, "2026-06-21T11:00:00");
  assert.equal(frame.cityTime, "2026-06-20T23:00:00");
  assert.equal(read({ preview, live: null }).cityTime, null);
  assert.equal(read({ preview, config: { ...config, timezone: "Asia/Tokyo" } }).cityTime, "2026-06-21T12:00:00");
  assert.equal(frame.timeMs, Date.parse("2026-06-21T03:00Z"));
  assert.deepEqual(frame.cityClock, {
    city: config.city,
    ...site(40.71, -74, live.timezone),
  });
  assert.deepEqual(sample(frame), at(frame.cityClock, frame.timeMs));
  assert.equal(read({ preview, live: null }).cityClock.zone, null);
  assert.equal(
    read({
      preview,
      live: null,
      config: { ...config, timezone: "Pacific/Auckland" },
    }).cityClock.zone,
    "Pacific/Auckland",
  );
  assert.equal(read({}).cityClock.zone, live.timezone);
  assert.equal(
    read({
      live: undefined,
      config: { ...config, lat: 30, timezone: "Asia/Shanghai" },
    }).cityClock.zone,
    live.timezone,
  );
});

test("sunsets, civil dusk, preheat and post-rise release use one night", () => {
  for (const [location, raw] of [
    [east, "20:10"],
    [west, "22:27"],
  ]) {
    const now = instant("2026-06-21T21:30");
    const e = at(location, now).events;
    assert.ok(Math.abs(e.sunset - instant("2026-06-21T" + raw)) < 2 * M);
    for (const [ms, angle] of [
      [e.sunset, -0.833],
      [e.sunrise, -0.833],
      [e.dusk, -6],
      [e.dawn, -6],
    ])
      assert.ok(
        Math.abs(
          climate(null, location.lat, location.lon, ms).sun.alt - angle,
        ) < 0.001,
      );
    assert.equal(e.peak, e.dusk);
    assert.equal(e.peakEnd - e.peak, 45 * M);
    assert.ok(!at(location, now - 10 * H).wanted);
    assert.ok(at(location, e.start - 2 * M).preheat);
    assert.ok(at(location, e.start - 2 * M).wanted);
    assert.ok(!at(location, e.start - 2 * M).active);
    assert.ok(!at(location, e.start - 25 * M).wanted);
    assert.equal(at(location, e.start - 10 * M, 0).wanted, false);
    for (let t = e.sunset; t < e.sunrise; t += M) functional(at(location, t));
    functional(at(location, e.sunset));
    functional(at(location, e.sunrise));
    full(at(location, e.peak));
    full(at(location, e.peakEnd));
    assert.ok(at(location, e.sunrise + M).active);
    assert.ok(!at(location, e.sunrise + H).wanted);
    for (let kind of [1, 5, 6, 7]) {
      let prev = 0;
      for (let t = e.start; t <= e.peakEnd; t += M) {
        const v = at(location, t).occupancy[kind];
        assert.ok(v >= prev);
        prev = v;
      }
    }
  }
  assert.ok(!at(west, instant("2026-06-21T21:30")).active);
  const late = at(west, instant("2026-06-21T23:00")).events;
  assert.equal(late.office, late.peakEnd);
  assert.equal(late.home, late.peakEnd);
});
test("civil dimming preserves safety, recovers residents and is deterministic under seek", () => {
  const night = instant("2026-10-07T00:00");
  const before = at(east, night - 1);
  const after = at(east, night + 1);
  assert.deepEqual(before.events, after.events);
  assert.deepEqual(before.events, at(east, night + 5 * H).events);
  assert.equal(before.events.office, night - 2 * H);
  assert.equal(before.events.retail, night - 90 * M);
  assert.equal(before.events.home, night - H);
  const office = at(east, night - 105 * M).occupancy;
  assert.ok(office[5] < 1 && office[6] === 1 && office[1] === 1);
  const low = at(east, night + 4 * H);
  for (let k of [1, 5, 6, 7])
    assert.ok(low.occupancy[k] > 0 && low.occupancy[k] < 0.4);
  assert.ok(low.brightness[8] < 1);
  assert.ok(at(east, night + 6 * H).occupancy[1] > low.occupancy[1]);
  functional(low);
  const frame = {
    cityClock: east,
    timeMs: night + 4 * H,
    climate: { cover: 1, mist: 1, moon: { alt: 60 } },
  };
  at(west, night - 17 * H);
  assert.deepEqual(sample(frame), low);
  assert.deepEqual(createCitySchedule()(frame), low);
  const shifted = at({ ...east, zone: "Asia/Dubai" }, night + 4 * H);
  assert.equal(low.events.sunset, shifted.events.sunset);
  assert.notEqual(low.events.office, shifted.events.office);
  assert.notEqual(low.key, shifted.key);
});
test("gaps roll forward to first real civil minute; folds choose first occurrence", () => {
  assert.equal(
    cityInstant("America/New_York", "2026-03-08", 150),
    Date.parse("2026-03-08T07:00Z"),
  );
  assert.equal(
    cityInstant("America/New_York", "2026-11-01", 90),
    Date.parse("2026-11-01T05:30Z"),
  );
  assert.equal(
    cityInstant("Australia/Lord_Howe", "2026-10-04", 135),
    Date.parse("2026-10-03T15:30Z"),
  );
  for (const day of ["2026-03-08", "2026-11-01"]) {
    const location = site(40.71, -74, "America/New_York");
    const now = Date.parse(day + "T07:00Z");
    const e = at(location, now).events;
    for (let t = e.sunset; t < e.sunrise; t += 5 * M) {
      const s = at(location, t);
      functional(s);
      assert.deepEqual(s.events, e);
    }
    assert.equal(e.morning, cityInstant(location.zone, day, 300));
  }
});
test("shallow twilight, very short nights, polar day and polar night", () => {
  const date = Date.parse("2026-06-21T22:00Z");
  const arctic = site(65.6, 25.4, "Europe/Helsinki");
  const e = at(arctic, date).events;
  assert.equal(e.dusk, null);
  assert.ok(e.sunset < e.peak && e.peak < e.peakEnd && e.peakEnd < e.sunrise);
  assert.ok(e.sunrise - e.sunset < 2 * H);
  full(at(arctic, e.peak));
  full(at(arctic, e.sunrise - M));
  const high = site(69.65, 18.96, "Europe/Oslo");
  for (let i = 0; i < 24; i++) {
    assert.equal(at(high, date + i * H).phase, "polar-day");
    assert.ok(!at(high, date + i * H).wanted);
    functional(at(high, date + i * H), 0);
  }
  const winter = Date.parse("2026-12-21T19:00Z");
  for (let i = 0; i < 24; i++) functional(at(high, winter + i * H));
  assert.ok(
    at(high, winter).occupancy[1] > at(high, winter + 7 * H).occupancy[1],
  );
  assert.equal(at(high, winter).events.sunset, null);
  assert.equal(at(high, winter).events.sunrise, null);
  assert.ok(!at(high, Date.parse("2026-11-20T10:40Z")).wanted);
});
test("missing timezone disables civil reductions and invalid solar inputs never load", () => {
  const now = instant("2026-10-07T03:00");
  for (const zone of ["Invalid/Nowhere", null, undefined]) {
    const s = at({ ...east, zone }, now);
    full(s);
    assert.match(s.reason, /timezone/);
    assert.equal(s.events.home, null);
    assert.equal(s.events.sunset, at(east, now).events.sunset);
  }
  for (const f of [
    {},
    { timeMs: NaN, cityClock: east },
    { timeMs: now, cityClock: site(91, 0) },
    { timeMs: now, cityClock: site(0, -181) },
    { timeMs: now, cityClock: { lat: null, lon: 0 } },
  ]) {
    const s = sample(f);
    assert.ok(!s.wanted && !s.active);
    assert.equal(s.phase, "invalid");
    functional(s, 0);
  }
});
test("single-sided winter intervals retain genuine crossings and safety", () => {
  const north = site(69.65, 18.96, "Europe/Oslo");
  for (const [date, entry] of [
    ["2026-11-27T19:00Z", true],
    ["2026-01-14T19:00Z", false],
  ]) {
    const now = Date.parse(date);
    const { events: e } = at(north, now);
    const event = entry ? e.sunset : e.sunrise;
    assert.equal(entry ? e.sunrise : e.sunset, null);
    assert.ok(
      Math.abs(climate(null, north.lat, north.lon, event).sun.alt + 0.833) <
        0.001,
    );
    for (let k = 0; k <= 24; k++)
      functional(at(north, event + (entry ? 1 : -1) * k * H));
  }
});
test("clock cache does not drop an exact boundary, retain weather, or chase paint time", () => {
  const now = instant("2026-06-21T20:03");
  const a = at(east, now + 710);
  assert.equal(a, at(east, now + 200));
  assert.deepEqual(
    a,
    createCitySchedule()({ cityClock: east, timeMs: now + 218 }),
  );
  const start = a.events.start;
  assert.ok(at(east, start).preheat);
  assert.ok(at(east, start + 1).active);
  assert.ok(at(east, start - 1).preheat);
  assert.ok(!at(east, start - 10 * M, 0).wanted);
  assert.ok(at(east, start - 10 * M, 2).wanted);
  const after = at(east, a.events.sunset);
  functional(after);
  assert.notEqual(after.phase, at(east, a.events.sunset - 1).phase);
  assert.equal(after.key, at(east, a.events.sunset).key);
  assert.throws(() => {
    a.occupancy[3] = 0;
  });
});

test("twilight circuits warm separately while the functional lights hold at sunset", () => {
  const city = site(30.27, 120.16);
  const e = at(city, instant("2026-07-15T19:14")).events;
  const mid = at(city, (e.sunset + e.peak) / 2);
  functional(mid);
  for (const kind of [1, 5, 6, 7, 8]) {
    const count = mid.occupancy[kind];
    assert.ok(count > 0.5 && count < 1);
    assert.ok(mid.brightness[kind] > 0.8 && mid.brightness[kind] < 1);
    assert.ok(mid.brightness[kind] * count > 0.5);
  }
  assert.ok(mid.occupancy[5] > mid.occupancy[1]);
  full(at(city, e.peak));
});

test("Kunming twilight responds to local flux and cloud changes in the same second", () => {
  const cityClock = site(25.04, 102.71);
  const now = instant("2026-12-29T18:11");
  const read = createCitySchedule();
  const sky = { sun: { alt: 3 }, beamFlux: 900, diffuseFlux: 120 };
  const dim = { ...sky, beamFlux: 0, diffuseFlux: 15 };
  const dark = { ...dim, low: 0.95 };
  const draw = (climate, timeMs = now) => read({ cityClock, timeMs, climate });
  const clear = draw(sky), grey = draw(dim), wet = draw(dark);
  assert.ok(wet.events.start < grey.events.start);
  assert.ok(grey.events.start < clear.events.start);
  assert.ok(wet.occupancy[1] > clear.occupancy[1]);
  assert.equal(wet.events.sunset, clear.events.sunset);
  assert.equal(wet.events.start, draw().events.start - 25 * M);
  assert.deepEqual(draw(sky), clear);
  assert.deepEqual(draw({ ...sky, diffuseFlux: NaN }), draw());
  assert.equal(draw({ ...dark, sun: { alt: 35 } }, instant("2026-12-29T13:00")).active, false);
  full(draw(dark, wet.events.peak));
});
