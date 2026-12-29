// One validated scene per instance. Drive tick from the animation clock even
// while a third selection waits for one of the two visible groups to retire.
export function seasonTransition({ layers, load, commit, durationMs = 1600 }) {
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  if (!Number.isFinite(durationMs) || durationMs < 0)
    throw new RangeError("季节切换时长无效");
  let target = null,
    error = null,
    closed = false;
  let from, to, pending, request;
  let now = 0,
    u = 1,
    start,
    origin,
    direction;

  function status() {
    const base = from?.id ?? null;
    return {
      target,
      loaded: to?.id === target ? target : base,
      from: base,
      to: to?.id ?? base,
      progress: u,
      loading: pending?.id ?? null,
      error,
      closed,
    };
  }

  function finishRequest() {
    request?.resolve(status());
    request = null;
  }

  // GPU disposers may report an error after dropping their handles. Never
  // treat that as a failed commit and destroy the newly visible group.
  function release(resource) {
    try {
      resource?.close?.();
    } catch (e) {
      error ??= String(e);
    }
  }

  // Never swap sides on a reversal. A third ID first takes the shortest path
  // to a complete endpoint, then starts a fresh transition from that group.
  function aim() {
    const next = target === to.id || (target !== from.id && u >= 0.5) ? 1 : -1;
    if (direction === next) return;
    origin = u;
    start = now;
    direction = next;
  }

  function settle(keep, retire) {
    commit(keep.resource, keep.resource, 1);
    from = keep;
    to = null;
    direction = null;
    u = 1;
    release(retire?.resource);
  }

  async function pump() {
    if (!request || pending || to || closed) return;
    const id = target;
    const controller = new AbortController();
    pending = { id, controller };
    let resource;
    try {
      resource = await load(byId.get(id), controller.signal);
      if (controller.signal.aborted) {
        release(resource);
        return;
      }
      if (typeof resource?.close !== "function")
        throw new TypeError("季节资源未就绪");
      const group = { id, resource };
      if (!from || durationMs === 0) settle(group, from);
      else {
        commit(from.resource, resource, 0);
        to = group;
        u = 0;
        aim();
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        error = String(e);
        release(resource);
      }
    } finally {
      // An aborted decoder may still own a full group until its promise
      // settles. Only now may a newer load take that slot.
      pending = null;
      if (controller.signal.aborted) pump();
      else finishRequest();
    }
  }

  function select(id, nowMs = now) {
    if (closed) throw new Error("季节切换已关闭");
    if (!byId.has(id)) throw new RangeError("未知季节照片");
    now = Math.max(now, nowMs);
    if (target === id && error === null)
      return request?.promise ?? Promise.resolve(status());
    target = id;
    error = null;
    pending?.controller.abort();
    finishRequest();
    if (to) aim();
    if (from?.id === id || to?.id === id) return Promise.resolve(status());
    let resolve;
    const promise = new Promise((done) => {
      resolve = done;
    });
    request = { promise, resolve };
    pump();
    return promise;
  }

  function tick(nowMs) {
    now = Math.max(now, nowMs);
    if (!to) return;
    const weight = origin + direction * ((now - start) / durationMs);
    try {
      if (direction > 0 && weight >= 1) settle(to, from);
      else if (direction < 0 && weight <= 0) settle(from, to);
      else if (u !== weight) {
        commit(from.resource, to.resource, weight);
        u = weight;
      }
    } catch (e) {
      error = String(e);
      try {
        settle(from, to);
      } catch (fallback) {
        error += " / " + String(fallback);
        close();
      }
      finishRequest();
    }
    pump();
  }

  function close() {
    if (closed) return;
    closed = true;
    target = null;
    pending?.controller.abort();
    release(from?.resource);
    release(to?.resource);
    from = to = null;
    u = 1;
    finishRequest();
  }

  return { select, tick, status, close };
}
