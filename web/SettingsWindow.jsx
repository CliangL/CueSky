import { postApi, appPath, gatewayLabels } from "./appPath.js";
import { Server, ShieldCheck } from "lucide-react";
import { previewOnly } from "../preview/full/runtime.js";
import { AccessSettings, ProjectContacts } from "./Account";
import { LanSettings } from "./LanSwitch";
import React, { useRef, useState } from "react";
import {
  ArrowUpRight,
  RefreshCw,
  Bookmark,
  CloudSun,
  Cog,
  HardDrive,
  KeyRound,
  Layers,
  MapPin,
  FolderOpen,
  Rss,
  Settings2,
  Sunset,
} from "lucide-react";
import { searchProviders } from "./desktopBackup.js";
import { engines } from "./lib";
import { idleOptions, idleSeconds } from "./desktopIdle";
import { SettingsLayout, useWindowDrag } from "./PanelLayer.jsx";
import { phoneScene, wallpaper } from "./wallpaper";

import { version } from "../package.json";
export const homeVersion = "v" + version;

const sections = [
  [
    [
      "settings",
      "通用",
      Cog,
      "#78818f",
      "桌面 每日一言 内网地址 局域网地址 公网地址 访问地址 独立端口 外网 服务与网络 搜索引擎 管理后台 密码 公开访问 记住密码 登录 闲置 渐隐 自动隐藏",
    ],
    [
      "library",
      "导航与分组",
      Bookmark,
      "#2689f8",
      "收藏 书签 分类 网址 文件夹 导入",
    ],
    ["icons", "图标外观", Settings2, "#9160ed", "图标大小 尺寸 布局 图案 毛玻璃 底板"],
    [
      "look",
      "壁纸与天气",
      CloudSun,
      "#149ddc",
      "背景 壁纸分类 图片 下载 手机 电脑",
    ],
    ["background", "背景预览", Sunset, "#fc8b29", "壁纸 天气 时间 雨雪 风"],
  ],
  [
    [
      "add",
      "添加小组件",
      Layers,
      "#5272df",
      "桌面 卡片 日历 时钟 照片 计时 待办",
    ],
    ["feeds", "RSS 订阅", Rss, "#ff842f", "资讯 聚合 新闻 订阅源"],
    ["media", "媒体文件夹", FolderOpen, "#499ce9", "NAS 目录 音乐文件夹 相册 照片 轮播 扫描 挂载 Docker"],
  ],
  [
    ["devices", "监控与设备", Server, "#208988", "服务 网络 拓扑"],
    [
      "password",
      "访问与密码",
      KeyRound,
      "#78818f",
      "设置密码 更改登录密码 后台",
    ],
    ["systemUpdate", "系统更新", RefreshCw, "#1479e1", "版本 升级 查新 下载 GitHub 项目 仓库 QQ 交流群 群号 反馈"],
    ["backup", "备份与恢复", HardDrive, "#31ad75", "导入 导出 桌面 收藏 同步"],
    ["privacy", "关于与隐私", ShieldCheck, "#377d89", "用户协议 隐私政策 数据 删除 联系 GitHub QQ 交流群"],
  ],
];
export const isSetting = (key) =>
  sections.some((group) => group.some(([id]) => id === key));

export const UpdateContext = React.createContext({});

export function useUpdates() {
  const [state, set] = useState({});
  const [revision, refresh] = React.useReducer(n => n + 1, 0);
  React.useEffect(() => {
    if (previewOnly) return;
    const c = new AbortController();
    let reading = false;
    async function read() {
      if (document.hidden || reading || c.signal.aborted) return;
      reading = true;
      try {
        const res = await fetch(appPath("/api/updates"), { cache:"no-store", redirect:"error",
          signal: AbortSignal.any([c.signal, AbortSignal.timeout(8000)]) });
        if (!res.ok) return;
        const data = await res.json();
        // Each successful poll is a retry opportunity for a previous failed
        // catalogue read, even when the server still reports the same marker.
        if (!c.signal.aborted && data && Object.hasOwn(data, "wallpapers")) set(data);
      } catch { /* Offline and static desktops do not require this endpoint. */ }
      finally { reading = false; }
    }
    read();
    window.addEventListener("online", read);
    document.addEventListener("visibilitychange", read);
    const timer = setInterval(read, 30000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", read);
      document.removeEventListener("visibilitychange", read);
      c.abort();
    };
  }, [revision]);
  const { wallpapers, program } = state;
  const loaded = document.querySelector('script[type="module"][src*="index-"]')?.src.split("/").pop();
  const changed = !!loaded && !!state.clientAsset && loaded !== state.clientAsset;
  const count = wallpapers ? wallpapers.additions + wallpapers.updates : 0;
  return { changed, wallpapers, program, refresh, library: state.library, checked: state, available: count > 0 };
}

export default function SettingsWindow(props) {
  const [zoomed, expand] = useState(false);
  const [peek, showDesktop] = useState(false);
  const expanded = zoomed && !props.compact;
  const { panel, handle } = useWindowDrag(expanded || peek);
  const updates = React.useContext(UpdateContext);
  const visible = previewOnly ? sections.map(group =>
    group.filter(([id]) => !["devices", "password", "systemUpdate", "media"].includes(id)),
  ) : sections;
  return (
    <SettingsLayout
      screen={props}
      {...{ panel, expanded, expand, peek, showDesktop }}
      {...handle}
      sections={visible}
      badge={id => id === "systemUpdate" && updates.program && <b className="wcUpdateCount">1</b>}
      identity={
        <>
          <img src={appPath("/mark.svg?v=cuesky")} alt="" />
          <div>
            <b>CueSky</b>
            <small>{homeVersion}</small>
            {updates.changed && <button type="button" className="pill" onClick={() => location.reload()}>
              新版已就绪，保存后点此刷新
            </button>}
            {updates.program && <small role="status">可更新至 v{updates.program}</small>}
          </div>
        </>
      }
    />
  );
}

export function IdleSetting({ config, settings, busy, mobile }) {
  return (
    <label className="prefRow">
      <span>
        闲置时隐藏桌面
        <small>
          {mobile
            ? "轻触空白处即可恢复"
            : "保留时间、天气和搜索框，移动鼠标即可恢复。"}
        </small>
      </span>
      <select
        aria-label="闲置时隐藏桌面"
        disabled={busy}
        value={idleSeconds(config.idleSeconds)}
        onChange={(e) =>
          settings({ idleSeconds: Number(e.target.value) }, false)
        }
      >
        {idleOptions.map(([seconds, label]) => (
          <option key={seconds} value={seconds}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

function SearchProviders({ d, patch, busy }) {
  const rows = d.searchProviders || [];
  const [error, report] = useState("");
  async function save(e) {
    e.preventDefault();
    const form = e.currentTarget,
      fields = new FormData(form);
    try {
      const name = fields.get("name").trim();
      const entries = searchProviders([
        ...rows,
        { name, template: fields.get("template").trim() },
      ]);
      if (await patch({ searchProviders: entries, engine: name }, false)) {
        form.reset();
        report("");
      }
    } catch {
      report("请使用新名称和含一个 {q} 的 HTTPS 搜索网址，最多 12 个。");
    }
  }
  return (
    <details className="searchProviders">
      <summary>自定义搜索引擎</summary>
      {rows.map((x) => (
        <div className="prefRow" key={x.name}>
          {x.name}
          <button
            className="pill"
            disabled={busy}
            onClick={() =>
              patch(
                {
                  engine: d.engine === x.name ? "Google" : d.engine,
                  searchProviders: rows.filter((r) => r !== x),
                },
                false,
              )
            }
          >
            删除引擎
          </button>
        </div>
      ))}
      <form onSubmit={save}>
        <input required maxLength={24} placeholder="引擎名称" name="name" />
        <input
          required
          placeholder="https://example.com/search?q={q}"
          name="template"
          aria-label="搜索模板"
        />
        <button className="pill" disabled={busy}>
          添加并使用
        </button>
      </form>
      {error && <small role="alert">{error}</small>}
    </details>
  );
}
export function GeneralSettings({
  push,
  d,
  wallpapers,
  open,
  settings,
  patch,
  busy,
  mobile,
}) {
  const c = d.config || {};
  const current = mobile ? phoneScene(c, wallpapers) : c;
  const path = (mobile && current.mobileWall) || current.wall;
  const title = !path
    ? c.title || "内置壁纸"
    : wallpapers?.find((item) => item.wall === path)?.title || "自定义壁纸";
  return (
    <>
      <div className="settingsGroup currentWall">
        <img src={wallpaper(current, mobile, 960).src} alt="当前壁纸" />
        <div>
          <strong>{title}</strong>
          <small>
            <MapPin size={13} />
            {c.city || "成都"}
          </small>
        </div>
        <button className="pill" disabled={busy} onClick={() => open("look")}>
          更换壁纸…
        </button>
      </div>
      <h3>桌面与搜索</h3>
      <div className="settingsGroup">
        <label className="prefRow">
          默认搜索引擎
          <select
            disabled={busy}
            value={d.engine || "Google"}
            onChange={(e) => patch({ engine: e.target.value }, false)}
          >
            {[
              ...Object.keys(engines),
              ...(d.searchProviders || []).map((x) => x.name),
            ].map((key) => (
              <option key={key}>{key}</option>
            ))}
          </select>
        </label>
        <SearchProviders d={d} patch={patch} busy={busy} />
        <IdleSetting config={c} settings={settings} busy={busy} mobile={mobile} />
        <label className="prefRow">
          显示每日一言
          <input
            type="checkbox"
            role="switch"
            checked={c.showDailyQuote !== false}
            disabled={busy}
            onChange={(e) =>
              settings({ showDailyQuote: e.target.checked }, false)
            }
          />
        </label>
      </div>
      <h3>访问方式 · 仅本浏览器</h3>
      <div className="settingsGroup" style={{ paddingInline: 15 }}>
        <LanSettings />
      </div>
      {!previewOnly && <AccessSettings general {...{busy, push}} />}
    </>
  );
}

const updateResults = {
  disconnected: "更新服务连接中断，请先核对当前运行版本。",
  restored: "更新未通过检查，已恢复原版本和数据。",
  rejected: "发行版本已变化或暂时无法核验，请重新检查。",
  failed: "更新未完成，请检查原服务和宿主机的升级记录。",
  manual: "自动恢复未完成。已保留备份，请检查宿主机升级锁。",
  success: "版本切换完成，服务运行正常。",
};
async function updateRequest(body, signal) {
  const res = body ? await postApi("/api/system-update", body, { signal })
    : await fetch(appPath("/api/system-update"), { cache:"no-store", redirect:"error", signal });
  if (res.status === 403 || res.status === 401) return {login:true};
  if (res.status === 404) return {legacy:true};
  const data = await res.json();
  if (!res.ok) throw Error(data.error || "暂时无法更新");
  if (!data.enabled && !data.managed && res.headers.get("X-CueSky-Preview") === "1")
    return { ...data, preview: true };
  return data;
}

export function SystemUpdate() {
  const [data,setData] = useState(null);
  const [pending,setPending] = useState(false);
  const [error,setError] = useState("");
  const [confirm,setConfirm] = useState(null);
  const current = React.useContext(UpdateContext);
  const job = useRef(null);
  const busy = pending || !!data?.busy;
  React.useEffect(() => {
    if (pending) return;
    const c = new AbortController();
    let timer;
    async function read() {
      try {
        const next = await updateRequest(null, c.signal);
        if (c.signal.aborted) return;
        const j = job.current;
        if (j && (next.legacy || next.login || (next.version === j.version && !next.busy))) {
          window.location.reload();
          return;
        }
        if (j && !next.busy && !next.result && !next.connected && !next.login) {
          // Wait for the host to report recovery if startup failed.
          if (Date.now()-j.start < 90000) return;
        }
        if (!next.busy) job.current = null;
        setConfirm(choice => !next.busy && choice?.version === next.latest ? choice : null);
        setError("");
        setData(next);
      } catch {
        if (!c.signal.aborted && (!job.current || Date.now()-job.current.start > 180000))
          setError("暂时无法连接更新服务，请检查安装主机。");
      } finally {
        if (!c.signal.aborted) timer = setTimeout(read, job.current ? 1400 : 6000);
      }
    }
    read();
    return () => { c.abort(); clearTimeout(timer); };
  },[pending]);
  async function run(body) {
    setPending(true); setError(""); setConfirm(null);
    try {
      const next = await updateRequest(body,AbortSignal.timeout(45000));
      if (next.busy) job.current = {...next.busy,start:Date.now()};
      if (body.action === "check" || body.action === "resume") current.refresh?.();
      setData(next);
    } catch (e) {
      setError(e instanceof TypeError ? "连接中断，请稍后核对版本。" : e.message);
    } finally { setPending(false); }
  }
  const host = gatewayLabels(data?.managed);
  const state = data?.busy ? "正在更新，请稍候。服务会短暂重启。"
    : pending ? "正在检查…"
    : data?.login ? "请先设置访问密码并以管理员身份登录。"
    : !data ? "正在读取版本…"
    : data.managed ? host?.status ?? "由外部平台更新"
    : data.legacy ? "当前服务不支持在这里检查更新"
    : data.preview ? "本机预览 · 不检查或安装更新"
    : !data.enabled ? "此安装未启用程序更新检查"
    : data.failed ? "未能连接更新中心，稍后可以重试。"
    : data.latest ? "可更新至 v"+data.latest
    : data.checkedAt ? "已是最新版本" : "尚未检查";
  const date = at => new Date(at).toLocaleString("zh-CN",{hour12:false});
  const manage = data && !data.login && !data.legacy && !data.managed;
  return <div className="systemUpdate">
    <div className="settingsGroup">
      <div className="prefRow">
        <img src={appPath("/mark.svg")} width="46" height="46" alt=""/>
        <div className="updateVersion"><strong>CueSky {homeVersion}</strong>
          <small role="status">{state}</small></div>
        {manage && data.enabled && <button type="button" className="pill" disabled={busy}
          onClick={()=>run({action:"check"})}>检查更新</button>}
      </div>
      <a className="prefRow" href={appPath("/credits.txt")} target="_blank" rel="noopener noreferrer">数据与许可 <ArrowUpRight size={16}/></a>
      <ProjectContacts />
      {manage && data.enabled && <label className="prefRow">自动检查程序更新
        <input role="switch" type="checkbox" checked={data.auto} disabled={busy||!data.configurable}
          onChange={e=>run({action:e.target.checked?"resume":"pause"})}/></label>}
    </div>
    {error && <small role="alert">{error}</small>}
    {host && <small>{host.detail}</small>}
    {manage && <>
      {data.checkedAt && <small>上次检查　{date(data.checkedAt)}</small>}
      {data.latest && <a href={"https://github.com/CliangL/CueSky/releases/tag/v"+data.latest}
        target="_blank" rel="noopener noreferrer">查看更新内容 ↗</a>}
      {data.enabled && !data.configurable && <small>自动检查已由安装配置关闭。</small>}
      {!data.enabled && !data.preview && <small>请检查部署时的更新源配置，或从<a href="https://github.com/CliangL/CueSky/releases/latest" target="_blank" rel="noopener noreferrer">正式发行页</a>手动升级。</small>}
      {data.enabled && !data.connected && !data.busy && <small>宿主机更新服务未连接。<a href="https://github.com/CliangL/CueSky/blob/main/community/UPGRADE.md" target="_blank" rel="noopener noreferrer">查看升级指南 ↗</a></small>}
      {!data.busy && data.result && <small role="status">{updateResults[data.result.state]}
        {data.result.backup && "　已备份 "+date(data.result.at)}</small>}
      {confirm ? <div className="settingsGroup updateConfirm">
        <strong>更新至 v{confirm.version}</strong>
        <small>将先备份数据卷，再重启服务。新版本启动失败时将尝试恢复原版本与数据。</small>
        <div className="row"><button type="button" className="pill" onClick={()=>setConfirm(null)}>取消</button>
          <button type="button" disabled={busy||!data.connected} className="primary" onClick={()=>run(confirm)}>
            确认更新</button></div>
      </div> : <div className="row">
        {data.connected && data.latest && <button type="button" className="primary" disabled={busy}
          onClick={()=>setConfirm({action:"install",version:data.latest})}>立即更新</button>}
      </div>}
    </>}
  </div>;
}
