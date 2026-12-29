import { checkImageBytes, download } from "./landscape/assets.js";
import { beginMasterRead } from "./landscape/master-upload.js";
import { appPath } from "./appPath.js";

// Cache only the published, immutable default PNG. Account and uploaded
// wallpaper data do not use this cache. Keep one revision on this origin.
export async function alpineSource(spec, signal, target) {
  const stem = "/api/files/" + spec.hash;
  const key = stem + ".png";
  const cache = await globalThis.caches?.open("cuesky-public-alpine-v1").catch(() => null);
  try {
    const response = await cache?.match(appPath(key));
    if (response) {
      signal.throwIfAborted();
      const finish = beginMasterRead(target, spec.hash, signal);
      try {
        const bytes = await checkImageBytes(spec, new Uint8Array(await response.arrayBuffer()), signal);
        return { image: new Blob([bytes], { type: "image/png" }), cached: true };
      } finally {
        finish?.();
      }
    }
  } catch {
    signal.throwIfAborted();
    await cache?.delete(key).catch(() => {});
  }
  const bytes = await download(spec, signal, undefined, stem);
  const image = new Blob([bytes], { type: "image/png" });
  // A small cache or private browsing can reject the write. The verified
  // bytes are still suitable for this visit.
  if (cache) void cache.put(appPath(key), new Response(image, {
    headers: { "Content-Type": image.type },
  })).then(async () => {
    for (const entry of await cache.keys()) {
      if (new URL(entry.url).pathname !== appPath(key)) await cache.delete(entry);
    }
  }).catch(() => {});
  return { image, cached: false };
}
