import { appPath } from "./appPath.js";
import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  CloudDownload,
  LoaderCircle,
  ArrowUpCircle,
  Trash2,
  SlidersHorizontal,
  Image as Photo,
} from "lucide-react";
import { wallpaper } from "./wallpaper";
import { landscapePosition } from "./skyProjection";
import "./wallpaperGallery.css";

function categoryOf(item) {
  return (
    item.category || (/田园|乡村|村落/.test(item.title) ? "田园乡村" : "其他")
  );
}

// Only fetch covers that enter the gallery viewport. Keep admin credentials
// in the request header and revoke object URLs on replacement or removal.
function Cover({ hash, loadCover, token }) {
  const place = useRef(null);
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!hash) return;
    const controller = new AbortController();
    let url;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      loadCover("cover", { hash }, token, controller.signal)
        .then((file) => {
          if (!controller.signal.aborted) {
            url = URL.createObjectURL(file);
            setSrc(url);
          }
        })
        .catch(() => {});
    });
    observer.observe(place.current);
    return () => {
      observer.disconnect();
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [hash, token, loadCover]);
  return src ? (
    <img src={src} alt="" />
  ) : (
    <span aria-hidden="true" className="wcPlaceholder" ref={place}>
      <Photo size={23} />
    </span>
  );
}

function ComingSoon() {
  return (
    <div className="wcNext">
      <svg
        viewBox="0 0 220 130"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <circle cx="153" cy="42" r="17" fill="currentColor" opacity=".62" />
        <path
          fill="currentColor"
          opacity=".34"
          d="M0 96 45 59q9-6 16-1l20 12 32-30q9-7 18 2l49 44 40-31v75H0Z"
        />
        <path
          fill="currentColor"
          opacity=".54"
          d="M0 70q22-15 51 1l44 23q10 5 24-2l48-25q12-7 26 2l27 14v47H0Z"
        />
        <path
          fill="currentColor"
          opacity=".65"
          d="M0 91q24-7 64 12t72-2q47-23 84-4v33H0Z"
        />
      </svg>
      <span>期待更多</span>
    </div>
  );
}

export default function WallpaperGallery({
  options,
  value,
  disabled,
  change,
  writable,
  ask,
  pending,
  picker,
  actions,
  token,
  loadCover,
}) {
  const [filter, select] = useState("全部");
  const categories = ["全部", ...new Set(options.map(categoryOf))];
  const category = categories.includes(filter) ? filter : "全部";
  const shown = options.filter(
    (item) => category === "全部" || categoryOf(item) === category,
  );
  useEffect(() => {
    if (value.wall?.startsWith("blob:")) select("全部");
  }, [value.wall]);
  return (
    <div className="wallGallery">
      <div className="wcBar">
        {picker}
        <div className="wcTools">
          {categories.length > 2 && (
            <label className="wcFilter" title="壁纸分类">
              <SlidersHorizontal size={16} />
              {category !== "全部" && category}
              <select
                value={category}
                aria-label="壁纸分类"
                onChange={(e) => select(e.target.value)}
              >
                {categories.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
          )}
          {actions}
        </div>
      </div>
      <div className="wallCards" role="group" aria-label="切换壁纸">
        {shown.map((item) => {
          const {
            id,
            wall,
            wallSky,
            wallSize,
            title,
            available,
            installed,
            update,
          } = item;
          const selected = !available && !value.following && (value.wall || "") === wall;
          const waiting = pending?.id === id;
          const removable = writable && installed?.hash && !installed.builtin;
          const download = available ? "下载" + title : title;
          return (
            <div className="wallTile" key={id}>
              <button
                type="button"
                className="wallChoice"
                data-wallpaper={id}
                aria-label={download}
                title={download}
                aria-pressed={selected}
                aria-busy={waiting}
                data-gallery-install={available ? id : undefined}
                disabled={disabled}
                onClick={() => {
                  if (item.discover) item.discover();
                  else if (available)
                    ask({ action: "install", item, label: "下载" });
                  else if (!selected) change({ wall, wallSky, wallSize });
                }}
              >
                {available && !item.thumbnail ? (
                  <Cover
                    key={item.cover?.hash}
                    hash={item.cover?.hash}
                    token={token}
                    loadCover={loadCover}
                  />
                ) : (
                  <img
                    src={appPath(
                      item.thumbnail ||
                        wallpaper({ wall, alpine: value.alpine }, false, 960).src,
                    )}
                    alt=""
                    loading="lazy"
                    style={{ objectPosition: landscapePosition(wallSky) }}
                  />
                )}
                <span className="wcCaption" dir="auto">
                  {title}
                </span>
                {waiting ? (
                  <span className="wcBadge">
                    <LoaderCircle className="wcSpin" size={16} />
                  </span>
                ) : available ? (
                  <span className="wcBadge">
                    <CloudDownload size={17} />
                  </span>
                ) : selected ? (
                  <span className="wcBadge wcChosen">
                    <Check size={14} strokeWidth={3} />
                  </span>
                ) : null}
              </button>
              {removable && (
                <button
                  className="wcDelete"
                  type="button"
                  data-gallery-remove={id}
                  title={"删除" + title}
                  aria-label={"删除" + title}
                  disabled={disabled}
                  onClick={() =>
                    ask({ action: "remove", item: installed, label: "删除" })
                  }
                >
                  <Trash2 size={15} />
                </button>
              )}
              {update && !waiting && (
                <button
                  type="button"
                  disabled={disabled}
                  className="wcUpgrade"
                  aria-label={"更新" + title}
                  title={"更新" + title}
                  onClick={() =>
                    ask({ action: "install", item: update, label: "更新" })
                  }
                >
                  <ArrowUpCircle size={18} />
                </button>
              )}
            </div>
          );
        })}
        <ComingSoon />
      </div>
    </div>
  );
}
