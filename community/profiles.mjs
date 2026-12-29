// SPDX-License-Identifier: MPL-2.0
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { validateProfile, backupLimit } from "../web/desktopBackup.js";
import { jsonBody, sameOrigin, requireThat, RequestError } from "./accounts.mjs";

function databasePath(dataDir, create) {
  const root = lstatSync(dataDir, { throwIfNoEntry: false });
  if (root && !root.isDirectory()) throw Error("请检查桌面数据目录");
  const folder = join(dataDir, "profiles");
  if (create) mkdirSync(folder, { recursive: true, mode: 0o700 });
  const info = lstatSync(folder, { throwIfNoEntry: false });
  if (!info && !create) return;
  if (!info?.isDirectory() || info.mode & 0o077)
    throw Error("请将 profiles 目录权限设为 0700");
  const path = join(folder, "desktop.sqlite");
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const stat = lstatSync(path + suffix, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1))
      throw Error("请检查桌面数据库文件");
    if (!suffix && !stat && !create) return;
  }
  return path;
}

function migrate(db, version, rollbackCopy) {
  if (version < 0 || version > 6 ||
      (version === 0 && (rollbackCopy || db.prepare("SELECT 1 FROM sqlite_schema").get())))
    throw Error("桌面数据库版本不兼容");
  if (version === 6) return;
  // Supported owner data has no dependencies on the removed tables. Reject
  // unexpected cascades or triggers before a delete can affect the owner.
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger'").get() ||
      db.prepare("PRAGMA foreign_key_list(owner_desktop)").get() ||
      db.prepare("PRAGMA foreign_key_list(music_links)").get())
    throw Error("请检查桌面数据库结构");
  const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
  if (version >= 5 && !table.get("owner_desktop"))
    throw Error("请检查默认桌面数据");
  // Children first. A rollback copy needs empty tables for the old reader.
  for (const name of ["tickets", "shares", "desktops", "members"]) {
    if (table.get(name)) db.exec((rollbackCopy ? "DELETE FROM " : "DROP TABLE ") + name);
  }
  if (rollbackCopy) {
    if (version >= 4) db.exec("DELETE FROM music_links WHERE principal IS NOT 'owner'");
    return;
  }
  if (version >= 4) db.exec("ALTER TABLE music_links RENAME TO old_music_links");
  db.exec(`CREATE TABLE music_links (
    principal TEXT NOT NULL CHECK(principal='owner'), folder TEXT NOT NULL,
    PRIMARY KEY(principal,folder)
  ) STRICT`);
  if (version >= 4) db.exec(`
    INSERT INTO music_links SELECT principal,folder FROM old_music_links WHERE principal='owner';
    DROP TABLE old_music_links`);
  if (version < 5) db.exec(`CREATE TABLE owner_desktop (
    member TEXT PRIMARY KEY CHECK(member='owner'),
    revision INTEGER NOT NULL, content TEXT NOT NULL
  ) STRICT`);
  db.exec("PRAGMA user_version=6");
}

function openDatabase(dataDir, rollbackCopy) {
  const path = databasePath(dataDir, !rollbackCopy);
  if (!path) return;
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF;
      PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;
      PRAGMA journal_mode=WAL; BEGIN IMMEDIATE`);
    const version = db.prepare("PRAGMA user_version").get().user_version;
    migrate(db, version, rollbackCopy);
    db.exec("COMMIT");
    if (version > 0 && version < 6) {
      // Remove stale free pages as well as the live rows, including old WAL frames.
      db.exec("PRAGMA temp_store=MEMORY; VACUUM");
      if (db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get().busy)
        throw Error("请停止其他桌面数据库读写后再升级");
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Only the updater's current, stopped rollback volume is passed here. Do not
// create a database on older installations or search for other backups.
export function purgeLegacyProfiles(dataDir) {
  openDatabase(dataDir, true)?.close();
}

export function openProfiles(dataDir) {
  const db = openDatabase(dataDir, false);
  return { db, close: () => db.close() };
}

export function desktopApi(db, signedIn, validateAlbums) {
  // A restored database may reuse a revision. Check the previous document
  // in the UPDATE itself, including changes after the client's last read.
  const digest = content => createHash("sha256").update(content).digest("hex");
  db.function("desktop_hash", { deterministic: true }, digest);
  async function action(req, res) {
    if (req.method === "GET") {
      if (!signedIn(req)) return { user: null };
      const version = req.headers["x-cuesky-version"];
      const identity = { user: null, owner: true };
      if (version === "identity") return { ...identity, identityOnly: true };
      const row = db.prepare(
        "SELECT revision,content FROM owner_desktop WHERE member='owner'",
      ).get();
      const revision = row?.revision || 0;
      const hash = row ? digest(row.content) : "empty";
      res.setHeader("X-CueSky-Base", hash);
      const unchanged = row && version === "owner." + revision + "." + hash;
      return {
        ...identity,
        revision,
        ...(unchanged ? {} : { doc: row ? JSON.parse(row.content) : null }),
      };
    }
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
    requireThat(signedIn(req), 401, "请先登录");
    const { id, revision, doc, baseHash } = await jsonBody(req, backupLimit + 1024);
    // Check again after the upload, including the identity from older clients.
    requireThat(signedIn(req) && id === "owner", 401, "请刷新后重新登录");
    requireThat(Number.isSafeInteger(revision) && revision >= 0, 400, "版本无效");
    let content, validated;
    try {
      validated = validateProfile(doc, true);
      content = JSON.stringify(validated);
    } catch {}
    requireThat(
      content && Buffer.byteLength(content) <= backupLimit,
      400,
      "桌面格式无效或过大",
    );
    requireThat(!revision || (typeof baseHash === "string" && /^[a-f0-9]{64}$/.test(baseHash)),
      409, "请重新读取桌面");
    if (validated.desktop.widgets.some(w => w.photoFolders)) {
      await validateAlbums(validated.desktop.widgets);
      requireThat(signedIn(req), 401, "请重新登录");
    }
    const result = revision === 0
      ? db.prepare("INSERT OR IGNORE INTO owner_desktop VALUES ('owner',1,?)").run(content)
      : db.prepare(
          "UPDATE owner_desktop SET revision=revision+1,content=? WHERE member='owner' AND revision=? AND desktop_hash(content)=?",
        ).run(content, revision, baseHash);
    requireThat(result.changes === 1, 409, "桌面已更新");
    return { revision: revision + 1 };
  }

  return async function handle(req, res) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    try {
      res.end(JSON.stringify(await action(req, res)));
    } catch (error) {
      req.resume();
      res.statusCode = error instanceof RequestError ? error.status : 500;
      res.end(JSON.stringify({
        error: res.statusCode === 500 ? "桌面同步失败" : error.message,
      }));
    }
  };
}
