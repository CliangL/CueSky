import { desktopStatus } from "./desktopBackup.js";
import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowRight,
  ArrowUpRight,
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
import { postApi, appPath, appPrefix, appRoute } from "./appPath.js";

const repository = "https://github.com/CliangL/CueSky";
const qqGroup = "1141538275";

export function ProjectContacts() {
  const number = useRef(null);
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 3000);
    return () => clearTimeout(timer);
  }, [status]);

  async function copyGroup() {
    try {
      await navigator.clipboard.writeText(qqGroup);
      setStatus("已复制");
    } catch {
      // LAN HTTP may not expose the Clipboard API. Keep the number selectable.
      if (!number.current) return;
      const selection = window.getSelection();
      selection?.selectAllChildren(number.current);
      try {
        if (selection?.toString() === qqGroup && document.execCommand("copy")) {
          selection.removeAllRanges();
          setStatus("已复制");
          return;
        }
      } catch { /* Browser denied copying; leave the number selected. */ }
      setStatus("请手动复制");
    }
  }

  return <>
    <a className="prefRow cueContact" href={repository} target="_blank" rel="noopener noreferrer">
      GitHub 项目仓库 <span>CliangL/CueSky <ArrowUpRight size={16} aria-hidden="true" /></span>
    </a>
    <div className="prefRow cueContact">
      QQ 交流群 <span><span className="cueGroupNumber" ref={number}>{qqGroup}</span>
        <button type="button" className="pill" onClick={copyGroup} aria-live="polite">{status || "复制群号"}</button>
      </span>
    </div>
  </>;
}

// The same disclosure is available before sign-in and in every desktop,
// including browser-only previews. It does not embed third-party resources.
export function AboutPrivacy({ agreementOnly = false }) {
  return <article className="cuePrivacy">
    {!agreementOnly && <>
      <h3>关于 CueSky</h3>
      <p>CueSky 把常用网站、NAS 服务和随天气变化的动态壁纸放在一个主页。可在 GitHub 查看源码、反馈问题，也可以加入 QQ 群交流使用经验。</p>
      <div className="settingsGroup"><ProjectContacts /></div>
    </>}
    <h3>用户协议</h3>
    <p>CueSky 由 CliangL 维护。本版免费，无应用内购买或广告。程序按 MPL 2.0 提供，壁纸和第三方素材另有许可。请只添加有权使用的内容，不共享密码，也不要在网址、待办或订阅中保存密钥。</p>
    <p>自托管服务由你的站点管理员运行，请确认信任该站点并优先使用 HTTPS。联网内容可能延迟或中断，天气画面是模拟效果，不作预警依据。飞牛版由应用中心更新程序，壁纸更新只提供内容。</p>
    <h3>隐私政策</h3>
    <p><strong>本机。</strong>浏览器保存桌面和偏好、图标、导入的壁纸、照片、音乐及播放记录。访客和在线预览的个人桌面只保存在本机。退出不会清除本机副本。共用设备请使用独立浏览器用户。</p>
    <p><strong>登录。</strong>站点用账号名、密码校验值、角色和登录凭据识别身份。飞牛网关还提供用户编号和管理员标识。普通登录最长 12 小时，记住登录默认 30 天，可退出。管理员授权曲库后，服务按权限读取目录和音频供浏览器播放。</p>
    <p><strong>可选同步。</strong>在本浏览器为当前账号开启后，桌面会与当前服务双向同步，包括分组和网址、订阅、搜索配置、布局、待办、备忘录、城市、壁纸选择和最长边 96 像素的图标缩略图。不会同步内网地址栏、本机相册、音乐和壁纸原件。站点管理员可控制服务器存储及备份。请勿在待办、备忘录或网址中写入敏感信息。</p>
    <p><strong>联网服务。</strong>服务端可自动向 MET Norway 发送所选城市的坐标以查询天气。资讯组件按需访问微博、中国新闻网、GitHub 和选中的 RSS 源（含 Solidot、少数派、BBC 等），结果通常缓存 5 分钟。检查和下载壁纸可连接 CueSky 更新中心或 GitHub。提供方能看到请求内容及出口 IP，部分服务位于境外。外部搜索会将关键词交给所选搜索引擎；打开链接或嵌入网页会直接访问对应网站。</p>
    <p>服务端按需处理连接地址；设备监控使用处理器、内存、磁盘和流量等统计。飞牛网关不提供客户端 IP 查询。外部服务按各自政策处理请求和日志。不要订阅私人链接或在公开反馈中提交个人数据。</p>
    <h3>保留、撤回与删除</h3>
    <p>在「账号与同步」可随时关闭本浏览器同步，不删除已有副本。在「备份与恢复」可导出或恢复，最近 10 个本机版本可单独删除。下载的 JSON 未加密，可选包含非公开地址和本机媒体，由你保管和删除。</p>
    <p>本机资料保留至手动删除或清除站点数据。账号资料、授权及服务器桌面保留至修改或由管理员清理。请在开启同步时修改或移除桌面内容，确认已同步后再关闭；彻底清理前先备份，联系站点管理员处理服务端、日志和另存的备份。停用账号不等于删除。</p>
    <p>查阅、更正、删除或提出异议，请先联系你的站点管理员。应用问题可通过商店反馈，或在 <a href={repository + "/issues"} target="_blank" rel="noopener noreferrer">项目问题区</a> 提交不含隐私的说明。</p>
  </article>;
}
function PrivacySummary() {
  return <details className="cuePrivacyEntry"><summary>用户协议与隐私政策</summary><AboutPrivacy agreementOnly /></details>;
}

export function DesktopSyncChoice({ d, choose, busy, open }) {
  if (!d.syncMode) return null;
  const active = d.syncMode === "enabled";
  return <div className="cueSyncChoice">
    <strong>{active ? "此浏览器已开启账号同步" : "是否同步这台设备的桌面？"}</strong>
    <p>{active ? "关闭后仅在本机编辑，账号已有的内容不会被删除。" : "开启后，公开网址、订阅、搜索配置、待办、备忘录、布局、城市、壁纸选择和图标缩略图会与当前服务上的账号双向同步。内网地址栏和个人媒体原件留在本机。"}</p>
    {!active && <p>升级请使用原浏览器、原网址和原账号。旧桌面迁移前会留本机快照，遇到差异由你选择。可以先导出备份，稍后在「账号与同步」开启。</p>}
    <div className="cueSyncLinks"><button onClick={()=>open("privacy")}>用户协议与隐私政策</button>
      <button onClick={()=>open("backup")}>备份与恢复</button></div>
    <div className="cueSyncActions">
      {d.syncMode !== "local" && <button className="pill" disabled={busy} onClick={()=>choose("local")}>{active ? "关闭本机同步" : "仅保存在本机"}</button>}
      {!active && <button className="pill" disabled={busy} onClick={()=>choose("enabled")}>开启账号同步</button>}
    </div>
  </div>;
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
            {change ? "取消" : "暂不设置"}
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
  return enabled ? system : null;
}

function Addresses({ system }) {
  const urls = accessUrls(location.origin, appPrefix, system);
  return <>
    <h3>访问地址</h3>
    <div className="settingsGroup">
      {[["lan", "局域网地址"], ["public", "公网地址"]].map(([key,label]) => (
        <div className="prefRow cueAddress" key={key}>
          <span>{label}</span>
          {urls[key] ? <a target="_blank" rel="noopener noreferrer" href={urls[key]}>{urls[key]}</a>
            : <small>{key === "lan" && system?.scope === "local" ? "仅本机访问" : "未检测到"}</small>}
        </div>
      ))}
    </div>
  </>;
}

export function AccessSettings({ busy, push, general = false, mobile = false }) {
  const [account, update] = useSettingsAccount();
  const system = useSystem(general && account?.admin);
  if (!account) return null;
  return <>
    {general && <Addresses system={system} />}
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
  const system = useSystem(account?.admin && page !== "permissions");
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
    <Addresses system={system} />
    {system ? <div className="settingsGroup">
      {[["当前连接", location.protocol === "https:" ? "HTTPS" : "HTTP"],
        ["服务版本", system.version],
        ["访问方式", system.scope === "fnos" ? "飞牛统一网关" : system.scope === "lan" ? "局域网 HTTPS" : "本机 HTTP"],
        ["实时天气", system.weather ? "已启用" : "已停用"]].map(([label, value]) =>
        <div className="prefRow" key={label}>{label}<small>{value}</small></div>)}
    </div> : <p role="status">{system === false ? "无法读取服务信息" : "正在加载…"}</p>}
  </>;
  return <>
    <div className="settingsGroup">
      {[["permissions", "访问权限", ShieldCheck, account.publicHome ? "公开访问" : "密码访问"],
        ["look", "管理壁纸", Images, system ? `已安装 ${system.installed.length} 套` : ""],
        ["network", "服务与网络", Network, system?.scope === "fnos" ? "飞牛统一网关" : ""]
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

function MemberLogin() {
  const [error, warn] = useState("");
  const [pending, wait] = useState(false);
  async function login(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    wait(true);
    try {
      await request("profile/login", {name: fields.get("name"), password: fields.get("password"), remember: fields.has("remember")});
      sessionChanges?.postMessage("profile");
      location.replace(appPath("/"));
    } catch (e) { warn(e.message); wait(false); }
  }
  return <form className="ca-password" method="post" onSubmit={login}>
    <label>子账号<input name="name" autoComplete="username" maxLength={32} required /></label>
    <Secret name="password" label="密码" />
    <label><input type="checkbox" name="remember" /> 记住登录</label>
    {error && <p role="alert">{error}</p>}
    <button className="ca-primary" disabled={pending}>登录子账号</button>
  </form>;
}

function Entry({ account }) {
  const [member, choose] = useState(false);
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
      <h1>{admin ? "登录管理后台" : member ? "子账号登录" : "密码登录"}</h1>
      {!admin && member ? <MemberLogin /> : <PasswordForm
        action="login"
        operation={operation}
        onSuccess={(data) =>
          location.replace(admin && data.admin ? managePath : appPath("/"))
        }
      />}
      {!admin && <button className="ca-guest" onClick={() => choose(!member)}>{member ? "使用管理密码登录" : "使用子账号登录"}</button>}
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

function MemberPassword({ user, self, run, pending, close }) {
  const [error, warn] = useState("");
  function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = fields.get("password");
    if (password !== fields.get("repeat")) return warn("两次输入的密码不一致");
    warn("");
    run(self ? "password" : "reset", { id:user.id, password, currentPassword: fields.get("currentPassword") });
  }
  return <form className="settingsGroup accountEditor" method="post" onSubmit={submit}>
    <div className="prefRow"><b>{self ? "修改" : "重置"} {user.name} 的密码</b><button type="button" className="pill" onClick={close}>取消</button></div>
    {self && <label className="prefRow">原密码<input type="password" name="currentPassword" required autoComplete="current-password" /></label>}
    {["password", "repeat"].map((field,i) => <label className="prefRow" key={field}>{i ? "确认密码" : "新密码"}
      <input type="password" name={field} required placeholder="请输入密码" autoComplete="new-password" /></label>)}
    <div className="prefRow"><small>{error || "保存后须在所有设备重新登录，桌面数据会保留。"}</small><button className="primary" disabled={pending}>保存密码</button></div>
  </form>;
}

export function MemberSettings({ d }) {
  const [role, setRole] = useState("user");
  const [editing, edit] = useState(null);
  const [creating, create] = useState(false);
  const [info, setInfo] = useState(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [group, setGroup] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    request("profile")
      .then(setInfo)
      .catch(() => setStatus("此服务未提供成员账号"));
  }, []);
  async function run(action, body) {
    if (pending) return;
    if (
      (action === "logout" || action === "login") &&
      d.syncMode === "enabled" && d._sync?.dirty &&
      !confirm(
        "还有更改尚未同步。退出后需在本浏览器重新登录才能继续同步。确认退出？",
      )
    )
      return;
    setPending(true);
    setStatus("");
    try {
      const result = await request("profile/" + action, body);
      setInfo(result);
      if (["login", "logout", "password"].includes(action)) {
        sessionChanges?.postMessage("profile");
        location.reload();
      }
      if (action === "create") { setStatus("子账号已创建"); create(false); setName(""); setRole("user"); }
      if (action === "reset") setStatus("密码已重置，旧登录已失效");
      if (action === "role") setStatus("账号类型已更新，需重新登录");
      edit(null);
      setPassword("");
      setGroup("");
    } catch (e) {
      setStatus(e.message);
    } finally {
      setPending(false);
    }
  }
  const links = d.items
    .filter((i) => i.group === group)
    .flatMap(({ name, url }) => {
      try {
        const u = new URL(url);
        if (
          u.protocol === "https:" &&
          !u.username &&
          !u.password &&
          !u.hash &&
          !u.search &&
          /\.[a-z]{2,}$/i.test(u.hostname) &&
          !/\.(?:local|lan|internal|home)$/i.test(u.hostname)
        )
          return [{ name, url: u.href }];
      } catch {}
      return [];
    });
  return (
    <>
      {status && <p role="status">{status}</p>}
      {info && (
        <>
          <h3>我的桌面</h3>
          <p>{desktopStatus(d)}。主管理员和各子账号分别保存桌面。内网地址、照片和音乐请另行导出。</p>
          {info.user && <div className="settingsGroup"><div className="prefRow memberRow">
            <span><strong>{info.user.name} · {info.user.role === "admin" ? "管理员" : "普通账户"}</strong>
              </span>
            <button className="pill" onClick={() => edit(info.user)}>修改密码</button>
            <button className="pill" disabled={pending} onClick={() => run("logout", {})}>退出子账号</button>
          </div></div>}
          {info.primary && !creating && <p>当前为主管理员。登录子账号将退出主管理员身份。</p>}
          {info.admin && <div className="row spread">
            <h3>子账号管理</h3>
            <button className="pill" onClick={() => { create(!creating); edit(null); setName(""); setPassword(""); setStatus(""); }}>{creating ? "取消创建" : "添加子账号"}</button>
          </div>}
          {(!info.user || creating) && <form className="settingsGroup accountEditor" method="post" key={String(creating)} onSubmit={e => {
            e.preventDefault(); run(creating ? "create" : "login", creating ? { name, password, role } : { name, password, remember });
          }}>
            <label className="prefRow">子账号<input required autoComplete="username" maxLength={32} value={name} onChange={e=>setName(e.target.value)}/></label>
            <label className="prefRow">密码<input type="password" required autoComplete={creating ? "new-password" : "current-password"} placeholder="请输入密码" value={password} onChange={e=>setPassword(e.target.value)}/></label>
            {creating && <label className="prefRow">账户类型<select disabled={!info.primary} value={role} onChange={e=>setRole(e.target.value)}>
              <option value="user">普通账户</option>{info.primary && <option value="admin">管理员</option>}
            </select></label>}
            <div className="prefRow memberRow">
              {creating ? <small>{role === "admin" ? "可管理普通子账号和共享壁纸，不能浏览其他人的桌面。" : "仅管理自己的桌面和获授权的曲库。"}</small> :
                <label><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/> 记住登录</label>}
              <button className="primary" disabled={pending}>{creating ? "创建子账号" : "登录子账号"}</button>
            </div>
          </form>}
          {!info.admin && !info.user && <p>首次使用请在「访问与密码」设置管理密码并登录，然后添加子账号。</p>}
          {info.admin && info.members.length > 0 && <div className="settingsGroup">
            {info.members.map(m=><div className="prefRow memberRow" key={m.id}>
              <strong>{m.name}{m.disabled ? " · 已停用" : ""}</strong>
              {info.primary ? <select aria-label={m.name+" 的账户类型"} disabled={pending} value={m.role} onChange={e=>{
                if (confirm("确认更改 "+m.name+" 的权限并结束该账号的所有登录？")) run("role", {id:m.id, role:e.target.value});
              }}><option value="user">普通账户</option><option value="admin">管理员</option></select> : <small>{m.role === "admin" ? "管理员" : "普通账户"}</small>}
              {(info.primary || m.role === "user") && <>
                <button className="pill" disabled={pending} onClick={()=>{edit(m);create(false);setStatus("");}}>{m.disabled ? "重设并启用" : "重置密码"}</button>
                {!m.disabled && <button className="pill" disabled={pending} onClick={()=>confirm("停用后将退出该账号并解除曲库授权，保留桌面数据。") && run("disable",{id:m.id})}>停用</button>}
              </>}
            </div>)}
          </div>}
          {editing && <MemberPassword key={editing.id} user={editing} self={editing.id===info.user?.id} run={run} pending={pending} close={()=>edit(null)}/>}
          {info.inbox && info.user && <MemberInbox user={info.user} />}
          <h3>访客可见的分组</h3>
          {info.admin && info.user && (
            <div className="settingsGroup">
              <label className="prefRow">
                选择分组
                <select
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                >
                  <option value="">不分享</option>
                  {d.groups.map((g) => (
                    <option key={g}>{g}</option>
                  ))}
                </select>
              </label>
              {group && (
                <>
                  <div className="prefRow">
                    确认以下名称和网址可公开给所有主页访客。此次分享将替换之前的分组。
                  </div>
                  {links.map((l, i) => (
                    <div className="prefRow" key={i}>
                      {l.name}
                      <small>{l.url}</small>
                    </div>
                  ))}
                  <div className="prefRow">
                    <button
                      className="pill"
                      disabled={!links.length || pending}
                      onClick={() =>
                        run("share", { group: { name: group, links } })
                      }
                    >
                      发布只读分组
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          {!info.shares.length && <p>暂无分享</p>}
          {info.shares.map((s, i) => (
            <div className="settingsGroup" key={i}>
              <div className="prefRow">
                <b>{s.name}</b>
                {info.admin && (
                  <button
                    className="pill"
                    onClick={() => run("unshare", { id: s.member })}
                  >
                    取消分享
                  </button>
                )}
              </div>
              {s.links.map((l, j) => (
                <a
                  className="prefRow"
                  key={j}
                  href={l.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {l.name}
                </a>
              ))}
            </div>
          ))}
        </>
      )}
    </>
  );
}

function MemberInbox({ user }) {
  const [to, address] = useState(user.name);
  const [text, edit] = useState("");
  const [items, list] = useState([]);
  const [preview, show] = useState(null);
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  const input = useRef(null);
  async function action(op, data = {}) {
    if (busy) return;
    wait(true);
    warn("");
    show(null);
    try {
      if (op === "send" && !text && input.current.files.length) {
        const file = input.current.files[0];
        if (!file.size || file.size > 4 * 1024 ** 2)
          throw Error("请选择 4 MiB 以内的非空文件");
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i += 8192)
          binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        data = { to, name: file.name, kind: "file", value: btoa(binary) };
      }
      const result = await request("profile/inbox/" + op, {
        ...data,
        user: user.id,
      });
      if (op === "send") {
        edit("");
        input.current.value = "";
      }
      if (result.items) list(result.items);
      else if (result.kind === "text") show(result.value);
      else {
        const bytes = Uint8Array.from(atob(result.value), (v) =>
          v.charCodeAt(0),
        );
        const a = document.createElement("a");
        a.href = URL.createObjectURL(
          new Blob([bytes], { type: "application/octet-stream" }),
        );
        a.download = result.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 15000);
      }
    } catch (e) {
      warn(e.message);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    action("list");
  }, [user.id]);
  return (
    <>
      <h3>家庭互传</h3>
      <div className="settingsGroup">
        <label className="prefRow">
          收件成员
          <input
            value={to}
            onChange={(e) => address(e.target.value)}
            maxLength={32}
          />
        </label>
        <label className="prefRow">
          发送文本
          <textarea
            value={text}
            onChange={(e) => edit(e.target.value)}
            maxLength={65536}
          />
        </label>
        <label className="prefRow">
          或选择文件
          <input ref={input} type="file" disabled={!!text || busy} />
        </label>
        <div className="prefRow">
          <small>
            文件最多 4 MiB，文本最多 64 KiB，15 分钟后或服务重启时清除。
          </small>
          <button
            disabled={busy}
            className="pill"
            onClick={() => action("send", { to, kind: "text", value: text })}
          >
            发送
          </button>
          <button
            disabled={busy}
            className="pill"
            onClick={() => action("list")}
          >
            刷新收件箱
          </button>
        </div>
        {error && (
          <div role="alert" className="prefRow">
            {error}
          </div>
        )}
        {preview !== null && (
          <textarea
            className="prefRow"
            aria-label="收到的文本"
            value={preview}
            readOnly
          />
        )}
        {items.map((row) => (
          <div className="prefRow" key={row.id}>
            <span>
              {row.name}
              <small>
                {row.sender} → {row.receiver} · {Math.ceil(row.size / 1024)} KiB
                · {new Date(row.expires).toLocaleTimeString()} 到期
              </small>
            </span>
            <button
              disabled={busy}
              className="pill"
              onClick={() => action("get", { id: row.id })}
            >
              {row.kind === "file" ? "下载文件" : "查看文本"}
            </button>
            <button
              disabled={busy}
              className="pill"
              onClick={() => action("remove", { id: row.id })}
            >
              删除暂存
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
