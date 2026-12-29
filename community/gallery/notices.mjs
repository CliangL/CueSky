// One timer and one signed metadata request per installation, independent of
// visitor count. No feed requests from the status endpoint.
export function createNotices({ hours, browse, current, configured, onChecked }) {
  const interval = Number(hours);
  if (!Number.isInteger(interval) || interval < 0 || interval > 168)
    throw Error("CUESKY_UPDATE_HOURS 需要 0 到 168 之间的整数");
  let latest,
    pending,
    timer,
    stopped = false,
    failed = false;
  const enabled = () => interval > 0 && configured && !current()?.mounted;
  function check() {
    // Concurrent manual and scheduled checks share only the in-flight request.
    pending ??= Promise.resolve()
      .then(browse)
      .then((catalog) => {
        if (!stopped && enabled()) {
          latest = { ...catalog, checkedAt: Date.now() };
          failed = false;
          onChecked?.(catalog);
        }
        return catalog;
      })
      .catch((e) => {
        failed = true;
        throw e;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  }
  function status() {
    if (!enabled()) return null;
    const versions = new Map(
      current()?.entries?.map((item) => [item.id, item.revision]) ?? [],
    );
    const updates = [],
      additions = [];
    for (const item of latest?.files ?? []) {
      if (!versions.has(item.id)) additions.push(item);
      else if (versions.get(item.id) < item.revision) updates.push(item);
    }
    return { checkedAt: latest?.checkedAt ?? null, failed, updates, additions };
  }
  function schedule(delay) {
    if (!enabled() || stopped || timer) return;
    timer = setTimeout(async () => {
      try {
        await check();
      } catch {
        /* Show only a generic failure, never the origin. */
      } finally {
        timer = undefined;
        schedule(interval * 3600000);
      }
    }, delay);
    timer.unref();
  }
  return {
    check,
    status,
    start: () => schedule(10000 + Math.floor(Math.random() * 50000)),
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
