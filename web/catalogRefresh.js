// The desktop can be notified by both the update poll and the job observer.
// Commit only a successfully loaded revision, and serialize catalogue reads.
export function catalogRefresh(initial, read) {
  let applied = initial, running, latest;
  return async function check(marker, installed = false) {
    if (!marker && !installed) return false;
    const request = { marker, installed };
    if (!installed) latest = request;
    while (running) {
      if (!installed && (running.installed || running.marker === marker)) return false;
      await running.done.catch(() => {});
      if (!installed && latest !== request) return false;
    }
    if (!installed && marker === applied) return false;
    // An install may have completed after an earlier request was sent.
    request.done = read();
    running = request;
    try {
      const loaded = (await request.done) || marker;
      const changed = loaded !== applied;
      applied = loaded;
      return changed;
    } finally {
      running = undefined;
    }
  };
}
