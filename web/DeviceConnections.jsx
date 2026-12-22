// SPDX-License-Identifier: MPL-2.0
import React, { useEffect, useState } from "react";
import { ExternalLink, Network, Server, Settings2 } from "lucide-react";
import { deviceURL } from "./deviceLinks";
import "./deviceConnections.css";

const key = "cuesky.device-links.v1";
const changed = "cuesky-device-links";
const services = [
  { id: "monitor", name: "VPS 监控", Icon: Server },
  { id: "topology", name: "家庭拓扑", Icon: Network },
];

function readConnections() {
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

export function useDeviceConnections() {
  const [connections, set] = useState(readConnections);
  useEffect(() => {
    function update(event) {
      if (event.type !== "storage" || event.key === null || event.key === key)
        set(readConnections());
    }
    window.addEventListener(changed, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(changed, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  return connections;
}

function DeviceForm({ id, name, Icon, href, enabled }) {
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
      for (const service of readConnections()) {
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

export function DeviceSettings() {
  const connections = useDeviceConnections();
  return (
    <>
      <h3>主页导航 · 仅本浏览器</h3>
      {connections.map((service) => (
        <DeviceForm key={service.id + service.href} {...service} />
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
