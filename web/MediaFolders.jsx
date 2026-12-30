import React, { useCallback, useEffect, useRef, useState } from "react";
import { musicRequest, photoRequest, mediaFolder } from "./musicLibrary.js";

import { useConfirmation } from "./DesktopControls.jsx";
import { ChevronRight, Folder, FolderOpen, Plus, X } from "lucide-react";
import { defaultSize } from "./layout.js";
import { uid } from "./lib";

const interval = 5 * 60 * 1000;

// Only a complete scan can confirm deletion. Explicit revocation always wins.
function reconcile(old, next, field) {
  const incomplete = new Set(next.folders.filter(f =>
    f.active && !f.revoked && !f.skipped && (f.failed || f.truncated)).map(f => f.id));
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
      const field = kind === "music" ? "songs" : "photos";
      if (!Array.isArray(next?.folders) || !Array.isArray(next[field]))
        throw Error("目录暂时不可用");
      last.current = Date.now();
      setData(old => reconcile(old, next, field));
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

  // An imported album may miss the owner's one-minute ACL check. Give the
  // music card one extra scan per blocked period, even with Settings closed.
  const incompleteMusic = kind === "music" && !!data?.fnos &&
    data.folders.some(f => f.active && !f.revoked && f.skipped > 0);
  useEffect(() => {
    if (!active || !incompleteMusic) return;
    const timer = setTimeout(() => {
      if (!document.hidden && !reading.current && !writing.current) refresh(true);
    }, 75000);
    return () => clearTimeout(timer);
  }, [active, incompleteMusic, refresh]);

  async function change(body, propagate = false) {
    if (writing.current) return false;
    writing.current = true;
    reading.current?.abort();
    reading.current = null;
    wait(true);
    try {
      await musicRequest("/link", body);
      if (!body.enabled) setData(old => old && ({
        ...old,
        revokedLinks: old.revokedLinks?.filter(f => f.id !== body.id),
        folders: old.folders.map(f => f.id === body.id ? { ...f, active: false } : f),
        songs: old.songs.filter(s => s.folderId !== body.id),
      }));
    } catch (e) {
      if (e.status === 401) setData(null);
      wait(false);
      if (propagate) throw e;
      report(e.message);
      return false;
    } finally { writing.current = false; }
    await refresh(true);
    return true;
  }
  return { data, error, pending, refresh, change };
}

function Children({ kind, id, current, enter }) {
  const [listing, setListing] = useState(null);
  const [error, report] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const params = { folders: 1, browse: 1, root: id, subdir: current };
    const request = kind === "photos" ? photoRequest(params, signal)
      : musicRequest("?" + new URLSearchParams(params), null, signal);
    request.then(data => {
      if (!Array.isArray(data.directories)) throw Error("请升级服务端，或手动输入完整路径");
      if (!signal.aborted) setListing(data);
    }).catch(e => { if (!signal.aborted) report(e.message); });
    return () => controller.abort();
  }, [id, kind, current]);
  return <div className="folderTree">
    <div className="row">
      {current && <button type="button" className="pill" onClick={() =>
        enter(current.split("/").slice(0, -1).join("/"))}>上一级</button>}
      <span>{current || "授权目录"}</span>
    </div>
    {error ? <small role="alert">{error}</small> : !listing ? <small role="status">正在读取…</small>
      : !listing.directories.length ? <small>没有可浏览的子目录，可关联当前目录。</small>
      : listing.directories.map(name => <button className="row" type="button" key={name}
          onClick={() => enter(current ? current + "/" + name : name)}>
          <Folder size={16} /><span>{name}</span><ChevronRight size={14} />
        </button>)}
    {listing?.truncated && <small>仅列出前 500 个目录，也可直接输入完整路径。</small>}
  </div>;
}

function FolderPicker({ folders, disabled, onAdd, kind, close }) {
  const [chosen, select] = useState("");
  const [path, edit] = useState("");
  const [error, report] = useState("");
  const root = folders.find(f => f.id === chosen) || folders[0];
  function enter(subdir) { edit(subdir); report(""); }
  async function add() {
    try {
      if (await onAdd({ id: root.id, subdir: path })) close();
    } catch (err) { report(err.message); }
  }
  return <fieldset className="folderPicker" disabled={disabled}>
    <select aria-label="授权目录" value={root.id} onChange={e => { select(e.target.value); enter(""); }}>
      {folders.map(f => <option key={f.id} value={f.id}>{f.path || f.name}</option>)}
    </select>
    <Children key={root.id + "/" + path} kind={kind} id={root.id} current={path} enter={enter} />
    <button type="button" className="pill" onClick={add}>关联当前目录</button>
    {(error || root.error) && <small role="alert">{error || root.error}</small>}
  </fieldset>;
}

function permissionHint(runtime, kind) {
  const variable = kind === "music" ? "CUESKY_MUSIC_DIRS" : "CUESKY_PHOTO_DIRS";
  if (runtime === "fnos")
    return "请在飞牛给 CueSky 授予该目录的只读权限。如需跨多个授权目录，请在应用中心的 CueSky 设置中将音乐和照片路径同时留空。重启应用后重新检查。";
  if (runtime === "docker")
    return "请把该文件夹只读挂载到容器，并将容器路径加入 " + variable + "。重建容器后填写容器内路径。如需直接填写原始路径，请将两端挂载路径设为相同。";
  return "请给 CueSky 服务账号授予该目录的只读权限，并将路径加入 " + variable + "。多个目录用英文冒号分隔，重启服务后重新检查。";
}

function PathRows({ kind, data, disabled, limit = Infinity, onAdd, onRefresh, action = "保存" }) {
  const [rows, setRows] = useState(() => [{ key: uid(), path: "" }]);
  const [saving, setSaving] = useState(false);
  const [browsing, browse] = useState(false);
  const [ask, confirmation] = useConfirmation();
  const list = React.useId();
  const roots = data.folders.filter(f => !f.subdir);
  const title = kind === "music" ? "音乐" : "照片";
  const locked = disabled || saving;
  const update = (key, fields) => setRows(old => old.map(r => r.key === key ? { ...r, ...fields } : r));
  function remove(key) {
    setRows(old => old.length === 1 ? [{ key: uid(), path: "" }] : old.filter(r => r.key !== key));
  }
  async function save(row, recheck = false) {
    if (locked || !row.path.trim()) return;
    setSaving(true);
    update(row.key, { error: "" });
    try {
      const fresh = !recheck ? data : kind === "music"
        ? await musicRequest("?folders=1") : await photoRequest({ folders: 1 });
      if (recheck) onRefresh?.(fresh);
      const link = await mediaFolder(row.path, fresh.folders);
      if (!link) {
        ask("需要" + title + "目录只读权限", () => save(row, true), "重新检查",
          permissionHint(fresh.runtime, kind), false);
      } else if (await onAdd(link)) remove(row.key);
    } catch (err) {
      if (err.status === 403 && err.message.includes("读取权限"))
        ask("需要" + title + "目录只读权限", () => save(row, true), "重新检查",
          permissionHint(data.runtime, kind), false);
      else update(row.key, { error: err.message });
    } finally { setSaving(false); }
  }
  return <>
    <datalist id={list}>
      {roots.filter(f => f.path).map(f => <option key={f.id} value={f.path} />)}
    </datalist>
    {rows.map((row, i) => <div key={row.key}>
      <div className="mediaPath">
        <label htmlFor={list + i}>/{kind}</label>
        <input id={list + i} aria-label={title + "目录 " + (i+1)} list={list} autoComplete="off"
          spellCheck={false} disabled={locked} value={row.path}
          placeholder={data.runtime === "docker" ? "容器内路径" : "安装设备上的文件夹路径"}
          onChange={e => update(row.key, { path: e.target.value, error: "" })}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault(); e.stopPropagation(); save(row);
            }
          }} />
        <button type="button" className="pill" disabled={locked || !row.path.trim()}
          onClick={() => save(row)}>{action}</button>
        {rows.length > 1 && <button type="button" aria-label={"移除第" + (i+1) + "行"}
          disabled={locked} onClick={() => remove(row.key)}><X size={16} /></button>}
      </div>
      {row.error && <small role="alert">{row.error}</small>}
    </div>)}
    <div className="row spread">
      <button type="button" className="pill" disabled={locked || rows.length >= limit}
        onClick={() => setRows(old => [...old, { key: uid(), path: "" }])}>
        <Plus size={15} />添加目录</button>
      {roots.length > 0 && <button type="button" className="pill" disabled={locked}
        aria-expanded={browsing}
        onClick={() => browse(!browsing)}>
        <FolderOpen size={15} />{browsing ? "收起" : "浏览已授权目录"}</button>}
    </div>
    {browsing && roots.length > 0 && <FolderPicker kind={kind} folders={roots} disabled={locked}
      onAdd={onAdd} close={() => browse(false)} />}
    {confirmation}
  </>;
}

export function PhotoFolders({ value, change, notify, job, busy = false, direct = false, children }) {
  const [roots, setRoots] = useState(null);
  const [message, report] = useState("");
  const selected = value.photoFolders || [];
  const target = direct ? null : value.id;
  useEffect(() => {
    const controller = new AbortController();
    photoRequest({ folders: 1 }, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setRoots(data);
      if (!direct && data.presetId && !value.id && !selected.length && !value.photos?.length)
        change({ photoFolders: [{ id: data.presetId, subdir: "" }] });
    }).catch(e => {
      if (!controller.signal.aborted) report(e.message);
    });
    return () => controller.abort();
  }, [target]);

  function remove(index) {
    const next = selected.filter((_, n) => n !== index);
    return job(() => change({ photoFolders: next.length ? next : undefined }));
  }
  async function add({ id, subdir }) {
    if (selected.some(f => f.id === id && (f.subdir || "") === subdir))
      throw Error("已选择此文件夹");
    let ok = false, failure;
    await job(async () => {
      try {
        await photoRequest({ folders: 1, root: id, subdir });
        const saved = await change({ photoFolders: [...selected, { id, subdir }] });
        ok = !direct || saved;
      } catch (err) { failure = err; }
    });
    if (failure) throw failure;
    return ok;
  }
  return <section className="musicSources photoFolders">
    <div className="row spread">
      <strong>照片文件夹{selected.length ? " · " + selected.length + " 个" : ""}</strong>
      {value.id && selected.length > 0 && <button type="button" className="pill" disabled={busy}
        onClick={() => {
          window.dispatchEvent(new CustomEvent("cuesky-rescan", { detail: value.id }));
          notify("已请求重新扫描，结果将在照片组件中更新");
        }}>重新扫描</button>}
    </div>
    {children}
    {!roots && !message && <small role="status">正在读取授权目录…</small>}
    {message && <small role="alert">{message}</small>}
    {selected.map(({ id, subdir }, i) => {
      const root = roots?.folders.find(f => f.id === id);
      return <div className="row spread" key={id + "/" + subdir}>
        <span>{[root?.path || root?.name || (roots ? "未授权" : "目录"), subdir].filter(Boolean).join("/")}{root?.error && <small role="alert">{root.error}</small>}</span>
        <button type="button" className="pill" disabled={busy}
          onClick={() => remove(i)}>取消关联</button>
      </div>;
    })}
    {roots && (selected.length >= 16 ? <small>每个照片组件最多关联 16 个目录</small> :
      <PathRows kind="photos" data={roots} onRefresh={setRoots} disabled={busy} limit={16-selected.length}
        action={direct ? "保存" : "添加"} onAdd={add} />)}
  </section>;
}

function AlbumSettings({ widgets, patch, notify, job, busy }) {
  const cards = widgets.filter(w => w.kind === "照片");
  const [chosen, select] = useState(cards[0]?.id || "");
  const saved = cards.find(w => w.id === chosen);
  const album = saved || { kind: "照片", size: defaultSize("照片") };
  async function save(fields) {
    if (busy || (chosen && !saved)) return false;
    const id = saved?.id || uid();
    const value = { ...album, ...fields, id };
    const next = saved ? widgets.map(w => w.id === id ? value : w) : [...widgets, value];
    if (!await patch({ widgets: next }, false)) return false;
    select(id);
    notify(saved ? "已保存照片关联" : "照片组件已添加到桌面");
    return true;
  }
  return <PhotoFolders value={album} change={save} {...{ notify, job, busy }} direct>
    {cards.length > 0 ? <label className="albumTarget">照片组件
      <select aria-label="照片组件" disabled={busy} value={chosen} onChange={e => select(e.target.value)}>
        {cards.map((w, n) => <option key={w.id} value={w.id}>{n + 1} · {w.title || "照片"}</option>)}
        <option value="">新建照片组件</option>
      </select>
    </label> : <small>保存后自动创建桌面轮播组件</small>}
  </PhotoFolders>;
}

function RevokedMusic({ library }) {
  return library.data?.revokedLinks?.map(({ id }) =>
    <div className="row spread" key={id}>
      <span>未授权的音乐目录<small>{library.data.fnos
        ? "请检查飞牛的可访问文件和音乐路径设置。更改授权后重启 CueSky，再重新扫描。"
        : "恢复授权后将自动恢复，取消关联可停止自动恢复。"}</small></span>
      <button type="button" className="pill" disabled={library.pending}
        onClick={() => library.change({ id, enabled: false })}>取消关联</button>
    </div>);
}

export function MediaSettings({ m, children, ...props }) {
  if (!m.canLink) return children;
  return <div className="mediaSettings">
    <small>每行填一个根目录，保存后只读扫描其下的文件夹和媒体。无需逐个关联子目录。取消关联会保留原文件。</small>
    <section className="musicSources"><MusicFolders m={m} /></section>
    <AlbumSettings {...props} />
  </div>;
}

// The library lists playable tracks. Folder grants, scans and edits live in MediaSettings.
export function FolderMusic({ m, onManage, children }) {
  return <section className="musicSources">
    <div className="row spread">
      <strong>文件夹曲库 · {m.nas.length} 首</strong>
      <button type="button" className="pill" onClick={onManage}>管理文件夹</button>
    </div>
    {m.library.error && <small role="status">{m.library.error}</small>}
    {children}
  </section>;
}

function MusicCoverage({ folder, fnos }) {
  const { coverage, skipped, revoked, failed, truncated, error, count } = folder;
  if (failed || revoked) return <small role="alert">{error || "目录暂时不可读"}</small>;
  if (!coverage) return <small>{count ?? 0} 首{truncated && " · 扫描不完整"}{skipped > 0 && " · " + error}</small>;
  const issues = [
    [coverage.deniedDirectories, "个子目录"],
    [coverage.deniedTracks, "首音乐"],
    [coverage.deniedLyrics, "个歌词文件"],
  ].filter(([n]) => n).map(([n, label]) => n + " " + label).join("、");
  return <>
    <small role="status">
      {coverage.complete ? "已验证" : "已读取"} {coverage.directories} 个目录 · {count} 首音乐 · {coverage.lyrics} 个歌词文件
      {truncated && " · 已达扫描上限，未能验证整个目录"}
    </small>
    {issues && <small role="alert">
      权限未覆盖全部内容，{issues}不可读。
      {coverage.deniedDirectories > 0 && "受限目录内的文件尚未计数。"}
      {!!coverage.parents?.length && "请检查上级目录 " + coverage.parents.map(p => p ? "./" + p : "根目录").join("、") + "。"}
      {!fnos && "请给服务账号授予遍历子目录和读取文件的权限。"}
    </small>}
  </>;
}

function MusicFolders({ m }) {
  const { data, pending, error, refresh, change } = m.library;
  const recheck = data?.fnos && data.folders.some(f => f.active && (f.skipped || f.revoked));
  const attempts = useRef(0);
  useEffect(() => {
    // fnOS may finish propagating a grant after the first successful root
    // listing. Retry only while this settings pane is open, then on return.
    if (!recheck) { attempts.current = 0; return; }
    if (pending || error) return;
    const verify = () => { if (!document.hidden) refresh(true); };
    const delay = [3000, 12000, 45000][attempts.current];
    const timer = delay && setTimeout(() => { attempts.current++; verify(); }, delay);
    window.addEventListener("focus", verify);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", verify);
    };
  }, [recheck, pending, error, refresh]);
  return <>
    <div className="row spread">
      <strong>音乐文件夹 · {m.nas.length} 首</strong>
      <button type="button" className="pill" disabled={pending} onClick={() => refresh(true)}>
        {pending ? "扫描中…" : recheck ? "复核整个目录" : "重新扫描"}
      </button>
    </div>
    {error && <small role="status">{error}</small>}
    {data?.pendingGrant && <small role="alert">飞牛中填写的音乐目录尚不可用。请核对路径与授权范围，重启 CueSky 后重新扫描。</small>}
    <RevokedMusic library={m.library} />
    {data?.folders.filter(f => f.active || f.revoked).map(f =>
      <div className="row spread" key={f.id}>
        <span>{f.path || f.subdir || f.name}
          <MusicCoverage folder={f} fnos={data.fnos} />
        </span>
        {f.active && <button type="button" className="pill" disabled={pending}
          onClick={() => change({id:f.id,enabled:false})}>取消关联</button>}
      </div>)}
    {recheck && <div>
      <small>在飞牛「文件管理」右键音乐根目录，进入「详细信息 → 权限」。为应用 CueSky 允许读取和遍历，应用范围选当前文件夹、子文件夹和文件。返回后自动复核。</small>
      <details>
        <summary>已有授权，仍有子目录或文件不可读？</summary>
        <small>新专辑可能关闭了权限继承。CueSky 会自动复查。请保留其他应用的权限和单独的拒绝规则。</small>
        <small>经常导入这类专辑时，目录所有者可按飞牛版说明启用 music_acl.py，自动给 CueSky 补充只读权限。</small>
        <small>部分 Docker 目录使用 POSIX 权限，需由管理员或文件产生方统一允许应用账号遍历目录、读取媒体。请同时检查新文件的默认权限。</small>
        <small>可在飞牛帮助中心查阅《文件权限如何设置和生效？》。</small>
      </details>
    </div>}
    {data && <PathRows kind="music" data={data} disabled={pending} onAdd={({ id, subdir }) => {
      if (data.folders.some(f => f.active && (f.rootId || f.id) === id && (f.subdir || "") === subdir))
        throw Error("已关联此文件夹");
      return change({ id, subdir, enabled: true }, true);
    }} />}
  </>;
}
