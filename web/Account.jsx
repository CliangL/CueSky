import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowRight,
  ChevronRight,
  Eye,
  EyeOff,
  Images,
  Globe,
  LockKeyhole,
  LogOut,
  Network,
  ShieldCheck,
} from "lucide-react";
import "./account.css";
import { readAccount, sessionChanges } from "./lib";
import { accessUrls } from "./lanTarget.js";
import { postApi, appPath, appPrefix, appRoute, gatewayLabels } from "./appPath.js";

import { ProjectContacts, repository } from "./DesktopControls.jsx";
export { ProjectContacts };

// The same disclosure is available before sign-in and in every desktop,
// including browser-only previews. It does not embed third-party resources.
export function AboutPrivacy({ agreementOnly = false }) {
  return <article className="cuePrivacy">
    {!agreementOnly && <>
      <h3>关于 CueSky</h3>
      <div className="settingsGroup"><ProjectContacts /></div>
    </>}
    <h3>用户协议</h3>
    <p>CueSky 免费使用，程序采用 MPL 2.0 许可，壁纸和第三方素材另有许可。请只添加有权使用的内容。</p>
    <h3>隐私政策</h3>
    <p>登录后，默认桌面自动同步到你的服务器。访客桌面只存本机。浏览器保留本地副本。</p>
    <p>天气服务使用所选城市的坐标。资讯和壁纸按需联网，服务方可见请求和 IP 地址。</p>
    <p>可在设置中修改或删除内容，清除网站数据可移除本机副本。删除账号数据请联系站点管理员。<a href={repository + "/issues"} target="_blank" rel="noopener noreferrer">反馈问题</a></p>
  </article>;
}
function PrivacySummary() {
  return <details className="cuePrivacyEntry"><summary>用户协议与隐私政策</summary><AboutPrivacy agreementOnly /></details>;
}

async function request(path, data) {
  let response, result;
  try {
    const api = "/api/" + path;
    response = data ? await postApi(api, data) : await fetch(appPath(api), {
      cache: "no-store", credentials: "same-origin", redirect: "error",
    });
    result = await response.json();
  } catch {
    throw new Error("无法连接 CueSky，请检查网络后重试。");
  }
  if (!response.ok) {
    throw new Error(
      typeof result?.error === "string" ? result.error : "操作未完成，请重试。",
    );
  }
  return result;
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  function clear() {
    setError("");
    setNotice("");
  }
  async function submit(action, data, success, repeat) {
    if (busy) return;
    clear();
    if (repeat != null && repeat !== data.password) {
      setError("两次输入的密码不一致。");
      return;
    }
    setBusy(true);
    try {
      const updated = await request("account/" + action, data);
      if (action === "access") setNotice("访问设置已保存。");
      if (action === "password") setNotice("密码已更新。");
      window.dispatchEvent(new Event("cuesky-account"));
      sessionChanges?.postMessage("changed");
      success(updated);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const message = error ? (
    <p role="alert">{error}</p>
  ) : notice ? (
    <p role="status">{notice}</p>
  ) : null;
  return { busy, message, submit, clear };
}

function Secret({ name, label, fresh, hint }) {
  const [visible, show] = useState(false);
  const id = useId();
  return (
    <div className="ca-field">
      <label htmlFor={id}>{label}</label>
      <div className="ca-secret">
        <input
          id={id}
          name={name}
          required
          type={visible ? "text" : "password"}
          placeholder={hint}
          autoComplete={fresh ? "new-password" : "current-password"}
          spellCheck={false}
          autoCapitalize="off"
        />
        <button
          type="button"
          aria-label={(visible ? "隐藏" : "显示") + label}
          onClick={() => show(!visible)}
        >
          {visible ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
    </div>
  );
}

function PasswordForm({
  action,
  operation,
  onSuccess,
  onCancel,
  remember = false,
  disabled = false,
}) {
  const { submit, busy, message } = operation;
  const login = action === "login";
  const change = action === "password";
  function apply(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const data = {
      password: fields.get("password"),
      remember: fields.has("remember"),
    };
    if (change) data.currentPassword = fields.get("currentPassword");
    submit(action, data, onSuccess, fields.get("repeat"));
  }
  return (
    <form
      className="ca-password"
      method="post"
      aria-busy={busy}
      onSubmit={apply}
    >
      {!login && <p>知道此密码的人可以修改系统设置。</p>}
      {change && <Secret name="currentPassword" label="当前密码" />}
      <Secret
        name="password"
        label={change ? "新密码" : "密码"}
        fresh={!login}
        hint={login ? "请输入访问密码" : "请输入密码"}
      />
      {!login && (
        <Secret
          name="repeat"
          label={change ? "确认新密码" : "确认密码"}
          fresh
          hint="再次输入密码"
        />
      )}
      <label className="ca-remember">
        <input
          type="checkbox"
          name="remember"
          aria-label="记住密码"
          defaultChecked={remember}
        />
        记住密码 <small>本设备保持登录 30 天</small>
      </label>
      {message}
      <div className="ca-actions">
        <button className="ca-primary" disabled={busy || disabled}>
          {busy ? "请稍候…" : login ? "登录" : change ? "保存密码" : "设置密码"}
          {login && <ArrowRight size={18} />}
        </button>
        {onCancel && (
          <button type="button" disabled={busy} onClick={onCancel}>
            {change || login ? "取消" : "暂不设置"}
          </button>
        )}
      </div>
    </form>
  );
}

const managePath = appPath("/?panel=management");
const skipKey = "cuesky.password.skipped";
function skipped() {
  try {
    return localStorage.getItem(skipKey) === "1";
  } catch {
    return false;
  }
}
function skipPrompt() {
  try {
    localStorage.setItem(skipKey, "1");
  } catch {
    /* Storage may be disabled in this browser. */
  }
}

// A public desktop must never enumerate the host media roots.
export function MediaAccess({ label }) {
  const [account] = useSettingsAccount();
  const [enter, show] = useState(false);
  const operation = useAction();
  if (!account) return null;
  const setup = !account.initialized && account.canSetup;
  return <section className="musicSources ca-ui ca-inline">
    <div className="row spread">
      <strong>{label}</strong>
      {!enter && (setup || account.initialized) &&
        <button type="button" className="pill" onClick={() => show(true)}>
          {setup ? "设置密码" : "登录 CueSky"}
        </button>}
    </div>
    {enter ? <PasswordForm action={setup ? "setup" : "login"} operation={operation}
      onSuccess={() => location.reload()} onCancel={() => show(false)} />
      : <small>{setup || account.initialized ? "登录后可关联已授权的文件夹" :
          appPrefix ? "请从飞牛管理员桌面打开 CueSky 并设置密码" : "请先在安装主机设置访问密码"}</small>}
  </section>;
}

export function FirstVisit({ account }) {
  const operation = useAction();
  const [closed, setClosed] = useState(skipped);
  const dialog = useRef(null);
  const visible = !!account?.canSetup && !account.initialized && !closed;
  useLayoutEffect(() => {
    if (!visible) return;
    const panel = dialog.current;
    const previous = document.activeElement;
    panel.showModal();
    panel.querySelector("input")?.focus({ preventScroll: true });
    return () => {
      panel.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [visible]);
  if (!visible) return null;
  function skip() {
    skipPrompt();
    setClosed(true);
  }
  return (
    <dialog
      className="ca-ui ca-welcome"
      aria-labelledby="ca-welcome-title"
      ref={dialog}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        if (!operation.busy) skip();
      }}
    >
      <div className="ca-entry">
        <h2 id="ca-welcome-title">
          <img src={appPath("/mark.svg")} alt="" width="38" height="38" />
          设置访问密码
        </h2>
        <PasswordForm
          action="setup"
          operation={operation}
          onSuccess={() => location.reload()}
          onCancel={skip}
        />
        <PrivacySummary />
      </div>
    </dialog>
  );
}

function AccessControls({
  account,
  update,
  disabled = false,
}) {
  const [isPublic, select] = useState(account.publicHome);
  const [editing, edit] = useState(false);
  const operation = useAction();
  const { submit, busy, message, clear } = operation;
  const blocked = disabled || busy;
  const changed = isPublic !== account.publicHome;
  const settingPassword = account.canSetup && !account.initialized && !isPublic;
  function save(data) {
    update(data);
    select(data.publicHome);
    edit(false);
  }
  function logout() {
    submit("logout", {}, (data) =>
      location.replace(appPath(data.publicHome ? "/" : "/login")),
    );
  }
  function actions() {
    if (settingPassword) {
      return (
        <PasswordForm
          action="setup"
          operation={operation}
          disabled={disabled}
          onSuccess={() => location.replace(managePath)}
          onCancel={() => {
            clear();
            select(true);
          }}
        />
      );
    }
    if (account.admin && changed) {
      return (
        <div className="ca-actions">
          <button
            className="ca-primary"
            type="button"
            disabled={blocked}
            onClick={() => submit("access", { publicHome: isPublic }, save)}
          >
            保存访问设置
          </button>
          <button
            type="button"
            disabled={blocked}
            onClick={() => {
              clear();
              select(account.publicHome);
            }}
          >
            取消
          </button>
        </div>
      );
    }
    if (account.admin && editing) {
      return (
        <PasswordForm
          action="password"
          operation={operation}
          remember={account.remember}
          disabled={disabled}
          onSuccess={save}
          onCancel={() => {
            clear();
            edit(false);
          }}
        />
      );
    }
    if (!account.admin && !account.authenticated) return null;
    return (
      <div className="ca-actions">
        {account.admin && account.initialized && (
          <button
            type="button"
            disabled={blocked}
            onClick={() => {
              clear();
              edit(true);
            }}
          >
            修改密码
          </button>
        )}
        {account.authenticated && (
          <button type="button" disabled={blocked} onClick={logout}>
            <LogOut size={16} />
            退出登录
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="ca-modes" role="radiogroup" aria-label="主页访问方式">
        {[true, false].map((open) => (
          <label key={String(open)}>
            <input
              type="radio"
              name="publicHome"
              value={String(open)}
              checked={open === isPublic}
              disabled={
                !(account.admin || account.canSetup) || blocked || editing
              }
              onChange={() => {
                clear();
                select(open);
              }}
            />
            <span>
              {open ? <Globe size={16} /> : <LockKeyhole size={16} />}
              {open ? "公开访问" : "密码访问"}
            </span>
          </label>
        ))}
      </div>
      <p>
        {changed && "保存后，"}
        {isPublic
          ? "任何人打开此地址即可查看主页。"
          : "查看主页前需输入访问密码。"}
        {!account.initialized &&
          !account.canSetup &&
          "首次设置密码请使用安装主机或已配对的管理设备。"}
      </p>
      {actions()}
      {!editing && !settingPassword && message}
    </>
  );
}
function useSettingsAccount() {
  const [account, update] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    readAccount(controller.signal).then(data => {
      if (!controller.signal.aborted) update(data);
    });
    return () => controller.abort();
  }, []);
  return [account, update];
}

function useSystem(enabled) {
  const [system, set] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    request("system").then(data => { if (active) set(data); }, () => { if (active) set(false); });
    return () => { active = false; };
  }, [enabled]);
  return [enabled ? system : null, set];
}

function NativeAccess({ access, onSaved }) {
  const [enabled, enable] = useState(!!access.configuredPort);
  const [port, setPort] = useState(String(access.configuredPort || 18888));
  const [url, setUrl] = useState(access.publicUrl);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const state = access.port ? "HTTP · " + access.port : access.configuredPort ? "未监听" : "已关闭";
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const patch = await request("account/network", {
        port: enabled ? Number(port) : null, publicUrl: url.trim(),
      });
      onSaved(previous => ({ ...previous, ...patch }));
      setUrl(patch.nativeAccess.publicUrl);
      setNotice("网络设置已生效");
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  }
  if (!access.editable) return <div className="prefRow">
    <span>独立端口 · {state}<small>请从飞牛桌面打开 CueSky，以管理员身份登录后修改。</small></span>
  </div>;
  return <details className="cueNativeAccess">
    <summary className="prefRow">端口与公网地址 <span>{state}<ChevronRight size={16} /></span></summary>
    <form onSubmit={submit} onChange={() => setNotice("")}>
      <label>启用独立 HTTP 端口
        <input type="checkbox" checked={enabled} disabled={busy} onChange={event => enable(event.target.checked)} />
      </label>
      {enabled && <label>端口号
        <input type="number" inputMode="numeric" min="1024" max="65535" required disabled={busy}
          value={port} onChange={event => setPort(event.target.value)} />
      </label>}
      <small>独立端口仅供可信局域网使用。更改后旧端口断开，飞牛网关保持可用。重新保存飞牛应用配置会覆盖这里的端口设置。</small>
      <label>公网地址
        <input type="url" placeholder="选填，包含 http 或 https" maxLength={1024} disabled={busy}
          value={url} onChange={event => setUrl(event.target.value)} />
      </label>
      <small>填写已部署的完整网址，留空使用检测到的网关地址。保存不会设置端口映射。</small>
      <div><small role="status">{notice}</small>
        <button className="primary" disabled={busy}>{busy ? "保存中…" : "保存网络设置"}</button>
      </div>
    </form>
  </details>;
}

function Addresses({ system, onSaved }) {
  const urls = accessUrls(location.origin, appPrefix, system);
  const access = system?.nativeAccess;
  const lan = access?.lanUrls?.length
    ? access.lanUrls.map(lanUrl => accessUrls(location.origin, appPrefix, { ...system, lanUrl }).lan)
    : [urls.lan];
  return <>
    <h3>访问地址</h3>
    <div className="settingsGroup">
      {[...lan.map(url => ["lan", "局域网地址", url]), ["public", "公网地址", urls.public]].map(([key,label,url], index) => (
        <div className="prefRow cueAddress" key={index}>
          <span>{label}
            {key === "public" && url && access && !access.configuredPublic && <small>网关网址，未验证外网连通性</small>}
          </span>
          {url ? <a target="_blank" rel="noopener noreferrer" href={url}>{url}</a>
            : <small>{key === "lan" && system?.scope === "local" ? "仅本机访问"
              : key === "public" && access ? "未配置公网地址" : "未检测到"}</small>}
        </div>
      ))}
      {access && <NativeAccess access={access} onSaved={onSaved} />}
    </div>
  </>;
}

export function AccessSettings({ busy, push, general = false, mobile = false }) {
  const [account, update] = useSettingsAccount();
  const [system, setSystem] = useSystem(general && account?.admin);
  if (!account) return null;
  return <>
    {general && <Addresses system={system} onSaved={setSystem} />}
    {!mobile && <>
      <h3>主页访问权限</h3>
      <div className="settingsGroup ca-ui ca-inline">
        <AccessControls account={account} update={update} disabled={busy} />
      </div>
    </>}
    {push && (account.admin || account.initialized) && <div className="settingsGroup">
      <button className="prefRow cueSubpage" type="button" disabled={busy} onClick={() => push("management")}>
        {account.admin ? "管理后台" : "登录管理后台"}<ChevronRight size={17} />
      </button>
    </div>}
  </>;
}

function bytes(size) {
  if (!Number.isFinite(size) || size < 0) return "未知";
  const index = Math.min(4, Math.floor(Math.log2(Math.max(1, size)) / 10));
  return (size / 1024 ** index).toFixed(index ? 1 : 0) + " " + ["B", "KiB", "MiB", "GiB", "TiB"][index];
}

export function Management({ page, push, busy }) {
  const [account, update] = useSettingsAccount();
  const operation = useAction();
  const [system, setSystem] = useSystem(account?.admin && page !== "permissions");
  const gateway = gatewayLabels(system?.scope);
  if (!account) return <p role="status">正在加载…</p>;
  if (!account.admin) return account.initialized ? (
    <div className="settingsGroup ca-ui ca-inline">
      <PasswordForm action="login" operation={operation} onSuccess={() => location.replace(managePath)} />
    </div>
  ) : <p>请使用管理员设备设置访问权限。</p>;
  if (page === "permissions") return <div className="settingsGroup ca-ui ca-inline">
    <AccessControls account={account} update={update} disabled={busy} />
  </div>;
  if (page === "network") return <>
    <Addresses system={system} onSaved={setSystem} />
    {system ? <div className="settingsGroup">
      {[["当前连接", location.protocol === "https:" ? "HTTPS" : "HTTP"],
        ["服务版本", system.version],
        ["访问方式", gateway?.network ?? (system.scope === "lan" ? "局域网 HTTPS" : "本机 HTTP")],
        ["城市天气", system.weather ? "已启用" : "已停用"]].map(([label, value]) =>
        <div className="prefRow" key={label}>{label}<small>{value}</small></div>)}
    </div> : <p role="status">{system === false ? "无法读取服务信息" : "正在加载…"}</p>}
  </>;
  return <>
    <div className="settingsGroup">
      {[["permissions", "访问权限", ShieldCheck, account.publicHome ? "公开访问" : "密码访问"],
        ["look", "管理壁纸", Images, system ? `已安装 ${system.installed.length} 套` : ""],
        ["network", "服务与网络", Network, gateway?.network ?? ""]
      ].map(([id, title, Icon, detail]) => (
        <button type="button" className="prefRow cueSubpage" key={id} disabled={busy} onClick={() => push(id)}>
          <Icon size={18} />{title}<small>{detail}</small><ChevronRight size={17} />
        </button>
      ))}
    </div>
    {system && <>
      <h3>壁纸存储</h3>
      <div className="settingsGroup">
        <div className="prefRow">已用空间<small>{bytes(system.installedBytes)} · 可用 {bytes(system.freeBytes)}</small></div>
        {system.installed.map(w => <div className="prefRow" key={w.id}>{w.title}{w.builtin ? " · 内置" : ""}<small>{bytes(w.bytes)}</small></div>)}
        <div className="prefRow">壁纸下载源<small>{system.feed ? "已配置" : "未配置"}</small></div>
      </div>
    </>}
  </>;
}

function Landscape() {
  return (
    <svg
      className="ca-land"
      viewBox="0 0 1440 900"
      preserveAspectRatio="xMinYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="ca-sky" x2="0" y2="1">
          <stop stopColor="#165897" />
          <stop offset=".33" stopColor="#87bbda" />
          <stop offset=".6" stopColor="#ffddbe" />
          <stop offset=".68" stopColor="#f8beb1" />
          <stop offset="1" stopColor="#879dc2" />
        </linearGradient>
        <radialGradient id="ca-halo">
          <stop stopColor="#fff5be" />
          <stop offset="1" stopColor="#ffe0b8" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="ca-ridge" x2="0" y2="1">
          <stop stopColor="#3a659b" />
          <stop offset="1" stopColor="#79a5bd" />
        </linearGradient>
      </defs>
      <rect fill="url(#ca-sky)" width="1440" height="900" />
      <circle cx="408" cy="428" r="330" fill="url(#ca-halo)" />
      <circle cx="408" cy="428" r="65" fill="#fffbe1" />
      <path
        fill="#ecaf9d"
        opacity=".62"
        d="M0 506L170 463 276 480 315 464 332 463 382 448 426 455 450 449 511 434 570 454 663 416 719 434 858 405 1440 423V566H0Z"
      />
      <path
        fill="#ab96ac"
        d="M0 396Q65 409 144 454T257 478L312 491 343 485 408 501 463 467 487 463 530 442 550 448 630 409 766 456 875 432 1440 394V567H0Z"
      />
      <path
        fill="url(#ca-ridge)"
        d="M0 468L176 490 212 507 284 512 352 533 396 525Q486 482 521 488T635 451L726 396 760 388 869 312 1027 365 1440 282V570H0Z"
      />
      <path
        fill="#386490"
        d="M0 344C86 378 114 452 208 474S347 567 509 573H0Z"
      />
      <path
        fill="#244a76"
        d="M1440 458L1211 394 953 438Q758 497 687 538T402 588H1440Z"
      />
      <path
        fill="#fff7dc"
        opacity=".7"
        d="M352 598h127l-56 3zm50 13h97l-72 3zm-70 8h127l-52 4zm56 13h68l-25 4zm-7 14h91l-84 3zm-37 16h112l-60 4zm60 13h37l-31 3z"
      />
      <path
        fill="#17385b"
        d="M0 453Q103 484 145 554T253 641L331 673 177 679 270 693Q92 716 0 760Z"
      />
      <path
        fill="#123250"
        d="M1440 483Q1124 530 902 669T576 764L392 817 630 846 263 900H1440Z"
      />
      <path fill="#0a2741" d="M0 695Q74 721 131 783T472 900H0Z" />
    </svg>
  );
}

function Entry({ account }) {
  const operation = useAction();
  const admin =
    /^\/admin\/?$/.test(appRoute()) ||
    new URLSearchParams(location.search).get("next") === "/admin";
  if (!account.initialized || account.authenticated) {
    return (
      <div className="ca-entry">
        <h1>CueSky</h1>
        <a className="ca-guest" href={appPath("/")}>
          返回主页
        </a>
      </div>
    );
  }
  return (
    <div className="ca-entry">
      <h1>{admin ? "登录管理后台" : "密码登录"}</h1>
      <PasswordForm
        action="login"
        operation={operation}
        onSuccess={(data) =>
          location.replace(admin && data.admin ? managePath : appPath("/"))
        }
      />
      <PrivacySummary />
      {account.publicHome && (
        <a className="ca-guest" href={appPath("/")}>
          直接访问主页
        </a>
      )}
    </div>
  );
}

export default function Account() {
  const [account, setAccount] = useState(null);
  const [error, setError] = useState("");
  function load() {
    setError("");
    request("account").then(
      (data) => {
        document.title = "登录 · CueSky";
        setAccount(data);
      },
      (err) => setError(err.message),
    );
  }
  useEffect(load, []);
  return (
    <main className="ca-ui ca-shell">
      <Landscape />
      <div className="ca-frame">
        <div className="ca-brand">
          <img src={appPath("/mark.svg")} alt="" width={44} height={44} />
          CueSky
        </div>
        {account ? (
          <Entry account={account} />
        ) : (
          <div className="ca-entry" role="status">
            {error || "正在连接 CueSky…"}
            {error && (
              <button className="ca-primary" onClick={load}>
                重试
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
