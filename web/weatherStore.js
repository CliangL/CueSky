import { fallbackCity, normalizeWeather, observationUnits, weatherExpiry, weatherReading } from "./weatherInput.js";
// One request and one refresh timer per coordinate pair. A committed widget
// reuses its preview even if React unmounts the picker before mounting it.
const minute = 60_000;
const delays = [2000, 30000, 5 * minute];
const initial = { live: undefined };
// Keep receipt time separate from provider-local observation time. Reusing a
// cached reading or marking it stale must never refresh this timestamp.
const received = new WeakMap();
export const weatherReceivedAt = (observation) =>
  received.get(observation) ?? null;

export const weatherKey = (lat, lon) =>
  new URLSearchParams({ lat: lat ?? fallbackCity.lat, lon: lon ?? fallbackCity.lon }).toString();

function blockingIssue(error) {
  if (error?.reason === "invalid-source")
    return { label: "未配置", detail: "请管理员核对天气源设置" };
  if (error?.reason === "disabled")
    return { label: "已关闭", detail: "服务器已关闭天气服务" };
  if (["missing-contact", "invalid-contact"].includes(error?.reason))
    return { label: "未配置", detail: "请管理员配置天气服务的联系信息" };
  if (error?.reason === "upstream-403")
    return {
      label: "请求被拒",
      detail: "天气服务拒绝了请求，请管理员检查联系信息",
    };
  if (error?.status === 400)
    return { label: "城市无效", detail: "请重新选择天气城市" };
  if ([401, 403].includes(error?.status))
    return { label: "请登录", detail: "请重新登录后查看天气", reauth: true };
}

export function weatherStore(load, page, now = Date.now) {
  const locations = new Map();
  const expired = (source) => source.live && now() >= source.expires;
  function publish(source) {
    if (source.live) received.set(source.live, source.last);
    source.state = { live: source.live, notice: source.notice };
    for (const notify of source.listeners) notify();
  }
  function schedule(source) {
    clearTimeout(source.timer);
    if (!source.listeners.size || page.hidden || source.running) return;
    const next = Math.min(
      source.next,
      source.live ? source.expires : Infinity,
      source.blocked || Infinity,
    );
    if (Number.isFinite(next))
      source.timer = setTimeout(
        source.wake,
        Math.min(2 ** 31 - 1, Math.max(0, next - now())),
      );
  }
  async function refresh(source, force = false) {
    if (!source || source.running || !source.listeners.size) return;
    clearTimeout(source.timer);
    if (page.hidden) return;
    if (expired(source)) {
      source.live = null;
      publish(source);
    }
    if (source.blocked && now() >= source.blocked) {
      source.blocked = 0;
      if (source.next === Infinity) {
        source.notice = {
          label: "暂不可用",
          detail: "天气更新已暂停",
          retry: true,
        };
        publish(source);
      }
    }
    if (source.blocked || (!force && now() < source.next)) {
      schedule(source);
      return;
    }
    source.running = true;
    try {
      const data = normalizeWeather(await load(source.key));
      if (!Number.isFinite(data?.temperature_2m) || !data.mode) throw Error();
      const receipt = now();
      const replay =
        data.stale &&
        source.frame &&
        data.source === source.frame.provider &&
        data.time === source.frame.time;
      const last = replay ? source.last : receipt;
      const expires = weatherExpiry(data, last);
      if (receipt >= expires) throw Error("天气预报已过期");
      source.live = { ...data };
      for (const field of Object.keys(observationUnits)) {
        if (field in data) source.live[field] = weatherReading(field, data[field]);
      }
      source.last = last;
      source.expires = expires;
      source.frame = { provider: data.source, time: data.time };
      source.failures = 0;
      source.notice = undefined;
      source.next = receipt + 15 * minute + Math.random() * minute;
    } catch (error) {
      const problem = blockingIssue(error);
      if (problem) {
        const wait = error.reason === "upstream-403" ? error.retryAfter : 0;
        source.notice = problem;
        source.next = source.blocked =
          Number.isFinite(wait) && wait > 0 ? now() + wait : Infinity;
        source.live = null;
      } else {
        const limited = error?.status === 429;
        const delay = delays[source.failures++];
        const wait = error?.retryAfter || (limited ? minute : 0);
        source.blocked = wait > 0 ? now() + wait : 0;
        source.next = delay
          ? Math.max(source.blocked, now() + delay)
          : Infinity;
        const label = limited ? "请求受限" : "暂不可用";
        const hint = delay ? "稍后自动重试" : "已暂停自动重试";
        source.notice = {
          label,
          detail: "天气" + label + "，" + hint,
          retry: !source.blocked,
        };
        source.live =
          source.live && !expired(source)
            ? { ...source.live, stale: true }
            : null;
      }
    } finally {
      source.running = false;
      publish(source);
      schedule(source);
    }
  }
  function subscribe(key, notify) {
    let source = locations.get(key);
    // Signing in remounts the desktop in the same tab. Only the session
    // failure belongs to the old desktop; keep upstream cooldowns intact.
    if (!source || (!source.listeners.size && source.notice?.reauth)) {
      source = {
        key,
        listeners: new Set(),
        next: 0,
        last: 0,
        failures: 0,
        blocked: 0,
      };
      source.wake = () => refresh(source);
      source.online = () => refresh(source, !!source.failures);
    }
    locations.delete(key);
    locations.set(key, source);
    source.listeners.add(notify);
    if (source.listeners.size === 1) {
      page.addEventListener("visibilitychange", source.wake);
      page.defaultView?.addEventListener("online", source.online);
      refresh(source);
    }
    return () => {
      source.listeners.delete(notify);
      if (source.listeners.size) return;
      page.removeEventListener("visibilitychange", source.wake);
      page.defaultView?.removeEventListener("online", source.online);
      clearTimeout(source.timer);
      for (const [oldKey, old] of locations) {
        if (locations.size <= 16) break;
        if (!old.listeners.size) locations.delete(oldKey);
      }
    };
  }
  return {
    subscribe,
    snapshot(key) {
      const source = locations.get(key);
      return source && expired(source) ? null : source?.live;
    },
    state: (key) => locations.get(key)?.state ?? initial,
    retry: (key) => refresh(locations.get(key), true),
  };
}
