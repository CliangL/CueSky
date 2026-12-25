import React, { useState, useEffect } from "react";
import {
  Newspaper,
  Music2,
  CalendarDays,
  ListChecks,
  NotebookPen,
  Calculator,
  Hourglass,
  Sunrise,
  PanelTop,
  CodeXml,
  Clock3,
  CloudSun,
  Globe2,
  Bookmark,
  Images,
  CloudMoon,
  Cloudy,
  CircleHelp,
  Sun,
  Cloud,
  CloudLightning,
  CloudSnow,
  CloudRain,
  CloudFog,
  MoonStar,
} from "lucide-react";

import { widgetRegistry } from "./layout.js";
const glyphs = {Newspaper, Music2, Images, CalendarDays, ListChecks, NotebookPen, Calculator, Hourglass, Sunrise, PanelTop, CodeXml, Clock3, CloudSun, Bookmark, Globe2};
export const catalog = Object.fromEntries(Object.entries(widgetRegistry).map(([name,meta])=>
  [name,[glyphs[meta.icon],meta.tint,meta.description]]));
export function Badge({ kind }) {
  const [Glyph, tint] = catalog[kind] || catalog["自定义 HTML"];
  return (
    <span className="kindBadge" style={{ "--accent": tint }}>
      <Glyph size={19} strokeWidth={1.85} />
    </span>
  );
}
export function Heading({ w, children, caption }) {
  return (
    <div className="wHead">
      <Badge kind={w.kind} />
      <h3>{caption || w.title || w.kind}</h3>
      {children}
    </div>
  );
}
export function useNow(interval = 30000) {
  const [now, tick] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => tick(new Date()), interval);
    return () => clearInterval(timer);
  }, [interval]);
  return now;
}
export const dayDistance = (target, now) => {
  const stamp = (day) =>
    Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
  return Math.round(
    (stamp(new Date(target + "T00:00:00")) - stamp(now)) / 86400000,
  );
};
export function weatherIcon(info) {
  if (info?.is_day === 0 && info?.mode === "晴天") return MoonStar;
  if (info?.is_day === 0 && ["晴间多云", "多云"].includes(info?.mode)) return CloudMoon;
  return (
    {
      晴天: Sun,
      晴间多云: CloudSun,
      多云: Cloudy,
      未知: CircleHelp,
      下雨: CloudRain,
      下雪: CloudSnow,
      大雾: CloudFog,
      闪电: CloudLightning,
    }[info?.mode] || Cloud
  );
}
