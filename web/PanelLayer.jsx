import React, { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUpRight, ChevronLeft, ChevronRight, Maximize2, Minus, Search, Settings2, X,
} from "lucide-react";
import { iconGlass } from "./iconGlass";
import { cycleTab, isolateDesktop } from "./panelNavigation.js";

// Keep one focus boundary for the entire modal session, including page
// transitions, mini-player and the bookmark sheet above the settings list.
export function PanelLayer({ modal, open, busy, children }) {
  const layer = useRef(null);
  const [opener] = useState(() => document.activeElement);
  const type = modal.type || modal;
  useLayoutEffect(() => {
    const release = isolateDesktop(layer.current);
    return () => {
      release();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);
  useLayoutEffect(() => {
    const root = layer.current;
    // Respect dedicated autofocus (e.g. editing a URL or category).
    if (!root.contains(document.activeElement))
      root.querySelector("h2[tabindex], button:enabled")?.focus({ preventScroll: true });
  }, [type]);

  function keys(event) {
    if (event.defaultPrevented || event.nativeEvent.isComposing ||
        event.keyCode === 229 || event.target.closest("dialog[open]")) return;
    if (event.key === "Tab") cycleTab(event);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) open(modal.back || "");
    }
  }

  return (
    <div className="panelLayer" ref={layer} onKeyDown={keys}>
      {children}
    </div>
  );
}

// Retain the original scroll container and form state only while it is
// part of the current path. A sibling section discards the previous path.
export function SettingsPage({ hidden, blocked, children }) {
  const source = useRef(null);
  useLayoutEffect(() => {
    if (!hidden && !blocked && source.current?.isConnected)
      source.current.focus({ preventScroll: true });
  }, [hidden, blocked]);
  return (
    <div
      className="settingsPage"
      hidden={hidden}
      onClickCapture={event => {
        source.current = event.target.closest("button, summary, input, select, a");
      }}
    >
      {children}
    </div>
  );
}

// The panel starts centered in its scrim. Keep the offset local to one
// settings session, without re-rendering the desktop on every pointer move.
export function useWindowDrag(paused) {
  const panel = useRef(null);
  const offset = useRef({ x: 0, y: 0 });
  const drag = useRef(null);

  function position({ x, y }) {
    const el = panel.current;
    if (el.dataset.compact === "true") {
      el.style.translate = "";
      drag.current = null;
      return;
    }
    const frame = el.parentElement;
    const limit = (v, space) => {
      const edge = Math.max(0, space / 2 - 6);
      return Math.max(-edge, Math.min(edge, v));
    };
    x = limit(x, frame.clientWidth - el.offsetWidth);
    y = limit(y, frame.clientHeight - el.offsetHeight);
    offset.current = { x, y };
    el.style.translate = x || y ? `${x}px ${y}px` : "";
  }

  useLayoutEffect(() => {
    const el = panel.current;
    if (paused) {
      el.style.translate = "";
      return;
    }
    const fit = () => position(offset.current);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el.parentElement);
    observer.observe(el);
    return () => {
      observer.disconnect();
      drag.current = null;
    };
  }, [paused]);

  function stop(e) {
    if (drag.current?.id === e.pointerId) drag.current = null;
  }
  const handle = {
    onPointerDown(e) {
      if (paused || drag.current || !e.isPrimary || e.button !== 0 ||
          e.target.closest("button, a, input, select, textarea, [role=button]")) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = {
        id: e.pointerId,
        x: e.clientX - offset.current.x,
        y: e.clientY - offset.current.y,
      };
    },
    onPointerMove(e) {
      const start = drag.current;
      if (start?.id === e.pointerId)
        position({ x: e.clientX - start.x, y: e.clientY - start.y });
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onLostPointerCapture: stop,
  };
  return { panel, handle };
}

// Hosts supply only their visible sections, identity and window state.
// The navigation, search and focus paths are identical at every entry.
export function SettingsLayout({
  screen, sections, identity, badge, panel, expanded, expand, peek, showDesktop, ...handle
}) {
  const { compact, type, title, section, parent, config, open, busy,
    blocked, previewControls, children } = screen;
  const [query, filter] = useState("");
  const [index, showIndex] = useState(compact && type === "settings");
  const heading = useRef(null),
    listHeading = useRef(null),
    list = useRef(null),
    selected = useRef(null),
    search = useRef(null),
    restore = useRef(null);
  const nested = !!parent && !blocked;
  const listing = compact && index && type === "settings" && !nested;
  const needle = query.trim().toLowerCase();
  const results = sections.map((group) =>
    group.filter(([id]) => !(compact && id === "add"))
      .filter(([id, label, , , terms]) =>
        (label + " " + terms).toLowerCase().includes(needle),
      ),
  );
  const name = type === "settings" ? "通用" : title;
  function visit(id) {
    if (!id || busy) return;
    if (id !== "background") {
      if (!compact) filter("");
      selected.current = { id, scroll: list.current.scrollTop };
      showIndex(false);
    }
    if (id === type && !nested) return;
    open(
      id === "icons" ? { type: id, icons: iconGlass(config.iconGlass) } : id,
    );
  }
  function back() {
    if (busy) return;
    if (nested) return open(parent);
    if (!compact) return visit("settings");
    if (!selected.current) selected.current = { id: section };
    showIndex(true);
    if (type !== "settings") open("settings");
  }
  useLayoutEffect(() => {
    if (blocked) return;
    if (peek) return restore.current.focus({ preventScroll: true });
    if (listing) {
      const row = selected.current;
      const target = row && list.current.querySelector('[data-setting="' + row.id + '"]');
      if (target) {
        if (row.scroll !== undefined) list.current.scrollTop = row.scroll;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "nearest" });
      } else listHeading.current.focus({ preventScroll: true });
      return;
    }
    const focus = document.activeElement;
    // An editor may have autofocus, or its parent page may have just restored
    // the exact row that opened it. Do not steal either on width changes.
    if (focus.closest(".settingsPage:not([hidden])")) return;
    heading.current.focus({ preventScroll: true });
  }, [type, listing, peek, blocked, compact]);

  function keys(event) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      if (peek) showDesktop(false);
      else if (query && (!compact || listing)) filter("");
      else if (nested || (compact && !listing)) back();
      else if (!busy) open("");
    } else if (
      !peek && (!compact || listing) &&
      (event.metaKey || event.ctrlKey) &&
      ["k", "f"].includes(event.key.toLowerCase())
    ) {
      event.preventDefault();
      search.current?.select();
    }
  }

  const closeButton = (
    <button className="settingsClose" type="button" aria-label="关闭"
      disabled={busy} onClick={() => open("")}>
      <X size={19} />
    </button>
  );
  const backLabel = nested ? "返回上一级" : compact ? "返回设置" : "返回通用";
  const appearance = type === "look" || type === "icons" || peek;
  return (
    <div
      className={"scrim settingsScrim" + (appearance ? " appearanceScrim" : "")}
      inert={blocked}
      aria-hidden={blocked || undefined}
      onKeyDown={keys}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (peek) showDesktop(false);
        else if (!busy) open(nested ? parent : "");
      }}
    >
      {peek && (
        <div className={previewControls ? "desktopSizeTray" : "settingsReturn"}
          role="dialog" aria-modal="true" aria-label="预览桌面布局">
          {previewControls}
          <button
            className="restoreSettings"
            ref={restore}
            onClick={() => showDesktop(false)}
          >
            <Settings2 size={16} /> 返回设置 · {name}
          </button>
        </div>
      )}
      <section
        ref={panel}
        className="panel settingsWindow"
        role="dialog"
        aria-label={listing ? "设置" : compact ? name : title}
        aria-modal="true"
        hidden={peek}
        data-compact={compact}
        data-pane={listing ? "list" : "detail"}
        data-zoom={compact ? undefined : expanded}
        data-page={type}
      >
        <aside className="settingsSide" aria-label="设置分类" hidden={compact && !listing}>
          {compact ? (
            <div className="settingsBar settingsListBar">
              <h2 ref={listHeading} tabIndex={-1}>设置</h2>
              {listing && closeButton}
            </div>
          ) : (
            <div className="windowLights" {...handle}>
              <button
                title="关闭"
                aria-label="关闭"
                disabled={busy}
                onClick={() => open("")}
              >
                <X />
              </button>
              <button
                title="暂时查看桌面"
                aria-label="暂时查看桌面"
                onClick={() => showDesktop(true)}
              >
                <Minus />
              </button>
              <button
                title={expanded ? "恢复窗口大小" : "放大窗口"}
                onClick={() => expand(!expanded)}
              >
                <Maximize2 />
              </button>
            </div>
          )}
          <div className="settingsSearch">
            <Search size={15} />
            <input
              aria-label="搜索设置"
              ref={search}
              placeholder="搜索"
              value={query}
              onChange={(e) => filter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && needle && !e.nativeEvent.isComposing)
                  visit(results.flat()[0]?.[0]);
              }}
            />
            {query && (
              <button
                aria-label="清空搜索"
                onClick={() => {
                  filter("");
                  search.current.focus();
                }}
              >
                <X size={13} />
              </button>
            )}
          </div>
          <div className="settingsList" ref={list}>
            {!needle && <div className="settingsIdentity">{identity}</div>}
            {results.map(
              (group, index) =>
                group.length > 0 && (
                  <div className="settingSection" key={index}>
                    {group.map(([id, label, Icon, color]) => (
                      <button
                        key={id}
                        disabled={busy}
                        onClick={(event) => {
                          if (id === "background") event.currentTarget.focus({ preventScroll: true });
                          visit(id);
                        }}
                        data-setting={id}
                        aria-current={!compact && id === section ? "page" : undefined}
                      >
                        <span
                          className="settingGlyph"
                          style={{ backgroundColor: color }}
                        >
                          <Icon size={16} />
                        </span>
                        {label}
                        {badge?.(id)}
                        {id === "background" ? (
                          <ArrowUpRight size={15} aria-hidden="true" />
                        ) : compact && <ChevronRight className="settingChevron" size={16} aria-hidden="true" />}
                      </button>
                    ))}
                  </div>
                ),
            )}
            {!results.some((g) => g.length) && (
              <p role="status">没有匹配的设置</p>
            )}
          </div>
        </aside>
        <div className="settingsDetail" hidden={listing}>
          <div className="settingsBar" {...(compact ? {} : handle)}>
            {(compact || type !== "settings") && (
              <button
                type="button"
                className="settingsBack"
                title={backLabel}
                aria-label={backLabel}
                disabled={busy}
                onClick={back}
              >
                <ChevronLeft size={21} />
              </button>
            )}
            <h2 tabIndex={-1} ref={heading}>
              {name}
            </h2>
            {previewControls && (
              <button type="button" className="previewGrid" onClick={() => showDesktop(true)}>
                预览桌面布局
              </button>
            )}
            {compact && !listing && closeButton}
          </div>
          {!listing && children}
        </div>
      </section>
    </div>
  );
}
