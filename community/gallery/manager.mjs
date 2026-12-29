// Local installation only. The browser supplies a file or a signed digest,
// never a server filename, a trust anchor or a destination URL.
import { sameOrigin } from "../accounts.mjs";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { githubRelease, officialCenter, playerVersion } from "./sources.mjs";
import { sha } from "./store.mjs";
import { createNotices } from "./notices.mjs";
import { prepareLibrary } from "../mount.mjs";
import {
  browseChannel,
  fetchCover,
  maxPackage,
  officialInstall,
  pickChannel,
  runChannel,
} from "./channel.mjs";

const localNames = new Set(["localhost", "127.0.0.1", "[::1]"]);
const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function requireRequest(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { publicStatus: status });
}
function site(req) {
  const host = req.headers.host;
  try {
    const url = new URL("http:" + "//" + host);
    if (url.host === host && localNames.has(url.hostname)) return true;
  } catch {}
  return false;
}

function access(req, token, dataDir, mounted) {
  if (mounted) return "mounted";
  if (!dataDir) return "readonly";
  if (token) return "token";
  // Never grant implicit local privileges to other devices, reverse proxies
  // or a site that happens to resolve to this computer.
  return site(req) &&
    loopback.has(req.socket.remoteAddress) &&
    loopback.has(req.socket.localAddress) &&
    !Object.keys(req.headers).some(
      (h) =>
        h.startsWith("x-forwarded-") || h === "forwarded" || h === "x-real-ip",
    )
    ? "local"
    : "readonly";
}
function authorize(req, mode, token) {
  const { origin, host, authorization } = req.headers;
  const allowed = req.cueskyGateway || req.cueskyHost === "fnos-port"
    ? sameOrigin(req, !!req.cueskySecure)
    : origin === "https:" + "//" + host || (site(req) && origin === "http:" + "//" + host);
  requireRequest(
    allowed &&
      req.headers["x-cuesky-action"] === "gallery" &&
      (!req.headers["sec-fetch-site"] ||
        req.headers["sec-fetch-site"] === "same-origin"),
    "请从本机主页或同源 HTTPS 入口操作",
    403,
  );
  if (mode === "local") return;
  requireRequest(mode === "token", "当前服务仅允许浏览已安装壁纸", 403);
  const expected = Buffer.from("Bearer " + token);
  const actual = Buffer.from(authorization || "");
  requireRequest(
    expected.length === actual.length && timingSafeEqual(expected, actual),
    "管理码不正确，请重新输入",
    403,
  );
}

async function jsonBody(req) {
  requireRequest(
    req.headers["content-type"]?.split(";")[0] === "application/json",
    "需要 JSON 请求",
    415,
  );
  let text = "";
  for await (const chunk of req) {
    requireRequest(text.length + chunk.length <= 1024, "请求过大", 413);
    text += chunk.toString("utf8");
  }
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value))
      return value;
  } catch {}
  requireRequest(false, "请求格式错误");
}

async function receive(req, dataDir, install) {
  const size = Number(req.headers["content-length"]);
  requireRequest(
    req.headers["content-type"] === "application/octet-stream" &&
      !req.headers["content-encoding"],
    "只接受原始 .cuesky 文件",
    415,
  );
  requireRequest(
    Number.isSafeInteger(size) && size > 0 && size <= maxPackage,
    "文件为空或超过单套包上限",
    413,
  );
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const file = join(dataDir, ".import-" + randomUUID() + ".cuesky");
  const handle = await open(file, "wx", 0o600);
  try {
    try {
      let written = 0;
      for await (const chunk of req) {
        requireRequest((written += chunk.length) <= size, "上传长度错误");
        await handle.writeFile(chunk);
      }
      requireRequest(written === size && req.complete, "上传未完成");
    } finally {
      await handle.close();
    }
    return await install(file);
  } finally {
    await unlink(file).catch(() => {});
  }
}

function result(res, status, json) {
  res
    .writeHead(status, { "Content-Type": "application/json; charset=utf-8" })
    .end(JSON.stringify(json));
}

// Only installed identities and revisions affect the browser's refresh marker.
export function libraryMarker(library) {
  const ids = (library?.entries ?? []).map(({ id, revision }) => [id, revision]);
  return sha(JSON.stringify(ids.sort()));
}

export function createManager({
  version = playerVersion,
  presets = [],
  dataDir,
  root,
  publicKey,
  feed,
  relayParts = false,
  managerToken,
  accountSession,
  updateHours = 0,
  builtinFile,
  library,
  activate,
}) {
  if (managerToken && !/^[!-~]{24,256}$/.test(managerToken))
    throw Error(
      "CUESKY_MANAGER_TOKEN 需要 24 到 256 个不含空格的可见 ASCII 字符",
    );
  // One NAS operation owns the writer lock, not the initiating browser tab.
  let active = null, lastInstall = null;
  function visible(mode, job) {
    if (!job || !["local", "token"].includes(mode)) return null;
    if (mode === "local") return job;
    const { key, action, phase, done, total } = job;
    return { key, action, phase, done, total };
  }
  const source = { source: feed, dataDir, publicKey, version, relayParts, presets };
  let stopped = false, queue = [];
  let covers = new Map();
  const notices = createNotices({
    hours: updateHours,
    browse: async () => {
      const catalog = await browseChannel(source);
      catalog.files = catalog.files.filter((item) =>
        !(builtinFile && item.id === "alpine") &&
        !presets.some(p => p.id === item.id && p.revision >= item.revision),
      );
      covers = new Map(
        catalog.files
          .filter((item) => item.cover)
          .map(({ cover }) => [cover.hash, cover]),
      );
      return catalog;
    },
    configured: !!(feed && dataDir),
    current: library,
    onChecked: ({ files }) => {
      if (stopped || !officialInstall(source)) return;
      queue = files.filter(row => row.autoInstallWith === version && row.id !== "alpine");
      void drain();
    },
  });
  async function apply(job, body, req, automatic = false) {
    const { action } = job;
    let candidate;
    try {
      // Reuse the exact checked handles. A failed commit closes them and keeps
      // the previous generation serving all readers.
      const verify = async (packs) => {
        if (!packs.length && !builtinFile) {
          candidate = null;
          return null;
        }
        job.phase = "install";
        candidate = await prepareLibrary(packs, {
          root,
          builtinFile,
          publicKey,
        });
        return candidate.catalog;
      };
      const run = (...argv) =>
        runChannel(argv, dataDir, verify, publicKey, !!builtinFile, { version, presets });
      const summary =
        action === "import"
          ? await receive(req, dataDir, (path) => run("install", path))
          : action === "remove"
            ? await run("remove", body.hash)
            : action === "rollback"
              ? await run("rollback")
              : await pickChannel({
                  ...source,
                  automatic,
                  hash: body.hash,
                  hasBuiltin: !!builtinFile,
                  validatePacks: verify,
                  progress: update => Object.assign(job, update),
                });
      if (!stopped) {
        activate(candidate);
        candidate = null;
      }
      job.phase = "complete";
      return summary;
    } finally {
      if (candidate) await candidate.close().catch(() => {});
    }
  }

  function finish(job) {
    if (job.action === "install") {
      if (job.phase !== "complete") job.phase = "failed";
      lastInstall = { ...job, until: Date.now() + 60000 };
    }
    active = null;
  }

  // Only a verified service-side check can enqueue these. Browser input
  // never controls the automatic flag, and all writers share one lock.
  async function drain() {
    while (!active && !stopped && queue.length && !library()?.mounted) {
      const row = queue.shift();
      if (library()?.entries.some(item => item.id === row.id && item.revision >= row.revision))
        continue;
      const job = active = {
        key: randomUUID(), action: "install", phase: "prepare", automatic: true,
        id: row.id, title: row.title, done: 0, total: row.bytes,
      };
      try {
        await apply(job, { hash: row.hash }, null, true);
      } catch {
        // A subsequent signed check can retry. Never acknowledge a failure.
      } finally {
        finish(job);
      }
    }
  }

  async function manage(req, res, path) {
    const mode = accountSession
      ? library()?.mounted
        ? "mounted"
        : accountSession(req)
          ? "local"
          : "readonly"
      : access(req, managerToken, dataDir, library()?.mounted);
    const status = async (summary) => ({
      mode,
      ...((feed === githubRelease || feed === officialCenter + "wallpapers/") && { official: true }),
      configured: !!feed,
      automatic: !!notices.status() && officialInstall(source),
      notices: notices.status(),
      ...(!summary && active && visible(mode,active) && { operation: visible(mode,active) }),
      installed: library()?.entries || [],
      rollback: !!(
        dataDir &&
        mode !== "mounted" &&
        (summary ?? (await runChannel(["status"], dataDir))).previous
      ),
    });
    const action = path.slice("/api/gallery/".length);
    let job;
    if (path === "/api/gallery/progress" && req.method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      const latest = lastInstall?.until > Date.now() ? lastInstall : null;
      return result(res, 200, { operation: visible(mode, active), latest: visible(mode, latest) });
    }
    try {
      if (
        path === "/api/gallery" &&
        req.method === "GET" &&
        accountSession &&
        !accountSession(req)
      )
        return result(res, 200, {
          ...((feed === githubRelease || feed === officialCenter + "wallpapers/") && { official: true }),
          mode: "readonly",
          installed: library()?.entries || [],
        });
      if (path === "/api/gallery" && req.method === "GET")
        return result(res, 200, await status());
      requireRequest(
        ["check", "install", "import", "rollback", "remove", "cover"].includes(
          action,
        ),
        "无此操作",
        404,
      );
      requireRequest(req.method === "POST", "请求方法不支持", 405);
      authorize(req, mode, managerToken);
      if (action === "cover") {
        const { hash } = await jsonBody(req);
        const cover = covers.get(hash);
        requireRequest(cover, "请刷新可用壁纸", 404);
        const data = await fetchCover(feed, cover, version);
        return res
          .writeHead(200, {
            "Content-Type": "image/webp",
            "Content-Length": data.length,
          })
          .end(data);
      }
      if (active) {
        req.resume();
        return result(res, 409, { error: "壁纸任务正在进行", operation: visible(mode, active) });
      }
      job = active = { key: randomUUID(), action, phase: "prepare", done: 0, total: 0 };
      const body = action === "import" ? {} : await jsonBody(req);
      if (action === "check" || action === "install")
        requireRequest(feed, "服务尚未配置壁纸源", 409);
      if (action === "check") return result(res, 200, await notices.check());
      if (action === "remove") {
        requireRequest(
          typeof body.hash === "string" &&
            /^[a-f0-9]{64}$/.test(body.hash) &&
            library()?.entries.some(
              (item) => !item.builtin && item.hash === body.hash,
            ),
          "此壁纸不可删除或已更改",
          409,
        );
      }
      const summary = await apply(job, body, req);
      return result(res, 200, {
        ...(await status(summary)),
        received: summary.received ?? 0,
        reused: summary.reused ?? 0,
        resumed: summary.resumed ?? 0,
        ...(action === "remove" && {
          removedBytes: summary.removedBytes,
          cleanupPending: summary.cleanupPending,
        }),
      });
    } catch (e) {
      if (res.destroyed) return;
      const messages = {
        remove: "删除失败，请检查壁纸库后重试",
        cover: "暂时无法载入预览图",
        check: "无法核验壁纸清单，请检查资源地址、版本与发行签名",
        rollback: "找不到完整的上一版，请检查本机安装记录",
        install: "下载或校验失败，请重新检查更新后再试",
        import: "文件导入失败，请检查 .cuesky 文件是否完整、签名是否受信",
      };
      let reason = messages[action] || "壁纸操作失败";
      if (e.code === "CUESKY_UPGRADE") {
        const target = e.minPlayer ? " 至 " + e.minPlayer + " 或更高版本" : "";
        return result(res, 426, { error: "请通过原安装渠道升级 CueSky" + target + "，再检查壁纸更新" });
      }
      if (e.code === "ENOSPC") reason = "安装空间不足，请清理空间后重试";
      else if (e.code === "EEXIST") reason = "壁纸目录正在更新，请稍后重试";
      else if (e.message === "默认壁纸已随程序安装") reason = e.message;
      else if (/替换需更高/.test(e.message))
        reason = "已安装相同或更新版本，请检查文件";
      return result(res, e.publicStatus || 422, {
        error: e.publicStatus ? e.message : reason,
      });
    } finally {
      if (job) {
        finish(job);
        void drain();
      }
    }
  }
  function stop() {
    stopped = true;
    queue = [];
    notices.stop();
  }
  return { manage, notices: notices.status, start: notices.start, stop };
}
