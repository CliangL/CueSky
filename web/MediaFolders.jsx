import React, { useCallback, useEffect, useRef, useState } from "react";
import { appPath } from "./appPath.js";
import { musicRequest } from "./musicLibrary.js";

const interval = 5 * 60 * 1000;

async function photoRequest(params, signal) {
  const res = await fetch(appPath("/api/photos?" + new URLSearchParams(params)), {
    cache: "no-store", redirect: "error", signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data)
    throw Object.assign(Error(data?.error || "暂时无法连接相册"), { status: res.status });
  return data;
}

// Only a complete scan can confirm deletion. Explicit revocation always wins.
function reconcile(old, next, field) {
  const incomplete = new Set(next.folders.filter(f =>
    f.active && !f.revoked && (f.failed || f.truncated)).map(f => f.id));
  if (!old || !incomplete.size) return next;
  const files = new Map(next[field].map(row => [row.id, row]));
  for (const row of old[field])
    if (incomplete.has(row.folderId) && !files.has(row.id)) files.set(row.id, row);
  return { ...next, [field]: [...files.values()] };
}

export function useMediaLibrary(kind, active, card = "") {
  const [data, setData] = useState(null);
  const [error, report] = useState("");
  const [pending, wait] = useState(false);
  const reading = useRef(null), writing = useRef(false), last = useRef(0);
  const refresh = useCallback(async (force = false) => {
    if (writing.current || (!force && (reading.current || Date.now() - last.current < interval))) return;
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    const { signal } = controller;
    wait(true);
    try {
      // The browser owns the cadence. Do not wait through a second server TTL.
      const next = kind === "music"
        ? await musicRequest("?refresh=1", null, signal)
        : await photoRequest({ card, refresh: 1 }, signal);
      if (signal.aborted) return;
      last.current = Date.now();
      setData(old => reconcile(old, next, kind === "music" ? "songs" : "photos"));
      report("");
    } catch (e) {
      if (signal.aborted) return;
      if (e.status === 401 || e.status === 403) setData(null);
      report(e.message);
    } finally {
      if (!signal.aborted) {
        reading.current = null;
        wait(false);
      }
    }
  }, [kind, card]);

  useEffect(() => {
    if (!active) return;
    let timer;
    const wake = () => {
      clearInterval(timer);
      if (document.hidden) return;
      refresh(true);
      timer = setInterval(() => refresh(true), interval);
    };
    const rescan = e => { if (card && e.detail === card) refresh(true); };
    wake();
    window.addEventListener("cuesky-rescan", rescan);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      clearInterval(timer);
      reading.current?.abort();
      reading.current = null;
      window.removeEventListener("online", wake);
      window.removeEventListener("cuesky-rescan", rescan);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [active, refresh]);

  async function change(body) {
    if (writing.current) return false;
    writing.current = true;
    reading.current?.abort();
    reading.current = null;
    wait(true);
    try {
      await musicRequest("/link", body);
      if (!body.enabled) setData(old => old && ({
        ...old,
        folders: old.folders.map(f => f.id === body.id ? { ...f, active: false } : f),
        songs: old.songs.filter(s => s.folderId !== body.id),
      }));
    } catch (e) {
      if (e.status === 401) setData(null);
      report(e.message);
      wait(false);
      return false;
    } finally { writing.current = false; }
    await refresh(true);
    return true;
  }
  return { data, error, pending, refresh, change };
}

export function FolderPicker({ folders, disabled, onAdd }) {
  const [chosen, select] = useState("");
  const [path, edit] = useState("");
  const [error, report] = useState("");
  const roots = folders.filter(f => !f.subdir);
  const root = roots.find(f => f.id === chosen) || roots[0];
  if (!root) return null;
  async function add() {
    const entered = path.trim().replace(/\/+$/, "");
    const subdir = entered === root.path ? "" : entered.startsWith(root.path + "/")
      ? entered.slice(root.path.length + 1) : entered;
    if ((!entered && path.trim()) || /[\\\x00-\x1f]/.test(subdir) || subdir.length > 1024 ||
        (subdir && subdir.split("/").some(part => !part || part.startsWith("."))))
      return report("请选择授权目录内的文件夹");
    if (subdir && !root.rootId) return report("当前服务端不支持子目录");
    report("");
    if (await onAdd({ id: root.id, subdir })) edit("");
  }
  return <div className="folderPicker">
    <select aria-label="授权目录" value={root.id} disabled={disabled}
      onChange={e => { select(e.target.value); edit(""); report(""); }}>
      {roots.map(f => <option key={f.id} value={f.id}>{f.path || f.name}</option>)}
    </select>
    <div className="row">
      <input aria-label="子目录" value={path} placeholder="子目录，留空使用整个目录"
        disabled={disabled} onChange={e => { edit(e.target.value); report(""); }} />
      <button type="button" className="pill" disabled={disabled} onClick={add}>关联文件夹</button>
    </div>
    {(error || root.error) && <small role="alert">{error || root.error}</small>}
  </div>;
}

export function PhotoFolders({ value, change, notify, job }) {
  const [roots, setRoots] = useState(null);
  const [message, report] = useState("");
  const [shown, show] = useState(!!value.photoFolders?.length);
  const selected = value.photoFolders || [];
  useEffect(() => {
    if (!shown) return;
    report("");
    const controller = new AbortController();
    photoRequest({ folders: 1 }, controller.signal).then(setRoots).catch(e => {
      if (!controller.signal.aborted) report(e.message);
    });
    return () => controller.abort();
  }, [shown]);

  async function add({ id, subdir }) {
    if (selected.some(f => f.id === id && (f.subdir || "") === subdir))
      return notify("已选择此文件夹");
    let ok = false;
    await job(async () => {
      await photoRequest({ folders: 1, root: id, subdir });
      change({ photoFolders: [...selected, { id, subdir }] });
      ok = true;
    });
    return ok;
  }
  return <details className="musicSources photoFolders" open={shown} onToggle={e => show(e.currentTarget.open)}>
    <summary>服务器文件夹{selected.length ? " · " + selected.length : ""}</summary>
    {message && <small role="alert">{message}</small>}
    {roots && !roots.folders.length && <small>{roots.fnos
      ? "请在飞牛中授权相册目录并重启应用"
      : "未配置相册目录，请检查 CUESKY_PHOTO_DIRS 和只读挂载"}</small>}
    {roots && <FolderPicker folders={roots.folders} disabled={selected.length >= 16} onAdd={add} />}
    {selected.map(({ id, subdir }, i) => {
      const root = roots?.folders.find(f => f.id === id);
      return <div className="row spread" key={id + "/" + subdir}>
        <span>{[root?.path || (roots ? "未授权" : "目录"), subdir].filter(Boolean).join("/")}</span>
        <button type="button" className="pill" onClick={() => {
          const next = selected.filter((_, n) => n !== i);
          change({ photoFolders: next.length ? next : undefined });
        }}>取消关联</button>
      </div>;
    })}
    {value.id && selected.length > 0 && <button type="button" className="pill"
      onClick={() => window.dispatchEvent(new CustomEvent("cuesky-rescan", { detail: value.id }))}>重新扫描</button>}
  </details>;
}
