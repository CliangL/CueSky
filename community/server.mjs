import { extensions } from "./extensions.mjs";
// Standalone server. A single administrator controls the shared wallpaper
// library. Members can opt in to synchronized desktops.
import { createServer } from "node:http";
import { createServer as httpsServer } from "node:https";
import { isIPv4 } from "node:net";
import { X509Certificate } from "node:crypto";
import { open, realpath, readFile, statfs } from "node:fs/promises";
import { lanOrigin } from "../web/lanTarget.js";
import { control } from "./control.mjs";
import { monitor } from "./metrics.mjs";
import { createAccounts } from "./accounts.mjs";
import { openProfiles, memberApi } from "./profiles.mjs";
import { constants } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { isGalleryPath } from "./gallery/store.mjs";
import { blockSize } from "./gallery/sealed.mjs";
import { homedir } from "node:os";
import { systemUpdate } from "./system-update.mjs";
import { createUpdates, summary } from "./updates.mjs";
import { createManager } from "./gallery/manager.mjs";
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

function security(res) {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; media-src 'self' blob: data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-src https: http:; frame-ancestors 'none'; form-action 'none'",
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

export function network(env) {
  const ip = env.CUESKY_LAN_IP;
  if (!ip) return null;
  if (
    !isIPv4(ip) ||
    !/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip)
  )
    throw Error("CUESKY_LAN_IP 需要本机的局域网 IPv4 地址");
  const port = portNumber(env.CUESKY_LAN_PORT || 18443);
  return {
    url: new URL("https:" + "//" + ip + ":" + port),
    host: env.CUESKY_CONTAINER === "1" ? "0.0.0.0" : ip,
    port: env.CUESKY_CONTAINER === "1" ? 8443 : port,
  };
}

const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::([1-9]\d{0,4}))?$/i;
const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
function validEndpoint(req, lan, localGateway) {
  // Node's headers.host keeps just the first value when Host is repeated.
  if (req.headersDistinct.host?.length !== 1) return false;
  const host = req.headers.host;
  const socket = req.socket;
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
  accountsEnabled = false,
  previewOnly = false,
  controlSocket = process.env.CUESKY_CONTROL_SOCKET,
  metricsEnabled = process.env.CUESKY_METRICS === "on",
  inboxEnabled = process.env.CUESKY_INBOX === "on",
  configDir = process.env.CUESKY_CONFIG,
  localGateway,
  lan,
  localPort,
} = {}) {
  if (previewOnly) {
    if (accountsEnabled || lan) throw Error("预览服务不能挂接账号或局域网管理");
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
  });
  const relayParts = !feed && !!updates.feed;
  if (!previewOnly) feed ??= updates.feed;
  const services = accountsEnabled ? await extensions(configDir) : {};
  const dist = await realpath(root);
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
    current = {
      library,
      readers: 0,
      catalog: library && Buffer.from(JSON.stringify(library.catalog)),
    };
    retire(previous);
  }
  const owner = lan?.ownerCert && new X509Certificate(lan.ownerCert);
  const accounts = accountsEnabled
    ? await createAccounts({
        dataDir,
        trustedDevice(req) {
          const socket = req.socket;
          if (!socket.encrypted)
            return !!localGateway && socket.remoteAddress === localGateway;
          return (
            !!owner &&
            socket.authorized &&
            socket.getPeerX509Certificate()?.raw.equals(owner.raw) === true
          );
        },
        secure: (req) => Boolean(req.socket.encrypted),
      })
    : null;
  const { manage, start, stop, notices } = createManager({
    updateHours,
    dataDir,
    root: dist,
    builtinFile,
    publicKey,
    feed,
    relayParts,
    managerToken: accounts ? "" : managerToken,
    accountSession: accounts?.session,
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
  const updater = systemUpdate(accounts, updates, version);
  const handler = async (req, res) => {
    security(res);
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
        if (await accounts.handle(req, res, raw)) {
          if (raw === "/api/account/logout" && res.statusCode === 200) members.revoke(req);
          return;
        }
        const admin = accounts.session(req);
        if (raw === "/api/profile" || raw.startsWith("/api/profile/")) {
          if (!admin && !accounts.isPublic()) return res.writeHead(401).end();
          return await members.handle(req, res, raw.slice("/api/profile".length));
        }
        const management =
          /^\/admin\/?$/.test(raw) &&
          new URL(req.url, "http://localhost").searchParams.get("manage") ===
            "1";
        const login = /^\/login\/?$/.test(raw);
        if (["GET", "HEAD"].includes(req.method)) {
          if (
            (login && (admin || !accounts.initialized())) ||
            (management && !accounts.initialized() && !admin)
          )
            return res.writeHead(303, { Location: "/" }).end();
          if (page && !management && !login && !admin && !accounts.isPublic())
            return res.writeHead(303, { Location: "/login" }).end();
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
          return res.writeHead(200, { "Content-Type": types[".json"] }).end(
            JSON.stringify({
              version: JSON.parse(
                await readFile(
                  new URL("../package.json", import.meta.url),
                  "utf8",
                ),
              ).version,
              scope: lan ? "lan" : "local",
              lanUrl: lan?.url.origin ?? null,
              port: localPort || req.socket.localPort,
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
          (!accounts.isPublic() ||
            raw === "/api/system" ||
            !["GET", "HEAD"].includes(req.method))
        ) {
          if (
            (raw === "/" || raw === "/index.html") &&
            ["GET", "HEAD"].includes(req.method)
          )
            return res
              .writeHead(303, {
                Location: "/login",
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
        const ip = req.socket.remoteAddress?.replace(/^::ffff:/i, "");
        return res.writeHead(ip ? 200 : 503, {
          "Content-Type": types[".json"],
          "Cache-Control": "private, no-store",
        }).end(JSON.stringify({ip}));
      }
      if (raw === "/api/updates" && !previewOnly)
        return res.writeHead(200, {"Content-Type":types[".json"],"Cache-Control":"private, no-store"})
          .end(JSON.stringify({ program: updates.version(), wallpapers: summary(notices()) }));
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
          })
          .end(req.method === "HEAD" ? undefined : catalog);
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
  const profiles = accounts ? openProfiles(dataDir, configDir) : null;
  const sampleMetrics = accounts && metricsEnabled && monitor(dataDir);
  const members = profiles && memberApi(profiles, accounts, inboxEnabled);
  const server = createServer(handler);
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
  server.once("listening", start);
  server.once("listening", updates.start);
  if (accounts && process.env.CUESKY_CONTAINER === "1" && import.meta.main)
    server.once("listening", () => updater.listen());
  server.once("close", () => {
    stop();
    updater.close();
    updates.stop();
    accounts?.close();
    members?.close();
    profiles?.close();
    retire(current);
  });
  return server;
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
    localPort: portNumber(process.env.CUESKY_PORT || port),
    dataDir: process.env.CUESKY_DATA || join(homedir(), ".cuesky"),
    weather: process.env.CUESKY_WEATHER !== "off",
  });
  server.listen(port, host, () =>
    console.log("CueSky listening on", host, port),
  );
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, () => server.close());
}
