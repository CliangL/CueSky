import React, { useId } from "react";
import { useNow } from "./WidgetKit";
import { IconArt, Ramp } from "./IconArt";
import { ServiceMark, services, suggestedService } from "./ServiceIcons";
import {
  Aperture,
  Activity,
  ScanSearch,
  Music2,
  AudioLines,
  Globe2,
  BookOpen,
  Cloud,
  SquareCheckBig,
  NotebookPen,
  Star,
  Palette as PaletteOutline,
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
  [/阅读|读书/, BookOpen, "#16978b", "book"],
  [/日历|日程/, null, "#ee5145", "calendar"],
  [/云盘|网盘/, Cloud, "#2886ed", "drive"],
  [/计划/, SquareCheckBig, "#3b64cf", "plan"],
  [/笔记|备忘/, NotebookPen, "#e5a020", "notes"],
  [/收藏/, Star, "#e2703b", "star"],
  [/设计|绘图/, PaletteOutline, "#8654da", "design"],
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
export function ShortcutFallback({ item, glass }) {
  const { name, serviceIcon } = item;
  const service =
    services.find(([key]) => key === serviceIcon) || suggestedService(item);
  if (service) return <ServiceMark entry={service} glass={glass} />;
  const matches = ([pattern]) => pattern.test(name || "");
  const [, Mark, ink = "#3a5789", art] = symbols.find(matches) || [];
  if (art && (!glass || !Mark))
    return <ShortcutArt art={art} ink={ink} />;
  if (Mark)
    return <Mark className="symbol" color={ink} strokeWidth={2} aria-hidden="true" />;
  if (!name) return <Globe2 className="symbol" color={ink} aria-hidden="true" />;
  const [top, bottom] = monograms[name.codePointAt(0) % monograms.length];
  return (
    <b
      className={glass ? undefined : "monogram"}
      style={{ "--sky": top, "--base": bottom }}
      aria-hidden="true"
    >
      {Array.from(name)[0].toUpperCase()}
    </b>
  );
}

const paper = ["#fff", "#edf1f9"];

function CalendarFace() {
  const today = useNow();
  return (
    <g
      className="calendarFace"
      textAnchor="middle"
      fontFamily="-apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    >
      <text x="32" y="18" fill="#f62f40" fontSize="13" fontWeight="600">
        {today.toLocaleDateString("zh-CN", { weekday: "short" })}
      </text>
      <text
        x="32"
        y="53"
        fill="#14151a"
        fontSize="42"
        fontWeight="400"
        letterSpacing="-2"
      >
        {today.getDate()}
      </text>
    </g>
  );
}

function Petals() {
  return [
    "#ffac06",
    "#ff6e27",
    "#fa3067",
    "#ab46e1",
    "#1981fd",
    "#08c5df",
    "#68cf34",
    "#ffd600",
  ].map((fill, i) => (
    <rect
      key={fill}
      x="25"
      y="5"
      width="14"
      height="25"
      rx="7"
      transform={`rotate(${i * 45} 32 32)`}
      fill={fill}
      fillOpacity=".8"
      stroke={fill}
      strokeWidth=".55"
    />
  ));
}

function Envelope() {
  const id = useId();
  return (
    <>
      <Ramp id={id} colors={["#75bdff", "#e6f6ff", "#fff"]} />
      <rect
        x="8"
        y="17"
        width="48"
        height="34"
        rx="6"
        fill="#0047c4"
        opacity=".3"
      />
      <rect x="8" y="15" width="48" height="34" rx="6" fill={`url(#${id})`} />
      <path
        d="M9 46 29 30Q32 28 35 30L55 46Q53 49 50 49H14Q11 49 9 46"
        fill="#f7fbff"
      />
      <path
        d="M8 22 28 38Q32 41 36 38L56 22V19H8Z"
        fill="#418df9"
        opacity=".66"
      />
      <path d="M8.3 19Q9 15 14 15H50Q55 15 55.7 19L35 35Q32 37.5 29 35Z" />
    </>
  );
}

function CloudDrive() {
  const id = useId();
  const path =
    "M18 49A11 11 0 0 1 16 27.2A15.7 15.7 0 0 1 47 25A12 12 0 0 1 47 49Z";
  return (
    <>
      <Ramp id={id} colors={["#94edff", "#39c1ff", "#0071fa"]} />
      <path d={path} fill={`url(#${id})`} />
      <path
        d="M18 49Q34 47 36 34T47 25A12 12 0 0 1 47 49Z"
        fill="#0a6afe"
        opacity=".36"
      />
      <path
        d="M18 49A11 11 0 0 1 16 27.2Q26 25 29 35T49 48.8Z"
        fill="#73efff"
        opacity=".39"
      />
    </>
  );
}

function Book() {
  const id = useId();
  return (
    <>
      <Ramp
        id={id}
        horizontal
        colors={["#fff", "#fffefd", "#ffd38b", "#ffedce", "#fff"]}
      />
      <path
        d="M8 16Q22 13 32 21Q42 13 56 16V49Q42 47 32 54Q22 47 8 49Z"
        opacity=".55"
      />
      <path
        d="M11 13Q22 10 32 18Q42 10 53 13V45Q42 42 32 51Q22 42 11 45Z"
        fill={`url(#${id})`}
      />
      <path
        d="M32 18V50"
        stroke="#ef8a1a"
        strokeOpacity=".42"
        strokeWidth="1.4"
      />
    </>
  );
}

function Palette() {
  const id = useId();
  return (
    <>
      <Ramp
        id={id}
        colors={["#ffdb35", "#ff575e", "#b04cff", "#4573ff", "#24eddf"]}
      />
      <path
        d="M8 49C9 23 19 11 44 7C26 18 47 26 55 14C59 47 34 54 8 55Z"
        fill={`url(#${id})`}
      />
      <path
        d="M8 55C25 29 50 46 55 14C60 43 40 58 8 55"
        fill="#76ecff"
        opacity=".72"
      />
      <path d="M8 55Q15 34 32 28T52 7Q55 26 33 34T8 55" opacity=".91" />
    </>
  );
}

const shortcutArt = {
  aperture: [...paper, <Petals />],
  calendar: [...paper, <CalendarFace />],
  mail: ["#32bbff", "#0055e9", <Envelope />],
  book: ["#ffb323", "#ff5702", <Book />],
  drive: [...paper, <CloudDrive />],
  design: ["#252947", "#080922", <Palette />],
  music: [
    "#ff536e",
    "#ef0838",
    <path d="M24 18Q24 15 27 14.4L47 10Q50 9.4 50 12.4V40C50 50 33 52 33 44C33 39 37 37 43 36Q46 35.5 46 33V21L28 25V45C28 55 11 57 11 49C11 44 15 42 21 41Q24 40.5 24 38Z" />,
  ],
  travel: [
    "#50e0ff",
    "#0083fc",
    <>
      <path
        d="M8 28Q5 26 9 24L54 9Q57 8 56 12L42 54Q41 57 38 54L26 42L17 48 18 34Z"
        fill="#b8ebff"
      />
      <path d="M8 28Q5 26 9 24L54 9 20 34Z M25 38L56 10 42 54Q41 57 38 54Z" />
      <path d="M20 34L55 10 25 38 17 48" fill="#0b8af3" opacity=".57" />
    </>,
  ],
  notes: [
    ...paper,
    <>
      <path d="M0 0H64V19H0Z" fill="#ffca0a" />
      <path d="M0 19H64" stroke="#f9a00a" strokeWidth="1.8" />
      <path d="M0 29H64 M0 39H64 M0 49H64" stroke="#bdc6d2" strokeWidth="1.2" />
      <path
        d="M3 13H61"
        stroke="#fff"
        strokeOpacity=".74"
        strokeWidth="1.4"
        strokeDasharray="2 3"
      />
    </>,
  ],
  monitor: [
    "#272e44",
    "#080c19",
    <>
      <path
        d="M14 33V46M25 24V46M36 28V46M47 14V46"
        stroke="#526178"
        strokeWidth="5"
      />
      <path
        d="M7 40 25 25 35 31 55 13"
        stroke="#49f592"
        strokeWidth="3.8"
        fill="none"
      />
      <circle cx="35" cy="31" r="3.3" />
    </>,
  ],
  plan: [
    "#489ffc",
    "#3341ef",
    <>
      <rect x="12" y="17" width="40" height="36" rx="9" opacity=".46" />
      <rect x="12" y="11" width="40" height="37" rx="9" />
      <path
        d="M21 30 29 38 44 21"
        stroke="#3467ff"
        strokeWidth="5.4"
        fill="none"
      />
    </>,
  ],
  bookmark: [
    "#ff627d",
    "#d20353",
    <>
      <path
        d="M11 16Q11 12 15 12H34Q38 12 38 16V46L24.5 37 11 46Z"
        opacity=".5"
      />
      <path d="M22 21Q22 17 26 17H48Q52 17 52 21V52Q52 55 49 53L37 44 25 53Q22 55 22 52Z" />
    </>,
  ],
  idea: [
    "#ffdb0b",
    "#ff8c00",
    <>
      <path d="M25 42C25 36 16 35 16 25A16 16 0 0 1 48 25C48 35 39 36 39 42Z" />
      <path
        d="M30 42L27 28 32 31 37 28 34 42"
        stroke="#ffc02b"
        strokeWidth="2.6"
        fill="none"
      />
      <path d="M26 47H38M29 52H35" stroke="white" strokeWidth="3.6" />
    </>,
  ],
  tasks: [
    ...paper,
    ["#188cff", "#ff4b36", "#ffae00"].map((color, i) => (
      <g key={color} transform={`translate(0 ${16 * i})`}>
        <circle cx="16" cy="16" r="5.8" stroke={color} strokeWidth="1.4" />
        <circle cx="16" cy="16" r="3.6" fill={color} />
        <path d="M29 16H55" stroke="#aeb4c0" strokeWidth="2" />
      </g>
    )),
  ],
  sound: [
    "#30324c",
    "#101121",
    [10, 23, 33, 21, 41, 27, 12].map((v, i) => (
      <path
        key={i}
        stroke={i > 3 ? "#fb4181" : "#ff6944"}
        strokeWidth="4"
        d={`M${11 + 7 * i} ${32 - v / 2}v${v}`}
      />
    )),
  ],
  search: [
    "#5ca8ff",
    "#3240f4",
    <>
      <circle
        cx="27"
        cy="27"
        r="15"
        stroke="white"
        strokeWidth="4.6"
        fillOpacity=".22"
      />
      <path d="M39 39 52 52" stroke="white" strokeWidth="6.4" />
    </>,
  ],
  star: [
    "#ffc557",
    "#fa553f",
    <>
      <path
        d="M29 11Q32 5 35 11L41 23L54 25Q60 26 56 30L46 40L48 53Q49 58 44 55L32 49L20 55Q15 58 16 53L18 40L8 30Q4 26 10 25L23 23Z"
        fill="#ffe396"
      />
      <path d="M32 9L40 23L56 26L43 37L46 53L32 45L18 53L21 37L8 26L24 23Z" />
      <path d="M8 26H30L18 53L21 37Z" fill="#fff4cf" />
    </>,
  ],
  gallery: [
    "#59dcad",
    "#0a9773",
    <>
      <rect
        x="12"
        y="13"
        rx="5"
        width="40"
        height="34"
        transform="rotate(-12 32 30)"
        fill="#bdffe2"
      />
      <rect x="11" y="17" width="43" height="34" rx="5" />
      <rect x="15" y="21" width="35" height="26" rx="2" fill="#99e2fc" />
      <circle cx="40" cy="28" r="4" fill="#fff683" />
      <path d="M15 40L25 29L42 47H15Z" fill="#55c58e" />
      <path d="M26 47L42 35L50 42V47Z" fill="#188d84" />
    </>,
  ],
  feed: [
    "#ffb34c",
    "#f06113",
    <>
      <circle cx="17" cy="47" r="6" />
      <path
        d="M14 30A20 20 0 0 1 34 50M14 15A35 35 0 0 1 49 50"
        stroke="white"
        strokeWidth="7"
        strokeLinecap="round"
        fill="none"
      />
    </>,
  ],
  podcast: [
    "#ec73fb",
    "#7535dc",
    <>
      <path
        d="M19 45A21 21 0 1 1 45 45M23 37A13 13 0 1 1 41 37"
        stroke="white"
        strokeWidth="3.7"
        strokeLinecap="round"
        fill="none"
      />
      <circle cx="32" cy="28" r="6" />
      <path d="M25 40Q25 36 32 36T39 40L36 54Q32 59 28 54Z" />
    </>,
  ],
};

export function ShortcutArt({ art, ink }) {
  const [top, bottom, glyph] = shortcutArt[art];
  // Printing (dates, ruling, list text) belongs on the paper itself.
  const raised = !["calendar", "notes", "tasks"].includes(art);
  return (
    <IconArt top={top} bottom={bottom} ink={ink} raised={raised}>
      {glyph}
    </IconArt>
  );
}
