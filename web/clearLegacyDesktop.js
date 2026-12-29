// SPDX-License-Identifier: MPL-2.0
// These were the only per-user storage namespaces. Never open a retired database
// or inspect a retired desktop. Default, local and preview storage stay in place.
const privateID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const personalKey = /^cuesky\.(?:profile\.v1|versions\.v1|device-links\.v1|read|history|favorites)\.([A-Fa-f0-9-]+)$/;
const networkKey = /^home\.address\.([A-Fa-f0-9-]+)\.(?:mode|services|target)$/;
const personalDB = /^cuesky\.(?:media|versions\.v2)\.([A-Fa-f0-9-]+)$/;
const retainedLocal = /^cuesky\.versions\.v1\.(?:owner|local|demo)$/;
const retainedDB = /^cuesky\.versions\.v2\.(?:owner|local|demo)$/;

async function digest(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

// Only rewrite the obsolete field of generated v3 files. Do not change any
// other data or silently repair an invalid checksum.
async function stripDirectory(json, hash) {
  if (typeof json !== "string" || !json.includes('"members"')) return json;
  let data;
  try { data = JSON.parse(json); } catch { return json; }
  if (data?.format !== "CueSky.user.v3" || !Object.hasOwn(data, "members")) return json;
  const { checksum, ...doc } = data;
  const valid = await hash(JSON.stringify(doc)) === checksum;
  delete doc.members;
  return JSON.stringify({ ...doc, checksum: valid ? await hash(JSON.stringify(doc)) : checksum });
}

async function cleanLocalVersions(key, hash) {
  const before = localStorage.getItem(key);
  const rows = JSON.parse(before);
  if (!Array.isArray(rows)) return;
  let changed = false;
  for (const row of rows) {
    const json = await stripDirectory(row?.json, hash);
    if (json !== row?.json) {
      row.json = json;
      changed = true;
    }
  }
  if (changed && before === localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(rows));
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    // An older tab can still hold an open connection. The browser queues the
    // deletion until that connection closes. Do not block the new desktop.
    request.onblocked = () => resolve();
  });
}

async function cleanVersions(name, hash) {
  const request = indexedDB.open(name);
  // Browsers without databases() may not have this store. Never create one.
  request.onupgradeneeded = () => request.transaction.abort();
  const db = await result(request);
  if (!db) return;
  try {
    const files = () => db.transaction("files").objectStore("files");
    for (const key of await result(files().getAllKeys())) {
      if (key === "list") continue;
      const before = await result(files().get(key));
      const json = await stripDirectory(before, hash);
      if (before === json) continue;
      // Hashing may span transactions. Avoid reviving a deleted checkpoint.
      await new Promise((resolve, reject) => {
        const tx = db.transaction("files", "readwrite");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        const store = tx.objectStore("files");
        const read = store.get(key);
        read.onsuccess = () => { if (read.result === before) store.put(json, key); };
      });
    }
  } finally { db.close(); }
}

export async function clearLegacyDesktop(hash = digest) {
  const ids = new Set();
  const versions = [];
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) {
      const id = (personalKey.exec(key) || networkKey.exec(key))?.[1];
      if (id && privateID.test(id)) {
        ids.add(id);
        localStorage.removeItem(key);
      } else if (retainedLocal.test(key)) versions.push(key);
    }
  } catch { /* Storage can be unavailable even if IndexedDB works. */ }
  const names = new Set();
  try {
    for (const { name } of await indexedDB.databases()) names.add(name);
  } catch {
    for (const id of ids) {
      names.add("cuesky.media." + id);
      names.add("cuesky.versions.v2." + id);
    }
    for (const scope of ["owner", "local", "demo"]) names.add("cuesky.versions.v2." + scope);
  }
  const jobs = versions.map(key => cleanLocalVersions(key, hash));
  if (typeof indexedDB !== "undefined") {
    for (const name of names) {
      const id = personalDB.exec(name)?.[1];
      if (id && privateID.test(id)) jobs.push(result(indexedDB.deleteDatabase(name)));
      else if (retainedDB.test(name)) jobs.push(cleanVersions(name, hash));
    }
  }
  await Promise.allSettled(jobs);
}
