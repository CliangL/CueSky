import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowRight,
  ChevronDown,
  Eye,
  EyeOff,
  House,
  Images,
  Globe,
  LockKeyhole,
  LogOut,
  Network,
  ShieldCheck,
} from "lucide-react";
import "./account.css";
import { readAccount, sessionChanges } from "./lib";

async function request(path, data) {
  let response, result;
  try {
    response = await fetch("/api/" + path, {
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      ...(data && {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CueSky-Action": "account",
        },
        body: JSON.stringify(data),
      }),
    });
    result = await response.json();
  } catch {
    throw new Error("无法连接 CueSky，请检查网络后重试。");
  }
  if (!response.ok) {
    if (response.status === 401 && path === "system")
      location.replace("/login?next=/admin");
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
        hint={login ? "请输入访问密码" : "12–128 个字符"}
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

const managePath = "/admin?manage=1";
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
          <img src="/mark.svg" alt="" width="38" height="38" />
          设置访问密码
        </h2>
        <PasswordForm
          action="setup"
          operation={operation}
          onSuccess={() => setClosed(true)}
          onCancel={skip}
        />
      </div>
    </dialog>
  );
}

function AccessControls({
  account,
  update,
  disabled = false,
  embedded = false,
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
      location.replace(data.publicHome ? "/" : "/login"),
    );
  }
  function actions() {
    if (
      !account.admin &&
      !account.canSetup &&
      account.initialized &&
      !account.authenticated
    ) {
      return (
        <a href={managePath} className="ca-link">
          登录管理后台 <ArrowRight size={16} />
        </a>
      );
    }
    if (settingPassword) {
      return (
        <PasswordForm
          action="setup"
          operation={operation}
          disabled={disabled}
          onSuccess={save}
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
        {account.admin && embedded && (
          <a href={managePath} className="ca-link">
            管理后台 <ArrowRight size={15} />
          </a>
        )}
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
        {!account.initialized && !account.canSetup && "首次设置密码请使用安装主机或已配对的管理设备。"}
      </p>
      {actions()}
      {!editing && !settingPassword && message}
    </>
  );
}
export function AccessSettings({ busy }) {
  const [account, update] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    readAccount(controller.signal).then((data) => {
      if (!controller.signal.aborted) update(data);
    });
    return () => controller.abort();
  }, []);
  if (!account) return null;
  return (
    <>
      <h3>主页访问权限</h3>
      <div className="settingsGroup ca-ui ca-inline">
        <AccessControls
          account={account}
          update={update}
          embedded
          disabled={busy}
        />
      </div>
    </>
  );
}
function bytes(size) {
  if (!Number.isFinite(size) || size < 0) return "未知";
  const index = Math.min(4, Math.floor(Math.log2(Math.max(1, size)) / 10));
  return (
    (size / 1024 ** index).toFixed(index ? 1 : 0) +
    " " +
    ["B", "KiB", "MiB", "GiB", "TiB"][index]
  );
}

function SystemInfo({ secure }) {
  const [system, setSystem] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    request("system").then(setSystem, (err) => setError(err.message));
  }, []);
  if (!system)
    return (
      <div className="ca-card" role="status">
        {error || "正在读取系统信息…"}
      </div>
    );
  return (
    <>
      <section className="ca-card">
        <h2>
          <Images />
          壁纸{" "}
          <a className="ca-link" href="/?panel=wallpapers">
            管理壁纸 <ArrowRight size={16} />
          </a>
        </h2>
        <p>
          已安装 {system.installed.length} 套 · 占用{" "}
          {bytes(system.installedBytes)} · 可用 {bytes(system.freeBytes)}
        </p>
        <dl>
          {system.installed.map((item) => (
            <div key={item.id}>
              <dt>
                {item.title}
                {item.builtin && <span className="ca-tag">内置</span>}
              </dt>
              <dd>{bytes(item.bytes)}</dd>
            </div>
          ))}
          <div>
            <dt>壁纸下载源</dt>
            <dd>{system.feed ? "已配置" : "未配置"}</dd>
          </div>
        </dl>
      </section>
      <section className="ca-card">
        <h2>
          <Network />
          服务与网络
        </h2>
        <dl>
          <div>
            <dt>当前连接</dt>
            <dd>{secure ? "HTTPS" : "HTTP"}</dd>
          </div>
          <div>
            <dt>服务版本</dt>
            <dd>{system.version}</dd>
          </div>
          <div>
            <dt>本机端口</dt>
            <dd>{system.port} · HTTP</dd>
          </div>
          <div>
            <dt>局域网地址</dt>
            <dd>
              {system.scope === "lan" && system.lanUrl
                ? system.lanUrl
                : "未开启 · 仅本机"}
            </dd>
          </div>
          <div>
            <dt>实时天气</dt>
            <dd>{system.weather ? "已启用" : "已停用"}</dd>
          </div>
        </dl>
        <details>
          <summary>
            如何修改端口和访问范围？
            <ChevronDown size={16} />
          </summary>
          <p>
            在部署配置中用 <code>CUESKY_PORT</code>{" "}
            设置本机端口。局域网使用独立的 HTTPS 地址，设置{" "}
            <code>CUESKY_LAN_IP</code> 与 <code>CUESKY_LAN_PORT</code>{" "}
            后重启服务。使用 Docker 时请同时检查宿主机端口映射。
          </p>
        </details>
      </section>
    </>
  );
}

function Admin({ account, update }) {
  return (
    <div className="ca-admin">
      <div className="ca-title">
        <h1>管理后台</h1>
        <a href="/">
          <House size={17} />
          返回主页
        </a>
      </div>
      <div className="ca-grid">
        <div className="ca-column">
          <section className="ca-card">
            <h2>
              <ShieldCheck />
              访问权限
            </h2>
            <AccessControls account={account} update={update} />
          </section>
        </div>
        <div className="ca-column">
          <SystemInfo secure={account.secure} />
        </div>
      </div>
    </div>
  );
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
    /^\/admin\/?$/.test(location.pathname) ||
    new URLSearchParams(location.search).get("next") === "/admin";
  if (!account.initialized || account.authenticated) {
    return (
      <div className="ca-entry">
        <h1>CueSky</h1>
        <a className="ca-guest" href="/">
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
          location.replace(admin && data.admin ? managePath : "/")
        }
      />
      {account.publicHome && (
        <a className="ca-guest" href="/">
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
        document.title =
          (data.admin
            ? "管理后台"
            : data.initialized
              ? "密码登录"
              : "主页访问") + " · CueSky";
        setAccount(data);
      },
      (err) => setError(err.message),
    );
  }
  useEffect(load, []);
  const View = account?.admin ? Admin : Entry;
  return (
    <main
      className={"ca-ui ca-shell" + (account?.admin ? " ca-management" : "")}
    >
      <Landscape />
      <div className="ca-frame">
        <div className="ca-brand">
          <img src="/mark.svg" alt="" width={44} height={44} />
          CueSky
        </div>
        {account ? (
          <View account={account} update={setAccount} />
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
