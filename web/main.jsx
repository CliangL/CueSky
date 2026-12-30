import { useConfirmation, useDesktopHistory, useScheduledScene, useSettingsPreview, WeatherCredit } from "./DesktopControls.jsx";
import { fastCatalogue, installed as openings } from "./landscape/opening-index.js";
import { publicConfig } from "../preview/full/catalog.js";
import { appPath, appRoute } from "./appPath.js";
import { previews, refreshCatalogue, previewOnly } from "../preview/full/runtime.js";
import { DevicePage, deviceConnections } from "./DeviceConnections";
import { Images } from "lucide-react";
import "../preview/full/desktop.css";
import { phoneScene } from "./wallpaper";
import { WallpaperUpdate } from "./WallpaperUpdate";
import { UpdateContext, useUpdates } from "./SettingsWindow";
import { GalleryActivity } from "./WallpaperCenter";
import { LanButton, NetworkPreference, useLan } from "./LanSwitch";
import cueSkyLogo from "./cuesky.svg?inline";
import GlassTime from "./GlassTime";
import QuoteFooter from "./QuoteFooter";

import { retryWeather, useWeather } from "./useWeather";
import { weatherIcon } from "./WidgetKit";
import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  House,
  X,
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
  desktopState,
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
import { iconGlassProps, readIconSize, saveIconSize } from "./iconGlass";
import "./widgets.css";
import "./iconGlass.css";
import WallpaperPreview from "./WallpaperPreview";
import "./settings.css";
import "./linkCard.css";
import "./homeDesk.css";
import "./phoneDesk.css";
import "./liquidGlass.css";
import Account, { FirstVisit } from "./Account.jsx";
const brand = (
  <span className="brand">
    <img src={cueSkyLogo} alt="CueSky" width="751" height="212" />
  </span>
);
function Clock({ live, c }) {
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
        >
          {live && <Icon
            size={21}
            strokeWidth={1.9}
            className={
              live?.mode === "晴天" && live.is_day !== 0 ? "daySun" : undefined
            }
          />}
          <b title={c.city}>{c.city || "杭州"}</b> {live?.mode}{" "}
          {live?.temperature_2m != null ? Math.round(live.temperature_2m) + "°" : "—"}
          {live?.stale && <small>{live.time?.slice(11, 16)}</small>}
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
      <div className="weatherClock">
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
          <Clock live={live} c={current} />
        </button>
        <WeatherCredit data={live} />
      </div>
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
function Finder({ ref, items, link, engine, onEngine, providers=[], commands }) {
  const [query, search] = useState("");
  const [palette, showPalette] = useState(false);
  const [visible, reveal] = useState(false);
  const input = useRef(null);
  const resultId = React.useId();
  const finder = useRef(null);
  useEffect(() => {
    if (!visible) return;
    // Safari may blur the input without focusing a tapped button.
    const outside = (e) => {
      if (finder.current?.contains(e.target)) return;
      reveal(false);
      showPalette(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [visible]);
  const clear = () => {
    search("");
    showPalette(false);
    reveal(false);
  };
  const focus = () => {
    input.current?.focus();
    showPalette(true);
    reveal(true);
  };
  React.useImperativeHandle(ref, () => ({ focus, clear }), []);
  const needle = query.trim().toLowerCase();
  const actions = palette ? commands.filter(([label]) => label.includes(needle)) : [];
  // Preserve explicit web search and direct URLs. The command shortcut
  // adds local actions without ever passing them to a search provider.
  const matches = [];
  if (needle || palette) {
    for (const item of items) {
      if (needle ? matchesItem(item, needle) : item.pin) matches.push(item);
      if (matches.length === (needle ? 6 : 3)) break;
    }
  }
  const list = visible && (actions.length > 0 || matches.length > 0 ||
    (engine === "站内" && !!needle));
  return (
    <div
      className="finder"
      ref={finder}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) {
          reveal(false);
          showPalette(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (list && e.key === "Escape") {
          e.preventDefault();
          input.current.focus();
          clear();
          return;
        }
        if (!list || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
        const targets = [
          input.current,
          ...e.currentTarget.querySelectorAll(".results .shortcut, .results .quickAction"),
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
        role="search"
        className="glass search"
        onSubmit={(e) => {
          e.preventDefault();
          if (palette && actions.length) {
            clear();
            actions[0][2]();
            return;
          }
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
          aria-controls={list ? resultId : undefined}
          aria-keyshortcuts="Control+k Meta+k"
          onFocus={() => reveal(true)}
          onChange={(e) => { search(e.target.value); reveal(true); }}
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
        <button type="button" className="openCommands" aria-label="快捷操作"
          aria-expanded={palette && list} onClick={() => {
            if (palette) { clear(); input.current.focus(); }
            else focus();
          }}>
          <kbd aria-hidden="true">{/Mac/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd>
        </button>
      </form>
      {list && (
        <div className="glass results" id={resultId}>
          {actions.length > 0 && <div className="resultTitle">快捷操作</div>}
          {actions.map(([label, Icon, run]) => (
            <button key={label} type="button" className="quickAction" onClick={() => {
              input.current.focus({ preventScroll: true });
              clear();
              run();
            }}>
              <Icon size={17} aria-hidden="true" />{label}
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          ))}
          {matches.length > 0 && <div className="resultTitle">收藏</div>}
          {matches.map((i) => (
            <div onClick={clear} key={i.id}>
              {link(i, false, true)}
            </div>
          ))}
          {!matches.length && !actions.length && <div role="status">没有匹配的收藏</div>}
        </div>
      )}
    </div>
  );
}

function deskScroller() {
  return getComputedStyle(document.body).getPropertyValue("--phone-extent")
    ? document.body : document.scrollingElement;
}

// Keep a short landscape phone on the compact grid. An attached keyboard
// or a change of pointing device must never change the active layout.
const phoneViewport = matchMedia(
  "(max-width: 767px), (max-width: 960px) and (max-height: 500px)",
);
import { syncDesktop } from "../preview/full/runtime.js";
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
    [panel, go] = useState(null),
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
  const settingsPreview = useSettingsPreview(open);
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
  const connections = deviceConnections(d.deviceLinks);
  // A restored or synced address must never navigate an already open frame.
  const selectedPanel = panel && connections[panel.index - 1];
  const page = selectedPanel?.enabled && selectedPanel.href === panel.href ? panel.index : 0;
  const connection = connections[page - 1];
  useEffect(() => {
    if (panel && !page) go(null);
  }, [panel, page]);
  const m = useMusic(d, notify, p => patch(p, false), modal),
    c = d.config || {},
    place = preview || c,
    { live, notice } = useWeather(place.lat, place.lon),
    current = useScheduledScene(c, wallpapers, live, preview, mobile ? phoneScene : null),
    widgets = mobile ? [] : d.widgets,
    device = mobile ? "phone" : width <= 970 ? "tablet" : "desk",
    key = device + "-" + tab;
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
    if (!d.ownerDesktop) return;
    const verify = async () => {
      const account = await readAccount();
      if (account && !account.authenticated) location.reload();
    };
    const timer = setInterval(verify, 15000);
    document.addEventListener("visibilitychange",verify);
    return () => {clearInterval(timer);document.removeEventListener("visibilitychange",verify);};
  }, [d.ownerDesktop]);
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
    if(!d._sync || edit || busy) return;
    const check=()=>{if(!document.hidden) refreshDesktop()};
    const id=setInterval(check,4500);
    const timer=setTimeout(check,d._sync?.dirty?120:1500);
    window.addEventListener("online",check);
    document.addEventListener("visibilitychange",check);
    return ()=>{clearInterval(id);clearTimeout(timer);window.removeEventListener("online",check);document.removeEventListener("visibilitychange",check)};
  },[d,busy,edit,modal]);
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
  const [iconSize, setIconSize] = useState(readIconSize);
  const previewSize = modal?.type === "icons" ? modal.iconSize ?? iconSize : iconSize;
  const saved = d.grids?.[key];
  const grid = makeLayout(
    width,
    entries,
    widgets,
    mobile ? phoneGrid(saved, d.widgets, d.locks) : saved,
    d.locks,
    { mobile, centered: !mobile, style: mobile ? undefined :
      { ...d.groupStyles?.[tab], iconSize: previewSize } },
  );
  const shown = moving?.next
    ? rearrange(grid, moving.id, moving.next, d.locks)
    : grid;
  const gridPlane = useRef(null);
  const lastGroup = useRef(tab);
  useLayoutEffect(() => {
    const plane = gridPlane.current;
    const changed = lastGroup.current !== tab;
    lastGroup.current = tab;
    if (!changed || !plane || edit || !plane.animate ||
        matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Keep media and input components mounted. Stagger only a bounded
    // number of shortcuts, without competing with grid positioning.
    const animations = [];
    for (const node of plane.querySelectorAll(".tile > .inside")) {
      const i = animations.length;
      if (i >= 24) break;
      animations.push(node.animate([
        { opacity: .12, transform: "translateY(9px) scale(.965)" },
        { opacity: 1, transform: "none" },
      ], {
        duration: 240, delay: Math.min(i, 9) * 12, fill: "backwards",
        easing: "cubic-bezier(.2,.77,.23,1)",
      }));
    }
    return () => animations.forEach(a => a.cancel());
  }, [tab, edit]);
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
  const { arrange, clearHistory, historyButtons } = useDesktopHistory({
    d, set, edit, modal, busy, moving, resetTools,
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
  const [ask, confirmation] = useConfirmation();
  function removeBlock(id) {
    const entry = entries.find(i => i.id === id);
    const widget = widgets.find(w => w.id === id);
    if (!edit || d.locks?.[id] || (!widget && !entry)) return;
    if (entry?.items)
      ask(`解散「${entry.name}」？`, remove, "解散", "其中的网址会保留。");
    else
      ask(`删除「${entry?.name || widget?.kind || "项目"}」？`, remove);
    function remove() {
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
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
              title="按住 Alt 并按方向键移动"
              onKeyDown={e => {
                // Share collision, lock and undo handling with pointer moves.
                const step = { ArrowUp: [0,-1], ArrowDown: [0,1], ArrowLeft: [-1,0], ArrowRight: [1,0] }[e.key];
                if (step && e.altKey && !e.metaKey && !e.ctrlKey && !moving && !joining && !busy) {
                  e.preventDefault();
                  if (d.locks?.[id]) return notify("项目已锁定");
                  const x = clamp(span.x + step[0], 0, grid.cols - span.w);
                  const y = Math.max(0, span.y + step[1]);
                  if (x === span.x && y === span.y) return;
                  const next = rearrange(grid, id, { x, y }, d.locks);
                  if (next === grid) return notify("该位置有锁定项目");
                  store(next);
                  highlight(id);
                  const face = e.currentTarget;
                  requestAnimationFrame(() => face.scrollIntoView({ block: "nearest" }));
                  return;
                }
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
    sizing: mobile ? null : {
      size: previewSize, actual: grid.sz, columns: grid.cols,
      change: size => open({ ...modal, iconSize: size }),
      commit() {
        if (previewSize === iconSize) return;
        setIconSize(previewSize);
        if (!saveIconSize(previewSize)) notify("浏览器禁止存储，本次图标大小仅在当前页面生效");
      },
    },
    previewWeather,
    open: settingsPreview.visit,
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
  const updates = useUpdates();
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
        brand
      ) : (
        <nav className="glass deviceNav" aria-label="页面导航">
          {pages.map(({ name, Icon, enabled, href }, i) => {
            if (!enabled) return null;
            return (
              <button
                key={i}
                aria-label={name}
                title={name}
                className={page === i ? "on" : ""}
                aria-current={page === i ? "page" : undefined}
                onClick={() =>
                  i === 0 && !page ? deskScroller().scrollTo(0, 0) : go(i ? { index: i, href } : null)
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
            {!mobile && historyButtons}
            <button className={phoneEdit ? "pill" : undefined} onClick={cancel}>
              取消
            </button>
            {!mobile && (
              <button className="pill" onClick={() => open("add")}>
                <Plus size={17} />
                添加组件
              </button>
            )}
            <button className="primary" disabled={busy} onClick={finish}>
              <Check size={17} />
              完成
            </button>
          </>
        ) : (
          <>
            {!page && <WallpaperPreview disabled={!!modal} />}
            {!page && <LanButton />}
            <WallpaperUpdate
              visible={!page && !modal && d.ownerDesktop && updates.available}
              onOpen={() => open("look")}
            />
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
              aria-haspopup="dialog"
              onClick={(event) => {
                // Safari doesn't focus a button on pointer activation.
                event.currentTarget.focus({ preventScroll: true });
                open("settings");
              }}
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
      <GalleryActivity modal={modal} open={open} changed={panelProps.libraryChanged} notify={notify} enabled={!previewOnly} fingerprint={updates.library} checked={updates.checked}>
      <Background
        config={linkedScene ?? current}
        wallpapers={wallpapers}
        live={live}
        mobile={mobile}
        previewSet={c.previewSet}
        saveSet={value=>settings({previewSet:value},false)}
        previewing={settingsPreview.active || modal === "background"}
        exit={settingsPreview.active ? settingsPreview.exit : exitPreview}
      />
      {m.player}
      {confirmation}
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
                commands={edit ? [
                  ["添加网址", Plus, newLink],
                  ["添加组件", Images, () => open("add")],
                ] : [
                  ["编辑布局", Pencil, start],
                  ["添加网址", Plus, newLink],
                  ["背景预览", Expand, () => settingsPreview.visit("background")],
                  ["设置", Settings, () => open("settings")],
                ]}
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
              ref={gridPlane}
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
      {modal && modal !== "background" && (
        <UpdateContext.Provider value={updates}>
          <Panels {...panelProps} />
        </UpdateContext.Provider>
      )}
      {sync.notice && <div className="glass syncStatus" role="status">{sync.notice}
        {sync.conflict === 0 && <button onClick={()=>refreshDesktop({local:true,revision:0})}>重新上传本机桌面</button>}
        {sync.conflict > 0 && <><button onClick={()=>refreshDesktop({local:true,revision:sync.conflict})}>保留本机</button>
        <button onClick={()=>refreshDesktop({local:false,revision:sync.conflict})}>采用账号</button></>}
      </div>}
      {msg && <div key={msg} className="toast deskToast" role="status">
        <span>{msg}</span>
        <button type="button" aria-label="关闭提示" onClick={() => toast("")}><X size={16} /></button>
      </div>}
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
  const [failure, fail] = useState("");
  const [attempt, retry] = useState(0);
  useLayoutEffect(() => {
    let stale = false;
    const lock = () => {
      stale = true;
      load(null);
      fail("无法确认登录状态");
      void verifySession();
    };
    window.addEventListener("locked", lock);
    api("state")
      .then((state) => {
        if (stale) return;
        // Start shared code only. Let the mounted wallpaper check local bytes first.
        const saved = state.config ?? {};
        const active = previews.linked(location.hash) ?? saved;
        const { wall, wallSky, alpine } = active;
        // Only overlap shared player code, never another scene's bytes.
        if (!phoneViewport.matches && openings?.[(wall ? wallSky : alpine)?.revision] && !fastCatalogue())
          void import("./weatherScene.js").catch(() => {});
        if (!phoneViewport.matches && !wall && /^[a-f0-9]{64}$/.test(alpine?.hash)) {
          // Overlap module loading with the full-size still. The renderer
          // retains control of all capability checks, map downloads and GL.
          if (alpine.resources?.version === 2)
            void import("./landscape/material.js").catch(() => {});
        }
        load(state);
      })
      .catch((error) => {
        if (stale) return;
        if (error.status === 401 || error.status === 403) return lock();
        fail(error.catalog ? "读取壁纸目录失败" : "读取桌面失败");
      });
    return () => {
      stale = true;
      window.removeEventListener("locked", lock);
    };
  }, [attempt]);
  if (failure) return (
    <button onClick={() => { fail(""); retry(attempt + 1); }}>{failure}，点击重试</button>
  );
  return d === null ? (
    <div className="login" aria-busy="true">
      {phoneViewport.matches && <Ambient />}
      {brand}
    </div>
  ) : (
    <>
      <Desktop initial={d} locked={() => window.dispatchEvent(new Event("locked"))} />
      <FirstVisit account={account} />
    </>
  );
}
const accountPage = /^\/login\/?$/.test(appRoute());
// Session expiry and other tabs must not restore a stale private desktop.
async function verifySession(force=false) {
  const state = await readAccount();
  if (!state) return;
  if (!state.authenticated && !state.publicHome && !accountPage)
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
