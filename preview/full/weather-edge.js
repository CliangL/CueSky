import { openQuery, openForecast } from "../../web/openForecast.js";
import { weatherExpiry } from "../../web/weatherInput.js";
import { cityGrid, modelWeather } from "./weather.js";
import { powerRequest, thermalDays } from "./thermal-history.js";

const endpoint = "https://api.met.no/weatherapi/locationforecast/2.0/complete";
const minInterval = 3 * 3600000; // Locationforecast outside the Nordic region.

function unavailable(reason, until = 0) {
  const limited = reason === "upstream-429" || reason === "busy";
  return Response.json(
    { error: "城市天气暂未获取", reason },
    {
      status: limited ? 429 : 503,
      headers: {
        "Cache-Control": "no-store",
        "X-CueSky-Weather": reason,
        ...(until > Date.now() && {
          "Retry-After": String(Math.ceil((until - Date.now()) / 1000)),
        }),
      },
    },
  );
}

function retryAt(response) {
  const value = response.headers.get("Retry-After");
  if (!value) return 0;
  const ms = /^\d+$/.test(value)
    ? Date.now() + Number(value) * 1000
    : Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

// Each provider has a separate per-process budget and cooldown, shared across
// all cities. In particular a 429 must stop traffic even for uncached cities.
function upstream() {
  let starts = [],
    active = 0,
    pause;
  return async (url, options) => {
    const now = Date.now();
    if (pause?.until > now) throw pause;
    starts = starts.filter((time) => time > now - 1000);
    if (active >= 4 || starts.length >= 4)
      throw { reason: "busy", until: now + 5000 };
    starts.push(now);
    active++;
    try {
      const response = await fetch(url, { ...options, redirect: "manual" });
      if (response.status === 203)
        console.warn("CueSky weather: deprecated provider API", url.hostname);
      if (response.status === 304 || response.ok) return response;
      await response.body?.cancel();
      if ([301, 302, 303, 307, 308].includes(response.status)) return response;
      const retry = retryAt(response);
      const until = Math.max(
        Date.now() + (response.status === 403 ? minInterval : 60000),
        retry,
      );
      const issue = { reason: "upstream-" + response.status, until, retry };
      if ([429, 403].includes(response.status) && !(pause?.until > until))
        pause = issue;
      throw issue;
    } finally {
      active--;
    }
  };
}

function remember(cache, key, value, limit) {
  cache.delete(key);
  if (cache.size >= limit) cache.delete(cache.keys().next().value);
  cache.set(key, value);
}

// One promise per location, including partially overlapping city requests.
function shared(load) {
  const pending = new Map();
  return (key, ...args) => {
    if (!pending.has(key))
      pending.set(
        key,
        load(key, ...args).finally(() => pending.delete(key)),
      );
    return pending.get(key);
  };
}

// Cache one complete forecast per grid. Never switch providers on errors.
function openProvider(agent) {
  const request = upstream(),
    cache = new Map();
  return shared(async (grid) => {
    const previous = cache.get(grid);
    if (previous?.until > Date.now()) {
      if (previous.error && !previous.data) throw previous.error;
      return previous.data;
    }
    const [lat, lon] = grid.split(",");
    const signal = AbortSignal.timeout(8000);
    try {
      for (const fields of ["solar", "layers", "basic"]) {
        const url = new URL("https://api.open-meteo.com/v1/forecast");
        url.search = openQuery(lat, lon, fields);
        let response;
        try {
          response = await request(url, {
            signal,
            headers: { "User-Agent": agent, Accept: "application/json" },
          });
        } catch (error) {
          if (
            fields !== "basic" &&
            !(error.retry > Date.now()) &&
            ["upstream-400", "upstream-422"].includes(error.reason)
          )
            continue;
          throw error;
        }
        if (!response.ok) throw Error("天气服务返回异常");
        const data = openForecast(await response.json(), fields);
        const now = Date.now();
        if (!Number.isFinite(data.validAtMs) || weatherExpiry(data, now) <= now)
          throw Error("天气预报暂未更新");
        remember(
          cache,
          grid,
          { data, until: Math.min(weatherExpiry(data, now), now + 900000) },
          128,
        );
        return data;
      }
    } catch (error) {
      const now = Date.now();
      const data =
        previous?.data && weatherExpiry(previous.data, now) > now
          ? { ...previous.data, stale: true }
          : null;
      const until = Math.max(now + 60000, error.until || 0);
      remember(cache, grid, { error, data, until }, 128);
      if (data) return data;
      throw error;
    }
  });
}

export function weatherEdge(
  allowed,
  defaultAgent = "",
  source = globalThis.process?.env?.CUESKY_WEATHER_SOURCE || "open-meteo",
) {
  // Only official packages carry the project contact. MET requires a contact
  // even for a source build. Open-Meteo also accepts an application name.
  const agent = globalThis.process?.env?.CUESKY_USER_AGENT?.trim() || defaultAgent ||
    (source === "open-meteo" ? "CueSky (self-hosted)" : "");
  const validSource = source === "met-norway" || source === "open-meteo";
  const enabled = validSource && /^[\x20-\x7e]+$/.test(agent);
  const open = source === "open-meteo" ? openProvider(agent) : null;
  const met = upstream(),
    power = upstream();
  const models = new Map(),
    history = new Map();
  // Keep deadlines even when evicting a large forecast. Only the built-in
  // city allowlist can add entries, so the number of deadlines is bounded.
  const deadlines = new Map();
  const forecast = shared(async (grid) => {
    const cached = models.get(grid);
    const deadline = deadlines.get(grid);
    if (deadline?.until > Date.now()) {
      if (!cached) throw deadline;
      return { body: cached.body, stale: !!deadline.failed };
    }
    const [lat, lon] = grid.split(",");
    const url = new URL(endpoint);
    url.search = new URLSearchParams({ lat, lon });
    const options = {
      signal: AbortSignal.timeout(8000),
      headers: {
        "User-Agent": agent,
        Accept: "application/json",
        ...(cached?.lastModified && {
          "If-Modified-Since": cached.lastModified,
        }),
      },
    };
    let until = 0;
    try {
      let response = await met(url, options);
      if (response.status !== 304 && !response.ok) {
        // Follow a single HTTPS redirect within the fixed forecast service.
        const target = new URL(response.headers.get("Location") || "", url);
        if (
          target.origin !== url.origin ||
          target.href === url.href ||
          !target.pathname.startsWith("/weatherapi/locationforecast/")
        )
          throw Error("天气服务重定向无效");
        response = await met(target, options);
        if (response.status !== 304 && !response.ok)
          throw Error("天气服务重定向次数过多");
      }
      // Even a malformed 200 counts as a forecast request for this grid.
      until = Math.max(
        Date.now() + minInterval,
        Date.parse(response.headers.get("Expires")) || 0,
      );
      const body =
        response.status === 304 ? cached?.body : await response.json();
      // Validate before replacing any usable previous forecast.
      modelWeather(body);
      remember(
        models,
        grid,
        {
          body,
          lastModified:
            response.headers.get("Last-Modified") ??
            (response.status === 304 ? cached.lastModified : null),
        },
        64,
      );
      deadlines.set(grid, { until, reason: "busy" });
      return { body };
    } catch (error) {
      const timeout = ["TimeoutError", "AbortError"].includes(error?.name);
      const issue = {
        reason:
          error?.reason || (timeout ? "upstream-timeout" : "data-unavailable"),
        until: Math.max(until, error?.until || Date.now() + 60000),
        failed: true,
      };
      deadlines.set(grid, issue);
      if (cached) return { body: cached.body, stale: true };
      throw issue;
    }
  });

  const thermal = shared(async (key, url) => {
    const cached = history.get(key);
    if (cached?.expires > Date.now()) return cached.days;
    let days = [],
      until = 0;
    try {
      const response = await power(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(2500),
      });
      if (response.ok) days = thermalDays(await response.json());
    } catch (error) {
      // History is optional. Keep current forecasts available independently.
      until = error?.until || 0;
    }
    const expires = Date.now() + (days.length ? 12 * 3600000 : 600000);
    remember(history, key, { days, expires: Math.max(expires, until) }, 128);
    return days;
  });

  return {
    enabled,
    async fetch(request, env) {
      const url = new URL(request.url);
      if (url.pathname !== "/api/weather") return env.ASSETS.fetch(request);
      if (request.method !== "GET")
        return new Response(null, { status: 405, headers: { Allow: "GET" } });
      if (!validSource) return unavailable("invalid-source");
      if (!enabled)
        return unavailable(agent ? "invalid-contact" : "missing-contact");
      const grid = cityGrid(url.searchParams);
      if (!grid || !allowed.has(grid))
        return Response.json({ error: "请重新选择城市" }, { status: 400 });
      try {
        if (open) {
          const data = await open(grid);
          if (weatherExpiry(data, Date.now()) <= Date.now())
            return unavailable("data-unavailable");
          return Response.json(data, {
            headers: { "Cache-Control": "no-store" },
          });
        }
        const { body, stale } = await forecast(grid);
        // Re-select the current hour and enforce forecast age on every hit.
        const current = modelWeather(body);
        const query = powerRequest(grid, Date.now());
        const days = await thermal(query.key, query.url);
        return Response.json(
          {
            ...current,
            ...(stale && { stale: true }),
            ...(days.length && { history: days, historySource: "nasa-power" }),
          },
          {
            headers: {
              "Cache-Control":
                stale || current.stale ? "no-store" : "public, max-age=180",
            },
          },
        );
      } catch (error) {
        return unavailable(error?.reason || "data-unavailable", error?.until);
      }
    },
  };
}
