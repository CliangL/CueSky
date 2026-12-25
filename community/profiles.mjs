// SPDX-License-Identifier: MPL-2.0
import { validateProfile, validateRoster, backupLimit } from "../web/desktopBackup.js";
import { inbox, messageLimit } from "./inbox.mjs";
import { DatabaseSync } from "node:sqlite";
import { lstatSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

function options(folder) {
  const values = { rememberDays: 30, maxProfiles: 16 };
  if (!folder) return values;
  const file = join(folder, "desktop.json");
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 4096) throw Error("请检查 desktop.json");
  const config = JSON.parse(readFileSync(file, "utf8"));
  if (!config || Array.isArray(config) || typeof config !== "object")
    throw Error("需要对象格式的桌面配置");
  for (const [key, value] of Object.entries(config)) {
    if (
      !Object.hasOwn(values, key) ||
      !Number.isInteger(value) ||
      value < 1 ||
      value > (key === "rememberDays" ? 90 : 100)
    )
      throw Error("桌面配置项无效");
    values[key] = value;
  }
  return values;
}

const migrations = [
  `CREATE TABLE members (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL
  ) STRICT;
  CREATE TABLE desktops (
    member TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, content TEXT NOT NULL
  ) STRICT;`,
  `CREATE TABLE shares (
    member TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
    content TEXT NOT NULL
  ) STRICT;`,
  `CREATE TABLE tickets (
    digest TEXT PRIMARY KEY, member TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    expires INTEGER NOT NULL
  ) STRICT;`,
  `ALTER TABLE members ADD COLUMN role TEXT NOT NULL DEFAULT 'user'
    CHECK (role IN ('user','admin'));
   CREATE TABLE music_links (
     principal TEXT NOT NULL, folder TEXT NOT NULL, PRIMARY KEY(principal,folder)
   ) STRICT;`,
  `CREATE TABLE owner_desktop (
    member TEXT PRIMARY KEY CHECK(member='owner'),
    revision INTEGER NOT NULL, content TEXT NOT NULL
  ) STRICT;`,
];

export function openProfiles(dataDir, configDir) {
  const settings = options(configDir);
  const folder = join(dataDir, "profiles");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const info = lstatSync(folder);
  if (!info.isDirectory() || info.mode & 0o077)
    throw Error("请将 profiles 目录权限设为 0700");
  const path = join(folder, "desktop.sqlite");
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const stat = lstatSync(path + suffix, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1))
      throw Error("请检查桌面数据库文件");
  }
  const db = new DatabaseSync(path);
  try {
    db.exec(
      "PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; BEGIN IMMEDIATE",
    );
    const version = db.prepare("PRAGMA user_version").get().user_version;
    if (version < 0 || version > migrations.length)
      throw Error("桌面数据库版本不兼容");
    for (let i = version; i < migrations.length; i++) db.exec(migrations[i]);
    db.exec("PRAGMA user_version=" + migrations.length + "; COMMIT");
    return { db, settings, close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}

import {
  randomBytes,
  randomUUID,
  createHash,
  timingSafeEqual,
} from "node:crypto";
import {
  credentials,
  verifier,
  jsonBody,
  validName,
  validPassword,
  sameOrigin,
  requireThat,
  RequestError,
} from "./accounts.mjs";

function sharedGroup(group) {
  requireThat(
    typeof group?.name === "string" &&
      group.name.length <= 200 &&
      Array.isArray(group.links) &&
      group.links.length > 0 &&
      group.links.length <= 100,
    400,
    "请选择可分享的链接",
  );
  const links = group.links.map(({ name, url }) => {
    let u;
    try {
      u = new URL(url);
    } catch {}
    requireThat(
      typeof name === "string" &&
        name.length <= 200 &&
        u?.protocol === "https:" &&
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash &&
        /\.[a-z]{2,}$/i.test(u.hostname) &&
        !/\.(?:local|lan|internal|home)$/i.test(u.hostname),
      400,
      "仅可分享公开 HTTPS 链接",
    );
    return { name, url: u.href };
  });
  return JSON.stringify({ name: group.name, links });
}

export function memberApi({ db, settings }, accounts, inboxEnabled = false) {
  const box = inboxEnabled && inbox();
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  const get = (sql, ...params) => db.prepare(sql).get(...params);
  const digest = (ticket) => createHash("sha256").update(ticket).digest("hex");
  const cookie = (req) =>
    digest(
      req.headers.cookie?.match(
        /(?:^|;\s*)cue_member=([a-f0-9]{64})(?:;|$)/,
      )?.[1] || "",
    );
  const revoke = (req) =>
    run("DELETE FROM tickets WHERE digest=?", cookie(req));
  const current = (req) =>
    get(
      `SELECT id,name,role FROM members JOIN tickets ON member=id
    WHERE digest=? AND expires>?`,
      cookie(req),
      Date.now(),
    );
  const owner = (req) => accounts.initialized() && accounts.session(req);
  const manages = (req) => owner(req) || current(req)?.role === "admin";
  const validRole = (role) => role === "admin" || role === "user";
  function target(req, id) {
    const row = typeof id === "string" && get("SELECT id,role FROM members WHERE id=?", id);
    requireThat(row, 404, "子账号不存在");
    requireThat(owner(req) || (current(req)?.role === "admin" && row.role === "user"),
      403, "仅主管理员可以管理管理员账号");
    return row;
  }
  function modify(id, sql, ...args) {
    db.exec("BEGIN IMMEDIATE");
    try {
      run(sql, ...args, id);
      run("DELETE FROM tickets WHERE member=?", id);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  let attempts = [],
    pending = 0;

  function status(req, user = current(req)) {
    const primary = owner(req);
    const admin = primary || user?.role === "admin";
    return {
      primary,
      inbox: !!box && !!user,
      admin,
      user: user || null,
      members: admin
        ? db.prepare("SELECT id,name,role,hash='' AS disabled FROM members ORDER BY name").all()
        : [],
      shares: db
        .prepare("SELECT member,content FROM shares")
        .all()
        .map((s) => ({
          ...JSON.parse(s.content),
          ...(admin && { member: s.member }),
        })),
    };
  }

  // Only a real primary session can use the singleton. A member with the
  // admin role still has only their own member desktop, even with two cookies.
  function desktopActor(req) {
    const user = current(req);
    if (user) return { id: user.id, user, table: "desktops" };
    if (owner(req)) return { id: "owner", user: null, table: "owner_desktop" };
  }

  // Back up only the owner-managed roster, not logins, permissions to files,
  // member desktops or shared links. Never bind imported data to a live user.
  function roster(req) {
    requireThat(desktopActor(req)?.id === "owner", 403, "仅主管理员可管理子账号备份");
    return db.prepare("SELECT name,role,hash='' AS disabled FROM members ORDER BY name").all()
      .map(row => ({ ...row, disabled: !!row.disabled }));
  }
  async function action(req, res, path) {
    if (req.method === "GET" && path === "/roster") return { members: roster(req) };
    if (req.method === "GET" && path === "/desktop") {
      const actor = desktopActor(req);
      if (!actor) return { user: null };
      const { user, id, table } = actor;
      // Older clients can request just the authenticated identity.
      if (req.headers["x-cuesky-version"] === "identity")
        return { user, ...(!user && { owner: true }), identityOnly: true };
      const row = get(`SELECT revision,content FROM ${table} WHERE member=?`, id);
      const revision = row?.revision || 0;
      const same = req.headers["x-cuesky-version"] === id + "." + revision;
      return {
        user,
        ...(!user && { owner: true }),
        revision,
        ...(same ? {} : { doc: row ? JSON.parse(row.content) : null }),
      };
    }
    if (req.method === "GET" && !path) return status(req);
    requireThat(req.method === "POST", 405, "不支持的请求方式");
    const secure =
      !!req.socket.encrypted || Boolean(req.cueskyGateway && req.cueskySecure);
    requireThat(
      sameOrigin(req, secure) &&
        req.headers["x-cuesky-action"] === "account" &&
        (!req.headers["sec-fetch-site"] ||
          req.headers["sec-fetch-site"] === "same-origin"),
      403,
      "请从当前站点操作",
    );
    if (path.startsWith("/inbox/")) {
      requireThat(box, 404, "互传未启用");
      const user = current(req);
      requireThat(user, 401, "请先登录成员账号");
      const op = path.slice(7);
      const data = await jsonBody(req, op === "send" ? messageLimit : 4096);
      requireThat(
        current(req)?.id === user.id && user.id === data.user,
        401,
        "成员已切换",
      );
      const recipient =
        op === "send" &&
        typeof data.to === "string" &&
        get("SELECT id,name FROM members WHERE name=? AND hash<>''", data.to);
      return box.handle(op, user, data, recipient);
    }
    if (path === "/roster") {
      const body = await jsonBody(req, 64 * 1024);
      const existing = new Set(roster(req).map(row => row.name));
      let members;
      try {
        if (Object.keys(body).length === 1) members = validateRoster(body.members);
      } catch { /* invalid import */ }
      requireThat(members, 400, "子账号备份无效");
      const missing = members.filter(row => !existing.has(row.name));
      requireThat(existing.size + missing.length <= settings.maxProfiles, 409, "子账号数量超限");
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const { name, role } of missing) {
          requireThat(validName(name) && validRole(role), 400, "子账号信息无效");
          // Fresh identity with no usable credential. Owner must reset its password.
          run("INSERT INTO members (id,name,salt,hash,role) VALUES (?,?,'','',?)", randomUUID(), name, role);
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return { added: missing.map(row => row.name), kept: members.length - missing.length };
    }
    if (path === "/desktop") {
      const { id, revision, doc } = await jsonBody(req, backupLimit + 1024);
      const actor = desktopActor(req);
      requireThat(actor && id === actor.id, 401, "账号已切换，请刷新");
      const { table } = actor;
      requireThat(
        Number.isSafeInteger(revision) && revision >= 0,
        400,
        "版本无效",
      );
      let content;
      try {
        content = JSON.stringify(validateProfile(doc, true));
      } catch {}
      requireThat(
        content && Buffer.byteLength(content) <= backupLimit,
        400,
        "桌面格式无效或过大",
      );
      const result =
        revision === 0
          ? run(`INSERT OR IGNORE INTO ${table} VALUES (?,1,?)`, id, content)
          : run(
              `UPDATE ${table} SET revision=revision+1,content=? WHERE member=? AND revision=?`,
              content,
              id,
              revision,
            );
      requireThat(result.changes === 1, 409, "桌面已更新");
      return { revision: revision + 1 };
    }
    const body = await jsonBody(req, path === "/share" ? 131072 : 4096);
    if (path === "/logout") {
      revoke(req);
      res.setHeader(
        "Set-Cookie",
        "cue_member=; Path=" +
          (req.cueskyGateway ? req.cueskyPrefix : "/") +
          "; Max-Age=0; HttpOnly; SameSite=Strict" +
          (secure ? "; Secure" : ""),
      );
      return status(req);
    }
    if (path !== "/login" && path !== "/password")
      requireThat(manages(req), 403, "请先以管理员登录");
    if (path === "/role") {
      requireThat(owner(req), 403, "仅主管理员可以修改账号类型");
      const row = target(req, body.id);
      requireThat(validRole(body.role), 400, "账号类型无效");
      if (row.role !== body.role) modify(row.id, "UPDATE members SET role=? WHERE id=?", body.role);
      return status(req);
    }
    if (path === "/share") {
      const user = current(req);
      requireThat(user, 401, "请先登录成员账号");
      run(
        "INSERT OR REPLACE INTO shares VALUES (?,?)",
        user.id,
        sharedGroup(body.group),
      );
      return status(req);
    }
    if (path === "/unshare" || path === "/disable") {
      requireThat(typeof body.id === "string", 400, "成员无效");
      if (path === "/disable") {
        target(req, body.id);
        modify(body.id, "UPDATE members SET hash='' WHERE id=?");
        run("DELETE FROM music_links WHERE principal=?", body.id);
      }
      run("DELETE FROM shares WHERE member=?", body.id);
      return status(req);
    }
    const create = path === "/create";
    const reset = path === "/reset", self = path === "/password";
    requireThat(create || reset || self || path === "/login", 404, "找不到操作");
    requireThat(
      reset || self || validName(body.name), 400,
      "账号限 1–32 个文字、数字或 ._-",
    );
    requireThat(validPassword(body.password), 400, "请输入有效的密码");
    attempts = attempts.filter((time) => Date.now() - time < 60000);
    requireThat(pending < 2 && attempts.length < 18, 429, "请稍后再试");
    pending++;
    attempts.push(Date.now());
    try {
      if (reset || self) {
        const user = self ? current(req) : target(req, body.id);
        requireThat(user, 401, "请登录子账号");
        const row = get("SELECT salt,hash FROM members WHERE id=?", user.id);
        if (self) {
          requireThat(validPassword(body.currentPassword), 400, "请输入原密码");
          const check = await verifier(body.currentPassword, row.salt);
          requireThat(timingSafeEqual(check, Buffer.from(row.hash, "hex")), 403, "原密码不正确");
        }
        const secret = await credentials(body.password);
        if (self) requireThat(current(req)?.id === user.id, 401, "请重新登录");
        else target(req, user.id);
        requireThat(get("SELECT hash FROM members WHERE id=?", user.id)?.hash === row.hash, 409, "账号已更新");
        modify(user.id, "UPDATE members SET salt=?,hash=? WHERE id=?", secret.salt, secret.hash);
        return status(req);
      }
      if (create) {
        const role = body.role ?? "user";
        requireThat(validRole(role), 400, "账号类型无效");
        const secret = await credentials(body.password);
        requireThat(manages(req) && (role === "user" || owner(req)), 403, "仅主管理员可以创建管理员");
        requireThat(
          !get("SELECT id FROM members WHERE name=?", body.name),
          409,
          "账号已存在",
        );
        requireThat(
          get("SELECT COUNT(*) AS n FROM members").n < settings.maxProfiles,
          409,
          "成员已满",
        );
        run(
          "INSERT INTO members (id,name,salt,hash,role) VALUES (?,?,?,?,?)",
          randomUUID(),
          body.name,
          secret.salt,
          secret.hash,
          role,
        );
        return status(req);
      }
      const row = get("SELECT * FROM members WHERE name=?", body.name);
      const check = await verifier(body.password, row?.salt || "00".repeat(16));
      requireThat(
        row?.hash &&
          timingSafeEqual(check, Buffer.from(row.hash, "hex")) &&
          get("SELECT hash FROM members WHERE id=?", row.id)?.hash === row.hash,
        401,
        "账号或密码不正确",
      );
      // Switching to a member must end any previous owner privileges.
      if (owner(req)) await accounts.leaveOwner(req, res);
      requireThat(get("SELECT hash FROM members WHERE id=?", row.id)?.hash === row.hash, 401, "请重新登录");
      const ticket = randomBytes(32).toString("hex");
      const ttl =
        body.remember === true ? settings.rememberDays * 86400 : 43200;
      revoke(req);
      run("DELETE FROM tickets WHERE expires<=?", Date.now());
      run(
        "INSERT INTO tickets VALUES (?,?,?)",
        digest(ticket),
        row.id,
        Date.now() + ttl * 1000,
      );
      res.appendHeader(
        "Set-Cookie",
        "cue_member=" +
          ticket +
          "; Path=" +
          (req.cueskyGateway ? req.cueskyPrefix : "/") +
          "; HttpOnly; SameSite=Strict" +
          (secure ? "; Secure" : "") +
          (body.remember === true ? "; Max-Age=" + ttl : ""),
      );
      return status(req, { id: row.id, name: row.name, role: row.role });
    } finally {
      pending--;
    }
  }

  return {
    revoke, current, owner, manages,
    close() {
      if (box) box.close();
    },
    async handle(req, res, path) {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      try {
        res.end(JSON.stringify(await action(req, res, path)));
      } catch (error) {
        req.resume();
        res.statusCode = error instanceof RequestError ? error.status : 500;
        res.end(
          JSON.stringify({
            error: res.statusCode === 500 ? "成员操作失败" : error.message,
          }),
        );
      }
    },
  };
}
