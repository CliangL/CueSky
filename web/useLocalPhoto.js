import { useLayoutEffect, useState } from "react";
import { localAsset } from "./wallpaperCache.js";

// Only called for the active installed scene. A legacy, non-display PNG
// remains on the old image path. Do not import old production originals.
export function photoHash(map, path, textureHash) {
  if (!map || !path) return;
  if (textureHash) return textureHash;
  if (!map.path && path.endsWith("/lake.png?v=" + map.hash)) return map.hash;
  const hash = map.displayHash || map.hash;
  if (path.endsWith("/api/files/" + hash + ".jpg") ||
      path.endsWith("/api/files/" + hash + ".webp")) return hash;
}

async function readPhoto(path, limit, signal) {
  const res = await fetch(path, { signal, priority: "high", mode: "same-origin",
    credentials: "same-origin", redirect: "error" });
  if (res.status !== 200 || !res.body || Number(res.headers.get("content-length")) > limit) {
    await res.body?.cancel().catch(() => {});
    throw Error("壁纸主图不可用");
  }
  const chunks = [], reader = res.body.getReader();
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw Error("壁纸主图过大");
      chunks.push(value);
    }
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function useLocalPhoto(path, hash) {
  const [photo, set] = useState(null);
  useLayoutEffect(() => {
    if (!hash) return;
    let url;
    const controller = new AbortController(), { signal } = controller;
    const png = path.includes("/lake.png?v=");
    const limit = png ? 24 * 1024 ** 2 : 5000000;
    const type = png ? "image/png" : path.endsWith(".jpg") ? "image/jpeg" : "image/webp";
    const verify = async bytes => {
      if (!bytes.byteLength || bytes.byteLength > limit) throw Error("壁纸主图大小异常");
      const { checkImageBytes } = await import("./landscape/assets.js");
      return checkImageBytes({ hash, bytes: bytes.byteLength }, bytes, signal);
    };
    const timeout = setTimeout(() => controller.abort(), 45000);
    let mounted = true;
    localAsset({ hash }, signal, verify, shared => readPhoto(path, limit, shared))
      .then(data => {
        if (!mounted) return;
        url = URL.createObjectURL(new Blob([data], { type }));
        set({ path, hash, url });
      })
      .catch(() => { if (mounted) set({ path, hash, url: path }); })
      .finally(() => clearTimeout(timeout));
    return () => {
      mounted = false;
      clearTimeout(timeout);
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      set(null);
    };
  }, [path, hash]);
  if (!hash) return path;
  return photo?.hash === hash && photo.path === path ? photo.url : undefined;
}
