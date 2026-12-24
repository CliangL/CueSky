// SPDX-License-Identifier: MPL-2.0
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, opendir, realpath } from "node:fs/promises";
import { basename, extname, isAbsolute, join, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { jsonBody, requireThat, sameOrigin, RequestError } from "./accounts.mjs";

const formats = new Map(Object.entries({
  ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".flac": "audio/flac",
  ".ogg": "audio/ogg", ".opus": "audio/ogg", ".wav": "audio/wav", ".aac": "audio/aac",
}));
const key = value => createHash("sha256").update(value).digest("hex");
const cap = 10000;

// Only the host chooses the scan roots. No client-supplied paths or URLs.
async function scan(root, id) {
  requireThat(await realpath(root) === root, 403, "请授权真实目录，不能使用符号链接");
  const files = new Map();
  let visited = 0;
  async function visit(dir, depth) {
    if (depth > 20 || await realpath(dir) !== dir) return;
    for await (const entry of await opendir(dir)) {
      if (++visited > 100000 || files.size >= cap) return;
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await visit(path, depth + 1);
      const ext = extname(entry.name);
      const type = formats.get(ext.toLowerCase());
      if (!type || !entry.isFile()) continue;
      const uid = key(path);
      const parts = basename(entry.name, ext).split(" - ");
      const artist = parts.length > 1 ? parts.shift() : "";
      files.set(uid, { path, type, track: { id: "nas-" + uid, title: parts.join(" - "), artist,
        source: basename(root), nas: true, stream: "/api/music/file/" + id + "/" + uid } });
    }
  }
  await visit(root, 0);
  return { files, truncated: visited > 100000 || files.size >= cap };
}

async function stream(req, res, file, authorized) {
  const handle = await open(file.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const actual = await realpath(process.platform === "linux" ? "/proc/self/fd/" + handle.fd : file.path);
    const stat = await handle.stat();
    requireThat(actual === file.path && stat.isFile() && stat.nlink === 1 && authorized(), 403, "曲目不可用");
    const size = stat.size;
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
      "Content-Length": end - start + 1, "Cross-Origin-Resource-Policy": "same-origin" });
    if (req.method === "HEAD" || !size) return res.end();
    await pipeline(handle.createReadStream({ start, end, autoClose: false }), res);
  } finally { await handle.close(); }
}

export function musicLibrary({ db, members, paths }) {
  const roots = new Map(paths.filter(p=>isAbsolute(p) && resolve(p) !== sep)
    .map(p=>[key(resolve(p)), resolve(p)]));
  const cache = new Map();
  const principal = req => members.owner(req) ? "owner" : members.current(req)?.id;
  const linked = (who,id) => !!who && roots.has(id) &&
    !!db.prepare("SELECT 1 FROM music_links WHERE principal=? AND folder=?").get(who,id);
  function tracks(id, refresh = false) {
    const cached = cache.get(id);
    if (cached && (cached.busy || (!refresh && Date.now() < cached.expires))) return cached.result;
    const entry = { busy:true, expires:Date.now()+300000 };
    entry.result = scan(roots.get(id), id).catch(e=>{ cache.delete(id); throw e; })
      .finally(()=>{ entry.busy=false; });
    cache.set(id,entry);
    return entry.result;
  }
  return async function handle(req,res,raw) {
    res.setHeader("Cache-Control","private, no-store");
    const json = (code,value) => res.writeHead(code,{"Content-Type":"application/json; charset=utf-8"}).end(JSON.stringify(value));
    try {
      const who = principal(req);
      requireThat(who,401,"请先登录主管理员或子账号");
      const file = /^\/api\/music\/file\/([a-f0-9]{64})\/([a-f0-9]{64})$/.exec(raw);
      if (file && ["GET","HEAD"].includes(req.method)) {
        const allowed = () => principal(req) === who && linked(who,file[1]);
        requireThat(allowed(),403,"未关联此目录");
        const audio = (await tracks(file[1])).files.get(file[2]);
        requireThat(audio,404,"找不到曲目，请重新扫描");
        return await stream(req,res,audio,allowed);
      }
      if (raw === "/api/music/link" && req.method === "POST") {
        requireThat(sameOrigin(req, !!req.socket.encrypted || !!req.cueskySecure) &&
          req.headers["x-cuesky-action"] === "music",403,"请从当前站点操作");
        const {id, target, enabled} = await jsonBody(req);
        requireThat(members.owner(req) && who === "owner",403,"仅主管理员可以分配曲库");
        requireThat(roots.has(id) && typeof enabled === "boolean" && typeof target === "string" &&
          (target === "owner" || db.prepare("SELECT id FROM members WHERE id=? AND hash<>''").get(target)),400,"请选择已授权目录和有效账号");
        if (enabled) {
          await tracks(id,true);
          requireThat(members.owner(req) && (target === "owner" || db.prepare("SELECT id FROM members WHERE id=? AND hash<>''").get(target)),403,"请重新登录并检查账号状态");
          db.prepare("INSERT OR IGNORE INTO music_links VALUES (?,?)").run(target,id);
        } else db.prepare("DELETE FROM music_links WHERE principal=? AND folder=?").run(target,id);
        return json(200,{ok:true});
      }
      requireThat(raw === "/api/music" && req.method === "GET",404,"找不到曲库");
      const params = new URL(req.url,"http://localhost").searchParams;
      const folders = [], songs = [];
      const owner = who === "owner";
      for (const [id,path] of roots) {
        const active = linked(who,id);
        if (!owner && !active) continue;
        const item = {id,name:basename(path),active};
        if (owner) {
          item.path = path;
          item.assigned = db.prepare("SELECT principal FROM music_links WHERE folder=?").all(id).map(r=>r.principal);
        }
        if (active && params.get("folders") !== "1") {
          try {
            const list = await tracks(id,params.get("refresh") === "1");
            requireThat(linked(who,id),403,"已取消关联");
            item.truncated = list.truncated;
            for (const {track} of list.files.values()) songs.push(track);
          } catch { item.failed=true; }
        }
        folders.push(item);
      }
      requireThat(principal(req)===who,401,"请重新登录");
      const users = owner ? db.prepare("SELECT id,name FROM members WHERE hash<>'' ORDER BY name").all() : [];
      json(200,{owner, folders, users, songs, fnos:!!req.cueskyGateway});
    } catch(e) {
      if (res.headersSent || res.destroyed) return res.destroy();
      req.resume();
      if (e instanceof RequestError) return json(e.status,{error:e.message});
      json(503,{error:"曲库暂不可用，请检查目录授权并重新扫描"});
    }
  };
}
