import React, {
  useContext,
  useRef,
  useState,
  useEffect,
  createContext,
} from "react";
import { createPortal } from "react-dom";
import { Globe2, Network, RefreshCw, Check, Radar } from "lucide-react";
import { lanPreference, lanOrigin, useLocalRoute } from "./lanTarget";
import "./lanSwitch.css";
const modes = [
  ["auto", "自动", Radar],
  ["lan", "内网", Network],
  ["wan", "外网", Globe2],
];
const key = "home.address.";
const read = (k) => {
  try {
    return localStorage.getItem(key + k);
  } catch {}
};
const write = (k, v) => {
  try {
    localStorage.setItem(key + k, v);
  } catch {}
};
const Lan = createContext(null);
export const NetworkPreference = Lan.Provider;
export function useLan(data) {
  const prefix=data.profileId ? data.profileId+"." : "";
  const [overrides,update]=useState(()=>{
    try { return Object.fromEntries(Object.entries(JSON.parse(read(prefix+"services")||"{}")).filter(([,m])=>modes.some(([v])=>v===m))); }
    catch { return {}; }
  });
  const [mode, select] = useState(() =>
    lanPreference(read(prefix+"mode"), data.config?.lan),
  );
  const [id, choose] = useState(() => read(prefix+"target"));
  const [attempt, retry] = useState(0);
  const [result, report] = useState({});
  const options = React.useMemo(
    () => data.items.filter((i) => i.lan && lanOrigin(i.lan)),
    [data.items],
  );
  const target = options.find((i) => i.id === id) || options[0];
  const origin = lanOrigin(target?.lan);
  const refresh = () => retry((n) => n + 1);
  const check = (mode === "auto" || options.some(i=>overrides[i.id]==="auto")) && target;
  const state = !check
    ? "闲置"
    : result.attempt === attempt && result.origin === origin
      ? result.state
      : "检测中";
  useEffect(() => {
    if (!check) return;
    let worker;
    const done = (ok) => {
      clearTimeout(timer);
      worker?.terminate();
      report({ attempt, origin, state: ok ? "有响应" : "未确认" });
    };
    const timer = setTimeout(() => done(false), 4000);
    try {
      worker = new Worker(
        "/api/lan-test.js",
      );
      worker.onmessage = (e) => done(e.data === true);
      worker.postMessage(origin);
      worker.onerror = (e) => {
        e.preventDefault();
        done(false);
      };
    } catch {
      done(false);
    }
    const again = () => {
      if (!document.hidden) refresh();
    };
    const offline = () => done(false);
    window.addEventListener("online", again);
    window.addEventListener("offline", offline);
    navigator.connection?.addEventListener("change", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearTimeout(timer);
      worker?.terminate();
      window.removeEventListener("online", again);
      window.removeEventListener("offline", offline);
      navigator.connection?.removeEventListener("change", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [!!check, origin, target?.id, attempt]);
  const lan = mode === "lan" || (mode === "auto" && state === "有响应");
  return {
    mode,
    lan,
    options,
    overrides,
    route(item) {return useLocalRoute(item,overrides[item.id],lan,state==="有响应");},
    override(id,mode) {
      const next={...overrides,[id]:mode};
      if(!mode) delete next[id];
      write(prefix+"services",JSON.stringify(next));
      update(next);
    },
    target,
    refresh,
    change(m) {
      write(prefix+"mode", m);
      select(m);
      refresh();
    },
    pick(id) {
      write(prefix+"target", id);
      choose(id);
      refresh();
    },
    hint:
      mode === "auto"
        ? target
          ? state + " · 当前使用" + (lan ? "内网" : "普通") + "地址"
          : "没有可检测的内网地址，使用普通网址。"
        : lan
          ? "优先使用内网地址，未填写时打开普通网址。"
          : "使用普通网址。仅在这个浏览器生效。",
  };
}
export function LanSettings() {
  const s = useContext(Lan);
  return (
    <section className="lanPrefs">
      <div className="lanModes">
        {modes.map(([v, label, Icon]) => (
          <button
            key={v}
            aria-pressed={s.mode === v}
            onClick={() => s.change(v)}
          >
            <Icon size={15} />
            {label}
            {s.mode === v && <Check size={13} />}
          </button>
        ))}
      </div>
      {(s.mode === "auto" || s.options.some(i=>s.overrides[i.id]==="auto")) && (
        <>
          {s.target && (
            <div className="row">
              <select
                aria-label="用于检测的图标"
                value={s.target.id}
                onChange={(e) => s.pick(e.target.value)}
              >
                {s.options.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name || new URL(i.lan).hostname}
                  </option>
                ))}
              </select>
              <button
                onClick={s.refresh}
                title="重新检测"
                aria-label="重新检测"
              >
                <RefreshCw size={16} />
              </button>
            </div>
          )}
          <small>
            只检测一个已保存的局域网图标。地址有响应不代表就是家里的设备。权限或证书受限时可手动切换。
          </small>
        </>
      )}
      <small role="status">{s.hint}</small>
      {!!s.options.length && <details>
        <summary>按服务选择地址</summary>
        {s.options.map(i=><label className="row" key={i.id}>
          <span>{i.name}</span>
          <select aria-label={i.name+" 地址偏好"} value={s.overrides[i.id]||""} onChange={e=>s.override(i.id,e.target.value)}>
            <option value="">跟随全局</option>
            {modes.map(([id,title])=><option key={id} value={id}>{title}</option>)}
          </select>
          <small>{s.route(i)?"内网":"普通"}</small>
        </label>)}
        <small>自动模式共用所选检测目标，无法确认时回到普通网址。</small>
      </details>}
    </section>
  );
}
export function LanButton() {
  const s = useContext(Lan),
    btn = useRef(),
    card = useRef();
  const [pos, place] = useState(null);
  useEffect(() => {
    if (!pos) return;
    const close = (e) => {
      if (!card.current?.contains(e.target) && !btn.current?.contains(e.target))
        place(null);
    };
    const escape = (e) => {
      if (e.key === "Escape") {
        place(null);
        btn.current?.focus();
      }
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("resize", close);
    };
  }, [pos]);
  if (!s) return null;
  const Icon = s.lan ? Network : Globe2;
  const text = (s.mode === "auto" ? "自动 · " : "") + (s.lan ? "内网" : "外网");
  return (
    <>
      <button
        className="lanBtn"
        ref={btn}
        aria-label={"切换网络 · " + text}
        aria-expanded={!!pos}
        title={text + " · 切换网络"}
        onClick={() => {
          const r = btn.current.getBoundingClientRect();
          place(
            pos
              ? null
              : {
                  left: Math.max(10, Math.min(innerWidth - 302, r.right + 14)),
                  bottom: Math.max(
                    10,
                    Math.min(innerHeight - 290, innerHeight - r.bottom),
                  ),
                },
          );
        }}
      >
        <Icon size={18} />
        <span>{text}</span>
        {s.mode === "auto" && <i />}
      </button>
      {pos &&
        createPortal(
          <aside
            ref={card}
            className="lanCard"
            style={pos}
            role="dialog"
            aria-label="访问方式"
          >
            <strong>访问方式</strong>
            <LanSettings />
          </aside>,
          document.body,
        )}
    </>
  );
}
