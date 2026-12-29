import { civilDay, smooth, temperatureHistory } from "./climate.js";

// A daily visual estimate, independent of photo IDs, snow, instantaneous
// weather and the displayed (possibly still blending) renderer state.
export function localGrowth(observation, localTime) {
  const lat = observation?.lat;
  if (!Number.isFinite(lat) || Math.abs(lat) > 90) return null;
  if (
    typeof localTime !== "string" ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(localTime)
  )
    return null;
  const date = localTime.slice(0, 10);
  const today = civilDay(date);
  if (!Number.isFinite(today)) return null;
  const anchor = new Date(today);
  anchor.setUTCMonth(lat < 0 ? 6 : 0, 1);
  if (anchor > today) anchor.setUTCFullYear(anchor.getUTCFullYear() - 1);
  const start = anchor.getTime();
  const end = anchor.setUTCFullYear(anchor.getUTCFullYear() + 1);
  const cycle = (today - start) / (end - start);
  const { count, meanC } = temperatureHistory(observation, today);

  // Same geographic and thermal response as climate.ground. Map its ±12°
  // shift to civil-year phase, advancing spring and delaying fall in warmth.
  const warmth = count >= 5 ? Math.max(-1, Math.min(1, (meanC - 12) / 12)) : 0;
  const phase = cycle + (warmth * Math.sin(2 * Math.PI * cycle)) / 30;
  const strength = smooth(8, 30, Math.abs(lat));
  const local = strength * phase + (1 - strength) * 0.5;
  // Where sustained warmth suppresses dormancy, retain the nearest leafy
  // phase. At full warmth the permitted arc spans spring through autumn.
  const limit = Math.max(0, warmth) / 4;
  const progress = Math.max(limit, Math.min(1 - limit, local));
  // A warm fortnight can delay dormancy but does not establish that the
  // annual cycle is absent. Only the zero-amplitude climate has no cycle.
  return {
    date,
    progress,
    historyDays: count,
    meanC,
    noDormancy: strength === 0,
  };
}
