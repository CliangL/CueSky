import { WeatherCredit } from "./DesktopControls.jsx";
import { previewOnly } from "../preview/full/runtime.js";
import { appPath } from "./appPath.js";
import { useMediaLibrary } from "./MediaFolders.jsx";
import { nextSong } from "./musicLibrary.js";
import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import {
  Flame,
  Newspaper,
  Rss,
  RefreshCw,
  Plus,
  Music2,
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
import { ItemIcon, shortcutHref, ShortcutTarget } from "./ItemIcon";
import { Heading, useNow, dayDistance, weatherIcon } from "./WidgetKit";

const emptyFeeds = [];

export function Headlines({ w, feeds = emptyFeeds, open, size = "l", data }) {
  const fixed=feeds.find(f=>f.url===w.feed);
  const lock=fixed?2:w.feed==="weibo"?0:w.feed==="news"?1:null;
  const shelf="cuesky.read."+(data.ownerDesktop ? "owner" : "local");
  const read=()=>{try{return new Set(JSON.parse(localStorage.getItem(shelf)||"[]"))}catch{return new Set()}};
  const [seen,setSeen]=useState(read);
  useEffect(()=>{const refresh=()=>setSeen(read());
    window.addEventListener("cuesky:read",refresh);window.addEventListener("storage",refresh);
    return ()=>{window.removeEventListener("cuesky:read",refresh);window.removeEventListener("storage",refresh)}
  },[shelf]);
  function mark(url){
    const all=read();all.add(url);
    try {localStorage.setItem(shelf,JSON.stringify([...all].slice(-300)));window.dispatchEvent(new Event("cuesky:read"))}
    catch {setSeen(all)}
  }
  const [activeTab, change] = useState(0),
    [state, set] = useState({}),
    [reload, inc] = useState(0),
    [source, pick] = useState("");
  const tab=lock??activeTab;
  const topics=[...new Set(feeds.map(f=>f.topic).filter(Boolean))];
  const selected = fixed?.url || (feeds.some(f=>f.url===source)||topics.some(t=>"topic:"+t===source)?source:"");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const list =
      tab === 0
        ? ["weibo"]
        : tab === 1
          ? ["news"]
          : selected.startsWith("topic:") ? feeds.filter(f=>f.topic===selected.slice(6)).map(f=>f.url)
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
        await Promise.all(list.slice(start, start + 4).map(async (u) => {
          try {
            const articles = await api("news?source=" + encodeURIComponent(u), undefined, "GET", signal);
            rows.push(...articles);
          } catch {
            failed.push(feeds.find((f) => f.url === u)?.title || u);
          }
          if (signal.aborted) return;
          completed++;
          if (!rows.length && completed < list.length) return;
          if (tab === 2)
            rows.sort((x, y) => (Date.parse(y.time) || 0) - (Date.parse(x.time) || 0));
          set({ rows: rows.slice(), failed: failed.length, failures: failed.join("、"),
            time: rows.length ? new Date() : null });
        }));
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
  const time =
    stamp && !isNaN(stamp)
      ? stamp.toLocaleTimeString("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
  return (
    <div className="glass widget news" role="group" aria-label={w.title || w.kind}>
      <div className="newsTabs row spread" role="group" aria-label="资讯来源">
        {["微博热榜", "新闻头条", "RSS 订阅"].map((t, i) => {
          if(lock!==null&&lock!==i)return null;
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
              <span>{fixed?.title || (compact ? ["微博", "头条", "RSS"][i] : t)}</span>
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
          {topics.map(t=><option key={t} value={"topic:"+t}>分类 · {t}</option>)}
          {feeds.map((f) => (
            <option value={f.url} key={f.url}>
              {f.title}
            </option>
          ))}
        </select>
      )}
      <div key={tab + selected} className="headlines" data-metadata={tab > 0 && size === "l"}
        aria-busy={!state.rows}>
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
                href={tab === 0 ? "https://s.weibo.com/top/summary" : "https://www.chinanews.com.cn/"}
                target="_blank"
                rel="noreferrer"
              >
                {tab === 0 ? "打开微博热搜" : "打开中国新闻网"}
                <ArrowUpRight size={14} />
              </a>
            )}
          </p>
        ) : (
          state.rows.map((x, i) => (
            <a
              title={x.title}
              key={x.url + i}
              data-read={seen.has(x.url)||undefined}
              onClick={()=>mark(x.url)}
              href={valid(x.url) ? x.url : "#"}
              target="_blank"
              rel="noreferrer"
            >
              <b>{String(i + 1).padStart(2, "0")}</b>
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
        <button
          aria-label="管理订阅"
          title={tab === 2 && state.failed ? `暂时无法连接：${state.failures}` : "管理订阅"}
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
  const start = week ? date.getDate() : 1;
  const offset = (new Date(y, m, start).getDay() + 6) % 7;
  const weeks = week
    ? 1
    : Math.ceil((new Date(y, m + 1, 0).getDate() + offset) / 7);
  const shift = (by) =>
    set(week ? new Date(y, m, start + by * 7) : new Date(y, m + by, 1));
  function navigate(e, day) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!delta) return;
    e.preventDefault();
    moveFocus.current = true;
    set(new Date(day.getFullYear(), day.getMonth(), day.getDate() + delta));
  }
  return (
    <div className="glass widget calendar" role="group" aria-label="日历">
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
      )}
      <div className="dates" style={{ "--weeks": weeks }} role="group"
        aria-label={y + " 年 " + (m + 1) + " 月，使用方向键选择日期"}>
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

  const lyrics = current?.lrc || "";
  const lines = lyrics
    .split(/\n/)
    .flatMap((s) =>
      Array.from(s.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g), (m) => [
        +m[1] * 60 + Number(m[2]),
        s.replace(/\[.*?\]/g, "").trim(),
      ]),
    )
    .sort((a, b) => a[0] - b[0]);
  const lyric =
    lines.filter((x) => x[0] <= time).at(-1)?.[1] ||
    (!lines.length ? lyrics.split("\n")[0] : "");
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
    if (el.getAttribute("src") !== playable.src) el.src = playable.src;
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
    random,
    shuffle,
    toggle,
    skip,
    start,
    select,
  };
}
export function Player({ m, open, size = "m" }) {
  const [term, query] = useState("");
  const t = m.current;
  const show = () => open({type:"player", tab:"list"});
  const search = () => open({type:"player", tab:"list", q:term.trim()});
  const progress =
    m.duration > 0 ? Math.min(100, (m.time / m.duration) * 100) : 0;
  return (
    <div className={"widget glass music " + (m.play ? "playing" : "")}
      role="group" aria-label="音乐">
      <div className="musicTop">
        <button className="track" aria-haspopup="dialog" onClick={show}>
          <Music2 size={16} />
          音乐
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
      <button className="song" aria-haspopup="dialog" onClick={t ? show : search} title={t?.title || "搜索音乐"}>
        <div className="sleeve">
          <div className="vinyl">
            <i />
          </div>
          <img
            src={appPath(t?.cover || "/album.svg")}
            alt=""
            onError={(e) => {
              if (!e.currentTarget.src.endsWith("/album.svg"))
                e.currentTarget.src = appPath("/album.svg");
            }}
          />
        </div>
        <div className="songInfo">
          <strong>{t?.title || "搜索音乐"}</strong>
          {size === "l" && t?.artist && <small>{t.artist}</small>}
          {(size !== "l" || m.lyric || !t?.artist) && (
            <p key={m.lyric || ""}>
              {m.lyric || t?.artist || (t ? (t.nas ? "NAS 曲库" : "本机音乐") : m.canLink ? "本机与 NAS 曲库" : "本机曲库")}
            </p>
          )}
        </div>
      </button>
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
        <button
          aria-label="随机播放"
          aria-pressed={m.random}
          onClick={() => m.shuffle(!m.random)}
        >
          <Shuffle />
        </button>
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
        <button aria-label="打开播放器" aria-haspopup="dialog" onClick={show}>
          <ArrowUpRight />
        </button>
      </div>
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
  const [value, change] = useState(""),
    [busy, wait] = useState(false);
  const [pending, setPending] = useState(false);
  const todos = w.todos || [],
    done = todos.filter((a) => a.done).length;
  async function set(t) {
    if (busy) return;
    wait(true);
    try {
      return await update({ todos: t });
    } finally {
      wait(false);
    }
  }
  return (
    <div className="glass widget taskCard">
      <Heading w={w}>
        {todos.length > 0 && (
          <span className="counts">
            {size === "s"
              ? "余 " + (todos.length - done) + " 项"
              : done + " / " + todos.length}
          </span>
        )}
        {size !== "s" && todos.length > 0 && (
          <i
            className="progressRing"
            style={{ "--progress": (done / (todos.length || 1)) * 360 + "deg" }}
          />
        )}
      </Heading>
      {size === "s" && (
        <div
          className="taskProgress"
          role="progressbar"
          aria-label="完成进度"
          aria-valuenow={Math.round((100 * done) / (todos.length || 1))}
        >
          <i style={{ width: (100 * done) / (todos.length || 1) + "%" }} />
        </div>
      )}
      {size === "l" && (
        <div className="taskSummary">
          <button aria-pressed={!pending} onClick={() => setPending(false)}>
            全部
          </button>
          <button aria-pressed={pending} onClick={() => setPending(true)}>
            待完成 {todos.length - done}
          </button>
          <span>
            {todos.length ? Math.round((done / todos.length) * 100) : 0}%
          </span>
        </div>
      )}
      <div className="taskList">
        {todos.map((t, i) =>
          size === "l" && pending && t.done ? null : (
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
              <button
                aria-label="删除待办"
                disabled={busy}
                onClick={() => set(todos.filter((v, j) => j !== i))}
              >
                <X size={15} />
              </button>
            </div>
          ),
        )}
        {(!todos.length ||
          (size === "l" && pending && done === todos.length)) && (
          <div className="noTasks">
            <Check size={18} />
            <span>{todos.length ? "全部完成" : "暂无待办"}</span>
          </div>
        )}
      </div>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (value.trim() && (await set([...todos, { text: value.trim() }])))
            change("");
        }}
      >
        <button aria-label="添加待办" disabled={busy}>
          <Plus size={17} />
        </button>
        <input
          value={value}
          disabled={busy}
          onChange={(e) => change(e.target.value)}
          aria-label="新待办"
          placeholder="添加待办事项"
        />
      </form>
    </div>
  );
}
function Memo({ w, update, size }) {
  const [draft, set] = useState(w.text || ""),
    [saving, wait] = useState(false);
  const dirty = draft !== (w.text || "");
  const today = useNow();
  const save = async () => {
    if (!dirty || saving) return;
    wait(true);
    try {
      await update({ text: draft });
    } finally {
      wait(false);
    }
  };
  return (
    <div className="glass widget noteCard">
      <Heading w={w}>
        <small>
          {saving
            ? "保存中"
            : dirty
              ? "编辑中"
              : draft
                ? draft.length + " 字"
                : size === "l"
                  ? today.toLocaleDateString("zh-CN", {
                      month: "long",
                      day: "numeric",
                    })
                  : ""}
        </small>
      </Heading>
      <textarea
        placeholder={size === "s" ? "随手记…" : "写下此刻的想法…"}
        aria-label="备忘内容"
        value={draft}
        onChange={(e) => set(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") e.target.blur();
        }}
      />
      {size === "l" && (
        <div className="noteTools">
          <span>
            {draft ? draft.split("\n").length + " 行" : "离开时自动保存"}
          </span>
          <button
            className="noteSave"
            disabled={saving || !dirty}
            onMouseDown={(e) => e.preventDefault()}
            onClick={save}
          >
            <Check size={14} />
            {dirty ? "保存" : "已保存"}
          </button>
        </div>
      )}
    </div>
  );
}
function Calculator({ w, size }) {
  const [input, set] = useState(""),
    [evaluated, result] = useState(false),
    [previous, remember] = useState("");
  const display = useRef(null);
  useEffect(() => {
    display.current.scrollLeft = display.current.scrollWidth;
  }, [input]);
  function key(k) {
    if (k === "=") {
      try {
        set(String(compute(input || "0")));
        if (input && !evaluated) remember(input);
      } catch {
        set("无法计算");
      }
      result(true);
      return;
    }
    if (k === "C") {
      set("");
      remember("");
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
      className="glass widget calcCard"
      aria-label={w.title || w.kind}
      tabIndex={0}
      onKeyDown={(e) => {
        const k = { Backspace: "⌫", Escape: "C", Enter: "=" }[e.key] || e.key;
        if (e.key === "Enter" && e.target.tagName === "BUTTON") return;
        if (k.length === 1 && "C⌫()0123456789./*-+=".includes(k)) {
          e.preventDefault();
          key(k);
        }
      }}
    >
      {size === "l" && (
        <div className="calcHistory">
          <button
            title="上次算式"
            disabled={!previous}
            onClick={() => {
              set(previous);
              result(false);
            }}
          >
            <RotateCcw size={14} />
            <span>
              {previous
                ? previous.replaceAll("*", "×").replaceAll("/", "÷") + " ="
                : "暂无计算记录"}
            </span>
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
        {Array.from("C()⌫789/456*123-0.=+").map((k, i) => (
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
        ))}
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
  const target = new Date(w.target + "T00:00:00");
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
      className={"glass widget milestone " + (since ? "elapsed" : "countdown")}
    >
      <Heading w={w} />
      <div className="horizonSun" />
      <Landscape />
      <div className="dayAmount">
        {distance === 0 ? (
          <b>{desc}</b>
        ) : (
          <>
            <small>{desc}</small>
            <strong className={Math.abs(distance) >= 1000 ? "long" : ""}>
              {Math.abs(distance)}
            </strong>
            天
          </>
        )}
      </div>
      <time>
        {target.toLocaleDateString("zh-CN", {
          year: "numeric",
          month: "long",
          day: "numeric",
          weekday: size === "s" ? undefined : "short",
        })}
      </time>
      {size === "l" && (
        <div className="targetWeek">
          {weekdays.map((label, index) => {
            const d = new Date(target);
            d.setDate(target.getDate() - ((target.getDay() + 6) % 7) + index);
            return (
              <span
                key={label}
                className={d.getTime() === target.getTime() ? "markedDay" : ""}
              >
                <small>{label}</small>
                <b>{d.getDate()}</b>
              </span>
            );
          })}
        </div>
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
function WorldTime({ w, size }) {
  const t = useNow(1000),
    timeZone = w.zone || "Asia/Shanghai";
  const time = t.toLocaleTimeString("zh-CN", { hour12: false, timeZone }),
    [h, m, s] = time.split(":").map(Number);
  const Symbol = h > 6 && h < 18 ? Sun : MoonStar;
  const offset =
    size === "l"
      ? new Intl.DateTimeFormat("en-US", {
          timeZone,
          timeZoneName: "shortOffset",
        })
          .formatToParts(t)
          .find((p) => p.type === "timeZoneName")?.value
      : "";
  return (
    <div className="glass widget worldTime">
      <div className="cityTime">
        <div>
          <Symbol size={16} />
          {w.title || cityNames[timeZone] || timeZone}
        </div>
        <strong>
          {time.slice(0, 5)}
          <small>{time.slice(-3)}</small>
        </strong>
        <time>
          {t.toLocaleDateString("zh-CN", {
            timeZone,
            month: "long",
            day: "numeric",
            weekday: "short",
          })}
        </time>
      </div>
      <svg className="dial" viewBox="-52 -52 104 104" aria-hidden="true">
        <circle r="50" fill="#f2f6ff" />
        {Array.from({ length: 60 }, (_, i) => (
          <path
            key={i}
            d={i % 5 ? "M0 -46v2" : "M0 -46v6"}
            stroke={i % 5 ? "#a8b4c3" : "#384863"}
            strokeWidth={i % 5 ? 1 : 1.65}
            transform={"rotate(" + 6 * i + ")"}
          />
        ))}
        {[
          [30 * h + m / 2, 24, 3.8],
          [6 * m + s / 10, 35, 2.6],
          [6 * s, 40, 1.4],
        ].map(([angle, size, stroke], i) => (
          <line
            key={i}
            y1={i === 2 ? 10 : 4}
            y2={-size}
            stroke={i === 2 ? "#f36743" : "#20293c"}
            strokeWidth={stroke}
            strokeLinecap="round"
            transform={"rotate(" + angle + ")"}
          />
        ))}
        <circle r="3" fill="#ef633e" />
      </svg>
      {size === "l" && (
        <div className="zoneComparison">
          <span>{offset}</span>
          <span>
            本地{" "}
            {t.toLocaleTimeString("zh-CN", {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            })}
          </span>
        </div>
      )}
    </div>
  );
}
function Forecast({ w, size }) {
  const { live: forecast, notice } = useWeather(w.lat, w.lon);
  const days = forecast?.days?.slice(0, 3) || [];
  const low = Math.min(...days.map((d) => d.low)),
    high = Math.max(...days.map((d) => d.high));
  const range = Math.max(1, high - low);
  const Weather = weatherIcon(forecast);
  return (
    <div className="glass widget forecast" data-weather={forecast?.mode}>
      <div className="weatherCity">
        <WeatherCredit data={forecast}><MapPin size={15} /></WeatherCredit>
        <span>{w.title || w.city || "天气"}</span>
        {forecast?.stale && <small>{forecast.time?.slice(11, 16)}</small>}
        {size === "s" && forecast && <Weather size={22} strokeWidth={1.65} />}
      </div>
      {forecast ? (
        <>
          <div className="weatherNow">
            <strong>{Math.round(forecast.temperature_2m)}°</strong>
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
                      <span>{day.low}°</span>
                      <div className="tempRange">
                        <i
                          style={{
                            left: ((day.low - low) / range) * 100 + "%",
                            right: ((high - day.high) / range) * 100 + "%",
                          }}
                        />
                      </div>
                      <b>{day.high}°</b>
                    </>
                  ) : (
                    <span>
                      {day.low}° <b>{day.high}°</b>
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
            <button type="button" aria-label="刷新天气" onClick={() => retryWeather(w)}>
              <RefreshCw size={16} />
            </button>
          ) : "—"}
        </p>
      )}
    </div>
  );
}
function Bookmarks({ w, data, size, onConfigure }) {
  const links = data.items.filter((i) => !w.group || w.group === i.group);
  return (
    <div className="glass widget bookmarks">
      <Heading w={w} caption={w.title || w.group || "书签夹"}>
        <small>{links.length}</small>
      </Heading>
      {!!links.length && (
        <div className="bookmarkGrid">
          {links.map((i) => {
            const href = shortcutHref(i, data.route?.(i) ?? data.config?.lan);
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
                    {size === "l" && (
                      <small>{href ? new URL(href).hostname : "设置网址"}</small>
                    )}
                  </span>
                )}
                {size === "l" && href && <ArrowUpRight size={15} />}
              </ShortcutTarget>
            );
          })}
        </div>
      )}
      {!links.length && <p>这个分组还没有网址</p>}
    </div>
  );
}
function Frame({ w, size }) {
  const web = w.kind === "内嵌网页";
  const [zoom, scale] = useState(null);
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
    <div className={"glass widget frameCard " + (web ? "webView" : "htmlView")}>
      <Heading
        w={w}
        caption={
          w.title || (web && valid(w.url) ? new URL(w.url).hostname : w.kind)
        }
      >
        {size !== "l" && zoomButton}
        {web && valid(w.url) ? (
          <a href={w.url} title="新窗口打开" target="_blank" rel="noreferrer">
            <ExternalLink size={15} />
          </a>
        ) : (
          size !== "s" && <span className="brackets">&lt;/&gt;</span>
        )}
      </Heading>
      <div className="frameBody">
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
              "<style>:where(html){color:#f3f7ff;font:14px system-ui;background:transparent;color-scheme:normal}</style>" +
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
    [copied, copy] = useState(false);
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
  return (
    <div className="glass widget ipCard">
      <svg viewBox="0 0 120 120" className="wireGlobe" aria-hidden="true">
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
        <button
          aria-label={shown ? "隐藏 IP" : "显示 IP"}
          onClick={() => reveal(!shown)}
        >
          <EyeIcon size={17} />
        </button>
      </Heading>
      {size !== "l" && (
        <button className="ipRefresh" aria-label="刷新 IP" disabled={!ip}
          onClick={() => {reveal(false); read(""); reload(refresh + 1)}}><RefreshCw size={14} /></button>
      )}
      {size === "l" && (
        <button
          className="ipRefresh"
          onClick={() => {
            read("");
            reveal(false);
            setStamp(null);
            reload(refresh + 1);
          }}
          disabled={!ip}
          aria-label="刷新 IP"
        >
          <RefreshCw size={14} />
          {stamp
            ? "更新于 " + stamp.toLocaleTimeString("zh-CN", { hour12: false })
            : "刷新"}
        </button>
      )}
      <strong className={ok && ip.includes(":") && shown ? "ipv6" : ""}>
        {ok
          ? shown
            ? ip
            : ip.includes(":")
              ? "••••:••••:••••"
              : "•••.•••.•••.•••"
          : ip || "读取中…"}
      </strong>
      <div className="ipFoot">
        <span title={why || "服务器看到的连接来源，经代理访问时可能是代理地址"}>{why || "直连来源 · " + (ok ? (ip.includes(":") ? "IPv6" : "IPv4") : "IP")}</span>
        <button
          disabled={!ok}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(ip);
              copy(true);
              setTimeout(() => copy(false), 1800);
            } catch {
              reveal(true);
            }
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "已复制" : "复制"}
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
