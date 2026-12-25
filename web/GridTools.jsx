import React, { useEffect, useRef, useState } from "react";
import {
  LayoutGrid,
  Star,
  Network,
  HardDrive,
  Cloud,
  Clapperboard,
  Wrench,
  Folder,
  FolderPlus,
  ChevronsLeft,
  ChevronsRight,
  Globe,
  Pencil,
  Plus,
  X,
} from "lucide-react";
import { groups } from "./lib";
import { categoryLabel } from "./categories";
import "./categories.css";
import { clamp, sizes, cardSpan } from "./layout";

const categories = {
  常用: Star,
  全部: LayoutGrid,
  家庭网络: Network,
  存储下载: HardDrive,
  云与运维: Cloud,
  影音娱乐: Clapperboard,
  效率工具: Wrench,
};
function CategoryDock({ children, label, mobile }) {
  // Hover gives a temporary label preview. A deliberate expansion stays
  // open while using the grid, until the user folds the card again.
  const [mode, setMode] = useState("closed");
  const open = mode !== "closed";
  const trigger = useRef(null);
  React.useLayoutEffect(() => {
    if (!mobile) return;
    const dock = trigger.current.parentElement;
    const board = dock.parentElement;
    // Measure the row's normal position, not the sticky rail while scrolling.
    const fit = () => {
      const top = board.getBoundingClientRect().top + window.scrollY + document.body.scrollTop;
      // Reserve the handle and fit whole 44 px rows separated by 3 px.
      const rows = Math.max(1, Math.floor((window.innerHeight - top - 72) / 47));
      dock.style.setProperty("--rail-room", (60 + 47 * rows) + "px");
    };
    const observer = new ResizeObserver(fit);
    observer.observe(board.previousElementSibling);
    observer.observe(board.parentElement);
    window.addEventListener("resize", fit);
    fit();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
      dock.style.removeProperty("--rail-room");
    };
  }, [mobile]);
  const Arrow = open !== mobile ? ChevronsRight : ChevronsLeft;
  useEffect(() => {
    if (!mobile || !open) return;
    const outside = (e) => {
      if (!e.target.closest(".categoryDock")) setMode("closed");
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [mobile, open]);
  return (
    <div
      className="categoryDock"
      data-open={open || undefined}
      onClick={(e) => {
        if (mobile && e.target.closest(".phoneRail button")) setMode("closed");
      }}
      onPointerOver={(e) => {
        if (
          !mobile &&
          !open &&
          !e.buttons &&
          e.pointerType === "mouse" &&
          e.target.closest(".tabs > div")
        )
          setMode("hover");
      }}
      onPointerLeave={(e) => {
        if (
          mode === "hover" &&
          e.pointerType === "mouse" &&
          !e.currentTarget.querySelector(":focus-visible")
        )
          setMode("closed");
      }}
      onBlur={(e) => {
        if (mode === "hover" && !e.currentTarget.contains(e.relatedTarget))
          setMode("closed");
      }}
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          e.stopPropagation();
          setMode("closed");
          trigger.current.focus({ preventScroll: true });
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="categoryHandle"
        title={(open ? "收起分类" : "展开分类") + " · " + label}
        aria-label="网址分类"
        aria-expanded={open}
        onClick={() => setMode(open ? "closed" : "pinned")}
      >
        <Arrow size={17} />
      </button>
      {children}
    </div>
  );
}

export function Categories({ data, drop, tab, choose, add, change, editing, mobile = false }) {
  const active = useRef(null);
  useEffect(() => {
    const row = active.current;
    if (!row) return;
    const list = row.parentElement;
    const reveal = () => {
      const box = row.getBoundingClientRect();
      const bounds = list.getBoundingClientRect();
      if (box.top < bounds.top) list.scrollTop += box.top - bounds.top;
      if (box.bottom > bounds.bottom) list.scrollTop += box.bottom - bounds.bottom;
    };
    reveal();
    if (!mobile) return;
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [tab, data.groups, mobile]);
  const menu = (
    <aside className={mobile ? "glass phoneRail" : "glass tabs"} aria-label="网址分类">
      <div>
        {[...groups, ...data.groups].map((g) => {
          const key = Object.hasOwn(data.groupIcons || {}, g)
            ? data.groupIcons[g]
            : g;
          const Icon = Object.hasOwn(categories, key)
            ? categories[key]
            : key === "常用网址"
              ? Globe
              : Folder;
          const label = categoryLabel(data, g);
          return (
            <button
              key={g}
              data-category={g}
              data-drop={drop === g || undefined}
              ref={g === tab ? active : null}
              className={g === tab ? "active" : ""}
              aria-pressed={g === tab}
              aria-label={label}
              title={label}
              onClick={() => choose(g)}
              onDoubleClick={editing ? () => change(g) : undefined}
              onContextMenu={(e) => {
                e.preventDefault();
                change(g);
              }}
              onKeyDown={(e) => {
                if (e.key === "F2") {
                  e.preventDefault();
                  change(g);
                }
              }}
            >
              <Icon size={18} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
      <footer className="categoryActions">
        <button aria-label="添加网址" title="添加网址" onClick={add}>
          <Plus size={18} />
          <span>添加网址</span>
        </button>
        <button aria-label="新建分类" title="新建分类" onClick={() => change()}>
          <FolderPlus size={17} />
          <span>新建分类</span>
        </button>
        <button
          aria-label="重命名分类"
          title={"重命名「" + categoryLabel(data, tab) + "」"}
          onClick={() => change(tab)}
        >
          <Pencil size={15} />
          <span>重命名</span>
        </button>
      </footer>
    </aside>
  );
  return (
    <CategoryDock label={categoryLabel(data, tab)} mobile={mobile}>
      {menu}
    </CategoryDock>
  );
}

export function SizeChoices({ kind, cols, value, choose }) {
  return (
    <div className="sizeChoices" role="group" aria-label="组件规格">
      {Object.entries(sizes).map(([size, label]) => {
        const { w, h } = cardSpan(kind, size, cols);
        return (
          <button
            type="button"
            key={size}
            aria-label={label + "号"}
            aria-pressed={value === size}
            onClick={() => choose(size)}
          >
            <span aria-hidden="true">
              <i style={{ width: w * 9, height: h * 9 }} />
            </span>
            <b>{label}号</b>
            <small>
              {w} × {h}
            </small>
          </button>
        );
      })}
    </div>
  );
}

export function SizePicker({ anchor, grid, apply, close }) {
  const kind = grid.cardKinds[anchor.id],
    panel = useRef(null);
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    el.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    function place() {
      const w = el.offsetWidth,
        h = el.offsetHeight,
        rect = anchor.rect;
      el.style.left = clamp(rect.right - w, 12, innerWidth - w - 12) + "px";
      el.style.top =
        clamp(
          rect.top > h + 20 ? rect.top - h - 10 : rect.bottom + 10,
          12,
          innerHeight - h - 12,
        ) + "px";
    }
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);
  if (!kind) return null;
  return (
    <div className="sizeShade" onClick={close}>
      <section
        ref={panel}
        role="dialog"
        aria-label="调整尺寸"
        tabIndex={-1}
        className="sizePicker glass"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row spread">
          {kind} · 调整尺寸
          <button onClick={close} title="关闭">
            <X size={17} />
          </button>
        </div>
        <SizeChoices
          kind={kind}
          cols={grid.cols}
          value={grid.presets[anchor.id]}
          choose={(size) => apply(cardSpan(kind, size, grid.cols))}
        />
      </section>
    </div>
  );
}
