import "./widgetTools.css";
import { WeatherCredit } from "./DesktopControls.jsx";
import { previewOnly } from "../preview/full/runtime.js";
import { appPath } from "./appPath.js";
import { useMediaLibrary } from "./MediaFolders.jsx";
import { activeLyric, filterSongs, lyricSheet, musicRequest, nextSong } from "./musicLibrary.js";
import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import {
  CalendarPlus,
  ListFilter,
  ListPlus,
  PencilLine,
  Flame,
  Newspaper,
  Rss,
  RefreshCw,
  Plus,
  Music2,
  Heart,
  Captions,
  SkipBack,
  SkipForward,
  Pause,
  Play,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Shuffle,
  ListMusic,
  Search,
  Check,
  X,
  Copy,
  Eye,
  EyeOff,
  Wind,
  Droplets,
  Cloud,
  Minus,
  RotateCcw,
  MapPin,
  ExternalLink,
  Delete,
  MoonStar,
  Sun,
} from "lucide-react";
import { api, valid, showTime } from "./lib";
import { retryWeather, useWeather } from "./useWeather";
import { weatherTitle } from "./weatherInput.js";
import { ItemIcon, shortcutHref, ShortcutTarget } from "./ItemIcon";
import { Heading, useNow, dayDistance, weatherIcon } from "./WidgetKit";

const emptyFeeds = [];

function CardSearch({ label, query, setQuery }) {
  return (
    <div className="cardSearch">
      <Search size={14} />
      <input
        autoFocus
        aria-label={label}
        placeholder={label}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !e.nativeEvent.isComposing) {
            e.stopPropagation();
            setQuery(null);
          }
        }}
      />
      <button aria-label="关闭搜索" onClick={() => setQuery(null)}>
        <X size={15} />
      </button>
    </div>
  );
}
export function Headlines({ w, feeds = emptyFeeds, open, size = "l", data }) {
  const fixed = feeds.find((f) => f.url === w.feed);
  const lock = fixed
    ? 2
    : w.feed === "weibo"
      ? 0
      : w.feed === "news"
        ? 1
        : null;
  const shelf = "cuesky.read." + (data.ownerDesktop ? "owner" : "local");
  const read = () => {
    try {
      return new Set(JSON.parse(localStorage.getItem(shelf) || "[]"));
    } catch {
      return new Set();
    }
  };
  const [seen, setSeen] = useState(read);
  useEffect(() => {
    const refresh = () => setSeen(read());
    window.addEventListener("cuesky:read", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("cuesky:read", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [shelf]);
  function mark(url) {
    const all = read();
    all.add(url);
    try {
      localStorage.setItem(shelf, JSON.stringify([...all].slice(-300)));
      window.dispatchEvent(new Event("cuesky:read"));
    } catch {
      setSeen(all);
    }
  }
  const [activeTab, change] = useState(0),
    [state, set] = useState({}),
    [reload, inc] = useState(0),
    [source, pick] = useState("");
  const tab = lock ?? activeTab;
  const topics = [...new Set(feeds.map((f) => f.topic).filter(Boolean))];
  const selected =
    fixed?.url ||
    (feeds.some((f) => f.url === source) ||
    topics.some((t) => "topic:" + t === source)
      ? source
      : "");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const list =
      tab === 0
        ? ["weibo"]
        : tab === 1
          ? ["news"]
          : selected.startsWith("topic:")
            ? feeds
                .filter((f) => f.topic === selected.slice(6))
                .map((f) => f.url)
            : selected
              ? [selected]
              : feeds.slice(0, 20).map((f) => f.url);
    const refresh = async () => {
      if (!list.length) return set({ rows: [] });
      const rows = [];
      const failed = [];
      let completed = 0;
      // Show each ready source immediately, even if another times out.
      for (let start = 0; start < list.length && !signal.aborted; start += 4) {
        await Promise.all(
          list.slice(start, start + 4).map(async (u) => {
            try {
              const articles = await api(
                "news?source=" + encodeURIComponent(u),
                undefined,
                "GET",
                signal,
              );
              rows.push(...articles);
            } catch {
              failed.push(feeds.find((f) => f.url === u)?.title || u);
            }
            if (signal.aborted) return;
            completed++;
            if (!rows.length && completed < list.length) return;
            if (tab === 2)
              rows.sort(
                (x, y) => (Date.parse(y.time) || 0) - (Date.parse(x.time) || 0),
              );
            set({
              rows: rows.slice(),
              failed: failed.length,
              failures: failed.join("、"),
              time: rows.length ? new Date() : null,
            });
          }),
        );
      }
    };
    set({});
    refresh();
    const id = setInterval(refresh, 600000);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, [tab, feeds, reload, selected]);
  const stamp =
    state.rows?.[0]?.source === "小时榜"
      ? new Date(state.rows[0].time)
      : state.time;
  const compact = size === "s";
  const [unread, filterUnread] = useState(false);
  const [query, setQuery] = useState(null);
  const searching = size === "l" && query !== null;
  const term = searching ? query.toLowerCase().trim() : "";
  const unreadOnly = !compact && unread;
  const ranked = (state.rows || []).map((row, i) => ({ row, rank: i + 1 }));
  const pending = ranked.filter(({ row }) => !seen.has(row.url));
  const rows = (unreadOnly ? pending : ranked).filter(
    ({ row }) =>
      !term ||
      [row.title, row.source].some((s) => s?.toLowerCase().includes(term)),
  );
  const time =
    stamp && !isNaN(stamp)
      ? stamp.toLocaleTimeString("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
  return (
    <div
      className="glass widget news toolWidget"
      role="group"
      aria-label={w.title || w.kind}
    >
      <div className="newsTabs row spread" role="group" aria-label="资讯来源">
        {["微博热榜", "新闻头条", "RSS 订阅"].map((t, i) => {
          if (lock !== null && lock !== i) return null;
          const Icon = [Flame, Newspaper, Rss][i];
          return (
            <button
              className={tab === i ? "active" : ""}
              onClick={() => change(i)}
              key={t}
              aria-label={fixed?.title || t}
              title={fixed?.title || t}
              aria-pressed={tab === i}
            >
              <Icon size={18} />
              <span>
                {fixed?.title || (compact ? ["微博", "头条", "RSS"][i] : t)}
              </span>
            </button>
          );
        })}
      </div>
      {tab === 2 && !fixed && (
        <select
          aria-label="订阅来源"
          value={selected}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="">全部来源</option>
          {topics.map((t) => (
            <option key={t} value={"topic:" + t}>
              分类 · {t}
            </option>
          ))}
          {feeds.map((f) => (
            <option value={f.url} key={f.url}>
              {f.title}
            </option>
          ))}
        </select>
      )}
      {searching && (
        <CardSearch label="搜索标题或来源" query={query} setQuery={setQuery} />
      )}
      <div
        key={tab + selected + unreadOnly + term}
        className="headlines"
        data-metadata={tab > 0 && size === "l"}
        aria-busy={!state.rows}
      >
        {!state.rows ? (
          <div className="shimmer" aria-label="正在更新">
            {Array.from({ length: 8 }, (_, i) => (
              <i key={i} />
            ))}
          </div>
        ) : !state.rows.length ? (
          <p className="feedEmpty" role="status">
            <span aria-hidden="true">
              {tab === 2 ? <Rss /> : <Newspaper />}
            </span>
            {state.failed
              ? "暂时无法连接来源"
              : ["暂无热榜", "暂无新闻", "暂无订阅内容"][tab]}
            {state.failed > 0 && tab !== 2 && (
              <a
                href={
                  tab === 0
                    ? "https://s.weibo.com/top/summary"
                    : "https://www.chinanews.com.cn/"
                }
                target="_blank"
                rel="noreferrer"
              >
                {tab === 0 ? "打开微博热搜" : "打开中国新闻网"}
                <ArrowUpRight size={14} />
              </a>
            )}
          </p>
        ) : !rows.length ? (
          <p role="status">{term ? "没有匹配的资讯" : "已全部读完"}</p>
        ) : (
          rows.map(({ row: x, rank }) => (
            <a
              title={x.title}
              key={x.url + rank}
              data-read={seen.has(x.url) || undefined}
              onClick={() => mark(x.url)}
              href={valid(x.url) ? x.url : "#"}
              target="_blank"
              rel="noreferrer"
            >
              <b>{String(rank).padStart(2, "0")}</b>
              <div>
                <span>{x.title}</span>
                {tab > 0 && size === "l" && (
                  <small>
                    {x.source}　
                    {x.time &&
                      new Date(x.time).toLocaleString("zh-CN", {
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                  </small>
                )}
              </div>
              {!tab && !compact && x.source && x.source !== "小时榜" && (
                <small>{x.source}</small>
              )}
            </a>
          ))
        )}
      </div>
      <div className="row spread bottom">
        <button
          aria-label="刷新资讯"
          title="刷新资讯"
          onClick={() => inc(reload + 1)}
        >
          <RefreshCw size={13} />
          {time
            ? (compact
                ? ""
                : state.rows[0]?.source === "小时榜"
                  ? "小时榜 "
                  : "更新于 ") + time
            : "刷新"}
        </button>
        {!compact && (
          <button
            className="unreadFilter"
            aria-label="只看未读"
            title="只看未读"
            aria-pressed={unreadOnly}
            onClick={() => filterUnread(!unread)}
          >
            未读 {pending.length}
          </button>
        )}
        {size === "l" && (
          <button
            aria-label="搜索资讯"
            title="搜索资讯"
            aria-pressed={searching}
            onClick={() => setQuery(searching ? null : "")}
          >
            <Search size={15} />
          </button>
        )}
        <button
          aria-label="管理订阅"
          title={
            tab === 2 && state.failed
              ? `暂时无法连接：${state.failures}`
              : "管理订阅"
          }
          onClick={() => open("feeds")}
        >
          {state.failed && tab === 2
            ? state.failed + (compact ? " 异常" : " 个来源异常")
            : compact
              ? "订阅"
              : "管理订阅"}
          <Plus size={15} />
        </button>
      </div>
    </div>
  );
}
const lunarFormat = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
  month: "long",
  day: "numeric",
});
function lunarDate(date, short = false) {
  const parts = lunarFormat.formatToParts(date);
  const month = parts.find((p) => p.type === "month")?.value || "";
  const n = Number(parts.find((p) => p.type === "day")?.value);
  if (!n) return lunarFormat.format(date);
  const day =
    n === 10
      ? "初十"
      : n === 20
        ? "二十"
        : n === 30
          ? "三十"
          : ["初", "十", "廿"][Math.floor(n / 10)] +
            "一二三四五六七八九"[(n % 10) - 1];
  return short ? (n === 1 ? month : day) : month + day;
}
const weekdays = Array.from("一二三四五六日");
export const Calendar = React.memo(function Calendar({ size = "m" }) {
  const [selected, set] = useState(null);
  const activeDay = useRef(null);
  const moveFocus = useRef(false);
  // Only the selected day is in the tab order. Moving across a month
  // can replace the focused cell, so restore focus after React lays it out.
  useLayoutEffect(() => {
    if (moveFocus.current) activeDay.current?.focus({ preventScroll: true });
    moveFocus.current = false;
  }, [selected]);
  const today = useNow(),
    date = selected || today;
  const y = date.getFullYear(),
    m = date.getMonth();
  const week = size === "s",
    full = size === "l";
  const selectedDate = [
    y,
    String(m + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
  const distance = dayDistance(selectedDate, today);
  const start = week ? date.getDate() : 1;
  const offset = (new Date(y, m, start).getDay() + 6) % 7;
  const weeks = week
    ? 1
    : Math.ceil((new Date(y, m + 1, 0).getDate() + offset) / 7);
  const shift = (by) =>
    set(week ? new Date(y, m, start + by * 7) : new Date(y, m + by, 1));
  function navigate(e, day) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[
      e.key
    ];
    const dow = (day.getDay() + 6) % 7;
    let next;
    if (e.key === "PageUp" || e.key === "PageDown") {
      const target = day.getMonth() + (e.key === "PageUp" ? -1 : 1);
      const last = new Date(day.getFullYear(), target + 1, 0).getDate();
      next = new Date(day.getFullYear(), target, Math.min(last, day.getDate()));
    } else {
      const by = e.key === "Home" ? -dow : e.key === "End" ? 6 - dow : delta;
      if (by == null) return;
      next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + by);
    }
    e.preventDefault();
    if (next.getTime() === day.getTime()) return;
    moveFocus.current = true;
    set(next);
  }
  return (
    <div
      className="glass widget calendar toolWidget"
      role="group"
      aria-label="日历"
    >
      <div className="monthHead">
        <button
          aria-label="回到今天"
          title="回到今天"
          onClick={() => set(null)}
        >
          <b>{m + 1} 月</b>
          <span>{y}</span>
        </button>
        {size === "m" && <span className="lunar">农历 {lunarDate(date)}</span>}
        <div>
          <button
            aria-label={week ? "上一周" : "上个月"}
            onClick={() => shift(-1)}
          >
            <ChevronLeft />
          </button>
          <button
            aria-label={week ? "下一周" : "下个月"}
            onClick={() => shift(1)}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
      {size !== "m" && (
        <div className="calendarFocus">
          <button
            className="calendarDay"
            onClick={() => set(null)}
            title="回到今天"
          >
            <strong>{date.getDate()}</strong>
            <span>
              星期{weekdays[(date.getDay() + 6) % 7]}
              <small>{lunarDate(date)}</small>
            </span>
          </button>
          {full && (
            <label className="dateJump">
              <span>
                {!distance
                  ? "今天"
                  : Math.abs(distance) + " 天" + (distance > 0 ? "后" : "前")}
              </span>
              <input
                type="date"
                min="1000-01-01"
                max="9999-12-31"
                aria-label="跳转到日期"
                value={selectedDate}
                onChange={({ target }) => {
                  if (target.value && target.validity.valid)
                    set(new Date(target.value + "T00:00:00"));
                }}
              />
            </label>
          )}
        </div>
      )}
      <div
        key={week ? new Date(y, m, start - offset).getTime() : y * 12 + m}
        className="dates"
        style={{ "--weeks": weeks }}
        role="group"
        aria-label={y + " 年 " + (m + 1) + " 月，使用方向键选择日期"}
      >
        {weekdays.map((i) => (
          <small key={i}>{i}</small>
        ))}
        {Array.from({ length: weeks * 7 }, (_, j) => {
          const day = new Date(y, m, start - offset + j);
          const current = day.toDateString() === date.toDateString();
          const isToday = day.toDateString() === today.toDateString();
          const label =
            day.toLocaleDateString("zh-CN") + " 农历" + lunarDate(day);
          return (
            <button
              key={j}
              ref={current ? activeDay : null}
              tabIndex={current ? 0 : -1}
              aria-keyshortcuts="Home End PageUp PageDown"
              onKeyDown={(e) => navigate(e, day)}
              title={label}
              aria-label={label}
              aria-pressed={current}
              aria-current={isToday ? "date" : undefined}
              onClick={() => set(day)}
              className={
                current
                  ? "chosenDate"
                  : isToday
                    ? "today"
                    : !week && day.getMonth() !== m
                      ? "notMonth"
                      : ""
              }
            >
              <span>{day.getDate()}</span>
              {full && <small>{lunarDate(day, true)}</small>}
            </button>
          );
        })}
      </div>
    </div>
  );
});
function useSongIds(key, limit) {
  const [ids, set] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(key));
      return Array.isArray(stored) ? stored.filter(id => typeof id === "string").slice(0, limit) : [];
    } catch { return []; }
  });
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(ids)); } catch { /* session only */ }
  }, [ids, key]);
  return [ids, id => set(previous => {
    const others = previous.filter(old => old !== id);
    return [id, ...others].slice(0, limit);
  })];
}

export function useMusic(d, notify, savePreferences, modal) {
  const scope = d.ownerDesktop ? "owner" : previewOnly ? "preview" : "guest";
  const [history, remember] = useSongIds("cuesky.history." + scope, 100);
  const favorites = d.musicFavorites ?? [];
  function favorite(id) {
    const next = favorites.includes(id) ? favorites.filter(old => old !== id) : [id, ...favorites];
    return savePreferences({ musicFavorites: next.slice(0, 10000) });
  }
  const audio = useRef(null),
    [track, select] = useState(null),
    [play, playing] = useState(false),
    [time, position] = useState(0),
    [duration, length] = useState(0),
    [random, shuffle] = useState(false);
  const [folder, setFolder] = useState("");
  const failed = useRef(new Set());
  const requested = useRef(false);
  const canLink = !!d.ownerDesktop && !previewOnly;
  const browsing = ["music", "player", "media"].includes(modal?.type || modal);
  const library = useMediaLibrary("music", canLink && (browsing || play || d.widgets.some(w => w.kind === "音乐")));
  const data = canLink ? library.data : null;
  const folders = React.useMemo(() => data?.folders.filter(f => f.active && !f.revoked) ?? [], [data]);
  const nas = React.useMemo(() => (data?.songs ?? []).map(song => {
    // Earlier servers only supplied the grant ID inside the stream path.
    const folderId = song.folderId ?? song.stream.split("/")[4];
    return { ...song, src: appPath(song.stream), folderId, folderIds: song.folderIds ?? [folderId] };
  }), [data]);
  const all = React.useMemo(() => [
    ...(d.tracks || []).filter(song => song.src?.startsWith("blob:")), ...nas,
  ], [d.tracks, nas]);
  const tracks = React.useMemo(() => folder ? nas.filter(song => song.folderIds.includes(folder)) : all,
    [folder, nas, all]);
  const previous = useRef(tracks);
  const current = track || tracks[0];
  function stop() {
    const el = audio.current;
    requested.current = false;
    el.pause();
    el.removeAttribute("src");
    el.load();
    playing(false);
    select(null);
    position(0);
    length(0);
  }
  function chooseFolder(id) {
    if (id && track && !nas.some(t => t.id === track.id && t.folderIds.includes(id))) stop();
    setFolder(id);
  }
  React.useLayoutEffect(() => {
    const before = previous.current;
    previous.current = tracks;
    const active = id => folders.some(f => f.id === id);
    if (folder && !active(folder)) setFolder("");
    if (!track?.nas) return;
    // Losing the grant must stop the current source, even in a mixed queue.
    if (!active(track.folderId) || (folder && !active(folder))) return stop();
    if (tracks.some(song => song.id === track.id)) return;
    const next = nextSong(tracks, track, 1, random, failed.current, before);
    const resume = requested.current;
    stop();
    if (next && resume) start(next);
    else if (next) select(next);
  }, [tracks, track, folders, folder, random]);

  // A sidecar belongs to the active grant, not to desktop preferences.
  // Refetch only after a new library snapshot or song, never on a time tick.
  const [sidecar, setSidecar] = useState(null);
  const stream = canLink && current?.nas && current.stream;
  const source = stream && /^\/api\/music\/file\/([a-f0-9]{64}\/[a-f0-9]{64})$/.exec(stream)?.[1];
  useEffect(() => {
    if (!source || !data) { setSidecar(null); return; }
    const controller = new AbortController();
    const complete = lrc => {
      if (!controller.signal.aborted) setSidecar({source, lrc});
    };
    musicRequest("/lyrics/" + source, null, controller.signal)
      .then(row => complete(typeof row.lrc === "string" ? row.lrc : ""), () => complete(""));
    return () => controller.abort();
  }, [source, data]);
  const lyrics = current?.lrc || (source && data && source === sidecar?.source ? sidecar.lrc : "");
  const lines = React.useMemo(() => lyricSheet(lyrics), [lyrics]);
  const lyricIndex = activeLyric(lines, time);
  const lyric = lines[lyricIndex]?.text || (lines[0]?.time === null ? lines[0].text : "");
  function start(t = current, retry = false) {
    if (!t) return;
    const latest = all.find(song => song.id === t.id);
    // A newly linked parent can expose the same file under a different stream.
    const playable = track?.id === t.id && track.nas && latest?.folderIds.includes(track.folderId)
      ? track : latest;
    if (!playable) return notify("曲库中找不到音频，请重新导入或关联文件夹");
    if (folder && !playable.nas) setFolder("");
    if (!retry) failed.current.clear();
    const el = audio.current;
    requested.current = true;
    select(playable);
    if (el.getAttribute("src") !== playable.src) {
      position(0);
      length(0);
      el.src = playable.src;
    }
    el.play().then(() => remember(t.id)).catch(error => {
      if (error.name === "AbortError" || el.error || el.getAttribute("src") !== playable.src) return;
      requested.current = false;
      notify("无法播放，请检查文件格式和曲库授权");
    });
  }
  function skip(step = 1, retry = false) {
    if (!retry) {
      failed.current.clear();
      if (canLink) library.refresh(false);
    }
    const next = nextSong(tracks, current, step, random, failed.current);
    if (next) start(next, retry);
    else if (retry) {
      stop();
      notify("没有可播放的音频，请检查文件格式和曲库授权");
    }
  }
  function onError({ currentTarget: el }) {
    if (!requested.current || !el.error || el.getAttribute("src") !== track?.src) return;
    if (el.error.code === 2 || (track.nas && (library.error || folders.some(f => f.id === track.folderId && f.failed)))) {
      stop();
      notify("暂时无法读取曲库，请检查网络和目录授权");
      return;
    }
    failed.current.add(track.id);
    skip(1, true);
  }
  function toggle() {
    if (!play) return start();
    requested.current = false;
    audio.current.pause();
  }
  const player = (
    <audio
      ref={audio}
      onTimeUpdate={(e) => position(e.target.currentTime)}
      onDurationChange={(e) => length(e.target.duration || 0)}
      onPlay={() => playing(true)}
      onPause={({ currentTarget: el }) => {
        if (el.paused && !el.ended && !el.error) requested.current = false;
        playing(false);
      }}
      onEnded={() => skip()}
      onError={onError}
    />
  );
  return {
    audio,
    current,
    tracks,
    nas, canLink, library, folders, folder, chooseFolder, history, favorites, favorite,
    play,
    time,
    duration,
    player,
    lyric,
    lyrics,
    lines,
    lyricIndex,
    random,
    shuffle,
    toggle,
    skip,
    start,
    select,
  };
}
// Keep the queue directly playable without mounting every entry in a NAS library.
function SongContext({ m, open, term }) {
  const songs = React.useMemo(() => filterSongs(m.tracks, term), [m.tracks, term]);
  const current = React.useMemo(() => songs.findIndex(song => song.id === m.current?.id),
    [songs, m.current?.id]);
  const viewport = useRef(null), pendingFocus = useRef(null);
  const [start, windowFrom] = useState(0);
  const windowSize = 36;
  const first = Math.min(start, Math.max(0, songs.length - windowSize));
  const position = (box, index) => {
    const height = box.firstElementChild.offsetHeight / songs.length;
    if (index * height < box.scrollTop || (index + 1) * height > box.scrollTop + box.clientHeight) {
      box.scrollTop = (index + .5) * height - box.clientHeight / 2;
    }
    windowFrom(Math.max(0, Math.floor(box.scrollTop / height) - 8));
  };
  useLayoutEffect(() => {
    const box = viewport.current;
    if (!box || !songs.length) return;
    position(box, Math.max(0, current));
  }, [current, term, songs.length]);
  useLayoutEffect(() => {
    if (pendingFocus.current == null) return;
    viewport.current?.querySelector('[data-song="' + pendingFocus.current + '"]')?.focus({preventScroll:true});
    pendingFocus.current = null;
  });
  function navigate(event, index) {
    const next = {ArrowUp:index - 1, ArrowDown:index + 1, Home:0, End:songs.length - 1}[event.key];
    if (!Number.isInteger(next)) return;
    event.preventDefault();
    event.stopPropagation();
    const target = Math.max(0, Math.min(songs.length - 1, next));
    const box = viewport.current;
    position(box, target);
    const targetRow = box.querySelector('[data-song="' + target + '"]');
    if (targetRow) targetRow.focus({preventScroll:true});
    else pendingFocus.current = target;
  }
  if (!songs.length) return <div className="cardQueue single">
    {term.trim() ? <small role="status">没有匹配的歌曲</small> : <>
      <button onClick={() => open("music")} aria-haspopup="dialog"><Music2 size={16}/>导入音乐</button>
      {m.canLink && <button onClick={() => open("media")} aria-haspopup="dialog">媒体文件夹</button>}
    </>}
  </div>;
  const tabStop = current >= first && current < first + windowSize ? current : first;
  return <div className="cardPlaylist" ref={viewport} role="group" aria-label={"播放列表，共 " + songs.length + " 首"}
    onScroll={event => {
      const box = event.currentTarget;
      windowFrom(Math.max(0, Math.floor(box.scrollTop * songs.length / box.firstElementChild.offsetHeight) - 8));
    }}>
    <div style={{height:"calc(var(--song-row) * " + songs.length + ")", paddingTop:"calc(var(--song-row) * " + first + ")"}}>
      {songs.slice(first, first + windowSize).map((song, n) => {
        const index = first + n, active = index === current, playing = active && m.play;
        return <button key={song.id} type="button" data-song={index} aria-current={active ? "true" : undefined}
          tabIndex={index === tabStop ? 0 : -1}
          aria-label={(playing ? "暂停 " : "播放 ") + song.title + (song.artist ? " · " + song.artist : "")}
          title={[song.title, song.artist].filter(Boolean).join(" · ")}
          onKeyDown={e => navigate(e, index)} onClick={() => active ? m.toggle() : m.start(song)}>
          <span className="songNumber">{active ? playing ? <Pause size={13}/> : <Play size={13}/> : String(index + 1).padStart(2, "0")}</span>
          <span>{song.title}</span><small>{song.artist}</small>
        </button>;
      })}
    </div>
  </div>;
}

export function Player({ m, open, size = "m" }) {
  const [term, query] = useState("");
  const t = m.current;
  const large = size === "l", compact = size === "s";
  const starred = t && m.favorites.includes(t.id);
  const showLyrics = () => open({type:"player", tab:"lyrics"});
  const show = () => open({type:"player", tab:"list"});
  const search = () => open({type:"player", tab:"list", q:term.trim()});
  const artist = t?.artist || (t ? (t.nas ? "NAS 曲库" : "本机音乐") : m.canLink ? "本机与 NAS 曲库" : "本机曲库");
  const progress =
    m.duration > 0 ? Math.min(100, (m.time / m.duration) * 100) : 0;
  return (
    <div className={"widget glass music " + (m.play ? "playing" : "")}
      role="group" aria-label="音乐">
      <div className="musicTop">
        <button className="track" aria-haspopup="dialog" onClick={show}>
          <Music2 size={16} />
          音乐
          {large && !!m.tracks.length && <small>{m.tracks.length}</small>}
          <span className="bars" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
        </button>
        <form className="cardSongSearch" role="search" aria-label="音乐"
          onSubmit={e => {e.preventDefault(); search();}}>
          {size !== "s" && <input type="search" aria-label="音乐卡片搜索" maxLength={80}
            enterKeyHint="search" placeholder="搜索" value={term} onChange={e => query(e.target.value)}/>}
          <button type="submit" aria-label="搜索歌曲" aria-haspopup="dialog" title="搜索歌曲"><Search size={16}/></button>
        </form>
        <button aria-label="播放列表" aria-haspopup="dialog" title="播放列表" onClick={show}>
          <ListMusic size={18} />
        </button>
      </div>
      <div className="songMain">
      <button className="song" aria-haspopup="dialog" onClick={m.lines.length ? showLyrics : t ? show : search} title={t?.title || "搜索音乐"}>
        <span className="sleeve" key={t?.id}>
          <span className="vinyl">
            <i />
          </span>
          <img
            src={appPath(t?.cover || "/album.svg")}
            alt=""
            onError={(e) => {
              if (!e.currentTarget.src.endsWith("/album.svg"))
                e.currentTarget.src = appPath("/album.svg");
            }}
          />
        </span>
        <span className="songInfo">
          <strong>{t?.title || "搜索音乐"}</strong>
          <small>{compact && m.lyric ? m.lyric : artist}</small>
          {!compact && m.lyric && <span className="songLine" key={m.lyricIndex}>{m.lyric}</span>}
          {large && !m.lyric && t?.album && <small>{t.album}</small>}
        </span>
      </button>
      {large && t && <button className="songStar" aria-label={starred ? "取消收藏当前歌曲" : "收藏当前歌曲"}
        aria-pressed={starred} onClick={() => m.favorite(t.id)}>
        <Heart size={19} fill={starred ? "currentColor" : "none"}/>
      </button>}
      </div>
      <div className="timeline">
        <span>{showTime(m.time)}</span>
        <input
          aria-label="播放进度"
          aria-valuetext={showTime(m.time) + " / " + showTime(m.duration)}
          type="range"
          min="0"
          max={m.duration || 1}
          disabled={!m.duration}
          step=".25"
          value={m.time}
          style={{ "--completion": progress + "%" }}
          onChange={(e) =>
            (m.audio.current.currentTime = Number(e.target.value))
          }
        />
        <span>{showTime(m.duration)}</span>
      </div>
      <div className="transport">
        {!compact && <button
          aria-label="随机播放"
          aria-pressed={m.random}
          onClick={() => m.shuffle(!m.random)}
        >
          <Shuffle />
        </button>}
        <button aria-label="上一首" onClick={() => (t ? m.skip(-1) : show())}>
          <SkipBack />
        </button>
        <button
          className="play"
          aria-label={m.play ? "暂停" : "播放"}
          onClick={() => (t ? m.toggle() : show())}
        >
          {m.play ? <Pause /> : <Play />}
        </button>
        <button aria-label="下一首" onClick={() => (t ? m.skip(1) : show())}>
          <SkipForward />
        </button>
        {!compact && (m.lines.length ? <button aria-label="同步歌词" aria-haspopup="dialog" onClick={showLyrics}>
          <Captions/>
        </button> : <button aria-label="打开播放器" aria-haspopup="dialog" onClick={show}>
          <ArrowUpRight />
        </button>)}
      </div>
      {large && <SongContext m={m} open={open} term={term}/>}
    </div>
  );
}
function compute(expr) {
  let s = expr.replace(/\s/g, ""),
    pos = 0;
  function factor() {
    if (s[pos] === "-") {
      pos++;
      return -factor();
    }
    if (s[pos] === "(") {
      pos++;
      let x = add();
      if (s[pos++] !== ")") throw Error();
      return x;
    }
    const n = s.slice(pos).match(/^\d*\.?\d+/)?.[0];
    if (!n) throw Error();
    pos += n.length;
    return +n;
  }
  function mul() {
    let v = factor();
    while (["*", "/"].includes(s[pos]))
      v = s[pos++] === "*" ? v * factor() : v / factor();
    return v;
  }
  function add() {
    let v = mul();
    while (["+", "-"].includes(s[pos]))
      v = s[pos++] === "+" ? v + mul() : v - mul();
    return v;
  }
  let v = add();
  if (pos !== s.length || !isFinite(v)) throw Error();
  return +v.toPrecision(12);
}
function Tasks({ w, update, size }) {
  const [value, change] = useState("");
  const [busy, wait] = useState(false);
  const [filter, choose] = useState("all");
  const [editing, edit] = useState(null);
  const input = useRef(null);
  const todos = w.todos || [];
  const done = todos.filter((t) => t.done).length;
  const remaining = todos.length - done;
  const percent = Math.round((100 * done) / (todos.length || 1));
  const active =
    size === "s" || (size === "m" && filter === "done") ? "all" : filter;
  const visible = todos
    .map((task, i) => ({ task, i }))
    .filter(
      ({ task }) => active === "all" || !!task.done === (active === "done"),
    );
  const editingTask =
    editing && todos[editing.index]?.text === editing.text ? editing : null;
  function cancel() {
    edit(null);
    input.current?.focus();
  }
  async function set(next) {
    if (busy) return false;
    wait(true);
    try {
      return await update({ todos: next });
    } finally {
      wait(false);
    }
  }
  async function submit(event) {
    event.preventDefault();
    if (editingTask) {
      const text = editingTask.draft.trim();
      if (
        text &&
        (await set(
          todos.map((t, i) => (i === editingTask.index ? { ...t, text } : t)),
        ))
      )
        cancel();
    } else if (
      value.trim() &&
      (await set([...todos, { text: value.trim() }]))
    ) {
      change("");
      if (active === "done") choose("all");
    }
  }
  return (
    <div className="glass widget taskCard toolWidget">
      <Heading w={w}>
        {size === "s" ? (
          <span className="counts">余 {remaining} 项</span>
        ) : size === "m" ? (
          <button
            className="taskQuick"
            aria-label="只看待完成"
            aria-pressed={active === "pending"}
            onClick={() => choose(active === "pending" ? "all" : "pending")}
          >
            <ListFilter size={14} />
            {active === "pending"
              ? "待完成 " + remaining
              : done + " / " + todos.length}
          </button>
        ) : (
          <span className="counts">
            已完成 {done} / {todos.length}
          </span>
        )}
        {size === "m" && (
          <i
            className="progressRing"
            style={{ "--progress": percent * 3.6 + "deg" }}
          />
        )}
      </Heading>
      {size !== "m" && (
        <div
          className="taskProgress"
          style={{"--steps": Math.min(16, Math.max(1, todos.length))}}
          role="progressbar"
          aria-label="完成进度"
          aria-valuenow={percent}
        >
          <i style={{ width: percent + "%" }} />
        </div>
      )}
      {size === "l" && (
        <div className="taskSummary">
          {[
            ["all", "全部"],
            ["pending", "待完成 " + remaining],
            ["done", "已完成 " + done],
          ].map(([key, text]) => (
            <button
              key={key}
              aria-pressed={active === key}
              onClick={() => choose(key)}
            >
              {text}
            </button>
          ))}
          <span>{percent}%</span>
        </div>
      )}
      <div className="taskList">
        {visible.map(({ task: t, i }) => (
          <div className="taskItem" key={i}>
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={!!t.done}
                onChange={() =>
                  set(
                    todos.map((old, j) =>
                      i === j ? { ...old, done: !old.done } : old,
                    ),
                  )
                }
              />
              <i>{t.done && <Check size={13} strokeWidth={3} />}</i>
              <span title={t.text}>{t.text}</span>
            </label>
            {size === "l" && (
              <button
                aria-label="编辑待办"
                disabled={busy || !!editingTask}
                onClick={() => {
                  edit({ index: i, text: t.text, draft: t.text });
                  input.current?.focus();
                }}
              >
                <PencilLine size={15} />
              </button>
            )}
            <button
              aria-label="删除待办"
              disabled={busy || !!editingTask}
              onClick={() => set(todos.filter((_, j) => j !== i))}
            >
              <X size={15} />
            </button>
          </div>
        ))}
        {!visible.length && (
          <div className="noTasks">
            <Check size={18} />
            <span>
              {!todos.length
                ? "暂无待办"
                : active === "done"
                  ? "还没有已完成的事项"
                  : "全部完成"}
            </span>
          </div>
        )}
      </div>
      <form onSubmit={submit}>
        <button
          aria-label={editingTask ? "保存待办" : "添加待办"}
          disabled={busy}
        >
          {editingTask ? <Check size={17} /> : <Plus size={17} />}
        </button>
        <input
          ref={input}
          value={editingTask ? editingTask.draft : value}
          disabled={busy}
          maxLength={4000}
          onChange={(e) =>
            editingTask
              ? edit({ ...editingTask, draft: e.target.value })
              : change(e.target.value)
          }
          onKeyDown={(e) => {
            if (e.key === "Escape" && editingTask && !e.nativeEvent.isComposing)
              cancel();
          }}
          aria-label={editingTask ? "修改待办" : "新待办"}
          placeholder={editingTask ? "修改待办" : "添加待办事项"}
        />
        {editingTask && (
          <button type="button" aria-label="取消修改待办" onClick={cancel}>
            <X size={15} />
          </button>
        )}
      </form>
    </div>
  );
}
function Memo({ w, update, size }) {
  const [draft, set] = useState(w.text || "");
  const [saving, wait] = useState(false);
  const dirty = draft !== (w.text || "");
  const editor = useRef(null);
  const save = async () => {
    if (!dirty || saving) return;
    wait(true);
    try {
      await update({ text: draft });
    } finally {
      wait(false);
    }
  };
  function insert(text) {
    const area = editor.current;
    const start = area.selectionStart;
    const next = draft.slice(0, start) + text + draft.slice(start);
    if (next.length > 100000) return;
    set(next);
    area.focus();
    requestAnimationFrame(() =>
      editor.current?.setSelectionRange(
        start + text.length,
        start + text.length,
      ),
    );
  }
  const count = draft.length + " 字";
  return (
    <div
      className="glass widget noteCard toolWidget"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) save();
      }}
    >
      <Heading w={w}>
        <small>{saving ? "保存中" : dirty ? "编辑中" : count}</small>
        {size === "m" && (
          <button
            className="noteDate"
            aria-label="插入日期"
            title="插入日期"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insert(new Date().toLocaleDateString("zh-CN") + " ")}
          >
            <CalendarPlus size={16} />
          </button>
        )}
      </Heading>
      <textarea
        ref={editor}
        placeholder={size === "s" ? "随手记…" : "写下此刻的想法…"}
        maxLength={100000}
        aria-label="备忘内容"
        value={draft}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (
            (e.metaKey || e.ctrlKey) &&
            e.key === "Enter" &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault();
            e.target.blur();
          }
        }}
      />
      {size === "l" && (
        <div className="noteTools" onMouseDown={(e) => e.preventDefault()}>
          <button
            aria-label="插入日期"
            title="插入日期"
            onClick={() => insert(new Date().toLocaleDateString("zh-CN") + " ")}
          >
            <CalendarPlus size={16} />
            <span>日期</span>
          </button>
          <button
            aria-label="插入列表项"
            title="插入列表项"
            onClick={() => {
              const before = draft.slice(0, editor.current.selectionStart);
              insert(before && !before.endsWith("\n") ? "\n• " : "• ");
            }}
          >
            <ListPlus size={17} />
            <span>列表</span>
          </button>
          <span>{draft ? draft.split("\n").length + " 行" : "自动保存"}</span>
          <button
            className="noteSave"
            disabled={saving || !dirty}
            onClick={save}
          >
            <Check size={14} />
            {saving ? "保存中" : dirty ? "保存" : "已保存"}
          </button>
        </div>
      )}
    </div>
  );
}
const quickOps = [
  ["±", "取相反数", (n) => -n],
  ["%", "除以 100", (n) => n / 100],
  ["x²", "平方", (n) => n * n],
  ["√", "平方根", Math.sqrt],
  ["1/x", "取倒数", (n) => 1 / n],
];
function Calculator({ w, size }) {
  const [input, set] = useState(""),
    [evaluated, result] = useState(false),
    [previous, remember] = useState(null);
  const display = useRef(null);
  useEffect(() => {
    display.current.scrollLeft = display.current.scrollWidth;
  }, [input]);
  function key(k) {
    const unary = quickOps.find(([symbol]) => symbol === k);
    if (k === "=" || unary) {
      try {
        const n = compute(input || "0");
        const value = unary ? +unary[2](n).toPrecision(12) : n;
        if (!Number.isFinite(value)) throw Error();
        set(String(value));
        if (input && (!evaluated || unary)) {
          const expression = input.replaceAll("*", "×").replaceAll("/", "÷");
          remember({
            input,
            caption: unary ? unary[1] + " (" + expression + ")" : expression,
          });
        }
      } catch {
        set("无法计算");
      }
      result(true);
      return;
    }
    if (k === "C") {
      set("");
      remember(null);
    } else if (k === "⌫") set(input === "无法计算" ? "" : input.slice(0, -1));
    else
      set(
        (
          (input === "无法计算" || (evaluated && /[.0-9(]/.test(k))
            ? ""
            : input) + k
        ).slice(0, 80),
      );
    result(false);
  }
  return (
    <div
      className="glass widget calcCard toolWidget"
      aria-label={w.title || w.kind}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const k = { Backspace: "⌫", Escape: "C", Enter: "=" }[e.key] || e.key;
        if (e.key === "Enter" && e.target.tagName === "BUTTON") return;
        if (k.length === 1 && "C⌫()0123456789./*-+=%".includes(k)) {
          e.preventDefault();
          key(k);
        }
      }}
    >
      {size !== "s" && (
        <div className="calcHistory">
          <button
            title="上次算式"
            disabled={!previous}
            onClick={() => {
              set(previous.input);
              result(false);
            }}
          >
            <RotateCcw size={14} />
            <span>{previous ? previous.caption + " =" : "上次算式"}</span>
          </button>
        </div>
      )}
      <output
        ref={display}
        title={input}
        aria-live="polite"
        className={input.length > 9 ? "long" : ""}
      >
        {input.replaceAll("*", "×").replaceAll("/", "÷") || "0"}
      </output>
      <div className="keypad">
        {Array.from("C()⌫789/456*123-0.=+").flatMap((k, i) => {
          const op =
            i % 4 === 3 && size === "l" ? quickOps[Math.floor(i / 4)] : null;
          const basic = (
            <button
              key={k}
              className={
                k === "=" ? "equal" : i < 4 ? "aux" : i % 4 === 3 ? "op" : ""
              }
              aria-label={k === "⌫" ? "退格" : k}
              onClick={() => key(k)}
            >
              {k === "⌫" ? (
                <Delete size={16} />
              ) : (
                { "*": "×", "/": "÷", "-": "−" }[k] || k
              )}
            </button>
          );
          return op
            ? [
                basic,
                <button
                  className="calcUnary"
                  key={op[0]}
                  title={op[1]}
                  aria-label={op[1]}
                  onClick={() => key(op[0])}
                >
                  {op[0]}
                </button>,
              ]
            : basic;
        })}
      </div>
    </div>
  );
}
function Landscape() {
  return (
    <svg
      aria-hidden="true"
      className="landscape"
      viewBox="0 0 420 160"
      preserveAspectRatio="none"
    >
      <path
        d="M0 115Q56 87 114 94T213 86Q253 76 288 55L325 57 347 38 366 44 420 9V160H0Z"
        fill="currentColor"
        opacity=".18"
      />
      <path
        d="M0 68L35 76 64 71 104 96 149 99 197 114 260 105 296 80 316 91 420 38V160H0Z"
        fill="currentColor"
        opacity=".24"
      />
      <path
        d="M0 105L32 95 87 110 110 127Q211 108 252 120T343 94L420 66V160H0Z"
        fill="currentColor"
        opacity=".42"
      />
      <path
        d="M0 128L70 118 169 146 298 132Q372 120 420 93V160H0Z"
        fill="currentColor"
        opacity=".48"
      />
    </svg>
  );
}
function Milestone({ w, size }) {
  const now = useNow(),
    since = w.kind === "正计时",
    distance = dayDistance(w.target, now);
  const [weeks, showWeeks] = useState(false);
  const [thisWeek, showCurrent] = useState(false);
  const target = new Date(w.target + "T00:00:00");
  const days = Math.abs(distance);
  const asWeeks = size !== "s" && weeks && days >= 7;
  const focus = thisWeek ? now : target;
  const desc =
    distance === 0
      ? "就在今天"
      : distance < 0
        ? since
          ? "已经过去"
          : "已过期"
        : "还有";
  return (
    <div
      className={
        "glass widget toolWidget milestone " + (since ? "elapsed" : "countdown")
      }
    >
      <Heading w={w}>
        {size !== "s" && days >= 7 && (
          <button
            className="unitToggle"
            aria-label="按周显示"
            aria-pressed={asWeeks}
            onClick={() => showWeeks(!weeks)}
          >
            <span>天</span>
            <span>周</span>
          </button>
        )}
      </Heading>
      <div className="horizonSun" />
      <Landscape />
      <div className={"dayAmount" + (asWeeks ? " inWeeks" : "")}>
        {distance === 0 ? (
          <b>{desc}</b>
        ) : (
          <>
            <small>{desc}</small>
            <strong className={days >= 1000 ? "long" : ""}>
              {asWeeks ? Math.floor(days / 7) : days}
            </strong>
            {asWeeks ? "周" + (days % 7 ? " " + (days % 7) + " 天" : "") : "天"}
          </>
        )}
      </div>
      <time dateTime={w.target}>
        {target.toLocaleDateString("zh-CN", {
          year: "numeric",
          month: "long",
          day: "numeric",
          weekday: size === "s" ? undefined : "short",
        })}
      </time>
      {size === "l" && (
        <>
          <div className="weekNav">
            <button aria-pressed={!thisWeek} onClick={() => showCurrent(false)}>
              {since ? "纪念日当周" : "目标日当周"}
            </button>
            <button aria-pressed={thisWeek} onClick={() => showCurrent(true)}>
              本周
            </button>
            <span>
              {focus.getFullYear()} 年 {focus.getMonth() + 1} 月
            </span>
          </div>
          <div className="targetWeek">
            {weekdays.map((label, index) => {
              const d = new Date(focus);
              d.setDate(focus.getDate() - ((focus.getDay() + 6) % 7) + index);
              return (
                <span
                  key={label}
                  className={
                    d.toDateString() === target.toDateString()
                      ? "markedDay"
                      : ""
                  }
                  aria-current={
                    d.toDateString() === now.toDateString() ? "date" : undefined
                  }
                  title={d.toLocaleDateString("zh-CN")}
                >
                  <small>{label}</small>
                  <b>{d.getDate()}</b>
                </span>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
const cityNames = {
  "Asia/Shanghai": "上海",
  "Asia/Tokyo": "东京",
  "Asia/Singapore": "新加坡",
  "Europe/London": "伦敦",
  "America/Los_Angeles": "洛杉矶",
  "America/New_York": "纽约",
  UTC: "UTC",
};
function useZoneClock(timeZone) {
  return React.useMemo(
    () => ({
      clock: new Intl.DateTimeFormat("zh-CN", {
        timeZone,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }),
      date: new Intl.DateTimeFormat("zh-CN", {
        timeZone,
        month: "long",
        day: "numeric",
        weekday: "short",
      }),
      offset: new Intl.DateTimeFormat("en-US", {
        timeZone,
        timeZoneName: "shortOffset",
      }),
    }),
    [timeZone],
  );
}
function ZoneRow({ timeZone, now, children }) {
  const clock = useZoneClock(timeZone);
  return (
    <div>
      {children}
      <small>{clock.date.format(now)}</small>
      <time>{clock.clock.format(now).slice(0, 5)}</time>
    </div>
  );
}
function WorldTime({ w, size }) {
  const t = useNow(1000),
    timeZone = w.zone || "Asia/Shanghai";
  const clock = useZoneClock(timeZone);
  const time = clock.clock.format(t),
    [h, m, s] = time.split(":").map(Number);
  const Symbol = h >= 6 && h < 18 ? Sun : MoonStar;
  const [compare, select] = useState("");
  const second =
    compare && compare !== timeZone
      ? compare
      : timeZone === "Europe/London"
        ? "Asia/Shanghai"
        : "Europe/London";
  const offset =
    size !== "s" &&
    clock.offset.formatToParts(t).find((p) => p.type === "timeZoneName")?.value;
  return (
    <div className="glass widget worldTime toolWidget">
      <div className="cityTime">
        <div>
          <Symbol size={16} />
          {w.title || cityNames[timeZone] || timeZone}
        </div>
        <strong>
          {time.slice(0, 5)}
          <small>{time.slice(-3)}</small>
        </strong>
        <time>{clock.date.format(t)}</time>
        {offset && <span className="zoneOffset">{offset}</span>}
      </div>
      <svg className="dial" viewBox="-52 -52 104 104" aria-hidden="true">
        <circle r="50" fill="#0b1e3066" stroke="#d4eff94a" strokeWidth=".8"/>
        <circle r="38.5" fill="none" stroke="#c9e7ef26" strokeWidth=".55"/>
        {Array.from({ length: 60 }, (_, i) => (
          <path
            key={i}
            d={i % 5 ? "M0 -46v2" : "M0 -46v6"}
            stroke={i % 5 ? "#95abc1" : "#e8f8ff"}
            strokeWidth={i % 5 ? 1 : 1.65}
            transform={"rotate(" + 6 * i + ")"}
          />
        ))}
        {size !== "s" && [[0,-31,12],[31,0,3],[0,31,6],[-31,0,9]].map(([x,y,n]) =>
          <text key={n} x={x} y={y} fontSize="9" textAnchor="middle" dominantBaseline="central" fill="#c1d2e1">{n}</text>
        )}
        {[
          [30 * h + m / 2, 22, 3.8],
          [6 * m + s / 10, 35, 2.6],
          [6 * s, 40, 1.4],
        ].map(([angle, size, stroke], i) => (
          <line
            key={i}
            y1={i === 2 ? 10 : 4}
            y2={-size}
            stroke={i === 2 ? "#a5f1dd" : "#f7fbff"}
            strokeWidth={stroke}
            strokeLinecap="round"
            transform={"rotate(" + angle + ")"}
          />
        ))}
        <circle r="3" fill="#10232a" stroke="#a5f1dd" strokeWidth="1.6" />
      </svg>{" "}
      {size === "l" && (
        <div className="zoneComparison">
          <ZoneRow now={t}>
            <span>本地</span>
          </ZoneRow>
          <ZoneRow now={t} timeZone={second}>
            <select
              aria-label="对照城市"
              value={second}
              onChange={(e) => select(e.target.value)}
            >
              {Object.entries(cityNames)
                .filter(([zone]) => zone !== timeZone)
                .map(([zone, name]) => (
                  <option key={zone} value={zone}>
                    {name}
                  </option>
                ))}
            </select>
          </ZoneRow>
        </div>
      )}
    </div>
  );
}
function Forecast({ w, size }) {
  const { live: forecast, notice } = useWeather(w.lat, w.lon);
  const [fahrenheit, setUnit] = useState(false);
  const useF = size !== "s" && fahrenheit;
  const temperature = (value) =>
    Math.round(useF ? value * 1.8 + 32 : value) + "°";
  const days = forecast?.days?.slice(0, 3) || [];
  const low = Math.min(...days.map((d) => d.low)),
    high = Math.max(...days.map((d) => d.high));
  const range = Math.max(1, high - low);
  const Weather = weatherIcon(forecast);
  return (
    <div
      className="glass widget forecast toolWidget"
      data-weather={forecast?.mode}
    >
      <div className="weatherCity" title={weatherTitle(forecast)}>
        <WeatherCredit data={forecast}>
          <MapPin size={15} />
        </WeatherCredit>
        <span>{w.title || w.city || "天气"}</span>
        {forecast?.stale && <small>{forecast.time?.slice(11, 16)}</small>}
        {size === "s" && forecast && <Weather size={22} strokeWidth={1.65} />}
        {size !== "s" && forecast && (
          <button
            className="tempUnit"
            aria-label="用华氏度显示"
            aria-pressed={useF}
            title={useF ? "切换到摄氏度" : "切换到华氏度"}
            onClick={() => setUnit(!fahrenheit)}
          >
            <span>°C</span>
            <span>°F</span>
          </button>
        )}
      </div>
      {forecast ? (
        <>
          <div className="weatherNow">
            <strong>{temperature(forecast.temperature_2m)}</strong>
            <div>
              <b>{forecast.mode}</b>
              {size === "m" && forecast.wind_speed_10m != null && (
                <small>
                  <Wind size={14} />
                  {forecast.wind_speed_10m} km/h
                </small>
              )}
            </div>
            {size !== "s" && <Weather strokeWidth={1.35} />}
          </div>
          {size === "l" && (
            <div className="weatherDetails">
              {[
                [Wind, "风速", forecast.wind_speed_10m, " km/h"],
                [Droplets, "湿度", forecast.relative_humidity_2m, "%"],
                [Cloud, "云量", forecast.cloud_cover, "%"],
              ].map(
                ([Icon, label, value, unit]) =>
                  value != null && (
                    <span key={label}>
                      <small>
                        <Icon size={14} />
                        {label}
                      </small>
                      {value}
                      {unit}
                    </span>
                  ),
              )}
            </div>
          )}
          {days.length > 0 && (
            <div className="future">
              {days.slice(0, size === "s" ? 1 : 3).map((day, i) => (
                <div key={day.date}>
                  <small>{["今天", "明天", "后天"][i]}</small>
                  {size === "l" ? (
                    <>
                      <span>{temperature(day.low)}</span>
                      <div className="tempRange">
                        {i === 0 && Number.isFinite(forecast.temperature_2m) && (
                          <span className="tempMarker" aria-hidden="true"
                            style={{left: Math.max(0,Math.min(1,(forecast.temperature_2m-low)/range))*100 + "%"}} />
                        )}
                        <i
                          style={{
                            left: ((day.low - low) / range) * 100 + "%",
                            right: ((high - day.high) / range) * 100 + "%",
                          }}
                        />
                      </div>
                      <b>{temperature(day.high)}</b>
                    </>
                  ) : (
                    <span>
                      {temperature(day.low)} <b>{temperature(day.high)}</b>
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <p className="weatherEmpty" role="status">
          {notice?.retry ? (
            <button
              type="button"
              aria-label="刷新天气"
              onClick={() => retryWeather(w)}
            >
              <RefreshCw size={16} />
            </button>
          ) : (
            notice?.label || "—"
          )}
        </p>
      )}
    </div>
  );
}
function Bookmarks({ w, data, size, onConfigure }) {
  const [query, setQuery] = useState(null);
  const [group, chooseGroup] = useState("");
  const groups =
    size === "l" && !w.group
      ? [...new Set(data.items.map((item) => item.group).filter(Boolean))]
      : [];
  const selected =
    w.group || (groups.length > 1 && groups.includes(group) ? group : "");
  const searching = size !== "s" && query !== null;
  const term = searching ? query.trim().toLowerCase() : "";
  const links = data.items
    .filter((i) => !selected || selected === i.group)
    .map((item) => {
      const href = shortcutHref(item, data.route?.(item) ?? data.config?.lan);
      return { item, href, host: href ? new URL(href).hostname : "" };
    })
    .filter(
      ({ item, host }) =>
        !term || [item.name, host].some((s) => s.toLowerCase().includes(term)),
    );
  return (
    <div className="glass widget bookmarks toolWidget">
      <Heading w={w} caption={w.title || w.group || "书签夹"}>
        {groups.length > 1 && (
          <select
            value={selected}
            aria-label="筛选书签分组"
            onChange={(e) => chooseGroup(e.target.value)}
          >
            <option value="">全部分组</option>
            {groups.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        )}
        <small>{links.length}</small>
        {size !== "s" && (
          <button
            aria-label="搜索书签"
            title="搜索书签"
            aria-pressed={searching}
            onClick={() => setQuery(searching ? null : "")}
          >
            <Search size={16} />
          </button>
        )}
      </Heading>
      {searching && (
        <CardSearch label="搜索名称或域名" query={query} setQuery={setQuery} />
      )}
      {!!links.length && (
        <div className="bookmarkGrid">
          {links.map(({ item: i, href, host }) => {
            return (
              <ShortcutTarget
                key={i.id}
                item={i}
                href={href}
                onConfigure={onConfigure}
              >
                <ItemIcon item={i} />
                {size !== "s" && (
                  <span className="linkTitle">
                    {i.name}
                    {size === "l" && <small>{host || "设置网址"}</small>}
                  </span>
                )}
                {size === "l" && href && <ArrowUpRight size={15} />}
              </ShortcutTarget>
            );
          })}
        </div>
      )}
      {!links.length && (
        <p role="status">{term ? "没有匹配的书签" : "这个分组还没有网址"}</p>
      )}
    </div>
  );
}
function Frame({ w, size }) {
  const web = w.kind === "内嵌网页";
  const [zoom, scale] = useState(null);
  const [revision, reload] = useState(0);
  const ratio = zoom ?? (size === "s" && web ? 0.75 : 1);
  const style = {
    width: 100 / ratio + "%",
    height: 100 / ratio + "%",
    transform: "scale(" + ratio + ")",
  };
  const zoomButton = (
    <button
      className="frameScale"
      title="调整缩放比例"
      aria-label={"调整缩放比例，当前" + Math.round(ratio * 100) + "%"}
      onClick={() => scale(ratio <= 0.5 ? 1 : ratio - 0.25)}
    >
      {Math.round(ratio * 100)}%
    </button>
  );
  return (
    <div
      className={
        "glass widget frameCard toolWidget " + (web ? "webView" : "htmlView")
      }
    >
      <Heading
        w={w}
        caption={
          w.title || (web && valid(w.url) ? new URL(w.url).hostname : w.kind)
        }
      >
        {size !== "l" && zoomButton}
        {size !== "s" && (
          <button
            aria-label="刷新预览"
            title="刷新预览"
            onClick={() => reload(revision + 1)}
          >
            <RefreshCw size={15} />
          </button>
        )}
        {web && valid(w.url) ? (
          <a href={w.url} title="新窗口打开" target="_blank" rel="noreferrer">
            <ExternalLink size={15} />
          </a>
        ) : (
          size !== "s" && <span className="brackets">&lt;/&gt;</span>
        )}
      </Heading>
      <div className="frameBody" key={revision}>
        {web ? (
          <iframe
            style={style}
            loading="lazy"
            title={w.title || w.kind}
            src={valid(w.url) ? w.url : "about:blank"}
            sandbox="allow-forms allow-scripts"
          />
        ) : (
          <iframe
            style={style}
            sandbox=""
            title={w.title || "自定义组件"}
            srcDoc={
              "<style>:where(html){color:#f7fbff;font:14px/1.6 system-ui;background:transparent;color-scheme:normal;overflow-wrap:anywhere}:where(body){margin:5%}:where(a){color:#a5f1dd}</style>" +
              (w.text || "")
            }
          />
        )}
      </div>
      {size === "l" && (
        <div className="frameTools">
          <small>
            {web && valid(w.url) ? new URL(w.url).host : "静态 HTML"}
          </small>
          <button
            aria-label="缩小"
            disabled={ratio <= 0.5}
            onClick={() => scale(ratio - 0.25)}
          >
            <Minus size={15} />
          </button>
          <button
            className="frameScale"
            title="恢复原始大小"
            onClick={() => scale(1)}
          >
            {Math.round(ratio * 100)}%
          </button>
          <button
            aria-label="放大"
            disabled={ratio >= 1.5}
            onClick={() => scale(ratio + 0.25)}
          >
            <Plus size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
function IPCard({ w, size }) {
  const [ip, read] = useState(""),
    [why, setWhy] = useState(""),
    [shown, reveal] = useState(false),
    [status, feedback] = useState("");
  const [stamp, setStamp] = useState(null);
  const [refresh, reload] = useState(0);
  useEffect(() => {
    let active = true;
    api("ip")
      .then((x) => {
        if (active) {
          read(x.ip);
          setWhy("");
          setStamp(new Date());
        }
      })
      .catch((e) => {
        if (active) {
          read("不可用");
          // A network failure says nothing useful; keep the default caption.
          setWhy(e instanceof TypeError ? "" : e?.message || "");
          setStamp(null);
        }
      });
    return () => {
      active = false;
    };
  }, [refresh]);
  const EyeIcon = shown ? EyeOff : Eye;
  const ok = ip && ip !== "不可用";
  const family = ok ? (ip.includes(":") ? "IPv6" : "IPv4") : "—";
  const protocol = location.protocol.slice(0, -1).toUpperCase();
  const port =
    location.port ||
    (protocol === "HTTPS" ? "443" : protocol === "HTTP" ? "80" : "—");
  useEffect(() => {
    if (!status) return;
    const id = setTimeout(() => feedback(""), 2400);
    return () => clearTimeout(id);
  }, [status]);
  async function copyAddress() {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(ip);
      } else {
        // Direct NAS access over HTTP can lack the async Clipboard API.
        const field = document.createElement("textarea");
        field.value = ip;
        field.readOnly = true;
        field.style.cssText =
          "position:fixed;opacity:0;pointer-events:none;inset:0 auto auto 0";
        const active = document.activeElement;
        document.body.append(field);
        try {
          field.select();
          if (!document.execCommand("copy")) throw Error();
        } finally {
          field.remove();
          active?.focus({ preventScroll: true });
        }
      }
      feedback("已复制");
    } catch {
      feedback("复制失败");
    }
  }
  const refreshButton = (
    <button
      className="ipRefresh"
      onClick={() => {
        read("");
        reveal(false);
        feedback("");
        setWhy("");
        setStamp(null);
        reload(refresh + 1);
      }}
      disabled={!ip}
      aria-label="刷新 IP"
      title="刷新 IP"
    >
      <RefreshCw size={14} />
      {size !== "s" &&
        (stamp
          ? "更新于 " + stamp.toLocaleTimeString("zh-CN", { hour12: false })
          : "刷新")}
    </button>
  );
  return (
    <div className="glass widget ipCard toolWidget">
      <svg viewBox="0 0 120 120" className="wireGlobe" aria-hidden="true">
        <path d="M14 66 Q54 4 103 55 M14 66 Q78 61 87 94" stroke="#a5f1dd" opacity=".58" strokeWidth="1.2"/>
        {[[14,66],[103,55],[87,94]].map(([x,y]) =>
          <circle key={x} cx={x} cy={y} r="2.8" fill="#a5f1dd" stroke="#10232a"/>
        )}
        <circle cx={60} cy={60} r={56} />
        {[18, 36, 48].map((r) => (
          <ellipse key={r} cx="60" cy="60" rx={r} ry="56" />
        ))}
        {[-40, -22, 0, 22, 40].map((y) => (
          <path
            key={y}
            d={
              "M" +
              (60 - Math.sqrt(3136 - y * y)) +
              " " +
              (60 + y) +
              "h" +
              2 * Math.sqrt(3136 - y * y)
            }
          />
        ))}
      </svg>
      <Heading w={w}>
        {size === "s" && refreshButton}
        <button
          disabled={!ok}
          aria-label={shown ? "隐藏 IP" : "显示 IP"}
          onClick={() => reveal(!shown)}
        >
          <EyeIcon size={17} />
        </button>
      </Heading>
      {size !== "s" && refreshButton}
      <strong className={ok && ip.includes(":") && shown ? "ipv6" : ""}>
        {ok
          ? shown
            ? ip
            : ip.includes(":")
              ? "••••:••••:••••"
              : "•••.•••.•••.•••"
          : ip || "读取中…"}
      </strong>
      {size === "l" && (
        <div className="connectionFacts">
          <span>
            <small>地址类型</small>
            {family}
          </span>
          <span>
            <small>页面协议</small>
            {protocol}
          </span>
          <span>
            <small>页面端口</small>
            {port}
          </span>
        </div>
      )}
      <div className="ipFoot">
        <span title={why || "服务器看到的连接来源，经代理访问时可能是代理地址"}>
          {why || (size === "m" && ok ? "连接来源 · " + family : "连接来源")}
        </span>
        <button disabled={!ok} onClick={copyAddress} aria-live="polite">
          {status === "已复制" ? <Check size={14} /> : <Copy size={14} />}
          {status || "复制"}
        </button>
      </div>
    </div>
  );
}
import { Photos } from "./Photos";
import { kinds } from "./layout";
const components = {
  资讯聚合: Headlines,
  音乐: Player,
  照片: Photos,
  日历: Calendar,
  天气: Forecast,
  时钟: WorldTime,
  书签夹: Bookmarks,
  待办: Tasks,
  备忘录: Memo,
  计算器: Calculator,
  "自定义 HTML": Frame,
  内嵌网页: Frame,
  "IP 信息": IPCard,
  正计时: Milestone,
  倒计时: Milestone,
};
for (const kind of kinds)
  if (!Object.hasOwn(components,kind)) throw Error("组件缺少渲染入口 " + kind);
export function Widget(props) {
  const Component = Object.hasOwn(components,props.w.kind) && components[props.w.kind];
  return Component ? <Component {...props} /> : null;
}
