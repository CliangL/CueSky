import { extensions } from "./extensions.mjs";
// Standalone server. A single administrator controls the shared wallpaper
// library. Members can opt in to synchronized desktops.
import { createServer } from "node:http";
import { createServer as httpsServer } from "node:https";
import { nativeNetwork, privateIPv4 } from "./fnos-access.mjs";
import { randomBytes, X509Certificate } from "node:crypto";
import { chmod, link, lstat, open, readdir, realpath, readFile, rename, stat, statfs, symlink, unlink } from "node:fs/promises";
import { addressKind, lanOrigin } from "../web/lanTarget.js";
import { control } from "./control.mjs";
import { monitor } from "./metrics.mjs";
import { createAccounts, gatewayProof, gatewayReferer, RequestError } from "./accounts.mjs";
import { musicLibrary } from "./music.mjs";
import { openProfiles, desktopApi } from "./profiles.mjs";
import { constants } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { isGalleryPath } from "./gallery/store.mjs";
import { blockSize } from "./gallery/sealed.mjs";
import { homedir } from "node:os";
import { systemUpdate } from "./system-update.mjs";
import { createUpdates, summary } from "./updates.mjs";
import { createManager, libraryMarker } from "./gallery/manager.mjs";
import { selectFeed } from "./gallery/sources.mjs";
import { mount, packagedAlpine } from "./mount.mjs";
import { loadStarter } from "./starter.mjs";
import { createNews } from "./news.mjs";

const types = {
  ".bin": "application/octet-stream",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};
const pages = new Set([
  "index.html",
  "favicon.ico",
  "mark.svg",
  "jiangnan.webp",
  "album.svg",
  "cuesky-share.png",
  "apple-touch-icon.png",
  "inter-numeric/OFL.txt",
  "credits.txt",
  "NOTICE.txt",
  "LICENSE.txt",
  "catalog/hyg.txt",
  "catalog/hyg-faint.txt",
]);
const assets =
  /^assets\/[\w-][\w.-]*\.(?:js|css|svg|png|jpg|webp|woff2|txt|bin)$/;
const immutable =
  /^(?:assets\/|runtime\/map\/[a-f0-9]{64}[.-]|api\/files\/[a-f0-9]{64}\.)/;

function security(res, gateway = false) {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; media-src 'self' blob: data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-src https: http:; frame-ancestors " +
      // The fnOS desktop embeds the gateway page in a same-origin iframe.
      (gateway ? "'self'" : "'none'") +
      "; form-action 'none'",
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Cache-Control", "no-store");
}

function byteRange(header, size) {
  // The player resumes one byte interval at a time.
  const m = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!m || !size || !(m[1] || m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  return start <= end && start < size ? { start, end } : null;
}

// Do not materialize a complete 4K image in RAM per request. Each chunk
// aligns with one authenticated block, including after a partial resume.
async function* blocks(file, start, end) {
  while (start <= end) {
    const last = Math.min(end, start - (start % blockSize) + blockSize - 1);
    const bytes = await file.read(start, last);
    if (bytes.length !== last - start + 1) throw Error("Incomplete resource");
    yield bytes;
    start = last + 1;
  }
}

async function sendFile(req, res, path, dist, overlay) {
  let handle;
  try {
    let size, tag;
    if (overlay) {
      size = overlay.bytes;
      tag = '"' + overlay.sha256 + '"';
      if (path === "lake.png") {
        const requested = new URL(req.url, "http://localhost").searchParams.get(
          "v",
        );
        if (requested !== null && requested !== overlay.sha256)
          return res.writeHead(404).end();
      }
    } else {
      const file = join(dist, path);
      if (!file.startsWith(dist + sep) || (await realpath(file)) !== file)
        return res.writeHead(404).end();
      handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat = await handle.stat();
      if (!stat.isFile()) return res.writeHead(404).end();
      size = stat.size;
      tag = 'W/"' + [size, stat.ino, stat.mtimeMs].join("-") + '"';
    }
    // Store full, versioned playback assets only in the browser's private
    // HTTP cache. Recheck the access policy and current package on every use.
    // A matching ETag avoids both disk reads and decryption on the NAS.
    const reusable = overlay && !req.headers.range &&
      (path === "lake.png" ? req.url === "/lake.png?v=" + overlay.sha256
        : !path.endsWith(".json"));
    // Compress only public program bundles. Leave the original signed image,
    // byte offsets and private responses untouched.
    const script = !overlay && size >= 8192 && /^assets\/.+\.(js|css)$/.test(path);
    if (script) res.setHeader("Vary", "Accept-Encoding");
    const gzip = script && !req.headers.range &&
      req.headers["accept-encoding"]?.split(",").some(value =>
        /^\s*gzip\s*(?:;\s*q=(?:1(?:\.0{0,3})?|0\.\d{1,3})\s*)?$/i.test(value) &&
        !/q=0(?:\.0*)?\s*$/i.test(value));
    if (gzip) {
      tag = tag.slice(0, -1) + '-gzip"';
      res.setHeader("Content-Encoding", "gzip");
    }
    res.setHeader("ETag", tag);
    res.setHeader(
      "Cache-Control",
      overlay
        ? reusable ? "private, no-cache, must-revalidate" : "private, no-store"
        : immutable.test(path)
          ? "public, max-age=31536000, immutable"
          : "no-cache",
    );
    const validators = req.headers["if-none-match"]?.split(/\s*,\s*/);
    if (validators?.includes("*") || validators?.includes(tag))
      return res.writeHead(304).end();
    res.setHeader("Accept-Ranges", "bytes");
    const ifRange = req.headers["if-range"];
    const partial =
      req.method === "GET" &&
      req.headers.range &&
      (!ifRange || (!tag.startsWith("W/") && ifRange === tag));
    const range = partial ? byteRange(req.headers.range, size) : undefined;
    if (range === null) {
      return res
        .writeHead(416, {
          "Content-Range": "bytes */" + size,
          "Cache-Control": "no-store",
        })
        .end();
    }
    let decrypted, first;
    if (overlay && req.method === "GET") {
      decrypted = blocks(overlay, range?.start ?? 0, range?.end ?? size - 1);
      first = await decrypted.next();
    }
    if (range)
      res.setHeader(
        "Content-Range",
        "bytes " + range.start + "-" + range.end + "/" + size,
      );
    res.writeHead(range ? 206 : 200, {
      "Content-Type": types[extname(path)],
      ...(!gzip && {"Content-Length": range ? range.end - range.start + 1 : size}),
    });
    if (req.method === "HEAD") return res.end();
    if (overlay) {
      if (!first.done) res.write(first.value);
      await pipeline(decrypted, res);
    } else if (gzip) {
      await pipeline(handle.createReadStream(), createGzip({ level: 3 }), res);
    } else {
      await pipeline(handle.createReadStream(range), res);
    }
  } finally {
    await handle?.close();
  }
}

function portNumber(value) {
  const port = Number(value);
  if (!/^[1-9]\d{0,4}$/.test(String(value)) || port > 65535)
    throw Error("端口必须为 1 至 65535 的整数");
  return port;
}

// Only expose explicitly configured browser entry points, never proxy headers.
function publicEntry(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol) && !url.username &&
        !url.password && !url.search && !url.hash) return url.href;
  } catch { /* An unavailable address is not a startup error. */ }
  return null;
}

export function network(env) {
  const ip = env.CUESKY_LAN_IP;
  if (!ip) return null;
  if (!privateIPv4(ip))
    throw Error("CUESKY_LAN_IP 需要本机的局域网 IPv4 地址");
  const port = portNumber(env.CUESKY_LAN_PORT || 18443);
  return {
    url: new URL("https:" + "//" + ip + ":" + port),
    host: env.CUESKY_CONTAINER === "1" ? "0.0.0.0" : ip,
    port: env.CUESKY_CONTAINER === "1" ? 8443 : port,
  };
}

// fnOS unified gateway (opt-in, off unless CUESKY_FNOS_SOCKET is set): fnOS
// validates the NAS session, then forwards the path including its prefix
// to this Unix socket with X-Trim-* identity headers. Nothing here changes
// the standalone/Docker behavior when the variables are absent.
export function fnosGateway(env) {
  const socket = env.CUESKY_FNOS_SOCKET;
  if (!socket) return null;
  const prefix = env.CUESKY_FNOS_PREFIX || "/app/cuesky";
  if (!socket.startsWith("/") || socket.length > 100)
    throw Error("CUESKY_FNOS_SOCKET 需要绝对路径的 Unix Socket");
  if (!/^\/[A-Za-z0-9][A-Za-z0-9/_-]*$/.test(prefix) || prefix.endsWith("/"))
    throw Error("CUESKY_FNOS_PREFIX 需要形如 /app/cuesky 的路径前缀");
  return { socket, prefix };
}

const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::([1-9]\d{0,4}))?$/i;
const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
function validEndpoint(req, lan, localGateway) {
  // Node's headers.host keeps just the first value when Host is repeated.
  if (req.headersDistinct.host?.length !== 1) return false;
  // Gateway requests arrive over the Unix socket after fnOS validated the
  // NAS session; the Host is the NAS address, not a loopback name.
  if (req.cueskyGateway) return !!req.headers.host;
  const host = req.headers.host;
  const socket = req.socket;
  if (req.cueskyHost === "fnos-port") {
    // A direct request must name the exact NAS interface and port it reached.
    // Never infer either endpoint from a forwarded identity or address.
    return host === socket.localAddress + ":" + socket.localPort &&
      (privateIPv4(socket.localAddress) || socket.localAddress === "127.0.0.1") &&
      (privateIPv4(socket.remoteAddress) || socket.remoteAddress === "127.0.0.1");
  }
  if (socket.encrypted) return host === lan?.url.host;
  // A tunnel can have a different port at the desktop end. Require both a
  // loopback Host and a local transport before serving HTTP, even after setup.
  const local = localHost.exec(host);
  if (!local || Number(local[1]) > 65535) return false;
  return (
    (loopback.has(socket.localAddress) && loopback.has(socket.remoteAddress)) ||
    (!!localGateway && socket.remoteAddress === localGateway)
  );
}
const accountPages = /^\/(setup|login|admin)\/?$/;
// The host-side loopback port passes through the Docker bridge. Do not
// extend its first-run rights to other containers or the HTTPS listener.
function bridgeGateway(routes) {
  for (const line of routes.trim().split("\n")) {
    const [, destination, via] = line.trim().split(/\s+/);
    if (
      destination === "00000000" &&
      /^[\da-f]{8}$/i.test(via) &&
      via !== "00000000"
    )
      return [...Buffer.from(via, "hex")].reverse().join(".");
  }
}
const publicFiles = new Set([
  "/favicon.ico",
  "/mark.svg",
  "/apple-touch-icon.png",
  "/LICENSE.txt",
  "/NOTICE.txt",
  "/credits.txt",
]);

import { officialCenter } from "./gallery/sources.mjs";

// The executable opts into public checks. Embedded servers and previews stay isolated.
export function updateDefaults(env) {
  const disabled = env.CUESKY_CENTER_URL === "off";
  return {
    centerUrl: disabled || env.CUESKY_TRUST ? null : env.CUESKY_CENTER_URL || officialCenter,
    feed: env.CUESKY_FEED || (disabled ? "off" : undefined),
    updateHours: env.CUESKY_UPDATE_HOURS || 6,
  };
}

// The fnOS gateway connects as a different user than the container. Returns
// the resulting mode. Only the resulting mode matters: a file system that
// refuses chmod but already created the socket as 666 is fine. Anything else
// is logged with the published path, the actual mode and the consequence.
// The file system calls are parameters so the failure paths can be tested
// where chmod always succeeds.
export async function shareSocket(path, change = chmod, info = stat, label = path) {
  let reason = "",
    mode = null;
  try {
    await change(path, 0o666);
  } catch (e) {
    reason = e.code || e.message;
  }
  try {
    mode = (await info(path)).mode & 0o777;
  } catch (e) {
    reason ||= e.code || e.message;
  }
  if (mode !== 0o666)
    console.error(
      `CueSky fnOS 网关 Socket ${label} 未能设为 666（${reason || "实际权限为 " + mode.toString(8)}，当前权限 ${mode === null ? "未知" : mode.toString(8)}）。飞牛网关以其他用户连接，应用可能打不开。`,
    );
  return mode;
}

// A private name in the same directory, so a link to it stays on one file
// system. Node removes the path a server was bound to when it closes, so an
// instance must never be bound to the published path itself.
function privateSocket(socket) {
  return join(
    dirname(socket),
    "." + basename(socket) + "." + randomBytes(4).toString("hex"),
  );
}

// Make `target` a second name for the socket bound at `own`: a hard link, or
// a relative symbolic link where the file system refuses one. The link is
// created under a temporary name and renamed over the target, so a request
// through the target sees either the previous socket or this one.
export async function publishSocket(own, target, how = "link") {
  const pending = own + ".publish";
  await unlink(pending).catch(() => {});
  if (how === "link") await link(own, pending);
  else await symlink(basename(own), pending);
  try {
    await rename(pending, target);
  } catch (e) {
    await unlink(pending).catch(() => {});
    throw e;
  }
}

// Names left behind by other instances: a private name that is no longer
// published, or a half-published link. Any other private name belongs to an
// instance this one has just replaced, or to one that died before closing.
// The published path is a separate name for this instance's socket, and its
// own close tolerates the missing private name.
async function sweepSockets(socket, own) {
  const dir = dirname(socket),
    prefix = "." + basename(socket) + ".";
  const names = await readdir(dir).catch(() => []);
  for (const name of names) {
    if (
      name === basename(own) ||
      !name.startsWith(prefix) ||
      !/^\.[^/]+\.[0-9a-f]{8}(?:\.publish)?$/.test(name)
    )
      continue;
    const path = join(dir, name);
    const info = await lstat(path).catch(() => null);
    if (!info) continue;
    // A socket, or a link to nothing.
    const dead =
      info.isSocket() ||
      (info.isSymbolicLink() && (await stat(path).catch(() => null)) === null);
    if (dead) await unlink(path).catch(() => {});
  }
}

export async function createCueServer({
  root = resolve(import.meta.dirname, "../dist"),
  dataDir = process.env.CUESKY_DATA || undefined,
  weather = true,
  news = createNews(),
  loadLibrary = mount,
  builtinFile,
  publicKey = process.env.CUESKY_TRUST || undefined,
  packsDir = process.env.CUESKY_PACKS || undefined,
  feed = process.env.CUESKY_FEED || undefined,
  centerUrl = process.env.CUESKY_CENTER_URL || undefined,
  updateHours = process.env.CUESKY_UPDATE_HOURS || 0,
  managerToken = process.env.CUESKY_MANAGER_TOKEN || "",
  musicRoots = (process.env.CUESKY_MUSIC_DIRS || "").split(":"),
  photoRoots = (process.env.CUESKY_PHOTO_DIRS || "").split(":"),
  accountsEnabled = false,
  previewOnly = false,
  controlSocket = process.env.CUESKY_CONTROL_SOCKET,
  metricsEnabled = process.env.CUESKY_METRICS === "on",
  configDir = process.env.CUESKY_CONFIG,
  localGateway,
  lan,
  localPort,
  publicUrl = process.env.CUESKY_PUBLIC_URL,
  fnosSocket,
  fnosPrefix = "/app/cuesky",
  fnosOnly = false,
  fnosHttp,
  // Set by the embedding application only. A prefix or request header never
  // selects who owns updates, and neither host may enable program actions.
  gatewayHost = fnosSocket ? "fnos" : undefined,
} = {}) {
  if (fnosSocket ? !(gatewayHost === "fnos" || (gatewayHost === "site" && !fnosOnly)) : gatewayHost !== undefined)
    throw Error("无效的网关托管方式");
  if (fnosOnly && (!fnosSocket || lan))
    throw Error("飞牛原生模式必须启用统一网关");
  if (fnosHttp && (!fnosOnly || portNumber(fnosHttp.port) < 1024 ||
      !["0.0.0.0", "127.0.0.1"].includes(fnosHttp.host)))
    throw Error("飞牛独立端口仅适用于原生版，范围为 1024 至 65535");
  if (fnosSocket && !accountsEnabled)
    throw Error("飞牛统一网关模式必须启用账号");
  if (previewOnly) {
    if (accountsEnabled || lan || fnosSocket)
      throw Error("预览服务不能挂接账号或局域网管理");
    dataDir = configDir = feed = publicKey = undefined;
    managerToken = "";
    updateHours = 0;
  }
  const version = JSON.parse(await readFile(join(import.meta.dirname, "../package.json"), "utf8")).version;
  if (lan) {
    if (!accountsEnabled) throw Error("局域网服务必须启用账号");
    const cert = new X509Certificate(lan.tls.cert);
    if (!cert.checkIP(lan.url.hostname))
      throw Error("server.crt 需要包含与 CUESKY_LAN_IP 一致的 IP 地址");
  }
  const updates = createUpdates({
    base: previewOnly ? undefined : centerUrl,
    version, hours: updateHours, dataDir,
    // Managed installations can still receive official wallpaper updates.
    program: !fnosSocket,
  });
  const relayParts = !feed && !!updates.feed;
  if (!previewOnly) feed ??= updates.feed;
  const services = accountsEnabled ? await extensions(configDir) : {};
  const dist = await realpath(root);
  // Compare the running browser with the immutable client actually served.
  const entry = await readFile(join(dist, "index.html"), "utf8").catch(() => "");
  const clientAsset = entry.match(/<script\b[^>]*\bsrc="[^"]*\/(index-[\w-]+\.js)"/)?.[1];
  const starter = await loadStarter(dataDir);
  if (builtinFile === undefined) builtinFile = await packagedAlpine(dist);
  // An unusable optional directory must not take offline playback down or
  // silently send requests to a different source.
  feed = await selectFeed(dist, feed, publicKey).catch(() => {
    console.warn(
      "壁纸来源配置无效，已停用在线选装。请检查来源地址和读取权限。",
    );
    return undefined;
  });
  const worker =
    weather &&
    (await import(pathToFileURL(join(dist, "_worker.js")).href)).default;
  // Hold a lease for every active response, including ranged streams.
  // Swapping the catalogue must not close files underneath old readers.
  let current;
  function retire(view) {
    if (!view) return;
    view.retired = true;
    if (!view.readers && view.library) {
      const old = view.library;
      view.library = null;
      old
        .close()
        .catch(() => console.error("Unable to close wallpaper library"));
    }
  }
  function activate(library) {
    const previous = current;
    // Swap the catalogue and its exact resource allowlist in one generation.
    // No static fallback, even for a cached URL from a retired installation.
    const openings = library?.openings;
    const transfers = new Map();
    for (const refs of Object.values(openings ?? {})) {
      for (const { hash } of refs) {
        const path = "/runtime/opening/" + hash + ".bin";
        transfers.set(path, library.files.get(path));
      }
    }
    current = {
      transfers,
      library,
      readers: 0,
      catalog: library && Buffer.from(JSON.stringify(
        transfers.size ? { ...library.catalog, openings } : library.catalog,
      )),
    };
    retire(previous);
  }
  const owner = lan?.ownerCert && new X509Certificate(lan.ownerCert);
  const accounts = accountsEnabled
    ? await createAccounts({
        dataDir,
        trustedDevice(req) {
          // Only the gateway socket may carry fnOS identity headers; the
          // same headers on a TCP request are client-supplied and ignored.
          if (req.cueskyGateway)
            return req.headers["x-trim-isadmin"] === "true";
          const socket = req.socket;
          if (!socket.encrypted)
            return !!localGateway && socket.remoteAddress === localGateway;
          return (
            !!owner &&
            socket.authorized &&
            socket.getPeerX509Certificate()?.raw.equals(owner.raw) === true
          );
        },
        secure: (req) =>
          Boolean(req.socket.encrypted) ||
          Boolean(req.cueskyGateway && req.cueskySecure),
      })
    : null;
  const { manage, start, stop, notices } = createManager({
    version,
    updateHours,
    dataDir,
    root: dist,
    builtinFile,
    publicKey,
    feed,
    relayParts,
    managerToken: accounts ? "" : managerToken,
    accountSession: accounts && accounts.session,
    library: () => current.library,
    activate,
  });
  activate(
    await loadLibrary(dataDir, {
      root: dist,
      publicKey,
      packsDir,
      builtinFile,
    }),
  );
  const updater = systemUpdate(accounts, updates, version, {
    managed: gatewayHost,
  });
  // fnOS can expose the same app at different internal and external ports.
  // Remember only origins observed on this instance by a signed-in owner.
  const gatewayEntries = new Map();
  function rememberGateway(req) {
    if (!req.cueskyGateway || !accounts.initialized() || !accounts.session(req)) return;
    const url = gatewayReferer(req);
    if (!url) return;
    const kind = addressKind(url.hostname);
    if (kind) gatewayEntries.set(kind, { origin: url.origin, time: Date.now() });
  }
  function observed(req, kind) {
    const entry = gatewayEntries.get(kind);
    if (!entry || !(req.cueskyGateway || req.cueskyHost === "fnos-port") || Date.now() - entry.time > 86400000) return null;
    return entry.origin + fnosPrefix + "/";
  }
  const proof = fnosSocket && gatewayProof();
  const handler = async (req, res) => {
    security(res, req.cueskyGateway);
    const base = req.cueskyGateway ? fnosPrefix : "";
    const raw = req.url.split("?", 1)[0];
    const view = current;
    const { library, catalog } = view;
    view.readers++;
    try {
      if (previewOnly) {
        if (!["GET","HEAD"].includes(req.method)) return res.writeHead(405).end();
        if (/^\/(?:admin|login|api\/(?:account|profile|containers|metrics|system|gallery|ip|lan-test\.js))(?:\/|$)/.test(raw))
          return res.writeHead(404).end();
      }
      const page = accounts && accountPages.test(raw);
      if (accounts) {
        if (!validEndpoint(req, lan, localGateway))
          return res.writeHead(421).end();
        // Even a local connection cannot take the standalone first-run path.
        if (req.cueskyHost === "fnos-port" && !accounts.initialized()) {
          req.resume();
          return res.writeHead(403, {
            "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store",
          }).end("请先从飞牛桌面以管理员身份打开 CueSky 并设置访问密码。");
        }
        // Retire the old HttpOnly cookie even on a guest's first page load.
        if (/(?:^|;\s*)cue_member=/.test(req.headers.cookie || "")) {
          res.setHeader("Set-Cookie", "cue_member=; Path=" + (base || "/") +
            "; Max-Age=0; HttpOnly; SameSite=Strict" +
            (req.socket.encrypted || req.cueskySecure ? "; Secure" : ""));
        }
        if (req.cueskyGateway && raw === "/api/gateway/write-token") {
          if (req.method !== "GET") return res.writeHead(405).end();
          const token = proof.token(req);
          if (!token) return res.writeHead(403).end();
          return res.writeHead(200, {
            "Content-Type": types[".json"], "Cache-Control": "private, no-store",
          }).end(JSON.stringify({ token }));
        }
        if (req.cueskyGateway && req.method === "POST") {
          req.cueskyProofValid = proof.valid(req);
          // A verified HTTPS page also needs a Secure cookie when the proxy
          // has omitted Origin, the external port or X-Forwarded-Proto.
          if (req.cueskyProofValid && req.headers["x-cuesky-origin"].startsWith("https://"))
            req.cueskySecure = true;
        }
        if (raw === "/api/account" && req.method === "GET") rememberGateway(req);
        if (native && raw === "/api/account/network")
          return await native.change(req, res, kind => observed(req, kind));
        if (await accounts.handle(req, res, raw)) return;
        const admin = accounts.session(req);
        const canView = admin || accounts.isPublic();
        if (/^\/api\/(?:music|photos)(?:\/|$)/.test(raw)) {
          if (!canView) return res.writeHead(401).end();
          return await media.handle(req, res, raw);
        }
        if (raw === "/api/profile" || raw.startsWith("/api/profile/")) {
          if (raw !== "/api/profile/desktop") {
            req.resume();
            return res.writeHead(404).end();
          }
          if (!canView) return res.writeHead(401).end();
          return await desktop(req, res);
        }
        const management =
          /^\/admin\/?$/.test(raw) &&
          new URL(req.url, "http://localhost").searchParams.get("manage") ===
            "1";
        const login = /^\/login\/?$/.test(raw);
        if (["GET", "HEAD"].includes(req.method)) {
          if (management)
            return res.writeHead(303, {
              Location: base + (canView ? "/?panel=management" : "/login?next=/admin"),
            }).end();
          if (login && (admin || !accounts.initialized()))
            return res.writeHead(303, { Location: base + "/" }).end();
          if (page && !login && !canView)
            return res.writeHead(303, { Location: base + "/login" }).end();
        }
        if (raw === "/api/system-update") return await updater.handle(req, res);
        if (raw === "/api/containers") return await control(req,res,controlSocket,accounts);
        if (raw === "/api/services") {
          if (!admin || !accounts.initialized()) return res.writeHead(403).end();
          if (req.method !== "GET") return res.writeHead(405).end();
          return res.writeHead(200, {"Cache-Control":"no-store", "Content-Type":types[".json"]})
            .end(JSON.stringify(services));
        }
        if (raw === "/api/metrics") {
          if (!admin || !accounts.initialized()) return res.writeHead(403).end();
          if (req.method !== "GET") return res.writeHead(405).end();
          if (!sampleMetrics) return res.writeHead(404).end();
          const stats=await sampleMetrics();
          return res.writeHead(200,{"Content-Type":types[".json"]}).end(JSON.stringify(stats));
        }
        if (raw === "/api/system" && admin && req.method === "GET") {
          const installed = (library?.entries || []).map(
            ({ id, title, bytes, revision, builtin }) => ({
              id,
              title,
              bytes,
              revision,
              builtin: Boolean(builtin),
            }),
          );
          const space = await statfs(dataDir);
          if (native) rememberGateway(req);
          return res.writeHead(200, { "Content-Type": types[".json"], "Cache-Control": "private, no-store" }).end(
            JSON.stringify({
              version: JSON.parse(
                await readFile(
                  new URL("../package.json", import.meta.url),
                  "utf8",
                ),
              ).version,
              scope: req.cueskyHost ?? (lan ? "lan" : "local"),
              ...(native ? await native.describe(req, kind => observed(req, kind)) : {
                lanUrl: req.cueskyGateway ? observed(req, "lan") : lan?.url.origin ?? null,
                publicUrl: publicEntry(publicUrl) ?? observed(req, "public"),
                port: localPort || req.socket.localPort,
              }),
              weather: Boolean(worker?.enabled),
              feed: Boolean(feed),
              installed,
              installedBytes: installed.reduce((sum, w) => sum + w.bytes, 0),
              freeBytes: space.bavail * space.bsize,
            }),
          );
        }
        const ui =
          page ||
          raw === "/healthz" ||
          publicFiles.has(raw) ||
          assets.test(raw.slice(1));
        if (
          !admin &&
          !ui &&
          (!canView ||
            raw === "/api/system" ||
            !["GET", "HEAD"].includes(req.method))
        ) {
          if (
            (raw === "/" || raw === "/index.html") &&
            ["GET", "HEAD"].includes(req.method)
          )
            return res
              .writeHead(303, {
                Location: base + "/login",
              })
              .end();
          req.resume();
          return res
            .writeHead(401, { "Content-Type": types[".json"] })
            .end(JSON.stringify({ error: "请先登录" }));
        }
      }
      if (raw === "/api/gallery" || raw.startsWith("/api/gallery/"))
        return await manage(req, res, raw);
      if (!["GET", "HEAD"].includes(req.method))
        return res.writeHead(405, { Allow: "GET, HEAD" }).end();
      // One explicit browser-side reachability check. Never proxy a LAN URL.
      if (raw === "/api/lan-test.js") {
        if (req.headers["sec-fetch-dest"] !== "worker") return res.writeHead(403).end();
        res.setHeader("Content-Security-Policy","default-src 'none'; connect-src https: http:");
        res.setHeader("Content-Type","text/javascript; charset=utf-8");
        return res.end(lanOrigin.toString() + `
          self.onmessage = async ({data}) => {
            self.onmessage = null;
            const origin = lanOrigin(data);
            if (!origin || data !== origin) return postMessage(false);
            try {
              await fetch(origin + "/favicon.ico", { credentials:"omit", mode:"no-cors", cache:"no-store",
                redirect:"error", referrerPolicy:"no-referrer", targetAddressSpace:"local" });
              postMessage(true);
            } catch { postMessage(false); }
          }`);
      }
      if (raw === "/api/ip") {
        // A gateway request arrives over a Unix socket, which carries no peer
        // address. Say so instead of reporting a missing value.
        const ip = req.cueskyGateway
          ? undefined
          : req.socket.remoteAddress?.replace(/^::ffff:/i, "");
        return res
          .writeHead(ip ? 200 : 503, {
            "Content-Type": types[".json"],
            "Cache-Control": "private, no-store",
          })
          .end(
            JSON.stringify(
              ip ? { ip } : { error: gatewayHost === "site" ? "站点网关不提供来源地址" : "飞牛网关不提供来源地址" },
            ),
          );
      }
      if (raw === "/api/updates" && !previewOnly)
        return res.writeHead(200, {"Content-Type":types[".json"],"Cache-Control":"private, no-store"})
          .end(JSON.stringify({
            program: updates.version(),
            ...(clientAsset && { clientAsset }),
            wallpapers: summary(notices()),
            library: libraryMarker(current.library),
          }));
      if (raw === "/api/runtime")
        return res.writeHead(200, {"Content-Type":types[".json"],"Cache-Control":"no-store"})
          .end(JSON.stringify({version, previewOnly, accounts:!!accounts}));
      if (raw === "/healthz") return res.writeHead(204).end();
      if (raw === "/api/desktop-starter" || raw.startsWith("/starter-icons/")) {
        const index = raw === "/api/desktop-starter";
        const bytes = index ? starter?.items : starter?.icons.get(raw);
        if (!bytes) return res.writeHead(index ? 204 : 404).end();
        if (!index) {
          const tag = '"' + raw.slice("/starter-icons/".length, -5) + '"';
          res.setHeader("Cache-Control", "private, no-cache, must-revalidate");
          res.setHeader("ETag", tag);
          if (req.headers["if-none-match"] === tag) return res.writeHead(304).end();
        }
        return res.writeHead(200, {
          "Content-Type": types[index ? ".json" : ".webp"],
          "Content-Length": bytes.length,
          ...(index && { "Cache-Control": "private, no-store" }),
        }).end(req.method === "HEAD" ? undefined : bytes);
      }
      if (raw === "/api/news") return await news(req, res);
      if (raw === "/api/weather") {
        if (!worker)
          return res.writeHead(503, {
            "Content-Type": types[".json"],
            "Cache-Control": "no-store",
            "X-CueSky-Weather": "disabled",
          }).end(JSON.stringify({ error: "天气服务已关闭", reason: "disabled" }));
        const result = await worker.fetch(
          new Request("http://localhost" + req.url, { method: req.method }),
          {},
          { waitUntil() {} },
        );
        const body = await result.text();
        for (const key of ["X-CueSky-Weather", "Retry-After"]) {
          const value = result.headers.get(key);
          if (value) res.setHeader(key, value);
        }
        return res
          .writeHead(result.status, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": accounts
              ? "private, no-store"
              : (result.headers.get("cache-control") ?? "no-store"),
          })
          .end(body);
      }
      const path = raw === "/" || page ? "index.html" : raw.slice(1);
      const opening = view.transfers.get(raw);
      if (opening) return await sendFile(req, res, path, dist, opening);
      const gallery = isGalleryPath(raw);
      if (
        !raw.startsWith("/") ||
        !(pages.has(path) || assets.test(path) || gallery)
      )
        return res.writeHead(404).end();
      if (catalog && path === "catalog.json")
        return res
          .writeHead(200, {
            "Content-Type": types[".json"],
            "Cache-Control": "private, no-store",
            "Content-Length": catalog.length,
            "X-CueSky-Library": libraryMarker(library),
          })
          .end(req.method === "HEAD" ? undefined : catalog);
      // After access checks, overlap only the three ordinary, same-origin
      // bootstrap reads with JS. Never speculate on a profile or scene. The
      // client still performs its no-store reads if hints are not supported.
      if (view.transfers.size && req.method === "GET" && !req.headers.range &&
          (raw === "/" || raw === "/index.html")) {
        res.setHeader("Link", ["/catalog.json", "/api/runtime", "/api/desktop-starter"]
          .map(path => `<${base}${path}>; rel=preload; as=fetch; crossorigin; fetchpriority=low`)
          .join(", "));
      }
      if (req.cueskyGateway && path === "index.html") {
        const html = await readFile(join(dist, "index.html"), "utf8");
        const body = Buffer.from(
          html
            .replaceAll('href="/', 'href="' + fnosPrefix + "/")
            .replaceAll('src="/', 'src="' + fnosPrefix + "/")
            .replaceAll('content="/', 'content="' + fnosPrefix + "/")
            .replace(
              /(<head[^>]*>)/i,
              '$1<meta name="cuesky-prefix" content="' + fnosPrefix + '" />',
            ),
        );
        res.setHeader("Content-Type", types[".html"]);
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Content-Length", body.length);
        return res.end(req.method === "HEAD" ? undefined : body);
      }
      await sendFile(req, res, path, dist, gallery && library?.files.get(raw));
    } catch (e) {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      res
        .writeHead(["ENOENT", "ENOTDIR", "ELOOP"].includes(e.code) ? 404 : 503)
        .end();
    } finally {
      view.readers--;
      if (view.retired && !view.readers) retire(view);
    }
  };
  const profiles = accounts ? openProfiles(dataDir) : null;
  const sampleMetrics = accounts && metricsEnabled && monitor(dataDir);
  // Local setup permission alone must not unlock saved data.
  const signedIn = (req) => accounts.initialized() && accounts.session(req);
  const media = profiles && musicLibrary({
    db: profiles.db, signedIn, paths: musicRoots, photoPaths: photoRoots,
    wizard: fnosOnly ? {
      music: process.env.CUESKY_FNOS_MUSIC_SELECTED === "1",
      photos: process.env.CUESKY_FNOS_PHOTO_SELECTED === "1",
      musicPending: process.env.CUESKY_FNOS_MUSIC_PENDING === "1",
      photosPending: process.env.CUESKY_FNOS_PHOTO_PENDING === "1",
    } : {},
  });
  const desktop = profiles && desktopApi(profiles.db, signedIn, media.validateAlbums);
  function localRequest(req, res) {
    // A replacement listener may be bound while its settings are persisted.
    // Only the committed listener may serve requests, including keep-alive.
    if (req.socket.server !== server) return res.writeHead(503).end();
    req.cueskyHost = "fnos-port";
    handler(req, res);
  }
  let server = createServer(fnosOnly ? localRequest : handler);
  let gatewayServer;
  const nativeHost = fnosHttp?.host ?? "0.0.0.0";
  const native = fnosOnly && await nativeNetwork({
    root: dataDir, accounts, fallbackUrl: publicEntry(publicUrl),
    wizard: fnosHttp ? Number(fnosHttp.port) : null,
    currentPort: () => server.address()?.port ?? null,
    host: nativeHost,
    async prepare(port) {
      const next = createServer(localRequest);
      if (port) await new Promise((ok, fail) => {
        next.once("error", () => fail(new RequestError(409, "独立端口已被占用或不可用，请换一个端口")));
        next.listen(port, nativeHost, ok);
      });
      const close = listener => {
        if (!listener.listening) return;
        listener.close();
        listener.closeAllConnections();
      };
      return {
        commit() {
          if (!gatewayServer.listening) return close(next);
          const old = server;
          server = next;
          close(old);
        },
        abort() { close(next); },
      };
    },
  });
  if (native) fnosHttp = native.port ? {host:nativeHost, port:native.port} : undefined;
  if (fnosSocket) {
    gatewayServer = createServer((req, res) => {
      req.cueskyGateway = true;
      req.cueskyHost = gatewayHost;
      req.cueskyPrefix = fnosPrefix;
      // fnOS may be reached over HTTP or HTTPS; the socket itself cannot
      // tell. Trust the gateway's forwarded proto when present, otherwise
      // the browser Origin on state-changing requests.
      const proto = req.headers["x-forwarded-proto"]?.split(",")[0]?.trim();
      req.cueskySecure =
        proto === "https" ||
        (proto === undefined &&
          req.headers.origin === "https://" + req.headers.host);
      // Forwarded headers from the client must not reach account logic;
      // only the gateway's own X-Trim-* identity is meaningful here.
      for (const name of Object.keys(req.headers))
        if (
          name === "forwarded" ||
          name === "x-real-ip" ||
          name.startsWith("x-forwarded-")
        )
          delete req.headers[name];
      const [path, query] = req.url.split("?", 2);
      if (path !== fnosPrefix && !path.startsWith(fnosPrefix + "/")) {
        security(res, true);
        return res.writeHead(404).end();
      }
      req.url =
        (path.slice(fnosPrefix.length) || "/") +
        (query === undefined ? "" : "?" + query);
      handler(req, res);
    });
    if (!fnosOnly) server.gatewayServer = gatewayServer;
    // In native mode the socket owns the lifetime of both entry points.
    const lifecycle = fnosOnly ? gatewayServer : server;
    let watch;
    // Resolves with the published socket's mode once it is bound and shared,
    // rejects when it cannot be bound. Awaiting it replaces any timing
    // assumption.
    const ready = new Promise((resolve, reject) => {
      const fail = (error) => {
        console.error("CueSky fnOS 网关启动失败：", error.message);
        reject(error);
      };
      const listen = (path) =>
        new Promise((ok, bad) => {
          const onError = (error) => {
            gatewayServer.off("listening", onListening);
            bad(error);
          };
          const onListening = () => {
            gatewayServer.off("error", onError);
            ok();
          };
          gatewayServer.once("error", onError);
          gatewayServer.once("listening", onListening);
          gatewayServer.listen(path);
        });
      const bindGateway = async () => {
        try {
          const existing = await lstat(fnosSocket).catch(() => null);
          if (
            existing &&
            !existing.isSocket() &&
            !existing.isSymbolicLink()
          )
            throw Error("CUESKY_FNOS_SOCKET 路径已存在且不是 Socket");
          // Bind a private name, then publish the socket under the real path
          // as a second name for the same file. During an upgrade the instance
          // being replaced still closes its own name only.
          let own = privateSocket(fnosSocket);
          let how = "";
          try {
            await listen(own);
            try {
              await publishSocket(own, fnosSocket, "link");
              how = "link";
            } catch (e) {
              console.warn(
                `CueSky fnOS 网关 Socket 不支持硬链接（${e.code || e.message}），改用符号链接。`,
              );
              await publishSocket(own, fnosSocket, "symlink");
              how = "symlink";
            }
          } catch (e) {
            // Neither kind of link works here. Bind the published path itself;
            // an instance being replaced may then remove it on exit.
            console.warn(
              `CueSky fnOS 网关未能使用独立 Socket（${e.code || e.message}），改为直接绑定；升级时旧实例退出可能删除新实例的 Socket。`,
            );
            await new Promise((ok) => gatewayServer.close(ok));
            own = fnosSocket;
            await unlink(fnosSocket).catch(() => {});
            await listen(fnosSocket);
          }
          gatewayServer.on("error", (error) =>
            console.error("CueSky fnOS 网关出错：", error.message),
          );
          // The private name is the socket itself; every published name for
          // it shares its mode.
          const mode = await shareSocket(own, chmod, stat, fnosSocket);
          if (mode === 0o666)
            console.log("CueSky fnOS gateway listening on", fnosSocket);
          await sweepSockets(fnosSocket, own);
          // An instance of an older version is bound to the published path
          // itself and removes that path when it exits. Publish it again.
          let healing = false,
            reported = false;
          const heal = async () => {
            if (!how || healing) return;
            healing = true;
            try {
              // A newer instance has taken over: this instance's own name is
              // gone and the published path is no longer its business.
              if (!(await lstat(own).catch(() => null))?.isSocket()) {
                clearInterval(watch);
                return;
              }
              if (await stat(fnosSocket).catch(() => null)) return;
              await publishSocket(own, fnosSocket, how);
              reported = false;
              console.warn("CueSky fnOS 网关 Socket 路径丢失，已重新发布。");
            } catch (e) {
              if (!reported)
                console.error(
                  "CueSky fnOS 网关 Socket 路径丢失且无法重新发布：",
                  e.code || e.message,
                );
              reported = true;
            } finally {
              healing = false;
            }
          };
          watch = setInterval(heal, 1000);
          watch.unref();
          lifecycle.once("close", () => clearInterval(watch));
          resolve(mode);
        } catch (e) {
          fail(e);
        }
      };
      if (fnosOnly) setImmediate(bindGateway);
      else server.once("listening", bindGateway);
    });
    // Nobody is required to await it.
    ready.catch(() => {});
    lifecycle.gatewayReady = ready;
  }
  if (lan) {
    // A paired launcher may initialize the service. Normal LAN browsers
    // still use the same HTTPS listener and need no client certificate.
    const secure = httpsServer(
      {
        ...lan.tls,
        minVersion: "TLSv1.2",
        ...(owner
          ? { ca: lan.ownerCert, requestCert: true, rejectUnauthorized: false }
          : {}),
      },
      handler,
    );
    server.once("listening", () => secure.listen(lan.port, lan.host));
    server.once("close", () => secure.close());
  }
  const service = fnosOnly ? gatewayServer : server;
  // A native gateway may close a temporary socket to bind its final path.
  // Only the final listener owns the gallery timers and desktop database.
  if (fnosOnly) {
    service.gatewayReady.then(() => {
      if (service.listening) service.once("close", () => {
        if (server.listening) {
          server.close();
          server.closeAllConnections();
        }
      });
    }, () => {});
    if (fnosHttp) {
      // Optional TCP must never take down the gateway on a late bind conflict.
      service.gatewayReady = service.gatewayReady.then(async mode => {
        if (!service.listening) return mode;
        await new Promise(done => {
          server.on("error", error => {
            console.warn("CueSky 飞牛独立端口不可用，统一网关仍可使用", error.code);
            done();
          });
          server.listen(Number(fnosHttp.port), fnosHttp.host, done);
        });
        return mode;
      });
    }
    service.gatewayReady.then(() => {
      if (!service.listening) return shutdown();
      service.once("close", shutdown);
      start();
      updates.start();
    }, shutdown);
  } else {
    service.once("listening", start);
    service.once("listening", updates.start);
    service.once("close", shutdown);
  }
  if (
    accounts &&
    process.env.CUESKY_CONTAINER === "1" &&
    import.meta.main &&
    !fnosSocket
  )
    server.once("listening", () => updater.listen());
  function shutdown() {
    // Closing removes only the instance's own private name. The published
    // path stays until the next start replaces it, so an instance being
    // replaced during an upgrade can never remove the newer one's socket.
    if (!fnosOnly) gatewayServer?.close();
    stop();
    updater.close();
    updates.stop();
    accounts?.close();
    profiles?.close();
    retire(current);
  }
  return service;
}

if (import.meta.main) {
  const host = process.env.HOST || "127.0.0.1";
  const port = portNumber(
    process.env.CUESKY_CONTAINER === "1"
      ? 8080
      : process.env.CUESKY_PORT || process.env.PORT || 8080,
  );
  const lan = network(process.env);
  if (lan) {
    const dir = process.env.CUESKY_TLS_DIR || join(homedir(), ".cuesky", "tls");
    lan.tls = {
      cert: await readFile(join(dir, "server.crt")),
      key: await readFile(join(dir, "server.key")),
    };
    lan.ownerCert = await readFile(join(dir, "owner.crt")).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
  if (
    process.env.CUESKY_CONTAINER !== "1" &&
    !["127.0.0.1", "localhost", "::1"].includes(host)
  )
    throw Error("请通过 CUESKY_LAN_IP 配置局域网 HTTPS，HTTP 仅允许本机访问");
  const previewOnly = process.env.CUESKY_MODE === "preview";
  const gateway = fnosGateway(process.env);
  const fnosOnly = process.env.CUESKY_FNOS_NATIVE === "1";
  const wizardPort = process.env.CUESKY_FNOS_WIZARD_PORT ?? process.env.CUESKY_FNOS_PORT;
  const server = await createCueServer({
    accountsEnabled: !previewOnly,
    ...updateDefaults(process.env),
    previewOnly,
    localGateway:
      process.env.CUESKY_CONTAINER === "1"
        ? bridgeGateway(
            await readFile("/proc/net/route", "utf8").catch(() => ""),
          )
        : undefined,
    lan,
    fnosOnly,
    fnosHttp: fnosOnly && wizardPort
      ? { port: wizardPort, host: "0.0.0.0" } : undefined,
    fnosSocket: gateway?.socket,
    fnosPrefix: gateway?.prefix,
    localPort: portNumber(process.env.CUESKY_PORT || port),
    dataDir: process.env.CUESKY_DATA || join(homedir(), ".cuesky"),
    weather: process.env.CUESKY_WEATHER !== "off",
  });
  if (!fnosOnly)
    server.listen(port, host, () =>
      console.log("CueSky listening on", host, port),
    );
  // Without the gateway the application cannot be reached at all, so a failed
  // socket must not leave a half-working service behind.
  server.gatewayReady?.catch(() => {
    console.error("CueSky fnOS 网关不可用，服务退出。");
    process.exit(1);
  });
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, () => server.close());
}
