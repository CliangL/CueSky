// This is a playback cache, not a catalogue. An authenticated desktop first
// supplies the current installed scene. Only content hashes from that scene
// and its matching seasonal response can be read back. Never store sessions,
// arbitrary URLs, private uploads, weather, settings or decoded GPU buffers.
const digest = /^[a-f0-9]{64}$/;
// Keep a complete set of compressed seasonal assets on large disks.
// A denied estimate or a small origin retains the conservative LRU budget.
const baseline = 192 * 1024 * 1024;
let maximum = baseline;
let estimate;
function sizeCache() {
  estimate ??= Promise.resolve().then(() => navigator.storage.estimate()).then(({quota}) => {
    if (Number.isSafeInteger(quota) && quota > 0)
      maximum = Math.max(32 * 1024 * 1024, Math.min(640 * 1024 * 1024, Math.floor(quota / 8)));
  }).catch(() => {});
}
let current, connection, connectedPrefix;
const stats = { hits: 0, downloads: 0, joined: 0, invalid: 0, storageErrors: 0 };
export function cacheStats() { return { ...stats }; }

export function installedScene(map, catalog, builtin) {
  if (!map?.native || map.draft || map.sceneIssue || map.source !== "template" ||
      !digest.test(map.hash) || !digest.test(map.revision)) return false;
  if (builtin) return !map.path;
  return !!map.path && !!catalog?.some(({ wallSky: item, wall }) =>
    wall === map.path && item?.hash === map.hash &&
    item.revision === map.revision && item.seasonId === map.seasonId &&
    item.displayHash === map.displayHash);
}

function collect(value, hashes) {
  if (!value || typeof value !== "object") return;
  if (digest.test(value.hash) && Number.isSafeInteger(value.bytes))
    hashes.add(value.hash);
  else for (const child of Object.values(value)) collect(child, hashes);
}

// One active wallpaper per document. Clear the allowlist on unmount/logout.
// Unchanged bytes can be shared across different revisions and seasons.
export function activateScene(map, prefix = "") {
  if (!map) return;
  const scope = { map, prefix, hashes: new Set(), requests: new Map() };
  collect(map.resources?.maps, scope.hashes);
  current = scope;
  return () => { if (current === scope) current = undefined; };
}

export function registerSeason(delivery) {
  const scope = current;
  if (scope && scope.map.seasonId && delivery.id === scope.map.seasonId &&
      delivery.pack?.source === scope.map.hash &&
      delivery.pack.revision === scope.map.revision)
    collect(delivery, scope.hashes);
}

export function cachedMap(hash) {
  return current?.hashes.has(hash) === true;
}

export function activeRevision(revision) {
  return !!current && current.map.revision === revision;
}

// Storage denial, a blocked upgrade or an unresponsive disk must not stop
// playback. A miss uses the existing authenticated HTTP path.
function database(prefix) {
  if (connectedPrefix !== prefix) {
    connection?.then(db => db?.close());
    connectedPrefix = prefix;
    connection = undefined;
  }
  if (!connection) {
    sizeCache();
    const forget = () => { if (connection === pending) connection = undefined; };
    const pending = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) return resolve(null);
      const op = indexedDB.open("cuesky-wallpaper-v1" + prefix, 1);
      op.onblocked = () => { stats.storageErrors++; forget(); resolve(null); };
      op.onupgradeneeded = () => {
        op.result.createObjectStore("assets");
        op.result.createObjectStore("usage", { keyPath: "hash" });
      };
      op.onerror = () => reject(op.error);
      op.onsuccess = () => {
        const db = op.result;
        if (connection !== pending) return db.close();
        db.onversionchange = () => { db.close(); forget(); };
        db.onclose = forget;
        resolve(db);
      };
    }).catch(() => { stats.storageErrors++; return null; });
    connection = pending;
  }
  return connection;
}

function read(db, hash) {
  return new Promise((resolve, reject) => {
    const op = db.transaction("assets").objectStore("assets").get(hash);
    op.onsuccess = () => resolve(op.result);
    op.onerror = () => reject(op.error);
  });
}

export function victims(rows, hash, bytes, limit = maximum) {
  const old = rows.filter(row => row.hash !== hash).sort((a, b) => a.used - b.used);
  let total = old.reduce((n, row) => n + row.bytes, bytes);
  const drop = [];
  for (const row of old) {
    if (total <= limit) break;
    drop.push(row.hash);
    total -= row.bytes;
  }
  return drop;
}

// Serialize writes and eviction in one transaction. Scan only tiny metadata,
// not the full set of compressed textures. A failed write rolls back eviction.
function remember(db, hash, data, hit) {
  if (!db || data.byteLength > maximum) return;
  try {
    const tx = db.transaction(["assets", "usage"], "readwrite");
    tx.onabort = () => { stats.storageErrors++; };
    const usage = tx.objectStore("usage"), assets = tx.objectStore("assets");
    const entry = { hash, bytes: data.byteLength, used: Date.now() };
    if (hit) {
      const op = usage.get(hash);
      op.onsuccess = () => { if (op.result) usage.put(entry); };
      return;
    }
    const op = usage.getAll();
    op.onsuccess = () => {
      try {
        for (const key of victims(op.result, hash, data.byteLength)) {
          usage.delete(key);
          assets.delete(key);
        }
        usage.put(entry);
        assets.put({ bytes: entry.bytes, data }, hash);
      } catch { tx.abort(); }
    };
  } catch { stats.storageErrors++; }
}

// Each consumer owns its cancellation and verification. Only concurrent
// transfers of the same signed bytes within the same installation can join.
function abortable(promise, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

async function sharedBytes(scope, spec, signal, fetchBytes) {
  const key = spec.hash + "/" + (spec.bytes ?? "");
  const jobs = scope.requests;
  let job = jobs.get(key);
  if (job) {
    stats.joined++;
  } else {
    const controller = new AbortController();
    stats.downloads++;
    job = { controller, users: 0, promise: Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return fetchBytes(controller.signal);
    }) };
    jobs.set(key, job);
  }
  job.users++;
  try {
    const data = await abortable(job.promise, signal);
    // A decoder may later transfer its array to a worker.
    return job.users === 1 ? data : new Uint8Array(data);
  } finally {
    if (--job.users === 0) {
      jobs.delete(key);
      if (signal.aborted) job.controller.abort();
    }
  }
}

// The verifier runs on every hit and on every completed download. Corruption
// falls back to the same verified network path, without retrying a bad origin.
export async function localAsset(spec, signal, verify, fetchBytes) {
  signal.throwIfAborted();
  const scope = digest.test(spec.hash) && current;
  let db, timer;
  if (scope) {
    try {
      const entry = await abortable(Promise.race([
        database(scope.prefix).then(store => { db = store; return store && read(store, spec.hash); }),
        new Promise(resolve => { timer = setTimeout(resolve, 1200); }),
      ]), signal);
      if (entry?.data instanceof Uint8Array && entry.data.byteLength === entry.bytes &&
          (!spec.bytes || spec.bytes === entry.bytes)) {
        const result = await verify(entry.data);
        signal.throwIfAborted();
        stats.hits++;
        remember(db, spec.hash, entry.data, true);
        return result;
      }
    } catch { signal.throwIfAborted(); stats.invalid++; }
    finally { clearTimeout(timer); }
  }
  signal.throwIfAborted();
  const data = scope ? await sharedBytes(scope, spec, signal, fetchBytes) : await fetchBytes(signal);
  const result = await verify(data);
  signal.throwIfAborted();
  if (scope && current === scope) remember(db, spec.hash, data, false);
  return result;
}
