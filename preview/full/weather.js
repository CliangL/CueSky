import { weatherMode } from "../../web/weatherInput.js";
// Shared by the edge handler and its local verification. These are model
// estimates mapped into CueSky's existing weather units.
const timeZone = "Asia/Shanghai";
const localTime = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 16);

export function cityGrid(params) {
  const lat = params.get("lat"),
    lon = params.get("lon");
  if (
    !/^-?\d{1,3}(?:\.\d{1,5})?$/.test(lat) ||
    !/^-?\d{1,3}(?:\.\d{1,5})?$/.test(lon) ||
    Math.abs(Number(lat)) > 90 ||
    Math.abs(Number(lon)) > 180
  )
    return null;
  return [Number(lat).toFixed(2), Number(lon).toFixed(2)].join(",");
}

function symbolCode(raw) {
  // MET spells two light thunder showers with an extra "s". Keep rawCode
  // intact, but preserve snow/sleet as the precipitation type even in storms.
  const symbol = raw.split("_")[0].replace(/^lightss/, "lights");
  if (/^(?:light|heavy)?rain(?:showers)?andthunder$/.test(symbol)) return 95;
  if (/^(?:light|heavy)?(?:sleet|snow)(?:showers)?(?:andthunder)?$/.test(symbol))
    return symbol.startsWith("heavy")
      ? 75
      : symbol.startsWith("light")
        ? 71
        : 73;
  if (/^(?:light|heavy)?rain(?:showers)?$/.test(symbol))
    return symbol.startsWith("heavy")
      ? 65
      : symbol.startsWith("light")
        ? 51
        : 61;
  return (
    new Map([
      ["clearsky", 0],
      ["fair", 1],
      ["partlycloudy", 2],
      ["cloudy", 3],
      ["fog", 45],
    ]).get(symbol) ?? null
  );
}

export function modelWeather(payload, now = Date.now()) {
  const series = payload?.properties?.timeseries;
  const updated = Date.parse(payload?.properties?.meta?.updated_at);
  if (
    !Array.isArray(series) ||
    !Number.isFinite(updated) ||
    now - updated > 18 * 3600000 ||
    updated - now > 3600000
  )
    throw Error("天气预报暂未更新");
  let row;
  const day = localTime(now).slice(0, 10);
  const ranges = new Map();
  for (const item of series) {
    const ms = Date.parse(item.time),
      t = item.data?.instant?.details?.air_temperature;
    if (!Number.isFinite(ms) || !Number.isFinite(t)) continue;
    // Never issue a future observation: the photo selector rejects it for
    // the entire receipt lifetime, even after that hour has actually begun.
    if (ms <= now && (!row || ms > Date.parse(row.time))) row = item;
    const date = localTime(ms).slice(0, 10);
    if (date < day) continue;
    const d = ranges.get(date) ?? { date, high: t, low: t };
    const six = item.data?.next_6_hours?.details;
    // A six-hour interval can only contribute extrema to its own calendar day.
    const sameDay = localTime(ms + 6 * 3600000).slice(0, 10) === date;
    d.high = Math.max(d.high, t, sameDay ? (six?.air_temperature_max ?? t) : t);
    d.low = Math.min(d.low, t, sameDay ? (six?.air_temperature_min ?? t) : t);
    ranges.set(date, d);
  }
  if (!row || now - Date.parse(row.time) >= 2 * 3600000)
    throw Error("天气预报暂无当前时段");
  const { instant, next_1_hours: hour, next_6_hours: six } = row.data;
  const raw = hour?.summary?.symbol_code || six?.summary?.symbol_code;
  if (typeof raw !== "string" || !raw) throw Error("天气数据暂不可用");
  const weather_code = symbolCode(raw);
  const mode = weatherMode(weather_code);
  const x = instant.details;
  const precipitation = hour?.details?.precipitation_amount;
  const elevation = payload.geometry?.coordinates?.[2];
  return {
    source: "met-norway",
    rawCode: raw,
    validAtMs: Date.parse(row.time),
    ...(now - Date.parse(row.time) >= 3600000 && { stale: true }),
    summarySeconds: hour?.summary?.symbol_code ? 3600 : 21600,
    // Only a 1 h accumulation can drive rates. Never combine it with a 6 h total.
    ...(Number.isFinite(precipitation) && { accumulation: "following" }),
    modelUpdatedAt: new Date(updated).toISOString(),
    time: localTime(Date.parse(row.time)),
    timezone: timeZone,
    interval: 3600,
    mode,
    weather_code,
    ...(raw.endsWith("_day") && { is_day: 1 }),
    ...(raw.endsWith("_night") && { is_day: 0 }),
    temperature_2m: x.air_temperature,
    relative_humidity_2m: x.relative_humidity,
    ...(Number.isFinite(elevation) && { elevation }),
    cloud_cover: x.cloud_area_fraction,
    cloud_cover_low: x.cloud_area_fraction_low,
    cloud_cover_mid: x.cloud_area_fraction_medium,
    cloud_cover_high: x.cloud_area_fraction_high,
    wind_speed_10m: Number.isFinite(x.wind_speed)
      ? x.wind_speed * 3.6
      : undefined,
    wind_direction_10m: x.wind_from_direction,
    wind_gusts_10m: Number.isFinite(x.wind_speed_of_gust)
      ? x.wind_speed_of_gust * 3.6
      : undefined,
    ...(Number.isFinite(precipitation) && { precipitation }),
    days: [...ranges.values()].slice(0, 3).map(({ date, high, low }) => ({
      date,
      high: Math.round(high),
      low: Math.round(low),
    })),
  };
}
