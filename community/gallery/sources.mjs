import application from "../../package.json" with { type: "json" };
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  mkdir,
  readFile,
  realpath,
  rename,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { infoOrNull, requireValue as check } from "./store.mjs";
export { pem, atomic, exclusive, sourceRoot, get };

const pem = { type: "spki", format: "pem" };
async function atomic(path, data) {
  const stage = join(dirname(path), ".tmp-" + randomUUID());
  try {
    await writeFile(stage, data, { flag: "wx", mode: 0o600, flush: true });
    await rename(stage, path);
  } finally {
    await unlink(stage).catch(() => {});
  }
}
async function exclusive(folder, fn) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  check((await infoOrNull(folder)).isDirectory(), "请使用独立目录");
  const lock = join(folder, ".updating");
  await mkdir(lock);
  try {
    const objects = join(folder, "objects");
    await mkdir(objects, { recursive: true });
    check((await infoOrNull(objects)).isDirectory(), "资源目录不可用");
    return await fn();
  } finally {
    await rmdir(lock);
  }
}

export const officialCenter = "https://cueskyupdates.cliang.fun/";
export const playerVersion = application.version;
export function releaseVersion(value) {
  return typeof value === "string" && value.length <= 40 &&
    /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(value) &&
    value.split(".").every(n => Number.isSafeInteger(Number(n)));
}

// A transient origin failure must not hide the gallery for the next six hours.
// Only retry our own idempotent GETs, never other feeds, 4xx or invalid data.
export async function fetchUpdate(url, options) {
  if (!String(url).startsWith(officialCenter)) return fetch(url, options);
  for (let attempt = 0; ; attempt++) {
    options.signal?.throwIfAborted();
    try {
      const response = await fetch(url, options);
      if (response.status < 500 || attempt >= 2) return response;
      await response.body?.cancel();
    } catch (error) {
      if (attempt >= 2 || options.signal?.aborted) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 350 * (attempt + 1)));
  }
}

export const githubRelease =
  "https://github.com/CliangL/CueSky/releases/download/gallery-v1/";
const assetOrigin = "https://release-assets.githubusercontent.com";
const assetPath =
  /^\/github-production-release-asset\/1506393502\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

const attachmentFields = new Set(
  (
    "sp sv sr spr se rscd rsct skoid sktid skt ske sks skv sig jwt " +
    "response-content-disposition response-content-type"
  ).split(" "),
);

function sourceRoot(input) {
  if (!/^[a-z]+:/i.test(input) || /^[a-z]:[\\/]/i.test(input))
    return resolve(input);
  const url = new URL(input);
  check(
    (url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["127.0.0.1", "[::1]"].includes(url.hostname))) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash,
    "订阅地址需为 HTTPS、回环 HTTP 或本地目录",
  );
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  if (url.href === githubRelease)
    check(
      input === githubRelease || input === githubRelease.slice(0, -1),
      "请使用正式的 GitHub 发行目录地址",
    );
  return url.href;
}

// A release may ship a public directory URL. It can never choose the signing
// identity, a local filesystem path or an authenticated download address.
export function releaseAddress(url) {
  check(
    typeof url === "string" &&
      /^https:\/\//i.test(url) &&
      !/[\s\\?#@]/.test(url) &&
      url.length <= 2048,
    "发行地址只接受不含凭据、查询参数或片段的 HTTPS 目录",
  );
  return sourceRoot(url);
}

export async function releaseFeed(folder) {
  const file = join(folder, "feed.json");
  const info = await infoOrNull(file);
  if (!info) return;
  check(info.isFile() && info.size <= 4096, "发行来源文件无效");
  const value = JSON.parse(await readFile(file, "utf8"));
  check(Object.keys(value).length === 1, "发行来源只允许填写地址");
  return releaseAddress(value.url);
}

export async function selectFeed(root, override, customTrust) {
  if (override === "off") return;
  if (override) return sourceRoot(override);
  const local = resolve(root, "../library");
  if ((await infoOrNull(join(local, "release.json")))?.isFile()) return local;
  if (!customTrust) return releaseFeed(resolve(root, "../bundled"));
}

// GitHub supplies an expiring attachment URL. Never persist it, log it, or
// let redirects choose the feed, its resource name or another destination.
function githubAttachment(location, filename) {
  const error = "GitHub 发行附件地址无效";
  check(
    location?.startsWith(assetOrigin + "/") && !/[\s\\#]/.test(location),
    error,
  );
  const url = new URL(location);
  const params = url.searchParams;
  check(
    location.split("?")[0] === assetOrigin + url.pathname &&
      assetPath.test(url.pathname) &&
      [...params.keys()].every((key) => attachmentFields.has(key)) &&
      params.size === new Set(params.keys()).size &&
      params.get("sig") &&
      params.get("response-content-disposition") ===
        "attachment; filename=" + filename,
    error,
  );
  return url;
}

export async function* streamSource(source, name, max, relayParts = false, version = playerVersion) {
  const root = sourceRoot(source);
  if (!/^https?:/.test(root)) {
    const file = join(root, name);
    check(
      (await realpath(file)) === join(await realpath(root), name),
      "订阅目录禁止符号链接",
    );
    const s = await infoOrNull(file);
    check(s?.isFile() && s.size <= max, "订阅资源不可用或过大");
    yield* createReadStream(file);
    return;
  }
  check(
    typeof name === "string" &&
      /^(?:release\.json|parts\/[0-9a-f]{64}\.bin|objects\/[0-9a-f]{64}\.cuesky)$/.test(
        name,
      ),
    "订阅资源路径无效",
  );
  const github = root === githubRelease;
  // Only an explicit center may hand a signed part to the fixed official repository.
  // An override, catalog or thumbnail cannot opt itself in with a redirect.
  const handoff = relayParts && !github && name.startsWith("parts/");
  const filename = github ? name.slice(name.lastIndexOf("/") + 1) : name;
  const options = {
    ...(root === officialCenter + "wallpapers/" && releaseVersion(version) && {
      headers: { "user-agent": "CueSkyGallery/2 (" + version + ")" },
    }),
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(max > 48 * 1024 ** 2 ? 900000 : 120000),
    // Immutable parts can be cached by a mirror. The signed release stays fresh.
    ...(name === "release.json" ? { cache: "no-store" } : {}),
  };
  const mirror = handoff && root === officialCenter + "wallpapers/";
  let response = await fetchUpdate(new URL(filename, root), {
    ...options,
    redirect: github || handoff ? "manual" : "error",
  }).catch((cause) => {
    if (!mirror) throw cause;
    throw Object.assign(Error("更新中心连接失败"), { retryAtMirror: true });
  });
  if (name === "release.json" && root === officialCenter + "wallpapers/" && response.status === 426) {
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      if ((size += chunk.length) > 2048) break;
      chunks.push(chunk);
    }
    let minimum;
    try {
      if (size <= 2048) minimum = JSON.parse(Buffer.concat(chunks)).minPlayer;
    } catch { /* Invalid remote messages are never shown verbatim. */ }
    throw Object.assign(Error("请先升级 CueSky，再检查壁纸更新"), {
      code: "CUESKY_UPGRADE", minPlayer: releaseVersion(minimum) ? minimum : null,
    });
  }
  if (mirror && response.status >= 500) {
    await response.body?.cancel();
    throw Object.assign(Error("更新中心暂不可用"), { retryAtMirror: true });
  }
  if (handoff && response.status === 302) {
    await response.body?.cancel();
    const resource = name.slice("parts/".length);
    check(
      response.headers.get("location") === githubRelease + resource,
      "壁纸分片转交地址无效",
    );
    yield* streamSource(githubRelease, name, max);
    return;
  }
  if (github && response.status === 302) {
    await response.body?.cancel();
    const url = githubAttachment(response.headers.get("Location"), filename);
    response = await fetch(url, { ...options, redirect: "error" });
  }
  if (
    response.status !== 200 ||
    !response.body ||
    Number(response.headers.get("content-length")) > max
  ) {
    await response.body?.cancel();
    throw Error("订阅资源不可用或过大");
  }
  let size = 0;

  for await (const chunk of response.body) {
    size += chunk.length;
    check(size <= max, "订阅资源超过声明大小");
    yield chunk;
  }
}
async function get(source, name, max, version) {
  const chunks = [];
  let size = 0;
  for await (const chunk of streamSource(source, name, max, false, version)) {
    check((size += chunk.length) <= max, "订阅资源超过声明大小");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
