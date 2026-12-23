// SPDX-License-Identifier: MPL-2.0
import React, { useEffect, useState } from "react";
import { ExternalLink, Network, Server, Settings2 } from "lucide-react";
import { deviceURL } from "./deviceLinks";
import { appPath } from "./appPath.js";
import "./deviceConnections.css";

const deviceKey = (id) => "cuesky.device-links.v1" + (id ? "." + id : "");
const changed = "cuesky-device-links";
const services = [
  { id: "monitor", name: "VPS 监控", Icon: Server },
  { id: "topology", name: "家庭拓扑", Icon: Network },
];

function readConnections(key) {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(key));
  } catch {
    // Storage can be unavailable. Do not initiate any requests on failure.
  }
  return services.map((service) => {
    const value = saved?.[service.id];
    const href = deviceURL(value?.href, location.origin);
    return { ...service, href, enabled: !!href && value.enabled === true };
  });
}

export function useDeviceConnections(id) {
  const key = deviceKey(id);
  const [connections, set] = useState(() => readConnections(key));
  useEffect(() => {
    function update(event) {
      if (event.type !== "storage" || event.key === null || event.key === key)
        set(readConnections(key));
    }
    window.addEventListener(changed, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(changed, update);
      window.removeEventListener("storage", update);
    };
  }, [key]);
  return connections;
}

function DeviceForm({ id, name, Icon, href, enabled, profileId }) {
  const key = deviceKey(profileId);
  const [address, input] = useState(href);
  const [error, warn] = useState("");
  function save(value, active) {
    const target = deviceURL(value, location.origin);
    if ((value || active) && !target) {
      warn("请填写 HTTPS 或内网 HTTP 地址，勿包含登录信息或使用当前站点。");
      return;
    }
    try {
      const next = {};
      for (const service of readConnections(key)) {
        const entry =
          service.id === id ? { href: target, enabled: active } : service;
        if (entry.href)
          next[service.id] = { href: entry.href, enabled: entry.enabled };
      }
      if (Object.keys(next).length)
        localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    } catch {
      warn("当前浏览器无法保存设置，请检查网站存储权限。");
      return;
    }
    warn("");
    input(target);
    window.dispatchEvent(new Event(changed));
  }
  return (
    <section className="settingsGroup connectionEditor" aria-label={name}>
      <label className="prefRow">
        <span className={"connectionGlyph " + id}>
          <Icon size={17} />
        </span>
        <span>
          {name}
          <small>{enabled ? "已添加到主页导航" : "已关闭"}</small>
        </span>
        <input
          role="switch"
          type="checkbox"
          aria-label={name}
          checked={enabled}
          onChange={() =>
            enabled ? save(href, false) : save(address.trim(), true)
          }
        />
      </label>
      <form
        className="prefRow"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save(address.trim(), true);
        }}
      >
        <input
          aria-label={name + "地址"}
          type="url"
          autoComplete="off"
          spellCheck={false}
          maxLength={2048}
          placeholder="输入服务地址"
          value={address}
          onChange={(event) => {
            input(event.target.value);
            warn("");
          }}
        />
        <button
          type="button"
          className="pill"
          disabled={!address && !href}
          onClick={() => save("", false)}
        >
          清除
        </button>
        <button
          type="submit"
          className="primary"
          disabled={!address.trim() || (enabled && address === href)}
        >
          {enabled ? "保存" : "保存并启用"}
        </button>
      </form>
      {error && <small role="alert">{error}</small>}
    </section>
  );
}

function OperatorLinks() {
  const [links,setLinks]=useState({});
  useEffect(()=>{
    const abort=new AbortController();
    async function load(){
      setLinks({});
      const res=await fetch(appPath("/api/services"),{signal:abort.signal,cache:"no-store",redirect:"error"});
      if (res.ok) setLinks(await res.json());
    }
    const refresh=()=>load().catch(()=>{});
    refresh();
    window.addEventListener("cuesky-account",refresh);
    return ()=>{abort.abort();window.removeEventListener("cuesky-account",refresh)};
  },[]);
  const items=[["monitor","监控"],["topology","家庭拓扑"],["music","音乐库"]]
    .map(([key,title])=>[title,deviceURL(links[key],location.origin)])
    .filter(([,url])=>url);
  return items.length ? <>
    <h3>此服务器的服务 · 仅管理员</h3>
    {items.map(([title,url])=><a className="pill" href={url} key={title}
      target="_blank" rel="noreferrer noopener">{title} <ExternalLink size={15} /></a>)}
  </> : null;
}

export function DeviceSettings({ profileId }) {
  const connections = useDeviceConnections(profileId);
  return (
    <>
      <OperatorLinks />
      <Metrics />
      <Containers />
      <h3>主页导航 · 仅本浏览器</h3>
      {connections.map((service) => (
        <DeviceForm
          profileId={profileId}
          key={service.id + service.href}
          {...service}
        />
      ))}
      <small>
        填写自己的服务地址。打开对应页面时，浏览器会直接连接该服务。
      </small>
    </>
  );
}

export function DevicePage({ connection, configure }) {
  const { name, Icon, href } = connection;
  const mixed = location.protocol === "https:" && href.startsWith("http:");
  return (
    <main className="connectionPage glass">
      <div className="connectionTools">
        <Icon aria-hidden="true" size={20} />
        <h1>{name}</h1>
        <button className="pill" type="button" onClick={configure}>
          <Settings2 size={16} />
          连接设置
        </button>
        <a
          className="pill"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
        >
          <ExternalLink size={16} />
          新窗口打开
        </a>
      </div>
      {mixed ? (
        <p>当前页面使用 HTTPS，请在新窗口打开内网 HTTP 服务。</p>
      ) : (
        <>
          <iframe
            title={name}
            src={href}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
          />
          <small>若服务禁止嵌入或需要登录，请在新窗口打开。</small>
        </>
      )}
    </main>
  );
}

function Metrics() {
  const [sample, set] = useState(null);
  const [message, say] = useState("");
  const [count, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function update() {
      try {
        const response = await fetch(appPath("/api/metrics"), {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(4800),
          ]),
        });
        if ([401, 403, 404].includes(response.status)) {
          set(null);
          say("");
          return;
        }
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!data.at || !data.disk || !data.memory) throw Error();
        set(data);
        say("");
      } catch {
        if (!controller.signal.aborted) say("连接中断，保留上次读数");
      }
      if (!controller.signal.aborted) timer = setTimeout(update, 15000);
    }
    update();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [count]);
  if (!sample) return null;
  const gb = (n) => (n / 1024 ** 3).toFixed(2) + " GiB";
  return (
    <>
      <h3>运行状态 · 只读</h3>
      <section className="settingsGroup" aria-label="运行状态">
        <div className="prefRow">
          <span>
            {sample.container ? "CueSky 容器" : "CueSky 服务"} ·{" "}
            {message ? "状态待确认" : "运行中"}
            <small role="status">
              {message} {new Date(sample.at).toLocaleTimeString()}
            </small>
          </span>
          <button className="pill" onClick={() => refresh((n) => n + 1)}>
            刷新读数
          </button>
        </div>
        <div className="prefRow">
          CPU 使用率
          <span>{sample.cpu == null ? "暂无数据" : sample.cpu + "%"}</span>
        </div>
        <div className="prefRow">
          内存用量
          <span>
            {gb(sample.memory.used)} / {gb(sample.memory.total)}
          </span>
        </div>
        <div className="prefRow">
          数据卷可用
          <span>
            {gb(sample.disk.free)} / {gb(sample.disk.total)}
          </span>
        </div>
        <div className="prefRow">
          网络累计
          <span>
            {sample.network
              ? "收 " +
                gb(sample.network.received) +
                " · 发 " +
                gb(sample.network.sent)
              : "当前平台未提供计数"}
          </span>
        </div>
      </section>
    </>
  );
}

function Containers() {
  const [rows, set] = useState(null);
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const [pending, choose] = useState(null);
  const [code, enter] = useState("");
  const actions = { start: "启动", stop: "停止", restart: "重启" };
  async function run(command) {
    if (busy) return;
    wait(true);
    warn("");
    enter("");
    choose(null);
    try {
      const response = await fetch(appPath("/api/containers"), {
        cache: "no-store",
        redirect: "error",
        ...(command && {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CueSky-Action": "containers",
          },
          body: JSON.stringify(command),
        }),
      });
      if (!command && [401, 403, 404].includes(response.status)) {
        set(null);
        return;
      }
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "无法获取状态");
      set(data.items);
    } catch (e) {
      warn(e.message);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    run();
  }, []);
  if (!rows && !error) return null;
  return (
    <>
      <h3>Docker 容器</h3>
      <section className="settingsGroup" aria-label="Docker 容器">
        <div className="prefRow">
          <span>已授权的容器</span>
          <button className="pill" disabled={busy} onClick={() => run()}>
            刷新容器
          </button>
        </div>
        {error && (
          <div className="prefRow" role="alert">
            {error}
          </div>
        )}
        {rows?.map((item) => (
          <div key={item.id} className="prefRow">
            <span>
              {item.name}
              <small>
                {item.state === "unknown" ? "无法确认状态" : item.state}
              </small>
            </span>
            {Object.entries(actions).map(([id, title]) => (
              <button
                key={id}
                className="pill"
                disabled={
                  busy ||
                  item.state === "unknown" ||
                  (id === "start"
                    ? item.state === "running"
                    : item.state !== "running")
                }
                onClick={() => {
                  enter("");
                  choose({ ...item, action: id });
                }}
              >
                {title}
              </button>
            ))}
          </div>
        ))}
        {pending && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run({ id: pending.id, action: pending.action, code });
            }}
          >
            <div className="prefRow">
              确认{actions[pending.action]} {pending.name}？
              {pending.action !== "start" && "这将中断该容器提供的服务。"}
            </div>
            <label className="prefRow">
              独立授权码
              <input
                type="password"
                autoComplete="off"
                value={code}
                maxLength={256}
                onChange={(e) => enter(e.target.value)}
              />
            </label>
            <div className="prefRow">
              <button
                type="button"
                className="pill"
                onClick={() => {
                  choose(null);
                  enter("");
                }}
              >
                取消操作
              </button>
              <button className="pill" disabled={code.length < 24}>
                确认{actions[pending.action]}
              </button>
            </div>
          </form>
        )}
      </section>
    </>
  );
}
