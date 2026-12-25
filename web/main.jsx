import { fastCatalogue, installed as openings } from "./landscape/opening-index.js";
import { publicConfig } from "../preview/full/catalog.js";
import { appPath, appRoute } from "./appPath.js";
import { previews, refreshCatalogue, previewOnly } from "../preview/full/runtime.js";
import { DevicePage, useDeviceConnections } from "./DeviceConnections";
import { Images } from "lucide-react";
import "../preview/full/desktop.css";
import { phoneScene, wallpaper } from "./wallpaper";
import { GalleryActivity } from "./WallpaperCenter";
import { LanButton, NetworkPreference, useLan } from "./LanSwitch";
import cueSkyLogo from "./cuesky.svg?inline";
import GlassTime from "./GlassTime";
import QuoteFooter from "./QuoteFooter";

import { retryWeather, useWeather } from "./useWeather";
import { weatherIcon } from "./WidgetKit";
import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import { preload } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  House,
  Settings,
  ChevronDown,
  Minus,
  Pencil,
  Search,
  Plus,
  Lock,
  ArrowRight,
  Check,
  Expand,
} from "lucide-react";
import { api, pad, uid, valid, engines, readAccount, sessionChanges } from "./lib";
import {
  activeScene, desktopState, layoutSnapshot, applyLayout,
  makeLayout,
  nextIconCell,
  clamp,
  rearrange,
  phoneGrid,
} from "./layout";
import { Widget, useMusic } from "./Widgets";
import { Ambient } from "./Atmosphere";
import Background from "./BackgroundPreview";
import Panels from "./Panels";
import { CityPopover } from "./CityPicker";
import { Categories, SizePicker } from "./GridTools";
import { idleSeconds, useDesktopIdle } from "./desktopIdle";
import { categoryLabel, matchesItem } from "./categories";
import "./style.css";
import "./desktop.css";
import { ItemIcon, shortcutHref, ShortcutTarget } from "./ItemIcon";
import { iconGlassProps } from "./iconGlass";
import "./widgets.css";
import "./iconGlass.css";
import WallpaperPreview from "./WallpaperPreview";
import "./settings.css";
import "./linkCard.css";
import "./homeDesk.css";
import "./phoneDesk.css";
import "./liquidGlass.css";
import Account, { FirstVisit, DesktopSyncChoice } from "./Account.jsx";
const brand = (
  <span className="brand">
    <img src={cueSkyLogo} alt="CueSky" width="751" height="212" />
  </span>
);
function Clock({ live, notice, c }) {
  const [date, set] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => set(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const Icon = weatherIcon(live);
  return (
    <div className="clock">
      <GlassTime value={pad(date.getHours()) + ":" + pad(date.getMinutes())} />
      <div>
        <div className="clockDate">
          {date.toLocaleDateString("zh-CN", { month: "long", day: "numeric" })}{" "}
          {date.toLocaleDateString("zh-CN", { weekday: "short" })}
        </div>
        <span
          className="clockWeather" data-weather-source={live?.source}
          title={
            notice?.detail ||
            (live?.stale
              ? "天气更新暂时中断，显示上次预报"
              : live?.time && "MET Norway · " + live.time.replace("T", " "))
          }
        >
          <Icon
            size={21}
            strokeWidth={1.9}
            className={
              live?.mode === "晴天" && live.is_day !== 0 ? "daySun" : undefined
            }
          />
          <b title={c.city}>{c.city || "杭州"}</b> {live?.mode}{" "}
          {live?.temperature_2m != null
            ? Math.round(live.temperature_2m) + "°"
            : live === undefined
              ? "获取天气…"
              : notice?.label || "暂不可用"}
          {live?.stale && " · 上次"}
          <ChevronDown size={14} />
        </span>
      </div>
    </div>
  );
}

function WeatherButton({ live, notice, current, mobile, settings, busy }) {
  const anchor = useRef(null);
  const [expanded, show] = useState(false);
  return (
    <>
      <button
        ref={anchor}
        className="when"
        title="切换城市"
        aria-haspopup="dialog"
        aria-expanded={expanded}
        onClick={() => {
          if (expanded) return show(false);
          if (notice?.retry) retryWeather(current);
          show(true);
        }}
      >
        <Clock live={live} notice={notice} c={current} />
      </button>
      {expanded && (
        <CityPopover
          mobile={mobile}
          anchor={anchor}
          value={current}
          busy={busy}
          onDismiss={() => show(false)}
          onSelect={({ city, region, lat, lon }) =>
            settings({ city, region, lat, lon }, false)
          }
        />
      )}
    </>
  );
}

// Keep keystrokes local. Rebuilding the desktop layout and weather tree
// for each character competes with the input's next paint.
import { customSearch } from "./desktopBackup.js";
function Finder({ ref, items, link, engine, onEngine, providers=[] }) {
  const [query, search] = useState("");
  const input = useRef(null);
  React.useImperativeHandle(
    ref,
    () => ({
      focus: () => input.current?.focus(),
      clear: () => search(""),
    }),
    [],
  );
  const needle = query.trim().toLowerCase();
  const matches = [];
  if (needle) {
    for (const i of items) {
      if (matchesItem(i, needle)) matches.push(i);
      if (matches.length === 6) break;
    }
  }
  return (
    <div
      className="finder"
      onKeyDown={(e) => {
        if (
          e.nativeEvent.isComposing ||
          !matches.length ||
          !["ArrowDown", "ArrowUp"].includes(e.key)
        )
          return;
        const targets = [
          input.current,
          ...e.currentTarget.querySelectorAll(".results .shortcut"),
        ];
        const index = targets.indexOf(e.target);
        if (index < 0) return;
        e.preventDefault();
        targets[
          (index + (e.key === "ArrowDown" ? 1 : -1) + targets.length) %
            targets.length
        ].focus();
      }}
    >
      <form
        className="glass search"
        onSubmit={(e) => {
          e.preventDefault();
          if (engine === "站内") {
            // Use the actual shortcut, including LAN preference and in-page destinations.
            e.currentTarget.parentElement
              .querySelector(".results .shortcut")
              ?.click();
            return;
          }
          if (query)
            window.open(
              valid(query)
                ? query
                : customSearch(providers,engine,query) ?? engines[engine] + encodeURIComponent(query),
              "_blank",
              "noopener",
            );
          search("");
        }}
      >
        <Search size={20} />
        <input
          placeholder="搜索收藏或输入网址"
          aria-label="搜索"
          value={query}
          ref={input}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="搜索引擎"
          value={engine}
          onChange={(e) => onEngine(e.target.value)}
        >
          {[...Object.keys(engines),...providers.map(x=>x.name)].map((i) => (
            <option key={i}>{i}</option>
          ))}
        </select>
        <ChevronDown className="engineChevron" aria-hidden="true" size={14} />
        <kbd>{/Mac/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd>
      </form>
      {matches.length > 0 && (
        <div className="glass results">
          {matches.map((i) => (
            <div onClick={() => search("")} key={i.id}>
              {link(i, false, true)}
            </div>
          ))}
        </div>
      )}
      {engine === "站内" && needle && !matches.length && (
        <div className="glass results" role="status">
          没有匹配的收藏
        </div>
      )}
    </div>
  );
}

function deskScroller() {
  return getComputedStyle(document.body).getPropertyValue("--phone-extent")
    ? document.body : document.scrollingElement;
}

const phoneViewport = matchMedia(
  "(max-width: 767px), (pointer: coarse) and (hover: none), (horizontal-viewport-segments: 2), (vertical-viewport-segments: 2)",
);
import { syncDesktop, desktopMode, chooseDesktopMode } from "../preview/full/runtime.js";
// Keep the preview separate from saved desktop settings and live weather.
// The regular controls already start at the cloudy summer sunset.
function usePublicModal() {
  const [linked, setLinked] = useState(() => previews.linked(location.hash));
  const [modal, open] = useState(linked ? "background" : "");
  useEffect(() => {
    function sync() {
      const next = previews.linked(location.hash);
      if (!next && !linked) return;
      setLinked(next);
      open(next ? "background" : "");
    }
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [linked]);
  function exitPreview() {
    if (linked) {
      if (location.hash === linked.previewHash)
        history.replaceState(
          history.state,
          "",
          location.pathname + location.search,
        );
      setLinked(null);
    }
    open("");
  }
  function refreshLink() {
    if (!linked) return;
    const fresh = previews.linked(location.hash);
    setLinked(fresh);
    if (!fresh) open("");
  }
  return [modal, open, linked, exitPreview, refreshLink];
}

function Desktop({ initial, locked }) {
  const [sync,setSync]=useState({});
  const [d, set] = useState(() => {
      // Only the signed-in settings panel needs the server's catalog. Keep
      // it out of editable state, previews and every subsequent PUT.
      if (!initial.config?.wallpapers) return desktopState(initial);
      const { wallpapers, ...config } = initial.config;
      return desktopState({ ...initial, config });
    }),
    [wallpapers, listWallpapers] = useState(initial.config?.wallpapers),
    [page, go] = useState(0),
    [mobile, setMobile] = useState(phoneViewport.matches),
    [modal, open, linkedScene, exitPreview, refreshLink] = usePublicModal(),
    [edit, mode] = useState(false),
    [tab, pick] = useState("常用"),
    [preview, previewWeather] = useState(null),
    [msg, toast] = useState(""),
    [busy, wait] = useState(false),
    [width, measure] = useState(innerWidth),
    [moving, move] = useState(null),
    [joining, merge] = useState(""),
    [picker, sizeMenu] = useState(null),
    [selected, highlight] = useState(""),
    [draft, base] = useState(null);
  const board = useRef(null),
    drag = useRef(null),
    timeout = useRef(null),
    box = useRef(null),
    swallow = useRef(false);
  const notify = (t) => {
    toast(t);
    clearTimeout(timeout.current);
    timeout.current = setTimeout(() => toast(""), 3600);
  };
  const network = useLan(d);
  const connections = useDeviceConnections(d.profileId || (d.ownerDesktop ? "owner" : ""));
  const connection = connections[page - 1];
  useEffect(() => {
    if (page && !connection?.enabled) go(0);
  }, [page, connection]);
  const m = useMusic(d, notify),
    c = d.config || {},
    place = preview || c,
    { live, notice } = useWeather(place.lat, place.lon),
    [hour,setHour]=useState(()=>new Date().getHours()),
    current = React.useMemo(() => {
      const scene = preview || activeScene(c, wallpapers, live, hour);
      return mobile ? phoneScene(scene, wallpapers) : scene;
    }, [preview, mobile, c, wallpapers, live, hour]),
    widgets = mobile ? [] : d.widgets,
    device = mobile ? "phone" : width <= 970 ? "tablet" : "desk",
    key = device + "-" + tab;
  useEffect(()=>{
    if (!c.autoScenes) return;
    const check=()=>setHour(new Date().getHours());
    check();
    const id=setInterval(check,15000);
    document.addEventListener("visibilitychange",check);
    return ()=>{clearInterval(id);document.removeEventListener("visibilitychange",check)};
  },[c.autoScenes]);
  useDesktopIdle(
    page || edit || modal || busy || msg ? 0 : idleSeconds(c.idleSeconds),
  );
  useLayoutEffect(() => {
    // Consume the shortcut only after the catalogue opened successfully.
    const url = new URL(location.href);
    const panel = url.searchParams.get("panel");
    if (panel !== "wallpapers" && panel !== "management") return;
    url.searchParams.delete("panel");
    history.replaceState(history.state, "", url);
    open(panel === "management" ? { type: "management", back: "settings" } : "look");
  }, []);
  useEffect(() => {
    const update = () => setMobile(phoneViewport.matches);
    phoneViewport.addEventListener("change", update);
    return () => phoneViewport.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (mobile) open((v) => (["add", "widget"].includes(v.type || v) ? "" : v));
  }, [mobile]);
  useEffect(() => {
    resetTools();
  }, [key, page]);
  useLayoutEffect(() => {
    if (!board.current) return;
    if (mobile) measure(board.current.getBoundingClientRect().width);
    const watch = new ResizeObserver(([e]) => measure(e.contentRect.width));
    watch.observe(board.current);
    return () => watch.disconnect();
  }, [page, mobile]);
  useEffect(() => {
    function keys(e) {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (modal) {
        if ((e.metaKey || e.ctrlKey) && e.key === "k") e.preventDefault();
        if (e.key === "Escape" && modal !== "background")
          open(modal.back || "");
        return;
      }
      if (e.key === "Escape") {
        open("");
        sizeMenu(null);
        merge("");
        box.current?.clear();
      }
      if (box.current && (e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        box.current?.focus();
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [modal]);
  useEffect(() => {
    if (!d.profileId && !d.ownerDesktop) return;
    const verify = async () => {
      const account = await readAccount();
      if (account && (d.profileId ? account.memberId !== d.profileId : !account.authenticated || account.memberId)) location.reload();
    };
    const timer = setInterval(verify, 15000);
    document.addEventListener("visibilitychange",verify);
    return () => {clearInterval(timer);document.removeEventListener("visibilitychange",verify);};
  }, [d.profileId, d.ownerDesktop]);
  const [modeChanged, markChanged] = useState(false);
  useEffect(() => {
    if (!d.syncMode) return;
    const changed = () => {
      if (desktopMode() !== d.syncMode) { markChanged(true); setSync({}); }
    };
    changed();
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [d.syncMode]);
  function chooseSync(mode) {
    if (busy || edit || modeChanged) return;
    try {
      chooseDesktopMode(d, mode);
      location.reload();
    } catch (error) { notify(error.message); }
  }
  const liveState=useRef(null);
  liveState.current={d,edit,busy,modal};
  async function refreshDesktop(choice) {
    const ready=()=>liveState.current.d===d && !liveState.current.edit && !liveState.current.busy &&
      (!liveState.current.modal || choice || d._sync?.dirty);
    if (!ready() || !d._sync) return;
    const result=await syncDesktop(d,choice,ready);
    if(!result || liveState.current.d!==d) return;
    setSync({notice:result.notice, conflict:result.conflict});
    if(result.state) {
      const {wallpapers,...config}=result.state.config;
      const next=desktopState({...result.state,config});
      set(next);
      if(!["全部","常用",...next.groups].includes(tab)) pick("常用");
    }
  }
  useEffect(()=>{
    if(d.syncMode !== "enabled" || modeChanged || !d._sync || edit || busy) return;
    const check=()=>{if(!document.hidden) refreshDesktop()};
    const id=setInterval(check,4500);
    const timer=setTimeout(check,d._sync?.dirty?120:1500);
    window.addEventListener("online",check);
    document.addEventListener("visibilitychange",check);
    return ()=>{clearInterval(id);clearTimeout(timer);window.removeEventListener("online",check);document.removeEventListener("visibilitychange",check)};
  },[d,busy,edit,modal,modeChanged]);
  async function save(data, done) {
    if (busy) return false;
    wait(true);
    try {
      const { version,_sync } = await api("state", data, "PUT");
      set({ ...data, version,_sync });
      done?.();
      return true;
    } catch (e) {
      notify(e.message);
      return false;
    } finally {
      wait(false);
    }
  }
  const patch = (p, close = true) => {
    const next = { ...d, ...p };
    if (edit) {
      if (p.items || p.groups || (p.widgets && p.widgets.length !== d.widgets.length)) clearHistory();
      set(next);
      if (close) open("");
      return true;
    }
    return save(next, () => {
      if (close) open("");
    });
  };
  const settings = (part, close) => patch({ config: { ...c, ...part } }, close);
  const start = () => {
    box.current?.clear();
    clearHistory();
    base({ data: d, tab });
    mode(true);
    highlight("");
    open("");
  };
  const finish = () =>
    save(d, () => {
      mode(false);
      resetTools();
      notify("桌面布局已保存");
    });
  const cancel = () => {
    set(draft.data);
    mode(false);
    resetTools();
    pick(draft.tab);
  };
  const inCategory = (i) =>
    tab === "全部" || (tab === "常用" ? i.pin : i.group === tab);
  const visible = d.items.filter(inCategory);
  const entries = [];
  for (const item of visible)
    if (!item.folder) entries.push(item);
    else if (!entries.some((i) => i.id === item.folder))
      entries.push({
        id: item.folder,
        name: item.folderName || "文件夹",
        items: d.items.filter((i) => i.folder === item.folder),
      });
  const saved = d.grids?.[key];
  const grid = makeLayout(
    width,
    entries,
    widgets,
    mobile ? phoneGrid(saved, d.widgets, d.locks) : saved,
    d.locks,
    { mobile, centered: !mobile, style: !mobile ? d.groupStyles?.[tab] : undefined },
  );
  const shown = moving?.next
    ? rearrange(grid, moving.id, moving.next, d.locks)
    : grid;
  const addCell = edit ? nextIconCell(grid) : null;
  const selectedItem = entries.find((i) => i.id === selected);
  const selectedWidget = widgets.find((w) => w.id === selected);
  const selectedBox = shown.cells[selected];
  const resetTools = () => {
    highlight("");
    sizeMenu(null);
    merge("");
    move(null);
    drag.current = null;
  };
  const [past,remember] = useState([]);
  const [future,replay] = useState([]);
  function clearHistory(){remember([]); replay([])}
  function arrange(next) {
    if (next.items.length!==d.items.length) clearHistory();
    else {remember(list=>[...list.slice(-49),layoutSnapshot(d)]); replay([])}
    set(next);
  }
  function travel(forward){
    const from=forward?future:past;
    if (!from.length || busy || moving) return;
    (forward?remember:replay)(list=>[...list,layoutSnapshot(d)]);
    (forward?replay:remember)(from.slice(0,-1));
    set(applyLayout(d,from.at(-1)));
    resetTools();
  }
  useEffect(()=>{
    if (!edit || modal) return;
    function shortcut(e){
      if ((!e.metaKey&&!e.ctrlKey)||e.key.toLowerCase()!=="z"||e.target.closest("input,textarea,[contenteditable]")) return;
      e.preventDefault();travel(e.shiftKey)
    }
    window.addEventListener("keydown",shortcut);
    return ()=>window.removeEventListener("keydown",shortcut)
  });
  function store(next, extra = {}) {
    arrange({
      ...d,
      ...extra,
      grids: { ...d.grids, [key]: { cols: next.cols, cells: next.cells } },
    });
  }
  function addAtEnd(row) {
    const items = [...d.items, row];
    if (inCategory(row)) {
      // Commit the previewed slot to this draft only, even on an auto layout.
      store(
        { cols: grid.cols, cells: { ...grid.cells, [row.id]: addCell } },
        { items },
      );
      open("");
    } else {
      // A different category or an unpinned shortcut can leave the current view.
      patch({ items });
      pick(row.group);
    }
    resetTools();
  }
  function newLink() {
    open({
      type: "link",
      group: tab,
      addAtEnd: addCell ? addAtEnd : undefined,
    });
  }
  function resize(span) {
    const target = picker.id,
      next = rearrange(grid, target, span, d.locks);
    if (next === grid) return notify("此处有锁定项目，请先移动卡片或解锁");
    store(next);
    sizeMenu(null);
  }
  function sizeButton(e, id) {
    e.stopPropagation();
    sizeMenu({ id, rect: e.currentTarget.getBoundingClientRect() });
    highlight(id);
  }
  function folderWith(id) {
    const target = entries.find((i) => i.id === id);
    if (!target || id === joining || d.locks?.[id]) return merge("");
    if (target.items?.length >= 4) return notify("文件夹最多放四个图标");
    const folder = target.items ? target.id : uid();
    const items = d.items.map((i) =>
      [joining, id].includes(i.id)
        ? { ...i, folder, folderName: target.items ? target.name : "文件夹" }
        : i,
    );
    const cells = { ...grid.cells, [folder]: grid.cells[id] };
    delete cells[joining];
    if (folder !== id) delete cells[id];
    store({ ...grid, cells }, { items });
    merge("");
    highlight(folder);
  }
  useEffect(() => {
    const abortDrag = () => {
      if (drag.current) {
        swallow.current = true;
        drag.current = null;
        move(null);
      }
    };
    const interrupt = (e) => { if (!e.isPrimary) abortDrag(); };
    window.addEventListener("blur", abortDrag);
    window.addEventListener("pointerdown", interrupt, true);
    return () => {
      window.removeEventListener("blur", abortDrag);
      window.removeEventListener("pointerdown", interrupt, true);
    };
  }, [tab, page, edit, width, modal]);
  function removeBlock(id) {
    const entry = entries.find(i => i.id === id);
    const widget = widgets.find(w => w.id === id);
    if (!edit || d.locks?.[id] || (!widget && !entry)) return;
    if (!confirm(entry?.items
      ? "解散「" + entry.name + "」？其中的网址会保留。"
      : "删除「" + (entry?.name || widget?.kind) + "」？")) return;
    const without = rows => {
      const copy = { ...rows };
      delete copy[id];
      return copy;
    };
    const grids = Object.fromEntries(Object.entries(d.grids || {}).map(([name, layout]) =>
      [name, { ...layout, cells: without(layout.cells) }]));
    const changes = widget ? { widgets: d.widgets.filter(w => w.id !== id) }
      : { items: entry.items
        ? d.items.map(i => i.folder === id ? { ...i, folder: null } : i)
        : d.items.filter(i => i.id !== id) };
    patch({ ...changes, grids, locks: without(d.locks) }, false);
    resetTools();
  }
  function groupAt(e) {
    const rail = document.elementsFromPoint(e.clientX, e.clientY)
      .find(node => node.closest(".categoryDock"));
    if (!rail) return null;
    const group = rail.closest("button[data-category]")?.dataset.category;
    // The all-items tab has no membership of its own.
    return group === "常用" || d.groups.includes(group) ? group : "";
  }
  function assignGroup(id, group) {
    if (!group || d.locks?.[id]) return;
    const items = d.items.map(i => i.id === id || i.folder === id
      ? (group === "常用" ? { ...i, pin: true } : { ...i, group })
      : i);
    patch({ items }, false);
    resetTools();
    notify((group === "常用" ? "已加入" : "已移至") + "「" + categoryLabel(d, group) + "」");
  }
  function down(e, id) {
    if (!edit || e.button !== 0 || !e.isPrimary) return;
    swallow.current = false;
    if (e.target.closest(".editbtn, .scale") || joining || d.locks?.[id]) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    highlight(id);
    const scroller = deskScroller();
    drag.current = {
      id,
      scroller,
      pointer: e.pointerId,
      x: e.clientX,
      y: e.clientY + scroller.scrollTop,
      origin: grid.cells[id],
      cols: grid.cols,
    };
  }
  function motion(e) {
    const p = drag.current;
    if (!p || e.pointerId !== p.pointer || p.cols !== grid.cols) return;
    const dx = e.clientX - p.x,
      dy = e.clientY + p.scroller.scrollTop - p.y;
    if (!p.moved && Math.hypot(dx, dy) < 5) return;
    p.moved = true;
    const group = grid.icons.includes(p.id) ? groupAt(e) : null;
    if (group !== null) {
      p.next = null;
      move({ id: p.id, group });
      const list = document.querySelector(".categoryDock aside > div");
      if (list) {
        const rect = list.getBoundingClientRect();
        if (e.clientY < rect.top + 12) list.scrollBy(0, -8);
        else if (e.clientY > rect.bottom - 12) list.scrollBy(0, 8);
      }
      return;
    }
    const next = {
      x: clamp(
        p.origin.x + Math.round(dx / grid.pitch),
        0,
        grid.cols - p.origin.w,
      ),
      y: clamp(p.origin.y + Math.round(dy / grid.pitch), 0, grid.rows + 1),
    };
    if (e.clientY > innerHeight - 36) p.scroller.scrollBy(0, 16);
    if (e.clientY < 30) p.scroller.scrollBy(0, -16);
    if (p.next?.x === next.x && p.next?.y === next.y) return;
    p.next = next;
    move({ id: p.id, next });
  }
  function up(e) {
    const p = drag.current;
    if (!p || p.pointer !== e.pointerId) return;
    drag.current = null;
    move(null);
    if (!p.moved) return;
    // A touch click can arrive well after pointerup. The next press resets this.
    swallow.current = true;
    if (p.cols !== grid.cols) return;
    const group = grid.icons.includes(p.id) ? groupAt(e) : null;
    if (group !== null) return assignGroup(p.id, group);
    if (!p.next) return;
    const next = rearrange(grid, p.id, p.next, d.locks);
    if (next === grid) return notify("该位置有锁定项目");
    store(next);
  }
  function block(id, content, options = {}) {
    const [x, y, w, h] = shown.loc[id],
      span = shown.cells[id];
    const active = selected === id && edit,
      icon = options.icon;
    return (
      <div
        key={id}
        data-box={id}
        data-size={shown.presets[id]}
        data-cell={[span.x, span.y, span.w, span.h].join(",")}
        className={
          "bloc " +
          (icon ? "tile " : "card ") +
          (edit ? "editable " : "") +
          (active ? "chosen " : "") +
          (moving?.id === id ? "held " : "") +
          (d.locks?.[id] ? "stationary " : "") +
          (joining && icon && id !== joining ? "target" : "")
        }
        style={{
          left: x,
          top: y,
          width: w,
          height: h,
          "--sz": shown.sz + "px",
          zIndex: moving?.id === id ? 50 : active ? 40 : undefined,
        }}
        onPointerDown={(e) => down(e, id)}
        onContextMenu={(e) => {
          if (mobile && icon && edit) e.preventDefault();
        }}
        onPointerMove={motion}
        onPointerUp={up}
        onPointerCancel={() => {
          drag.current = null;
          move(null);
          swallow.current = true;
        }}
        onClickCapture={(e) => {
          if (edit && swallow.current && e.detail !== 0) {
            swallow.current = false;
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (edit && !e.target.closest(".editbtn,.scale")) {
            e.preventDefault();
            e.stopPropagation();
            if (joining) return folderWith(id);
            highlight(id);
            if (!d.locks?.[id]) options.action?.();
          }
        }}
      >
        <div className="inside" inert={edit}>
          {content}
        </div>
        {edit && (
          <>
            {/* A separate native touch target keeps the browser from snapping
                taps on the icon to the adjacent minus button. */}
            <button
              className="editFace"
              type="button"
              aria-label={(joining ? "合并到" : d.locks?.[id] ? "选择" : "编辑") +
                (entries.find(i => i.id === id)?.name || widgets.find(w => w.id === id)?.kind || "项目")}
              onKeyDown={e => {
                if (e.key === "F2") { e.preventDefault(); e.currentTarget.click(); }
              }}
            />
            {options.action && !joining && !d.locks?.[id] && (
              <button
                className="editbtn"
                type="button"
                aria-label={"删除" + (entries.find(i => i.id === id)?.name || widgets.find(w => w.id === id)?.kind || "项目")}
                onClick={() => removeBlock(id)}
              >
                <Minus size={15} strokeWidth={3} />
              </button>
            )}
            {active && !icon && !d.locks?.[id] && (
              <button
                type="button"
                aria-label="调整尺寸"
                className="scale"
                onClick={(e) => sizeButton(e, id)}
              >
                <Expand size={16} />
              </button>
            )}
            {d.locks?.[id] && <Lock className="pinned" size={16} />}
          </>
        )}
      </div>
    );
  }
  const glassProps = iconGlassProps(
    modal?.type === "icons" ? modal.icons : c.iconGlass,
  );
  const configureLink = (item) => open({ type: "link", item });
  // A direct preview covers the desktop. Only defer hidden icon images
  // during its first paint; exiting the preview always restores them now.
  const [holdIcons, hold] = useState(() => {
    if (!linkedScene || phoneViewport.matches) return false;
    const map = linkedScene.wall ? linkedScene.wallSky : linkedScene.alpine;
    return !!openings?.[map?.revision]?.length;
  });
  useEffect(() => {
    if (!holdIcons) return;
    const release = () => hold(false);
    const timer = setTimeout(release, 1200);
    const root = document.getElementById("root");
    const observer = new MutationObserver(() => {
      if (root.dataset.sunrise !== "") release();
    });
    observer.observe(root, { attributes: true, attributeFilter: ["data-sunrise"] });
    if (!linkedScene || root.dataset.sunrise !== "") release();
    return () => { clearTimeout(timer); observer.disconnect(); };
  }, [holdIcons, linkedScene]);
  function link(i, kid = false, searchResult = false) {
    return (
      <ShortcutTarget
        key={i.id}
        item={i}
        className={
          "shortcut " +
          (kid ? "kid" : "") +
          (searchResult ? " wide" : "")
        }
        href={shortcutHref(i, network.route(i))}
        onConfigure={configureLink}
      >
        <ItemIcon
          item={searchResult ? { ...i, searchResult } : i}
          deferImage={holdIcons && !!linkedScene && !searchResult}
          desktop
          glass={!!glassProps["data-icon-glass"]}
        />
        {!kid && <span>{i.name}</span>}
      </ShortcutTarget>
    );
  }
  const widget = (w, size = shown.presets[w.id]) =>
    (
      <Widget
        feeds={d.feeds}
        open={open}
        m={m}
        size={size}
        onConfigure={configureLink}
        data={{ ...d, route: network.route, config: { ...c, lan: network.lan } }}
        w={w}
        update={(v) =>
          patch(
            {
              widgets: d.widgets.map((x) =>
                x.id === w.id ? { ...x, ...v } : x,
              ),
            },
            false,
          )
        }
      />
    );
  const panelProps = {
    d,
    chooseSync,
    wallpapers,
    async libraryChanged() {
      const { catalog, version } = await refreshCatalogue();
      refreshLink();
      listWallpapers(catalog.wallpapers);
      const reconcile = (config) => {
        const { wallpapers, ...next } = publicConfig(config, catalog);
        return next;
      };
      set((old) => ({
        ...old,
        version: version === old.version + 1 ? version : old.version,
        config: reconcile(old.config),
      }));
      return reconcile;
    },
    cols: grid.cols,
    previewWeather,
    open,
    modal,
    notify,
    patch,
    m,
    locked,
    mobile,
    settings,
    edit,
    pick,
    tab,
    busy,
  };
  // On a phone the edit controls replace the search bar, so a long
  // press keeps the icon directly under the user's finger.
  const phoneEdit = mobile && edit && !page;
  const pages = [{ name: "主页", Icon: House, enabled: true }, ...connections];
  const toolbar = (
    <header
      className={
        page
          ? "deviceHeader"
          : !edit
            ? "deskHeader deskTop"
            : mobile
              ? "finder phoneEdit"
              : "deskHeader"
      }
    >
      {phoneEdit ? (
        <strong>编辑布局</strong>
      ) : edit ? (
        <>
          {brand}
          <div className="row tool">
            <button className="pill" onClick={() => open("add")}>
              <Plus />
              添加组件
            </button>
          </div>
        </>
      ) : (
        <nav className="glass deviceNav" aria-label="页面导航">
          {pages.map(({ name, Icon, enabled }, i) => {
            if (!enabled) return null;
            return (
              <button
                key={i}
                aria-label={name}
                title={name}
                className={page === i ? "on" : ""}
                aria-current={page === i ? "page" : undefined}
                onClick={() =>
                  i === 0 && !page ? deskScroller().scrollTo(0, 0) : go(i)
                }
              >
                <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
              </button>
            );
          })}
        </nav>
      )}
      <div className="row actions">
        {edit ? (
          <>
            {!mobile && <>
              <button disabled={!past.length || busy} onClick={()=>travel(false)} title="撤销布局 (Ctrl/⌘ Z)">撤销</button>
              <button disabled={!future.length || busy} onClick={()=>travel(true)} title="重做布局 (Ctrl/⌘ Shift Z)">重做</button>
            </>}
            <button className={phoneEdit ? "pill" : undefined} onClick={cancel}>
              取消
            </button>
            <button className="primary" disabled={busy} onClick={finish}>
              <Check size={17} />
              完成
            </button>
          </>
        ) : (
          <>
            {!page && <WallpaperPreview disabled={!!modal} />}
            {!page && <LanButton />}
            {!page && (
              <button
                className="pill"
                title="编辑布局"
                aria-label="编辑布局"
                onClick={start}
              >
                <Pencil size={18} strokeWidth={1.85} aria-hidden="true" />
              </button>
            )}
            <button
              className="pill"
              title="设置"
              aria-label="设置"
              onClick={() => open("settings")}
            >
              <Settings size={20} strokeWidth={1.8} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </header>
  );
  return (
    <NetworkPreference value={network}>
      <GalleryActivity modal={modal} open={open} changed={panelProps.libraryChanged} notify={notify} enabled={!previewOnly}>
      <Background
        config={linkedScene ?? current}
        live={live}
        mobile={mobile}
        saveSet={value=>settings({previewSet:value},false)}
        previewing={modal === "background"}
        exit={exitPreview}
      />
      {m.player}
      {!phoneEdit && toolbar}
      {connection?.enabled ? (
        <DevicePage key={connection.id} connection={connection} configure={() => open("devices")} />
      ) : (
        <main
          className={
            "board homeDesk" +
            (mobile ? " phoneDesk" : "") +
            (edit ? " editing" : "")
          }
          ref={board}
          style={{ "--rail": grid.rail + "px", "--inset": grid.inset + "px" }}
        >
          <section className="homeTop">
            <WeatherButton
              live={live}
              notice={notice}
              current={current}
              mobile={mobile}
              settings={settings}
              busy={busy}
            />
            {phoneEdit ? (
              toolbar
            ) : (
              <Finder
                ref={box}
                items={d.items}
                link={link}
                providers={d.searchProviders}
                engine={d.engine || "Google"}
                onEngine={(engine) => patch({ engine }, false)}
              />
            )}
          </section>
          <div
            className={"desktopBody" + (addCell ? " layoutDraft" : "")}
            {...glassProps}
          >
            <Categories
              editing={edit}
              drop={moving?.group}
              mobile={mobile}
              data={d}
              change={(category) => open({ type: "category", category })}
              tab={tab}
              choose={(g) => {
                pick(g);
                box.current?.clear();
              }}
              add={newLink}
            />
            <div
              className="gridPlane"
              data-tone={!mobile ? d.groupStyles?.[tab]?.tone : undefined}
              style={{
                height:
                  Math.max(1, shown.rows + (edit ? 1 : 0)) * grid.pitch -
                  grid.gap,
                "--step": grid.pitch + "px",
                "--cell": grid.cell + "px",
                "--g": grid.gap + "px",
              }}
            >
              {entries.map((i) =>
                block(
                  i.id,
                  i.items ? (
                    <div className="shortcut">
                      <div className="folder glass">
                        {i.items.filter(inCategory).map((v) => link(v, true))}
                      </div>
                      <span>{i.name}</span>
                    </div>
                  ) : (
                    link(i)
                  ),
                  {
                    icon: true,
                    action: () =>
                      open({ type: i.items ? "folder" : "link", item: i }),
                  },
                ),
              )}
              {addCell && !moving && !joining && (
                <button
                  className="gridAdd shortcut"
                  aria-label="在此添加网址"
                  aria-haspopup="dialog"
                  data-cell={[addCell.x, addCell.y, 1, 1].join(",")}
                  disabled={busy}
                  onClick={newLink}
                  style={{
                    left: addCell.x * grid.pitch,
                    top: addCell.y * grid.pitch,
                    width: grid.cell,
                    height: grid.cell,
                    "--sz": grid.sz + "px",
                  }}
                >
                  <span className="icon">
                    <Plus strokeWidth={1.8} />
                  </span>
                  <span>添加网址</span>
                </button>
              )}
              {widgets.map((w) =>
                block(w.id, widget(w), {
                  action: () => open({ type: "widget", item: w }),
                }),
              )}
            </div>
          </div>
          {mobile && !edit && d.widgets.filter(w => w.kind === "音乐").map(w => (
            <div key={w.id} className="phoneMusic" data-size="m">{widget(w, "m")}</div>
          ))}
          {edit && (
            <div className="editbar glass">
              <span>
                {joining
                  ? "选择另一个图标"
                  : selectedBox
                    ? selectedBox.w + " × " + selectedBox.h
                    : mobile
                      ? "轻点编辑 · 拖动分组"
                      : "点击编辑 · 拖到左侧分组"}
              </span>
              {selectedWidget && !d.locks?.[selected] && (
                <button onClick={(e) => sizeButton(e, selected)}>
                  调整尺寸
                </button>
              )}
              {selectedItem && !selectedItem.items && !d.locks?.[selected] && (
                <button onClick={() => merge(joining ? "" : selected)}>
                  {joining ? "取消合并" : "建文件夹"}
                </button>
              )}
              {selectedBox && !joining && (
                <button
                  onClick={() => {
                    const id = selected;
                    arrange({
                      ...d,
                      locks: { ...d.locks, [id]: !d.locks?.[id] },
                      grids: {
                        ...d.grids,
                        [key]: { cols: grid.cols, cells: grid.cells },
                      },
                    });
                  }}
                >
                  {d.locks?.[selected] ? "解锁" : "锁定"}
                </button>
              )}
              {!joining && (
                <button
                  onClick={() => {
                    const lockedCells = Object.fromEntries(
                      Object.entries(grid.cells).filter(
                        ([id]) => d.locks?.[id],
                      ),
                    );
                    arrange({
                      ...d,
                      grids: {
                        ...d.grids,
                        [key]: Object.keys(lockedCells).length
                          ? { cols: grid.cols, cells: lockedCells }
                          : undefined,
                      },
                    });
                    resetTools();
                  }}
                >
                  重排
                </button>
              )}
            </div>
          )}
          {edit && picker && selectedBox && (
            <SizePicker
              anchor={picker}
              grid={grid}
              apply={resize}
              close={() => sizeMenu(null)}
            />
          )}
        </main>
      )}
      <QuoteFooter
        visible={page === 0 && !edit && c.showDailyQuote !== false}
      />
      {!page && !edit && !modal && !mobile && !c.wall &&
        c.title === "山水校验样例" && !wallpapers?.length && (
        <div className="publicDesktopHint">
          <button type="button" className="firstWallpaper"
            onClick={() => open("look")} aria-label="打开壁纸中心">
            <Images size={20} aria-hidden="true" />
            <span>选择第一套壁纸<small>打开壁纸中心</small></span>
          </button>
        </div>
      )}
      {modal && modal !== "background" && <Panels {...panelProps} />}
      {!modal && !edit && d.syncMode === "ask" && !modeChanged && (
        <aside className="cueSyncPrompt" aria-label="首次同步选择">
          <DesktopSyncChoice d={d} choose={chooseSync} busy={busy} open={open} />
        </aside>
      )}
      {modeChanged && <div className="glass syncStatus" role="status">同步选择已在其他标签页更改，请保存本机编辑后刷新。<button onClick={()=>location.reload()}>刷新</button></div>}
      {!modeChanged && sync.notice && <div className="glass syncStatus" role="status">{sync.notice}
        {sync.conflict === 0 && <button onClick={()=>refreshDesktop({local:true,revision:0})}>重新上传本机桌面</button>}
        {sync.conflict > 0 && <><button onClick={()=>refreshDesktop({local:true,revision:sync.conflict})}>保留本机</button>
        <button onClick={()=>refreshDesktop({local:false,revision:sync.conflict})}>采用账号</button></>}
      </div>}
      {msg && <div className="toast">{msg}</div>}
      </GalleryActivity>
    </NetworkPreference>
  );
}
function App() {
  const [account,setAccount] = useState(null);
  useEffect(()=>{
    const abort = new AbortController();
    function refresh() {readAccount(abort.signal).then(value=>{if(!abort.signal.aborted)setAccount(value)})}
    refresh();
    window.addEventListener("cuesky-account",refresh);
    return ()=>{abort.abort();window.removeEventListener("cuesky-account",refresh)};
  },[]);
  const [d, load] = useState(null);
  useLayoutEffect(() => {
    const lock = () => load(false);
    window.addEventListener("locked", lock);
    api("state")
      .then((state) => {
        // Start the selected full-resolution still before the grid mounts and
        // its icons compete for connections. Never hint a path before login.
        const saved = state.config ?? {};
        const active = previews.linked(location.hash) ?? saved;
        const { wall, wallSky, alpine } = active;
        // Only overlap shared player code, never another scene's bytes.
        if (!phoneViewport.matches && openings?.[(wall ? wallSky : alpine)?.revision] && !fastCatalogue())
          void import("./weatherScene.js").catch(() => {});
        if (!phoneViewport.matches && !wall && /^[a-f0-9]{64}$/.test(alpine?.hash)) {
          const selected = wallpaper(active, false);
          if (!selected.staticMaster)
            preload(selected.original, { as: "image", fetchPriority: "high" });
          // Overlap module loading with the full-size still. The renderer
          // retains control of all capability checks, map downloads and GL.
          if (alpine.resources?.version === 2)
            void import("./landscape/material.js").catch(() => {});
        } else if (!phoneViewport.matches) {
          const master = previews.master(active);
          if (master) preload(appPath(master), { as: "image", fetchPriority: "high" });
        }
        load(state);
      })
      .catch(lock);
    return () => window.removeEventListener("locked", lock);
  }, []);
  return d === null ? (
    <div className="login" aria-busy="true">
      {phoneViewport.matches && <Ambient />}
      {brand}
    </div>
  ) : d ? (
    <>
      <Desktop initial={d} locked={() => load(false)} />
      <FirstVisit account={account} />
    </>
  ) : (
    <button onClick={()=>load()}>读取壁纸目录失败，点击重试</button>
  );
}
const accountPage = /^\/login\/?$/.test(appRoute());
// Session expiry and other tabs must not restore a stale private desktop.
async function verifySession(force=false) {
  const state = await readAccount();
  if (!state) return;
  if (!state.authenticated && !state.memberId && !state.publicHome && !accountPage)
    location.replace(appPath("/login"));
  else if (force || accountPage) location.reload();
}
window.addEventListener("pageshow", (event) => {
  if (event.persisted) verifySession(true);
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !accountPage) verifySession();
});
if (sessionChanges) sessionChanges.onmessage = () => verifySession(true);
createRoot(document.getElementById("root")).render(
  accountPage ? <Account /> : <App />,
);
