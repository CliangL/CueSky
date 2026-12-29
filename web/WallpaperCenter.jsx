import React, { useEffect, useRef, useState } from "react";
import {
  FolderOpen,
  ImagePlus,
  LoaderCircle,
  RefreshCw,
  Undo2,
  LockKeyhole,
} from "lucide-react";
import { catalogMarker, previewOnly } from "../preview/full/runtime.js";
import { catalogRefresh } from "./catalogRefresh.js";
import { UpdateContext } from "./SettingsWindow";
import WallpaperGallery from "./WallpaperGallery";
import { readAccount } from "./lib";
import { postApi, appPath } from "./appPath.js";
import "./wallpaperCenter.css";

function bytes(size) {
  if (size < 1024) return size + " B";
  const unit = size < 1024 ** 2 ? 1 : size < 1024 ** 3 ? 2 : 3;
  return (size / 1024 ** unit).toFixed(1) + ["", " KiB", " MiB", " GiB"][unit];
}

function entry(data) {
  return (
    typeof data?.id === "string" &&
    typeof data.title === "string" &&
    Number.isSafeInteger(data.revision) &&
    Number.isSafeInteger(data.bytes)
  );
}

function status(data) {
  return (
    ["local", "token", "readonly", "mounted"].includes(data?.mode) &&
    Array.isArray(data.installed) &&
    data.installed.every(entry)
  );
}

function canAuthenticate() {
  return (
    location.protocol === "https:" ||
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
  );
}

async function request(action, payload, token, signal) {
  const response = await postApi("/api/gallery/" + action, payload, { token, signal });
  if (action === "cover" && response.ok) return response.blob();
  if (!token && [401, 403].includes(response.status)) {
    const account = await readAccount(signal);
    if (account && !account.admin)
      throw new DOMException("管理员登录已失效", "NotAllowedError");
  }
  const result = await response.json().catch(() => null);
  if (response.status === 409 && result?.operation)
    throw Object.assign(Error(result.error), { operation: result.operation });
  if (!response.ok)
    throw Error(
      typeof result?.error === "string"
        ? result.error
        : "这次操作未完成，请检查服务后重试。",
    );
  if (
    action === "check"
      ? !Array.isArray(result?.files) ||
        !result.files.every(
          (item) => entry(item) && /^[a-f0-9]{64}$/.test(item.hash),
        )
      : !status(result)
  )
    throw Error("壁纸服务返回的清单不完整，请刷新后重试。");
  return result;
}

function Tool({ name, children, ...props }) {
  return (
    <button type="button" title={name} aria-label={name} {...props}>
      {children}
    </button>
  );
}

function Confirmation({ choice, close, confirm }) {
  const dialog = useRef(null);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  const { action, item, label } = choice;
  return (
    <dialog
      className="wcConfirm"
      ref={dialog}
      aria-labelledby="wc-question"
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <strong id="wc-question">
        {label}
        {item ? "「" + item.title + "」" : ""}？
      </strong>
      <p>
        {action === "remove"
          ? "将删除此服务上的该壁纸及其历史版本，所有使用者都会受影响。"
          : action === "rollback"
            ? "恢复上一次安装列表。"
            : bytes(item.bytes)}
      </p>
      <div>
        <button type="button" className="pill" onClick={close}>
          取消
        </button>
        <button
          type="button"
          className={action === "remove" ? "wcDanger" : "primary"}
          data-gallery-confirm={action}
          onClick={confirm}
        >
          {label}
        </button>
      </div>
    </dialog>
  );
}

const Activity = React.createContext(null);
const percent = task => task.total > 0 ? Math.min(100, Math.floor(task.done * 100 / task.total)) : null;
function TransferStatus({ task }) {
  const pct = percent(task);
  const label = task.offline ? "正在重连" : ({ prepare: "准备下载", download: "正在下载",
    verify: "正在校验", install: "正在安装" })[task.phase] || "正在处理";
  return <span className="wcTransfer" role="status">
    <span><b>{task.title || "壁纸"}</b><span>{label}{pct !== null && ` · ${pct}%`}</span></span>
    <progress aria-label="壁纸下载进度" max={task.total || 1} value={pct === null ? undefined : task.done} />
    {pct !== null && <small>{bytes(task.done)} / {bytes(task.total)}</small>}
  </span>;
}

// The desktop, not the settings page, owns the observer. A new browser can
// attach to the same NAS job without issuing a second check or installation.
export function GalleryActivity({ children, modal, open, changed, notify, enabled, fingerprint, checked }) {
  const [task, set] = useState(null);
  const [revision, reload] = React.useReducer(n => n + 1, 0);
  const current = useRef(null), actions = useRef({}), sequence = useRef(0);
  const scope = useRef(0);
  React.useLayoutEffect(() => {
    if (!enabled) { current.current = null; set(null); }
    return () => { scope.current++; };
  }, [enabled]);
  actions.current = { changed, notify };
  // A server-side install can finish while this tab is inactive, without
  // a progress event. Reconcile the catalog, never replace the desktop.
  const [checkCatalog] = useState(() => catalogRefresh(catalogMarker, async () => {
    await actions.current.changed();
    return catalogMarker;
  }));
  const warned = useRef(null);
  useEffect(() => {
    if (!enabled || !fingerprint || current.current || document.hidden) return;
    const generation = scope.current;
    checkCatalog(fingerprint).then(changed => {
      if (generation === scope.current && changed) {
        warned.current = null;
        reload();
      }
    }).catch(() => {
      if (generation === scope.current && warned.current !== fingerprint) {
        warned.current = fingerprint;
        actions.current.notify("壁纸列表更新失败，将自动重试");
      }
    });
  }, [enabled, fingerprint, checked, !!task, checkCatalog]);
  const observe = React.useCallback(job => {
    if (job && (!enabled || !job.key)) return;
    // While the NAS resolves its signed entry, keep the selected card visible.
    const prior = current.current;
    if (job?.action === "install" && prior?.action === "install" &&
        (prior.local || prior.key === job.key) && !job.id) {
      job = { ...job, title:prior.title, id:prior.id, total:job.total || prior.total };
    }
    current.current = job;
    set(job);
  }, [enabled]);
  const finish = React.useCallback(async (job, message) => {
    if (current.current?.key !== job.key) return;
    const generation = scope.current;
    observe(null);
    if (job.action === "install") {
      try { if (job.phase !== "failed") await checkCatalog(null, true); }
      catch { message = "请刷新页面以更新壁纸列表"; }
      if (generation !== scope.current || current.current) return;
      actions.current.notify(message || "壁纸已安装");
    }
    reload();
  }, [observe, checkCatalog]);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer, reading = false, misses = 0;
    async function read() {
      if (reading || signal.aborted) return;
      clearTimeout(timer);
      reading = true;
      const before = current.current;
      let retry = false;
      try {
        const res = await fetch(appPath("/api/gallery/progress"), { cache:"no-store", redirect:"error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
        if ([401,403,404].includes(res.status)) { if (!signal.aborted && current.current === before) observe(null); return; }
        if (!res.ok) throw Error();
        const { operation, latest } = await res.json();
        if (signal.aborted || current.current !== before) return;
        misses = 0;
        if (operation) {
          if (before?.local && operation.action !== "install") return;
          if (before && !before.local && before.key !== operation.key)
            await finish(before, latest?.key === before.key && latest.phase === "complete" ? "" : "壁纸任务已结束");
          if (!signal.aborted && (!current.current || current.current === before)) observe(operation);
        } else if (before && !before.local) {
          const result = latest?.key === before.key ? latest.phase : null;
          await finish({ ...before, phase: result }, result === "complete" ? "" : result === "failed" ? "壁纸下载或校验失败，请重试" : "壁纸任务已结束，请核对安装状态");
        }
      } catch {
        // An interrupted first read has no task yet. Retry briefly, then wait for connectivity.
        retry = !before && ++misses <= 3;
        if (before && current.current === before && !signal.aborted) observe({ ...before, offline:true });
      } finally {
        reading = false;
        if (!signal.aborted && (current.current || retry))
          timer = setTimeout(read, retry || current.current.offline ? 2000 : 700);
      }
    }
    read();
    window.addEventListener("online",read);
    document.addEventListener("visibilitychange",read);
    return () => { controller.abort(); clearTimeout(timer); window.removeEventListener("online",read); document.removeEventListener("visibilitychange",read); };
  }, [enabled, !!task, observe, finish]);
  async function install(item, token) {
    if (!enabled || current.current) return;
    const job = { key: "starting-" + ++sequence.current, local:true, action:"install", id:item.id, title:item.title,
      phase:"prepare", done:0, total:item.bytes };
    observe(job);
    try {
      await request("install", { hash:item.hash }, token);
      if (current.current?.key === job.key) await finish(job);
      // Once attached to a server job, only its matching terminal status wins.
    } catch (e) {
      if (current.current?.key !== job.key) return;
      if (e.operation) return observe(e.operation);
      if (e instanceof TypeError) return observe({ ...job, local:false, offline:true });
      await finish({ ...job, phase:"failed" }, e.message);
    }
  }
  return <Activity.Provider value={{ task, observe, revision, install }}>
    {children}
    {enabled && task?.action === "install" && (modal?.type || modal) !== "look" &&
      <button type="button" className="wcFloating" disabled={!!modal} onClick={() => open("look")}>
        <TransferStatus task={task}/>
      </button>}
  </Activity.Provider>;
}

export default function WallpaperCenter({
  manage,
  options,
  value,
  disabled,
  change,
  picker,
  upload,
  onChanged,
}) {
  const { wallpapers, refresh } = React.useContext(UpdateContext);
  const [library, setLibrary] = useState(null);
  const [offers, setOffers] = useState([]);
  const [token, setToken] = useState("");
  const [authenticated, unlock] = useState(false);
  const { task, observe, revision, install } = React.useContext(Activity);
  const [localPending, setPending] = useState(null);
  const pending = task || localPending;
  const [error, setError] = useState("");
  const [expired, setExpired] = useState(false);
  const [choice, ask] = useState(null);
  const [stale, markStale] = useState(false);
  const input = useRef(null);
  const { mode, installed = [], configured, rollback } = library || {};
  const protectedMode = mode === "token";
  const writable = mode === "local" || (protectedMode && authenticated);
  const busy = disabled || !!pending;
  useEffect(() => {
    if (mode !== "local") return;
    const restore = (event) => {
      if (event.persisted) location.reload();
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, [mode]);
  useEffect(() => {
    if (previewOnly) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function open() {
      const res = await fetch(appPath("/api/gallery"), {
        signal,
        cache: "no-store",
        redirect: "error",
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!status(data) || signal.aborted) return;
      setLibrary(data);
      if (data.operation && !task) observe(data.operation);
      // Browsing is explicit. Never fetch wallpaper bytes when opening Settings.
      if (data.mode === "local" && data.configured) {
        const n = data.notices;
        if (n?.checkedAt && !n.failed && (data.operation || Date.now() - n.checkedAt < 300000))
          setOffers([...n.additions, ...n.updates]);
        else if (!data.operation && !pending) await run("check", null, signal);
      }
    }
    open().catch(() => {}); // Static exports have no package service.
    return () => controller.abort();
  }, [revision]);
  // The server's next verified catalogue can arrive while Settings is open.
  // Only administrators may read the offers. Other viewers get counts only.
  useEffect(() => {
    if (mode !== "local" || !wallpapers?.marker || pending) return;
    const controller = new AbortController();
    const { signal } = controller;
    fetch(appPath("/api/gallery"), { signal, cache: "no-store", redirect: "error" })
      .then(res => res.ok && res.json())
      .then(data => {
        if (signal.aborted || data?.mode !== "local") return;
        const n = data.notices;
        if (!n?.checkedAt || n.failed) return;
        setLibrary(data);
        setOffers([...n.additions, ...n.updates]);
      }).catch(() => {});
    return () => controller.abort();
  }, [mode, wallpapers?.marker, pending]);
  async function run(action, item, signal) {
    setError("");
    if (pending) return;
    if (action === "install") return install(item, token.trim());
    setPending({ action, id: item?.id });
    const payload =
      action === "import" ? item : item ? { hash: item.hash } : {};
    try {
      const result = await request(action, payload, token.trim(), signal);
      if (signal?.aborted) return;
      if (action === "check") {
        setOffers(result.files);
        if (library?.official && !result.files.length)
          setError("目录中暂时没有可下载的壁纸");
        unlock(true);
      } else {
        setLibrary(result);
        try {
          await onChanged();
          markStale(false);
        } catch {
          markStale(true);
          return;
        }
        if (result.cleanupPending) setError("壁纸已移除，部分旧文件未能清理。");
      }
    } catch (e) {
      if (signal?.aborted) return;
      if (e.operation) { observe(e.operation); return; }
      if (e.name === "NotAllowedError") {
        setLibrary((current) => ({ ...current, mode: "readonly" }));
        setOffers([]);
        setExpired(true);
        return;
      }
      if (protectedMode && e.message.includes("管理码")) unlock(false);
      setError(
        action === "check" && !protectedMode
          ? (e instanceof TypeError ? "壁纸中心连接中断，请稍后重试" : e.message)
          : e instanceof TypeError
            ? "连接中断，请重试"
            : e.message,
      );
    } finally {
      if (!signal?.aborted) {
        setPending(null);
        refresh?.();
      }
    }
  }
  useEffect(() => { if (revision) refresh?.(); }, [revision]);
  const choices = new Map(options.map((item) => [item.id, { ...item }]));
  for (const item of installed) {
    const row = choices.get(item.id);
    if (row) row.installed = item;
  }
  if (writable)
    for (const offer of offers) {
      const row = choices.get(offer.id);
      if (row?.installed?.builtin || row?.installed?.revision >= offer.revision)
        continue;
      if (row?.installed) row.update = offer;
      else
        choices.set(offer.id, {
          ...offer,
          available: true,
          category: offer.id === "alpine" ? "山川湖泊" : undefined,
        });
    }
  if (task?.action === "install" && task.id && !choices.has(task.id))
    choices.set(task.id, { ...task, available:true });
  // The signed catalog is still required for all downloads. Its local cover
  // keeps the optional scene visible to guests and during network outages.
  const optionalId = "w-f67db774d480";
  if (library?.official && mode !== "mounted" && !choices.has(optionalId))
    choices.set(optionalId, {
      id: optionalId,
      title: "江南田园 · 徽村河湾",
      available: true,
      thumbnail: "/jiangnan.webp",
      discover: async () => {
        if (mode === "readonly") {
          const account = await readAccount();
          if (account?.initialized) setExpired(true);
          else setError("请在安装主机或已配对的管理设备上下载壁纸");
        } else if (writable) {
          if (!pending) run("check");
        } else setError("请先登录管理壁纸");
      },
    });
  if (library?.official && choices.get(optionalId)?.available)
    choices.get(optionalId).thumbnail = "/jiangnan.webp";
  const actions = (
    <>
      <Tool name="上传图片" disabled={busy} onClick={upload}>
        <ImagePlus size={17} />
      </Tool>
      {writable && (
        <>
          <input
            hidden
            type="file"
            accept=".cuesky"
            ref={input}
            aria-label="选择壁纸包"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) run("import", file);
            }}
          />
          <Tool
            name="导入 .cuesky"
            data-gallery="import"
            disabled={busy}
            onClick={() => input.current.click()}
          >
            <FolderOpen size={17} />
          </Tool>
          {configured && (
            <Tool
              name="检查更新"
              disabled={busy}
              data-gallery="check"
              onClick={() => run("check")}
            >
              {pending?.action === "check" ? (
                <LoaderCircle className="wcSpin" size={16} />
              ) : (
                <RefreshCw size={15} />
              )}
            </Tool>
          )}
          {rollback && (
            <Tool
              name="恢复上一版清单"
              data-gallery="rollback"
              disabled={busy}
              onClick={() =>
                ask({ action: "rollback", label: "恢复上一版清单" })
              }
            >
              <Undo2 size={17} />
            </Tool>
          )}
        </>
      )}
    </>
  );
  return (
    <section className="wcCenter" aria-label="壁纸中心">
      {writable && library?.automatic && (
        <small>已启用官方自动更新。检查时可能下载适用的壁纸，保留当前桌面。</small>
      )}
      {task?.action === "install" && <TransferStatus task={task} />}
      <WallpaperGallery
        options={[...choices.values()]}
        value={value}
        change={change}
        disabled={
          disabled || stale || (!!pending && pending.action !== "check")
        }
        writable={writable}
        ask={ask}
        pending={task ? {...task, percent:percent(task)} : pending}
        picker={picker}
        actions={actions}
        token={token.trim()}
        loadCover={request}
      />
      {protectedMode &&
        !authenticated &&
        (canAuthenticate() ? (
          <form
            className="wcAuth"
            onSubmit={(e) => {
              e.preventDefault();
              if (configured) run("check");
              else unlock(true);
            }}
          >
            <LockKeyhole size={15} />
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              aria-label="管理码"
              placeholder="管理码"
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
            />
            <button className="pill" disabled={busy || !token.trim()}>
              管理壁纸
            </button>
          </form>
        ) : (
          <small>请通过 HTTPS 管理壁纸</small>
        ))}
      {pending && !pending.id && !["check","install"].includes(pending.action) && (
        <small role="status">
          {pending.action === "import" ? "正在导入…" : "正在恢复…"}
        </small>
      )}
      {expired && (
        <small role="alert">
          下载或管理壁纸请先<button type="button" className="pill" onClick={manage}>登录管理后台</button>
        </small>
      )}
      {error && (
        <small role="alert" className="warn">
          {error}
        </small>
      )}
      {stale && (
        <button className="pill" onClick={() => location.reload()}>
          目录已变更，刷新页面
        </button>
      )}
      {choice && (
        <Confirmation
          choice={choice}
          close={() => ask(null)}
          confirm={() => {
            ask(null);
            run(choice.action, choice.item);
          }}
        />
      )}
    </section>
  );
}
