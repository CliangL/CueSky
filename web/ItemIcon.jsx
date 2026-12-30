import React, { useState } from "react";
import { ShortcutFallback } from "./ShortcutArt";
import { StarterArt } from "./IconArt";
import { starterMark } from "./iconGlass.js";
import { valid } from "./lib";
import { appPath } from "./appPath.js";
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

export function ItemIcon({ item = {}, className = "", glass, deferImage }) {
  const { icon, originalIcon } = item;
  const mark = starterMark(item);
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
      {mark ? (
        <StarterArt mark={mark} />
      ) : !deferImage && image && failed !== image ? (
        <img
          alt=""
          src={image}
          draggable={false}
          decoding="async"
          onError={() => fail(image)}
        />
      ) : (
        <ShortcutFallback item={item} glass={glass} />
      )}
    </span>
  );
}
