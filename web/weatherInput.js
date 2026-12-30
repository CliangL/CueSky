// Same centre as the city picker. Keep the legacy grid valid for saved
// coordinates, but never select it just because a location is missing.
export const fallbackCity = Object.freeze({ city: "成都", lat: 30.66667, lon: 104.06667 });

export const observationUnits = Object.freeze({
  temperature_2m: "°C",
  interval: "s",
  rain: "mm",
  showers: "mm",
  precipitation: "mm",
  snowfall: "cm",
  snow_depth: "m",
  cloud_cover: "%",
  cloud_cover_low: "%",
  cloud_cover_mid: "%",
  cloud_cover_high: "%",
  visibility: "m",
  relative_humidity_2m: "%",
  elevation: "m",
  surface_pressure: "hPa",
  direct_radiation_instant: "W/m²",
  diffuse_radiation_instant: "W/m²",
  wind_gusts_10m: "km/h",
  wind_speed_10m: "km/h",
  wind_direction_10m: "°",
  wind_speed_850hPa: "km/h",
  wind_direction_850hPa: "°",
  wind_speed_600hPa: "km/h",
  wind_direction_600hPa: "°",
  wind_speed_300hPa: "km/h",
  wind_direction_300hPa: "°",
});

// Shared by provider adapters, legacy responses, UI and the renderer. The
// weather type and the day/night flag are independent (including code 1).
export function weatherMode(code) {
  if (code === 0) return "晴天";
  if (code === 1) return "晴间多云";
  if (code === 2) return "多云";
  if (code === 3) return "阴天";
  if ([45, 48].includes(code)) return "大雾";
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(code))
    return "下雨";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "下雪";
  if ([95, 96, 99].includes(code)) return "闪电";
  return "未知";
}

// Only providers have authoritative codes. Manual previews and older saved
// examples can supply a named mode without a WMO observation.
export function normalizeWeather(data) {
  if (
    !data ||
    data.ambient ||
    data.source === "preview" ||
    data.source === "studio"
  )
    return data;
  const provider = data.source === "met-norway" || data.source === "open-meteo";
  if (
    !Number.isFinite(data.weather_code) &&
    !(provider && data.rawCode != null)
  )
    return data;
  const mode = weatherMode(data.weather_code);
  return mode === data.mode ? data : { ...data, mode };
}

// Check the same quantities for cards, cached observations and the sky.
// Leave missing values missing. A real zero must survive the conversion.
export function weatherReading(field, value) {
  if (!Number.isFinite(value)) return null;
  const unit = observationUnits[field];
  if (unit === "%" && (value < 0 || value > 100)) return null;
  if (unit === "°" && (value < 0 || value > 360)) return null;
  if (field === "interval" && value <= 0) return null;
  if (field !== "elevation" && unit !== "°C" && value < 0) return null;
  return value;
}

export function weatherDetail(data) {
  if (!["met-norway", "open-meteo"].includes(data?.source)) return "";
  if (data.detail === "basic") return "仅基础预报 · 分层数据缺测";
  const high = data.wind_speed_300hPa;
  return [
    !Number.isFinite(data.cloud_cover_high) && "高云量缺测",
    (!Number.isFinite(high) || (high > 0 && !Number.isFinite(data.wind_direction_300hPa))) &&
      "高空风缺测",
    (data.detail === "layers" || !Number.isFinite(data.direct_radiation_instant) ||
      !Number.isFinite(data.diffuse_radiation_instant)) && "光照估算",
  ].filter(Boolean).join(" · ");
}

export function weatherTitle(data) {
  if (!data) return undefined;
  const name =
    data.source === "met-norway"
      ? "MET Norway"
      : data.source === "open-meteo" || !data.source
        ? "Open-Meteo"
        : "";
  const at = data.time?.replace("T", " ");
  const window = data.summarySeconds
    ? `未来 ${data.summarySeconds / 3600} 小时概况`
    : "";
  return [
    data.stale && "缓存",
    name,
    "模型预报",
    at,
    data.timezone,
    window,
    Number.isFinite(data.cloud_cover) && `云量 ${data.cloud_cover}%`,
    Number.isFinite(data.visibility) && data.visibility >= 0 &&
      `能见度 ${(data.visibility / 1000).toFixed(1)} km`,
    weatherDetail(data),
  ]
    .filter(Boolean)
    .join(" · ");
}

// Never extend the lifetime of an old provider frame by downloading it again.
// Legacy undated responses retain the receipt-based limit.
export function weatherExpiry(data, receivedAt) {
  const at = data?.validAtMs;
  const byReceipt = receivedAt + 3600000;
  if (!Number.isFinite(at)) return byReceipt;
  if (at > receivedAt) return -Infinity;
  const maxAge = data.source === "met-norway" ? 7200000 : 3600000;
  return Math.min(byReceipt, at + maxAge);
}

// Keep the provider's total independent of layer overlap. Only estimate a
// missing total. Preserve explicit zeros without clearing missing layers.
export function cloudInput(live) {
  const mode = normalizeWeather(live).mode;
  const fog = mode === "大雾",
    overcast = mode === "阴天";
  const wet = ["下雨", "下雪", "闪电"].includes(mode);
  const cloudy = mode === "多云";
  const fraction = (v) =>
    Number.isFinite(v) ? Math.min(1, Math.max(0, v / 100)) : null;
  const layers = [
    live.cloud_cover_low,
    live.cloud_cover_mid,
    live.cloud_cover_high,
  ].map(fraction);
  const missing = layers.filter((v) => v === null).length;
  const combined = 1 - layers.reduce((n, v) => n * (1 - (v ?? 0)), 1);
  const fallback =
    fog || overcast
      ? 1
      : wet
        ? 0.9
        : cloudy
          ? 0.55
          : mode === "晴间多云"
            ? 0.17
            : mode === "未知"
              ? 0.35
              : 0;
  const total = fraction(live.cloud_cover);
  const cover = total ?? (missing && !combined ? fallback : combined);
  return { layers, combined, missing, cover, fog, overcast, wet, cloudy, mode };
}
