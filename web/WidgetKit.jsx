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
  Sun,
  Cloud,
  CloudLightning,
  CloudSnow,
  CloudRain,
  CloudFog,
  MoonStar,
} from "lucide-react";

export const catalog = {
  资讯聚合: [Newspaper, "#ff9878", "微博热榜、新闻头条与 RSS"],
  音乐: [Music2, "#ffb8cc", "本地音乐与歌单"],
  照片: [Images, "#96dcff", "相册和自动轮播"],
  日历: [CalendarDays, "#ffab91", "月历与农历"],
  待办: [ListChecks, "#79e1c0", "清单与完成进度"],
  备忘录: [NotebookPen, "#ffd985", "随手记录"],
  计算器: [Calculator, "#ffc389", "日常运算"],
  倒计时: [Hourglass, "#ffb39a", "距离目标的天数"],
  正计时: [Sunrise, "#98ebcf", "纪念日与里程碑"],
  内嵌网页: [PanelTop, "#a9cfff", "网页实时预览"],
  "自定义 HTML": [CodeXml, "#cfb7ff", "自定义静态内容"],
  时钟: [Clock3, "#bacbff", "世界时钟"],
  天气: [CloudSun, "#ffdb8c", "实况和三日预报"],
  书签夹: [Bookmark, "#97c9ff", "分组快捷入口"],
  "IP 信息": [Globe2, "#8ae5ed", "查看与复制 IP"],
};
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
  if (info?.is_day === 0 && info?.mode === "多云") return CloudMoon;
  return (
    {
      晴天: Sun,
      多云: CloudSun,
      下雨: CloudRain,
      下雪: CloudSnow,
      大雾: CloudFog,
      闪电: CloudLightning,
    }[info?.mode] || Cloud
  );
}
