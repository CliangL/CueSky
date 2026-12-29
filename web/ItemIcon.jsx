import React, { useState } from "react";
import { ServiceMark, services, suggestedService } from "./ServiceIcons";
import { ShortcutArt } from "./ShortcutArt";
import { valid } from "./lib";
import { appPath } from "./appPath.js";
import {
  Aperture,
  Activity,
  ScanSearch,
  Music2,
  AudioLines,
  Globe2,
  BookOpen,
  CalendarDays,
  Cloud,
  SquareCheckBig,
  NotebookPen,
  Star,
  Palette,
  Plane,
  Bookmark,
  Mail,
  Images,
  Rss,
  Lightbulb,
  ListChecks,
  Podcast,
} from "lucide-react";
// Only used when a shortcut has no usable artwork of its own.
const symbols = [
  [/photo|相册|照片/i, Aperture, "#f08737", "aperture"],
  [/监控|探针/, Activity, "#2389ce", "monitor"],
  [/查询|搜索/, ScanSearch, "#3f72d9", "search"],
  [/无损/, AudioLines, "#7460dc", "sound"],
  [/music|歌|音乐/i, Music2, "#e74e85", "music"],
];
const desktopSymbols = [
  [/阅读|读书/, BookOpen, "#16978b", "book"],
  [/日历|日程/, CalendarDays, "#ee5145", "calendar"],
  [/云盘|网盘/, Cloud, "#2886ed", "drive"],
  [/计划/, SquareCheckBig, "#3b64cf", "plan"],
  [/笔记|备忘/, NotebookPen, "#e5a020", "notes"],
  [/收藏/, Star, "#e2703b", "star"],
  [/设计|绘图/, Palette, "#8654da", "design"],
  [/旅行|机票/, Plane, "#199dbe", "travel"],
  [/书签/, Bookmark, "#e65363", "bookmark"],
  [/邮箱|邮件/i, Mail, "#387be4", "mail"],
  [/图库|图片/, Images, "#29a679", "gallery"],
  [/博客|订阅/, Rss, "#f27a2a", "feed"],
  [/灵感/, Lightbulb, "#e7a019", "idea"],
  [/待办|清单/, ListChecks, "#1b9d9e", "tasks"],
  [/播客/, Podcast, "#954bdf", "podcast"],
];
// A stable monogram when the site has neither artwork nor a known symbol.
const monograms = [
  ["#638dff", "#3846c2"],
  ["#39c5bf", "#047686"],
  ["#8770ef", "#5738b8"],
  ["#27afff", "#0153c9"],
  ["#f68673", "#cc375a"],
];
function Placeholder({ name, desktop, glass }) {
  const matches = ([pattern]) => pattern.test(name);
  const classic = symbols.find(matches);
  const [, Mark, ink = "#3a5789", art] =
    classic || (desktop && desktopSymbols.find(matches)) || [];
  if (desktop && !glass) {
    if (art) return <ShortcutArt art={art} ink={ink} />;
    if (name) {
      const [top, bottom] = monograms[name.codePointAt(0) % monograms.length];
      return (
        <b
          className="monogram"
          style={{ "--sky": top, "--base": bottom }}
          aria-hidden="true"
        >
          {Array.from(name)[0].toUpperCase()}
        </b>
      );
    }
  }
  return Mark ? (
    <Mark className="symbol" color={ink} strokeWidth={2.15} />
  ) : name ? (
    <b>{Array.from(name)[0].toUpperCase()}</b>
  ) : (
    <Globe2 className="symbol" color={ink} />
  );
}
// Unconfigured shortcuts open the local editor. They must never expose an
// empty link to the browser, including in folders and the bookmarks widget.
export function shortcutHref(item, lan) {
  const url = lan && item.lan ? item.lan : item.url;
  return valid(url) ? url : "";
}

export function ShortcutTarget({ item, href, onConfigure, className, children }) {
  if (!href) {
    const label = item.name + " · 设置网址";
    return (
      <button
        type="button"
        className={className}
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        onClick={() => onConfigure(item)}
      >
        {children}
      </button>
    );
  }
  return (
    <a
      className={className}
      href={href}
      title={item.name}
      aria-label={item.name}
      rel="noreferrer"
      target="_blank"
    >
      {children}
    </a>
  );
}

export function ItemIcon({ item = {}, className = "", desktop, glass, deferImage }) {
  const { icon, name, originalIcon } = item;
  const service =
    services.find(([key]) => key === item.serviceIcon) ||
    (desktop && !item.searchResult && suggestedService(item));
  const local = icon?.startsWith("/api/files/");
  const image = appPath(
    local && !originalIcon
      ? icon.replace("/api/files/", "/api/icon-art/")
      : icon,
  );
  const [failed, fail] = useState(null);
  return (
    <span
      className={
        "icon appIcon " + className + (originalIcon ? " asOriginal" : "")
      }
    >
      {!deferImage && image && failed !== image ? (
        <img
          alt=""
          src={image}
          draggable={false}
          decoding="async"
          onError={() => fail(image)}
        />
      ) : service ? (
        <ServiceMark entry={service} glass={glass} />
      ) : (
        <Placeholder
          name={name}
          desktop={desktop}
          glass={glass || item.searchResult}
        />
      )}
    </span>
  );
}
