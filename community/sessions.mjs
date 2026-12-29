// One process owns a data volume. The cookie is the only copy of a ticket.
// Ordinary logins live in memory; explicit "remember" logins survive restart.
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const maximum = 32;
const ordinaryMs = 12 * 60 * 60 * 1000;
const rememberMs = 30 * 24 * 60 * 60 * 1000;
const digest = (text) => createHash("sha256").update(text).digest("hex");

// Only the trusted fnOS socket supplies a UID and role. Do not restore an
// earlier browser session after an OS account change or loss of admin rights.
export function canUseAccount(req) {
  return req.cueskyHost !== "fnos" || (
    req.cueskyGateway === true &&
    req.headers["x-trim-isadmin"] === "true" &&
    /^\d{1,20}$/.test(req.headers["x-trim-userid"])
  );
}

function ticketHash(req, cookie) {
  return req.cueskyHost === "fnos"
    ? digest("fnos:" + req.headers["x-trim-userid"] + ":" + cookie)
    : digest(cookie);
}

function keyVersion(version) {
  if (typeof version !== "string") throw new TypeError("无效的凭据版本");
  return digest(version);
}

function alive(record, at) {
  return (
    record &&
    at >= record.created &&
    at - record.created < (record.remember ? rememberMs : ordinaryMs)
  );
}

async function load(file, version, at) {
  const sessions = new Map();
  const handle = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw new Error("无法打开登录记录，请检查数据目录");
  });
  if (!handle) return sessions;
  try {
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.mode & 0o077 ||
      stat.size > 16384
    ) {
      throw new Error("登录记录文件或权限异常");
    }
    let data;
    try {
      data = JSON.parse(await handle.readFile("utf8"));
    } catch {
      throw new Error("登录记录格式异常");
    }
    if (
      data?.schema !== 1 ||
      !Array.isArray(data.tickets) ||
      data.tickets.length > maximum
    )
      throw new Error("登录记录格式异常");
    if (data.version !== version) {
      // Never let restoring an old credential resurrect its retired tickets.
      await rm(file);
      return sessions;
    }
    for (const ticket of data.tickets) {
      const { hash, created } = ticket ?? {};
      if (
        typeof hash !== "string" ||
        !/^[0-9a-f]{64}$/.test(hash) ||
        !Number.isSafeInteger(created) ||
        created < 0 ||
        sessions.has(hash)
      ) {
        throw new Error("登录记录格式异常");
      }
      const record = { created, remember: true };
      if (alive(record, at)) sessions.set(hash, record);
    }
    return sessions;
  } finally {
    await handle.close();
  }
}

function durable(sessions, version) {
  const tickets = [];
  for (const [hash, { created, remember }] of sessions) {
    if (remember) tickets.push({ hash, created });
  }
  return tickets.length
    ? JSON.stringify({ schema: 1, version, tickets }) + "\n"
    : "";
}

async function save(file, text) {
  if (!text) return rm(file, { force: true });
  const tmp = file + "." + randomBytes(16).toString("hex");
  try {
    await writeFile(tmp, text, { flag: "wx", mode: 0o600, flush: true });
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
  }
}

export async function createSessions({
  folder,
  secure = false,
  now = Date.now,
  version,
}) {
  const info = await lstat(folder);
  if (!info.isDirectory() || info.mode & 0o077)
    throw new Error("登录记录需要私有数据目录");
  const file = join(folder, "sessions.json");
  let current = keyVersion(version);
  let sessions = await load(file, current, now());
  let queue = Promise.resolve();
  let closed = false;

  // Use the actual transport. The server validates Host before dispatch.
  function scope(req) {
    // Behind the fnOS gateway the browser scheme/port are not reliably
    // visible on the socket, so the cookie name must not depend on them.
    if (req.cueskyGateway) return "CueSky_gateway=";
    const tls = typeof secure === "function" ? secure(req) : secure;
    const match = /:(\d{1,5})$/.exec(req.headers.host ?? "");
    const port = match?.[1] || (tls ? "443" : "80");
    return (tls ? "__Host-" : "") + "CueSky_" + port + "=";
  }
  function key(req) {
    if (!req.headers.cookie || !canUseAccount(req)) return null;
    const prefix = scope(req);
    const cookie = req.headers.cookie
      .split(";")
      .map((value) => value.trim())
      .find((value) => value.startsWith(prefix));
    return cookie && /^[\w-]{43}$/.test(cookie.slice(prefix.length))
      ? ticketHash(req, cookie)
      : null;
  }
  function active(req) {
    const record = sessions.get(key(req));
    return alive(record, now()) ? record : null;
  }
  function set(req, res, token, remember) {
    const prefix = scope(req);
    const age = !token
      ? "; Max-Age=0"
      : remember
        ? "; Max-Age=" + rememberMs / 1000
        : "";
    const tls = typeof secure === "function" ? secure(req) : secure;
    const pending = res.getHeader?.("Set-Cookie");
    res.setHeader(
      "Set-Cookie",
      prefix +
        token +
        "; Path=" +
        (req.cueskyGateway ? req.cueskyPrefix : "/") +
        "; HttpOnly; SameSite=Strict" +
        age +
        // __Host- cookies require Path=/; gateway cookies are path-scoped
        // to the app prefix instead and get Secure whenever the browser
        // reached fnOS over HTTPS.
        (prefix.startsWith("__Host-") || (req.cueskyGateway && tls)
          ? "; Secure"
          : ""),
    );
    if (pending) res.appendHeader("Set-Cookie", pending);
  }

  // Serialize mutations, including in-memory rotations that evict a remembered
  // device. Publish a new snapshot only after it was safely written.
  function change(update, nextVersion) {
    const pending = queue.then(async () => {
      if (closed) throw new Error("会话管理已关闭");
      const at = now();
      const target = nextVersion ?? current;
      const next = new Map();
      for (const [hash, record] of sessions)
        if (alive(record, at)) next.set(hash, record);
      const finish = update(next, at);
      const encoded = durable(next, target);
      try {
        if (encoded !== durable(sessions, current)) await save(file, encoded);
      } catch (error) {
        // A credential change has already committed. Keep revoked sessions
        // out of memory even if the old on-disk version cannot be replaced.
        if (nextVersion !== undefined && !closed) {
          sessions = next;
          current = target;
        }
        throw error;
      }
      if (closed) return;
      sessions = next;
      current = target;
      finish?.();
    });
    queue = pending.catch(() => {});
    return pending;
  }

  return {
    get(req) {
      return Boolean(active(req));
    },
    remember(req) {
      return active(req)?.remember ?? false;
    },
    async issue(req, res, remember = false) {
      if (!canUseAccount(req) || typeof remember !== "boolean") throw new TypeError("登录参数无效");
      const issuedFor = current;
      await change((next, at) => {
        if (issuedFor !== current) throw new Error("凭据已变更，请重新登录");
        next.delete(key(req));
        if (next.size >= maximum) next.delete(next.keys().next().value);
        const token = randomBytes(32).toString("base64url");
        next.set(ticketHash(req, scope(req) + token), { created: at, remember });
        return () => set(req, res, token, remember);
      });
    },
    async logout(req, res) {
      await change((next) => {
        next.delete(key(req));
        return () => set(req, res, "", false);
      });
    },
    async invalidate(version) {
      await change((next) => next.clear(), keyVersion(version));
    },
    close() {
      closed = true;
      sessions.clear();
    },
  };
}
