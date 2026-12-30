// SPDX-License-Identifier: MPL-2.0
import { createHash } from "node:crypto";
import { constants, existsSync } from "node:fs";
import { access, lstat, open, opendir, realpath } from "node:fs/promises";
import { basename, extname, isAbsolute, join, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { jsonBody, requireThat, sameOrigin, RequestError } from "./accounts.mjs";

const audio = new Map(Object.entries({
  ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".flac": "audio/flac",
  ".ogg": "audio/ogg", ".opus": "audio/ogg", ".wav": "audio/wav", ".aac": "audio/aac",
}));
const images = new Map(Object.entries({
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
  ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif",
}));
const key = value => createHash("sha256").update(value).digest("hex");
const order = new Intl.Collator("zh-CN", { numeric: true });
const rootsFor = paths => new Map(paths.filter(p => isAbsolute(p) && resolve(p) !== sep)
  .map(p => [key(resolve(p)), resolve(p)]));

// Existing v6 root links are still the host's opaque id. A child is a relative
// reference under that exact root. Never accept an absolute path from a client.
const reference = (id, subdir) => subdir ? id + "/" + subdir : id;
function validSubdir(subdir) {
  return typeof subdir === "string" && subdir.length <= 1024 &&
    subdir.isWellFormed() && !/[\\\x00-\x1f]/.test(subdir) &&
    (!subdir || subdir.split("/").every(p => p && !p.startsWith(".")));
}
function folder(roots, rootId, subdir = "") {
  const root = roots.get(rootId);
  requireThat(root && validSubdir(subdir), 400, "请选择已授权目录及其子目录");
  const path = join(root, subdir);
  return { id: subdir ? key(reference(rootId, subdir)) : rootId,
    rootId, subdir, path, name: basename(path), active: false };
}

const accessDenied = e => ["EACCES", "EPERM", "ELOOP"].includes(e.code);
function directoryError(e) {
  if (e instanceof RequestError) return e;
  if (accessDenied(e)) return new RequestError(403, "没有目录读取权限");
  if (["ENOENT", "ENOTDIR"].includes(e.code)) return new RequestError(503, "目录未挂载或不存在");
  return new RequestError(503, "目录暂时不可读");
}

async function checkDirectory(path) {
  requireThat(await realpath(path) === path, 403, "目录不能包含符号链接");
  // Ask the filesystem to traverse the directory as this process. A mode
  // bit/access(2) prediction is not a substitute for the NAS's actual ACL.
  await lstat(path + sep + ".");
}

async function verifyDirectory(path) {
  try {
    await checkDirectory(path);
    await (await opendir(path)).close();
  } catch (e) {
    throw directoryError(e);
  }
}

// Choosing a subfolder neither links it nor starts a recursive media scan.
async function browse({ path, subdir }) {
  const directories = [];
  let handle, visited = 0, truncated = false;
  try {
    requireThat(await realpath(path) === path, 403, "目录不能包含符号链接");
    // On Linux enumerate the verified descriptor even if the mount changes.
    let current = path;
    if (process.platform === "linux") {
      handle = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      current = "/proc/self/fd/" + handle.fd;
      requireThat(await realpath(current) === path, 403, "目录不能包含符号链接");
    }
    for await (const entry of await opendir(current)) {
      if (++visited > 100000) { truncated = true; break; }
      if (!entry.isDirectory() || entry.isSymbolicLink() ||
          !validSubdir(subdir ? subdir + "/" + entry.name : entry.name)) continue;
      try {
        await verifyDirectory(join(path, entry.name));
      } catch { continue; }
      if (directories.length === 500) { truncated = true; break; }
      directories.push(entry.name);
    }
    requireThat(await realpath(current) === path, 403, "目录不能包含符号链接");
    return { directories: directories.sort(order.compare), truncated };
  } catch (e) {
    throw directoryError(e);
  } finally { await handle?.close(); }
}

async function scan(root, formats) {
  const files = new Map();
  const coverage = formats === audio ? {
    directories: 0, deniedDirectories: 0, deniedTracks: 0, lyrics: 0, deniedLyrics: 0, parents: [],
  } : null;
  let visited = 0, skipped = 0, truncated = false;
  async function visit(dir, depth) {
    if (depth > 20) { truncated = true; return; }
    await checkDirectory(dir);
    const directory = await opendir(dir);
    if (coverage) coverage.directories++;
    for await (const entry of directory) {
      if (++visited > 100000 || files.size >= 10000) { truncated = true; return; }
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const path = join(dir, entry.name);
      const ext = extname(entry.name).toLowerCase();
      const lyric = coverage && ext === ".lrc";
      // A granted NAS root may contain private subtrees. Only suppress an
      // access denial for this entry. Opening the root itself must still fail.
      try {
        if (entry.isDirectory()) {
          await visit(path, depth + 1);
          continue;
        }
        const type = formats.get(ext);
        if ((!type && !lyric) || !entry.isFile()) continue;
        const info = await lstat(path);
        if (!info.isFile() || info.nlink !== 1) continue;
        if (coverage) {
          // Use playback's read-only open and inode checks without reading
          // any content. A root grant applies to every descendant; there is
          // no per-song allowlist and no need to link a child separately.
          await checkMediaFile(path);
          if (lyric) { coverage.lyrics++; continue; }
        } else {
          await access(path, constants.R_OK);
        }
        const version = formats === images ? key(info.size + "/" + info.mtimeMs + "/" + info.ino).slice(0, 16) : "";
        files.set(key(path), { path, type, version });
      } catch (e) {
        if (!accessDenied(e)) throw e;
        skipped++;
        if (coverage) {
          if (entry.isDirectory()) coverage.deniedDirectories++;
          else if (lyric) coverage.deniedLyrics++;
          else coverage.deniedTracks++;
          // A blocked child must never disclose its name. Point to a small
          // sample of its already readable parents, relative to the grant.
          const parent = dir.slice(root.length + 1);
          if (coverage.parents.length < 3 && validSubdir(parent) && !coverage.parents.includes(parent))
            coverage.parents.push(parent);
        }
      }
    }
  }
  await visit(root, 0);
  return { files: new Map([...files].sort((a,b) => order.compare(a[1].path, b[1].path))), truncated, skipped, coverage };
}

// Only readers cause work. Each in-flight scan is shared; an incomplete pass
// cannot replace a known-good snapshot with an apparent mass deletion.
function scanner(formats) {
  const cache = new Map();
  function read(path, refresh = false) {
    const entry = cache.get(path) ?? {};
    if (entry.pending) return entry.pending;
    if (!refresh && Date.now() < entry.expires) return entry.result;
    const now = Date.now();
    for (const [other, old] of cache)
      if (other !== path && !old.pending && now - old.checked > 600000) cache.delete(other);
    entry.checked = now;
    const expires = now + 300000;
    cache.set(path, entry);
    entry.pending = scan(path, formats).then(result => {
      // Never revive a newly denied child from a previous full scan, even
      // when this scan also hits the file/depth limit.
      if (result.skipped) delete entry.complete;
      if (!result.truncated) entry.complete = result;
      entry.expires = expires;
      entry.result = result.truncated && entry.complete
        ? { ...entry.complete, truncated: true } : result;
      return entry.result;
    }).catch(e => {
      entry.expires = 0;
      if (!entry.complete && cache.get(path) === entry) cache.delete(path);
      throw directoryError(e);
    }).finally(() => { delete entry.pending; });
    return entry.pending;
  }
  return { read, last: path => cache.get(path)?.complete, remove: path => cache.delete(path) };
}

async function checkMediaFile(path, read) {
  requireThat(await realpath(path) === path, 403, "文件不可用");
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const actual = await realpath(process.platform === "linux" ? "/proc/self/fd/" + handle.fd : path);
    const stat = await handle.stat(), current = await lstat(path);
    requireThat(actual === path && stat.isFile() && stat.nlink === 1 &&
      stat.dev === current.dev && stat.ino === current.ino, 403, "文件不可用");
    if (read) return await read(handle, stat.size);
  } finally { await handle.close(); }
}

function withMedia(path, authorized, read) {
  return checkMediaFile(path, (handle, size) => {
    requireThat(authorized(), 403, "文件不可用");
    return read(handle, size);
  });
}

// Derive the sidecar from the indexed song. Both files must be readable
// under the same live grant. Never expose a general text-file endpoint.
async function songLyrics(media, authorized) {
  const stem = media.path.slice(0, -extname(media.path).length);
  return withMedia(media.path, authorized, async () => {
    let denied;
    for (const suffix of [".lrc", ".LRC", ".Lrc"]) {
      try {
        return await withMedia(stem + suffix, authorized, async (handle, size) => {
          if (!size || size > 256 * 1024) return "";
          const bytes = Buffer.alloc(size);
          // Read at most the stat size, even if a download is still growing.
          for (let done = 0; done < size;) {
            const { bytesRead } = await handle.read(bytes, done, size - done, done);
            if (!bytesRead) return "";
            done += bytesRead;
          }
          const bom = bytes.length >= 2 && bytes.readUInt16BE(0);
          const encoding = bom === 0xfffe ? "utf-16le" : bom === 0xfeff ? "utf-16be" : "utf-8";
          let text;
          try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
          catch { text = new TextDecoder("gb18030").decode(bytes); }
          return /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text) ? "" : text;
        });
      } catch (error) {
        // Case-insensitive volumes can resolve ".lrc" to ".LRC". Retry the
        // exact spelling without weakening the realpath check for aliases.
        if (error instanceof RequestError && error.status === 403) denied = error;
        else if (error.code !== "ENOENT") throw error;
      }
    }
    if (denied) throw denied;
    return "";
  });
}

async function stream(req, res, file, authorized) {
  return withMedia(file.path, authorized, async (handle, size) => {
    let start = 0, end = size - 1;
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match) {
        if (!match[1]) start = Math.max(0, size - Number(match[2]));
        else {
          start = Number(match[1]);
          if (match[2]) end = Math.min(end, Number(match[2]));
        }
      }
      if (!match || start > end || start >= size)
        return res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
      res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    }
    res.writeHead(range ? 206 : 200, { "Accept-Ranges": "bytes", "Content-Type": file.type,
      "Content-Length": end - start + 1, "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff" });
    if (req.method === "HEAD" || !size) return res.end();
    await pipeline(handle.createReadStream({ start, end, autoClose: false }), res);
  });
}

function mediaRow(type, card, item, uid, {path, version}) {
  const url = "/api/" + type + "/file/" + item.id + "/" + uid;
  const source = { folderId: item.id, folderIds: [item.id] };
  if (type === "photos")
    return { ...source, id: uid, src: url + "?card=" + encodeURIComponent(card) + "&v=" + version };
  const parts = basename(path, extname(path)).split(" - ");
  const artist = parts.length > 1 ? parts.shift() : "";
  return { ...source, id: "nas-" + uid, title: parts.join(" - "), artist,
    source: item.name, nas: true, stream: url };
}

export function musicLibrary({
  db, signedIn, paths, photoPaths = [], readWidgets, includePaths = true, wizard = {},
}) {
  const music = rootsFor(paths), photos = rootsFor(photoPaths);
  const runtime = !includePaths ? "owner" : existsSync("/.dockerenv") ? "docker" : "node";
  // Only the explicit fnOS selection may seed a link. Do not re-add a
  // directory the owner later unlinked, including after a restart.
  if (wizard.music && music.size === 1) {
    const [id] = music.keys();
    db.exec("CREATE TABLE IF NOT EXISTS music_presets (id TEXT PRIMARY KEY) STRICT");
    db.exec("BEGIN IMMEDIATE");
    try {
      if (db.prepare("INSERT OR IGNORE INTO music_presets VALUES (?)").run(id).changes)
        db.prepare("INSERT OR IGNORE INTO music_links VALUES ('owner',?)").run(id);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  const tracks = scanner(audio), pictures = scanner(images);
  const links = db.prepare("SELECT folder FROM music_links WHERE principal='owner'");
  const desktop = !readWidgets && db.prepare("SELECT json_extract(content,'$.desktop.widgets') AS widgets FROM owner_desktop WHERE member='owner'");
  const widgets = readWidgets ?? (() => JSON.parse(desktop.get()?.widgets ?? "[]"));
  const albums = () => new Map(widgets()
    .filter(w => w.kind === "照片" && w.photoFolders).map(w => [w.id, w.photoFolders]));

  // The saved instance desktop is the only source of album authority. Validate
  // additions before the conditional desktop write. A failed write grants nothing.
  async function validateAlbums(widgets) {
    const old = albums();
    for (const w of widgets) {
      for (const {id, subdir = ""} of w.photoFolders ?? []) {
        if (old.get(w.id)?.some(f => f.id === id && (f.subdir ?? "") === subdir)) continue;
        requireThat(photos.has(id), 403, "没有该相册目录的授权");
        await verifyDirectory(folder(photos, id, subdir).path);
      }
    }
  }

  function selected(card, revoked) {
    const rows = card === null ? links.all().map(({folder: ref}) => {
      const [id, ...parts] = ref.split("/");
      // Keep missing grants out of all readable roots. An opaque unlink-only
      // id expires if the root is granted again. Never expose the old subdir.
      if (!music.has(id)) revoked?.set(key("revoked:" + ref), ref);
      return { id, subdir: parts.join("/") };
    }) : albums().get(card) ?? [];
    const roots = card === null ? music : photos;
    const active = new Map();
    for (const {id, subdir} of rows) {
      if (!roots.has(id)) continue;
      const item = folder(roots, id, subdir);
      active.set(item.id, { ...item, active: true });
    }
    return active;
  }

  async function link(req) {
    requireThat(sameOrigin(req, !!req.socket.encrypted || !!req.cueskySecure) &&
      req.headers["x-cuesky-action"] === "music" &&
      (!req.headers["sec-fetch-site"] || req.headers["sec-fetch-site"] === "same-origin"),
      403, "请从当前站点操作");
    const {id, target = "owner", enabled, subdir} = await jsonBody(req);
    requireThat(typeof enabled === "boolean" && target === "owner", 400, "请选择已授权目录");
    requireThat(signedIn(req), 401, "请重新登录");
    const revoked = new Map();
    const item = enabled || music.has(id) ? folder(music, id, subdir) : selected(null, revoked).get(id);
    const ref = item ? reference(item.rootId, item.subdir) : revoked.get(id);
    requireThat(ref, 400, "请选择已授权目录");
    if (enabled) {
      await verifyDirectory(item.path);
      // The immediate library GET performs the scan once after linking.
      requireThat(signedIn(req), 401, "请重新登录");
      db.prepare("INSERT OR IGNORE INTO music_links VALUES ('owner',?)").run(ref);
    } else {
      db.prepare("DELETE FROM music_links WHERE principal='owner' AND folder=?").run(ref);
    }
    if (item) tracks.remove(item.path);
    return {ok:true, id:item?.id ?? id};
  }

  async function handle(req, res, raw) {
    res.setHeader("Cache-Control","private, no-store");
    const json = (code,value) => res.writeHead(code,{"Content-Type":"application/json; charset=utf-8"}).end(JSON.stringify(value));
    try {
      requireThat(signedIn(req), 401, "请先登录");
      if (raw === "/api/music/link" && req.method === "POST") return json(200, await link(req));
      const params = new URL(req.url, "http://localhost").searchParams;
      const photo = raw.startsWith("/api/photos");
      const type = photo ? "photos" : "music";
      const card = photo ? params.get("card") || "" : null;
      const roots = photo ? photos : music, library = photo ? pictures : tracks;
      const active = selected(card);
      const lyrics = req.method === "GET" && /^\/api\/music\/lyrics\/([a-f0-9]{64})\/([a-f0-9]{64})$/.exec(raw);
      const file = lyrics || /^\/api\/(?:music|photos)\/file\/([a-f0-9]{64})\/([a-f0-9]{64})$/.exec(raw);
      if (file && ["GET","HEAD"].includes(req.method)) {
        const item = active.get(file[1]);
        requireThat(item, 403, "未关联此目录");
        await verifyDirectory(item.path);
        const media = (await library.read(item.path)).files.get(file[2]);
        requireThat(media, 404, "找不到文件，请重新扫描");
        const authorized = () => signedIn(req) && selected(card).has(item.id);
        if (lyrics) {
          const lrc = await songLyrics(media, authorized);
          requireThat(authorized(), 403, "未关联此目录");
          return json(200, { lrc });
        }
        return await stream(req,res,media,authorized);
      }
      requireThat(raw === "/api/" + type && req.method === "GET", 404, "找不到媒体库");
      const onlyFolders = params.get("folders") === "1";
      if (params.has("browse")) {
        requireThat(onlyFolders && params.get("browse") === "1", 400, "请选择已授权目录");
        requireThat((req.headers.origin === undefined || sameOrigin(req, !!req.socket.encrypted || !!req.cueskySecure)) &&
          (req.headers["sec-fetch-site"] === undefined || req.headers["sec-fetch-site"] === "same-origin"),
          403, "请从当前站点操作");
        const result = await browse(folder(roots, params.get("root"), params.get("subdir") ?? ""));
        requireThat(signedIn(req), 401, "请重新登录");
        return json(200, result);
      }
      if (photo && onlyFolders && params.has("root")) {
        const item = folder(roots, params.get("root"), params.get("subdir") ?? "");
        await verifyDirectory(item.path);
        requireThat(signedIn(req), 401, "请重新登录");
        return json(200, {ok:true});
      }
      requireThat(!photo || onlyFolders || active.size, 403, "未关联相册目录");
      const folders = new Map([...roots.keys()].map(id => [id, folder(roots,id)]));
      for (const [id,item] of active) folders.set(id,item);
      const rows = new Map();
      for (const item of folders.values()) {
        let list;
        try {
          await verifyDirectory(item.path);
          if (onlyFolders || !item.active) continue;
          list = await library.read(item.path, params.get("refresh") === "1");
          item.truncated = list.truncated;
          if (list.coverage) {
            const {parents, ...counts} = list.coverage;
            item.coverage = {
              ...counts, complete: !list.skipped && !list.truncated,
              ...(includePaths && parents.length && {parents}),
            };
          }
          if (item.truncated) item.error = "目录超出扫描范围";
          if (list.skipped) {
            item.skipped = list.skipped;
            item.error = list.coverage
              ? "目录权限未覆盖全部内容，" + list.skipped + " 项不可读"
              : "已跳过 " + list.skipped + " 个无读取权限的子目录或文件";
          }
        } catch (e) {
          item.error = e.message;
          if (e.status === 403) {
            item.revoked = true;
            library.remove(item.path);
          } else {
            item.failed = true;
            if (!onlyFolders && item.active) list = library.last(item.path);
          }
        }
        if (!list) continue;
        item.count = list.files.size;
        for (const [uid,file] of list.files) {
          if (rows.has(uid)) rows.get(uid).folderIds.push(item.id);
          else rows.set(uid, mediaRow(type, card, item, uid, file));
        }
      }
      requireThat(signedIn(req), 401, "请重新登录");
      const revoked = new Map();
      const current = selected(card, revoked);
      requireThat([...active.keys()].every(id => current.has(id)), 403, "已取消关联");
      const choices = [...folders.values()];
      const fnos = req.cueskyHost === "fnos" || req.cueskyHost === "fnos-port";
      json(200, {owner:true, folders:includePaths ? choices : choices.map(({ path, ...item }) => item),
        [photo ? type : "songs"]:[...rows.values()],
        ...(revoked.size && { revokedLinks:Array.from(revoked.keys(), id => ({id, name:"未授权"})) }),
        ...(wizard[type + "Pending"] && { pendingGrant: true }),
        ...(photo && onlyFolders && wizard.photos && choices.length === 1 &&
          !choices[0].error && { presetId: choices[0].id }),
        host:req.cueskyHost, fnos, runtime:fnos ? "fnos" : req.cueskyHost === "site" ? "owner" : runtime});
    } catch(e) {
      if (res.headersSent || res.destroyed) return res.destroy();
      req.resume();
      if (e instanceof RequestError) return json(e.status,{error:e.message});
      if (["ENOENT", "ENOTDIR"].includes(e.code)) return json(404,{error:"找不到文件，请重新扫描"});
      if (["EACCES", "EPERM", "ELOOP"].includes(e.code)) return json(403,{error:"没有文件读取权限"});
      json(503,{error:"媒体库暂不可用，请检查目录授权并重新扫描"});
    }
  }
  return { handle, validateAlbums };
}
