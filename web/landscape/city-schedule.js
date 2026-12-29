// Solar events are UTC instants. The target city's civil clock is consulted
// only to control occupants. We meter incident light before adding the lamps,
// never framebuffer pixels, so the lamps cannot switch themselves off.
import { civilDay, climate, smooth } from "./climate.js";

const minute = 60000,
  hour = 60 * minute,
  day = 24 * hour;
const horizon = -0.833,
  twilight = -6;
const transition = 20 * minute,
  hold = 45 * minute;

// Resolve a local wall time against offsets on both sides of a transition,
// as for photo observations. A repeated hour fires on its first occurrence.
// If the clock skips a requested point, find the first legal instant after
// the gap, including zones whose clocks jump less than an hour.
function civilClock(zone) {
  if (typeof zone !== "string" || !zone || /^[+-]/.test(zone)) return null;
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat("sv-SE", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    return null;
  }
  const wall = (ms) => Date.parse(fmt.format(ms).replace(" ", "T") + "Z");
  function instant(stamp) {
    const a = stamp - day,
      b = stamp + day;
    const before = stamp - (wall(a) - a),
      after = stamp - (wall(b) - b);
    let lo = Math.min(before, after),
      hi = Math.max(before, after);
    if (wall(lo) === stamp) return lo;
    if (wall(hi) === stamp) return hi;
    while (hi - lo > 1000) {
      const mid = lo + 1000 * Math.floor((hi - lo) / 2000);
      if (wall(mid) >= stamp) hi = mid;
      else lo = mid;
    }
    return hi;
  }
  return { wall, instant };
}

export function cityInstant(zone, date, minuteOfDay) {
  const base = civilDay(date);
  if (
    !Number.isFinite(base) ||
    !Number.isInteger(minuteOfDay) ||
    minuteOfDay < 0 ||
    minuteOfDay >= 1440
  )
    return null;
  return civilClock(zone)?.instant(base + minuteOfDay * minute) ?? null;
}

// Bracket the upper/lower culminations before looking for a crossing. A
// time grid alone can miss an entire short night or a sliver of daylight.
function solarNight({ lat, lon }, clock, now) {
  const altitude = (t) => climate(null, lat, lon, t).sun.alt;
  function extreme(centre, sign) {
    let a = centre - 6 * hour,
      b = centre + 6 * hour;
    while (b - a > 1000) {
      const d = (b - a) / 3;
      if (sign * altitude(a + d) < sign * altitude(b - d)) a += d;
      else b -= d;
    }
    return Math.round((a + b) / 2);
  }
  function cross(a, b, angle, up) {
    const past = up ? (t) => altitude(t) >= angle : (t) => altitude(t) < angle;
    if (past(a) || !past(b)) return null;
    while (b - a > 1) {
      const mid = Math.floor((a + b) / 2);
      if (past(mid)) b = mid;
      else a = mid;
    }
    return up ? b : a;
  }
  const offset = lon * 4 * minute;
  let centre = Math.round((now + offset) / day) * day - offset;
  let noon = extreme(centre - 12 * hour, 1),
    next = extreme(centre + 12 * hour, 1);
  if (now < noon) {
    centre -= day;
    next = noon;
    noon = extreme(centre - 12 * hour, 1);
  } else if (now >= next) {
    centre += day;
    noon = next;
    next = extreme(centre + 12 * hour, 1);
  }
  const minimum = extreme(centre, -1);
  // Close to the geographic poles, a slowly changing declination can be
  // monotone across a whole day. Keep the real lowest endpoint too.
  const low = [minimum, noon, next].reduce((a, b) =>
    altitude(a) <= altitude(b) ? a : b,
  );
  const minAltitude = altitude(low);
  const date = Math.floor((clock?.wall(now) ?? now) / day) * day;
  const until = clock?.instant(date + day) ?? date + day;
  const from = clock?.instant(date) ?? date;
  const period = { lo: Math.max(noon, from), hi: Math.min(next, until) };
  const events = {
    minimum: low,
    minAltitude,
    sunset: cross(noon, low, horizon, false),
    sunrise: cross(low, next, horizon, true),
    dusk: cross(noon, low, twilight, false),
    dawn: cross(low, next, twilight, true),
  };
  if (minAltitude >= horizon) return { ...period, events, polarDay: true };
  const { sunset, sunrise, dusk } = events;
  const polar = sunset === null || sunrise === null;
  // Assign the evening to the civil date nearest this lower transit.
  // In particular a midnight sunset belongs to the *preceding* evening.
  const owner =
    clock && Math.floor((clock.wall(centre) - 12 * hour) / day) * day;
  const at = (h) => clock?.instant(owner + h * hour) ?? null;
  // No fabricated sunset at high latitudes. During polar night functional
  // lights stay on; civil activity still has a daytime level and a peak.
  const start =
    sunset === null
      ? at(17)
      : sunset - Math.min(transition, (sunset - noon) * 0.6);
  const end =
    sunrise === null
      ? null
      : sunrise + Math.min(transition, (next - sunrise) * 0.6);
  const shallow = horizon + (minAltitude - horizon) * 0.55;
  const peak =
    sunset === null
      ? at(18)
      : (dusk ?? cross(sunset, low, shallow, false) ?? low);
  const limit = sunrise ?? next;
  const peakEnd =
    peak == null ? null : peak + Math.min(hold, Math.max(0, limit - peak) / 3);
  const dim = (h) =>
    clock && limit - (sunset ?? noon) > 2 * hour
      ? Math.max(at(h), peakEnd)
      : null;
  Object.assign(events, {
    start,
    end,
    peak,
    peakEnd,
    office: dim(22),
    retail: dim(22.5),
    home: dim(23),
    decor: dim(24),
    morning: at(29),
  });
  return { ...period, events, noon, next, polar };
}

const progress = (a, b, t) => (t <= a ? 0 : t >= b ? 1 : smooth(a, b, t));
const mix = (a, b, f) => a + (b - a) * f;
const zero = Object.freeze(Array(9).fill(0));
function off(phase, reason, events = null) {
  const preheat = phase === "preheat";
  return {
    phase,
    reason,
    events,
    active: false,
    wanted: preheat,
    preheat,
    occupancy: zero,
    brightness: zero,
    key: "off",
  };
}

// The lower the rank, the longer the group remains occupied. Ranks are
// stable attributes of the registered group and are never rebuilt here.
// Index zero is reserved. Bridge, roadside and navigation (2..4) bypass
// all occupancy reductions. Traffic (8) is continuous, dimmed as one band.
const profiles = [
  // kind, arrival lag, dim clock, reduction minutes, night fraction, power, polar day fraction
  [1, 0.2, "home", 150, 0.105, 1, 0.24],
  [5, 0, "office", 80, 0.055, 1, 0.72],
  [6, 0.1, "retail", 100, 0.15, 1, 0.65],
  [7, 0.3, "decor", 90, 0.32, 0.45, 0.12],
  [8, 0, "retail", 140, 1, 0.28, 1],
];
function phaseAt(e, t, polar) {
  if (polar) return "polar-night";
  if (t < e.sunset) return "lighting";
  if (t < e.peak) return "dusk";
  if (t <= e.peakEnd) return "peak";
  if (t > e.sunrise) return "fade";
  if (e.office == null || t < e.office) return "evening";
  if (t >= e.morning) return "morning";
  return t < e.home + 150 * minute ? "dimming" : "late";
}

function schedule(period, t, prewarm, reason) {
  const { events: e, polar, next } = period;
  if (period.polarDay) return off("polar-day", reason, e);
  const { sunset, sunrise, start, end, peak, morning } = e;
  if (sunset !== null && t <= start) {
    return off(t >= prewarm ? "preheat" : "day", reason, e);
  }
  if (end !== null && t >= end) return off("day", reason, e);
  const on = sunset === null ? 1 : progress(start, sunset, t);
  const fade = sunrise === null ? 1 : 1 - progress(sunrise, end, t);
  const occupancy = [0, 0, 1, 1, 1, 0, 0, 0, 0];
  const brightness = [0, 0, on * fade, on * fade, on * fade, 0, 0, 0, 0];
  const limit = sunrise ?? next;
  for (const [kind, lag, clock, duration, rest, power, dayLevel] of profiles) {
    const enter = peak == null ? 1 : progress(mix(start, peak, lag), peak, t);
    const dim = e[clock];
    const finish =
      dim == null
        ? null
        : Math.min(dim + duration * minute, dim + 0.66 * (limit - dim));
    const reduce =
      finish == null || limit - dim < 15 * minute
        ? 0
        : progress(dim, finish, t);
    let awake = mix(1, rest, reduce);
    let gain = mix(1, power, reduce);
    if (kind === 1 && reduce === 1 && morning < limit) {
      const wake = Math.max(finish, morning);
      awake = mix(
        rest,
        0.38,
        progress(wake, Math.min(wake + 90 * minute, limit), t),
      );
    }
    if (sunset === null) awake = mix(dayLevel, awake, enter);
    else awake *= enter * (2 - enter);
    if (sunrise === null && morning !== null) {
      const dayShift = progress(Math.max(morning, next - 4 * hour), next, t);
      awake = mix(awake, dayLevel, dayShift);
      gain = mix(gain, 1, dayShift);
    }
    occupancy[kind] = awake;
    // Switching a circuit on and warming its lamps have different time
    // constants. Avoid squaring the same slow civil-twilight ramp.
    const warmup = enter / (0.16 + 0.84 * enter);
    brightness[kind] = gain * fade * (sunset === null ? 1 : warmup);
  }
  return {
    phase: phaseAt(e, t, polar),
    reason,
    events: e,
    wanted: true,
    preheat: false,
    active: true,
    occupancy,
    brightness,
    key: occupancy.join(",") + "/" + brightness.join(","),
  };
}

// Convert direct normal irradiance to horizontal flux. The climate track
// interpolates observations (including fallback sky estimates) across updates.
// Keep the astronomical events immutable and the late-night rules on civil time.
function lightMargin(c) {
  const altitude = c?.sun?.alt;
  if (!Number.isFinite(altitude) || !Number.isFinite(c.beamFlux) ||
      !Number.isFinite(c.diffuseFlux)) return 0;
  const up = Math.max(0, Math.sin(altitude * Math.PI / 180));
  const flux = Math.max(0, c.beamFlux) * up + Math.max(0, c.diffuseFlux);
  const dim = 1 - smooth(30, 150, flux);
  const ceiling = Math.max(c.low ?? 0, .65 * (c.cover ?? 0), c.mist ?? 0,
    .8 * (c.obscurity ?? 0), c.rain ?? 0);
  // A dark sky can advance arrival by at most 25 minutes. Even heavy fog
  // cannot turn on an entire city at noon. Fade smoothly into clear daylight.
  const margin = (1 - smooth(4, 11, altitude)) *
    (5 + 10 * dim + 10 * smooth(.1, .95, ceiling));
  return Number.isFinite(margin) ? Math.round(margin * 60) * 1000 : 0;
}

export function createCitySchedule() {
  let location, clock, period, last;
  return ({ timeMs, cityClock, climate: sky } = {}, lookAhead = 2) => {
    const { city, lat, lon, zone } = cityClock ?? {};
    if (
      !Number.isFinite(timeMs) ||
      Math.abs(timeMs) > 8.63e15 ||
      !Number.isFinite(lat) ||
      Math.abs(lat) > 90 ||
      !Number.isFinite(lon) ||
      Math.abs(lon) > 180
    )
      return off("invalid", "invalid-solar-input");
    if (
      !location ||
      location.city !== city ||
      location.lat !== lat ||
      location.lon !== lon ||
      location.zone !== zone
    ) {
      location = { city, lat, lon, zone };
      clock = civilClock(zone);
      period = null;
    }
    if (!period || timeMs < period.lo || timeMs >= period.hi) {
      period = solarNight(location, clock, timeMs);
      if (
        !Number.isFinite(period.lo) ||
        !Number.isFinite(period.hi) ||
        !Number.isFinite(period.events.minAltitude)
      ) {
        period = null;
        return off("invalid", "invalid-solar-input");
      }
      Object.freeze(period.events);
      last = null;
    }
    const reason = clock
      ? null
      : zone
        ? "invalid-timezone"
        : "missing-timezone";
    const lead = Number.isFinite(lookAhead)
      ? Math.min(2, Math.max(0, lookAhead))
      : 0;
    // A broad occupancy ramp need not invalidate probes at the animation
    // cadence. Cache public controls by absolute second, except right at
    // an event: preserve exact solar, dimming and preheat boundaries.
    const second = Math.floor(timeMs / 1000);
    const solar = period.events;
    const margin = period.polar || period.polarDay ? 0 : lightMargin(sky);
    if (last?.second === second && lead === last.lead && last.margin === margin)
      return last.state;
    const e = margin ? Object.freeze({
      ...solar,
      start: Math.max(period.noon, solar.start - margin),
      end: Math.min(period.next, solar.end + margin),
    }) : solar;
    const prewarm =
      e.sunset != null && e.start != null
        ? Math.max(period.noon, e.start - (5 + 5 * lead) * minute)
        : null;
    const crosses = [
      period.lo,
      period.hi,
      prewarm,
      e.start,
      e.end,
      e.sunset,
      e.sunrise,
      e.peak,
      e.peakEnd,
      e.office,
      e.retail,
      e.home,
      e.decor,
      e.morning,
    ].some((ms) => ms != null && Math.floor(ms / 1000) === second);
    const state = schedule(
      margin ? { ...period, events: e } : period,
      crosses ? timeMs : second * 1000,
      prewarm,
      reason,
    );
    Object.freeze(state.occupancy);
    Object.freeze(state.brightness);
    Object.freeze(state);
    if (!crosses) last = { second, lead, margin, state };
    return state;
  };
}
