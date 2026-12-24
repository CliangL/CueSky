// New desktops are public. Only a trusted installation device can set the first password.
import { createSessions } from "./sessions.mjs";
import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const derive = promisify(scrypt);

const maxBody = 4096;
const actions = new Set(["setup", "login", "logout", "password", "access"]);
const localIPs = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const localNames = new Set(["127.0.0.1", "localhost", "[::1]"]);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function requireThat(condition, status, message) {
  if (!condition) throw new RequestError(status, message);
}

function validName(name) {
  return typeof name === "string" && /^[\p{L}\p{N}._-]{1,32}$/u.test(name);
}
function validPassword(value) {
  if (typeof value !== "string" || !value.trim() || !value.isWellFormed())
    return false;
  const size = [...value].length;
  return size >= 6 && size <= 128;
}

// v1 stores fixed parameters, never accept resource limits from disk.
async function verifier(value, salt) {
  return derive(value, Buffer.from(salt, "hex"), 32, {
    N: 32768,
    r: 8,
    p: 3,
    maxmem: 48 * 1024 * 1024,
  });
}
async function credentials(value) {
  const salt = randomBytes(16).toString("hex");
  return { salt, hash: (await verifier(value, salt)).toString("hex") };
}

async function load(folder, file) {
  const dir = await lstat(folder).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!dir) return null;
  // An existing account folder without a readable verifier is *not* a new install.
  const invalid = () => {
    throw new Error("管理员配置损坏或权限异常，请检查数据目录并恢复备份");
  };
  if (!dir.isDirectory() || dir.mode & 0o077) invalid();
  const info = await lstat(file).catch(invalid);
  if (
    !info.isFile() ||
    info.nlink !== 1 ||
    info.mode & 0o077 ||
    info.size > maxBody
  )
    invalid();
  let account;
  try {
    account = JSON.parse(await readFile(file, "utf8"));
  } catch {
    invalid();
  }
  if (
    !(
      account?.version === 2 ||
      (account?.version === 1 && validName(account.username))
    ) ||
    typeof account.publicHome !== "boolean" ||
    typeof account.salt !== "string" ||
    !/^[a-f0-9]{32}$/.test(account.salt) ||
    typeof account.hash !== "string" ||
    !/^[a-f0-9]{64}$/.test(account.hash)
  )
    invalid();
  return account;
}

async function save(dataDir, folder, file, account, first) {
  // Publish the whole non-empty directory on first install. Two setup requests
  // (even from two processes) cannot overwrite each other's first admin.
  const temp = await mkdtemp(join(dataDir, ".account-"));
  try {
    const next = join(temp, "admin.json");
    await writeFile(next, JSON.stringify(account) + "\n", {
      mode: 0o600,
      flag: "wx",
      flush: true,
    });
    if (first) await rename(temp, folder);
    else await rename(next, file);
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}

async function discardCode(file) {
  await unlink(file).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
}

function originFor(req, secure) {
  // The server has already checked the Host allowlist. Do not use forwarded
  // headers to relax the origin check or recognize a local browser.
  const host = req.headers.host;
  if (!host || /[\\/?#@\s]/.test(host)) return null;
  try {
    return new URL((secure ? "https:" : "http:") + "//" + host);
  } catch {
    return null;
  }
}
// fnOS sometimes omits the browser port from Host. Never ignore an explicit
// backend port, and never use the host name alone as proof of same origin.
function gatewayURL(req, value) {
  if (!req.cueskyGateway || !req.cueskyPrefix || !value) return null;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      return null;
    const host = req.headers.host.toLowerCase();
    const port = url.port || (url.protocol === "https:" ? "443" : "80");
    if (host !== url.hostname && host !== url.hostname + ":" + port) return null;
    return url;
  } catch {
    return null;
  }
}

export function gatewayReferer(req) {
  const url = gatewayURL(req, req.headers.referer);
  return url && (url.pathname === req.cueskyPrefix ||
    url.pathname.startsWith(req.cueskyPrefix + "/")) ? url : null;
}

// Only the Unix listener sets cueskyGateway. The custom page header is not
// an identity: it binds the two same-origin fetches to the browser's full
// origin even when the proxy omits Origin, the public port, or both.
const writeActions = new Set(["account", "gallery", "music", "containers", "system-update"]);
export function gatewayProof() {
  const key = randomBytes(32);
  function issue(req, minute) {
    const h = req.headers;
    if (!req.cueskyGateway || !/^\d{1,20}$/.test(h["x-trim-userid"]) ||
        !["true", "false"].includes(h["x-trim-isadmin"]) ||
        !writeActions.has(h["x-cuesky-action"])) return null;
    const page = gatewayURL(req, h["x-cuesky-origin"]);
    if (!page || page.origin !== h["x-cuesky-origin"] ||
        (h.origin !== undefined && h.origin !== page.origin) ||
        (h.referer !== undefined && gatewayReferer(req)?.origin !== page.origin) ||
        (h["sec-fetch-site"] !== undefined && h["sec-fetch-site"] !== "same-origin"))
      return null;
    return createHmac("sha256", key).update(JSON.stringify([
      req.cueskyPrefix, h.host, page.origin, h["x-trim-userid"],
      h["x-trim-isadmin"], h["x-cuesky-action"], minute,
    ])).digest("hex");
  }
  return {
    token(req) {
      return issue(req, Math.floor(Date.now() / 60000));
    },
    valid(req) {
      const proof = req.headers["x-cuesky-csrf"];
      if (!/^[0-9a-f]{64}$/.test(proof)) return false;
      const minute = Math.floor(Date.now() / 60000);
      return [minute, minute - 1].some(at => {
        const expected = issue(req, at);
        return expected !== null && timingSafeEqual(Buffer.from(expected), Buffer.from(proof));
      });
    },
  };
}

function sameOrigin(req, secure) {
  const { origin, host, "sec-fetch-site": site } = req.headers;
  if (site !== undefined && site !== "same-origin") return false;
  const url = originFor(req, secure);
  if (!url) return false;
  // A supplied proof must pass in full. Older pages with no proof can
  // only use the original, exact Origin/Host comparison.
  if (req.cueskyGateway && (req.headers["x-cuesky-csrf"] !== undefined ||
      req.headers["x-cuesky-origin"] !== undefined))
    return req.cueskyProofValid === true;
  return origin === url.origin || (req.cueskyGateway === true &&
    (origin === "http://" + host || origin === "https://" + host));
}
async function jsonBody(req, limit = maxBody) {
  requireThat(
    /^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(
      req.headers["content-type"],
    ),
    415,
    "请使用 JSON 请求",
  );
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw new RequestError(413, "请求内容过长");
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  throw new RequestError(400, "请求内容无效");
}

export async function createAccounts({
  dataDir,
  trustedDevice = () => false,
  secure: transport = false,
}) {
  if (!dataDir) throw new Error("启用账号需要数据目录");
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const folder = join(dataDir, "account");
  const file = join(folder, "admin.json");
  let account = await load(folder, file);
  const isSecure = (req) =>
    Boolean(typeof transport === "function" ? transport(req) : transport);
  // Legacy installations keep the same verifier, with password-only login.
  // A retired bootstrap file is never read or accepted as a credential.
  await discardCode(join(dataDir, "setup-code"));
  const versionOf = (record) =>
    record ? record.salt + ":" + String(record.publicHome) : "empty";
  const sessionFolder = join(dataDir, "sessions");
  await mkdir(sessionFolder, { recursive: true, mode: 0o700 });
  const sessions = await createSessions({
    folder: sessionFolder,
    secure: isSecure,
    version: versionOf(account),
  });
  function canSetup(req) {
    if (account) return false;
    const url = originFor(req, isSecure(req));
    if (
      !url ||
      (!req.cueskyGateway &&
        Object.keys(req.headers).some(
          (h) =>
            h === "forwarded" ||
            h === "x-real-ip" ||
            h.startsWith("x-forwarded-"),
        ))
    )
      return false;
    return (
      (!isSecure(req) &&
        localNames.has(url.hostname) &&
        localIPs.has(req.socket.remoteAddress) &&
        localIPs.has(req.socket.localAddress)) ||
      trustedDevice(req)
    );
  }
  const isPublic = () => account?.publicHome ?? true;
  const session = (req) => (account ? sessions.get(req) : canSetup(req));
  // Bound both scrypt memory and attempts, including attempts in progress.
  let attempts = [];
  let pending = 0;
  let saving = false;
  function checkLimit(req) {
    const address = req.socket.remoteAddress;
    const now = Date.now();
    attempts = attempts.filter((entry) => entry.time > now - 60_000);
    requireThat(
      pending < 2 &&
        attempts.length < 24 &&
        attempts.filter((entry) => entry.address === address).length < 6,
      429,
      "尝试过于频繁，请稍后再试",
    );
    const entry = { address, time: now };
    attempts.push(entry);
    return entry;
  }

  function status(
    req,
    authenticated = sessions.get(req),
    remember = sessions.remember(req),
  ) {
    const first = canSetup(req);
    return {
      initialized: !!account,
      authenticated,
      admin: first || authenticated,
      canSetup: first,
      publicHome: isPublic(),
      secure: isSecure(req),
      remember,
    };
  }

  async function change(req, res, action) {
    requireThat(
      sameOrigin(req, isSecure(req)) &&
        req.headers["x-cuesky-action"] === "account" &&
        (!req.headers["sec-fetch-site"] ||
          req.headers["sec-fetch-site"] === "same-origin"),
      403,
      "请从当前站点操作",
    );
    const body = await jsonBody(req);
    if (action === "logout") {
      await sessions.logout(req, res);
      return status(req, false, false);
    }
    if (action === "setup") {
      requireThat(!account, 409, "已经设置密码，请登录");
      requireThat(
        canSetup(req),
        403,
        "请从安装主机或受信任的管理设备设置首次密码",
      );
    } else {
      requireThat(account, 409, "尚未设置密码");
      requireThat(action === "login" || sessions.get(req), 401, "请先登录");
    }
    requireThat(!saving, 409, "正在保存，请稍后重试");
    if (body.remember !== undefined)
      requireThat(typeof body.remember === "boolean", 400, "记住登录选项无效");
    const remember =
      action === "access" ? sessions.remember(req) : (body.remember ?? false);
    if (action === "access") {
      requireThat(typeof body.publicHome === "boolean", 400, "请选择访问方式");
      if (body.publicHome === account.publicHome) return status(req);
    }
    if (action === "password" || action === "setup") {
      requireThat(
        validPassword(body.password),
        400,
        "请输入有效的密码",
      );
    }
    const before = account;
    const login = action === "login";
    const attempt = action !== "access" && checkLimit(req);
    if (!login) saving = true;
    if (attempt) pending++;
    try {
      if (login || action === "password") {
        const provided = login ? body.password : body.currentPassword;
        const supplied =
          typeof provided === "string" &&
          provided.isWellFormed() &&
          provided !== "" &&
          (await verifier(provided, before.salt));
        requireThat(
          supplied &&
            timingSafeEqual(supplied, Buffer.from(before.hash, "hex")),
          401,
          login ? "密码不正确" : "当前密码不正确",
        );
        requireThat(
          before === account && (!login || !saving),
          409,
          "访问设置已更新，请重试",
        );
        if (!login)
          requireThat(
            body.password !== provided,
            400,
            "请使用与当前密码不同的新密码",
          );
      }
      if (!login) {
        const next =
          action === "access"
            ? { ...before, publicHome: body.publicHome }
            : {
                ...(before ?? { version: 2, publicHome: false }),
                ...(await credentials(body.password)),
              };
        requireThat(
          action === "setup" ? canSetup(req) : sessions.get(req),
          401,
          "登录已失效，请重新登录",
        );
        await save(dataDir, folder, file, next, action === "setup");
        account = next;
        await sessions.invalidate(versionOf(next));
      }
      if (attempt) attempts = attempts.filter((item) => item !== attempt);
      await sessions.issue(req, res, remember);
      return status(req, true, remember);
    } finally {
      if (!login) saving = false;
      if (attempt) pending--;
    }
  }

  async function handle(req, res, raw) {
    const index = raw === "/api/account";
    const action =
      raw.startsWith("/api/account/") && raw.slice("/api/account/".length);
    if (!index && !actions.has(action)) return false;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    try {
      const method = index ? "GET" : "POST";
      if (req.method !== method) res.setHeader("Allow", method);
      requireThat(req.method === method, 405, "不支持的请求方式");
      const body = index ? status(req) : await change(req, res, action);
      if (index && req.cueMember) body.memberId = req.cueMember.id;
      res.end(JSON.stringify(body));
    } catch (error) {
      req.resume();
      res.statusCode = error instanceof RequestError ? error.status : 500;
      res.end(
        JSON.stringify({
          error:
            error instanceof RequestError
              ? error.message
              : "账号操作失败，请检查数据目录及写入权限",
        }),
      );
    }
    return true;
  }

  return {
    handle,
    session,
    leaveOwner: (req, res) => sessions.logout(req, res),
    initialized: () => !!account,
    isPublic,
    close() {
      sessions.close();
      attempts = [];
    },
  };
}

export { credentials, verifier, jsonBody, validName, validPassword, originFor, sameOrigin, requireThat, RequestError };
