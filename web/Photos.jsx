import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Maximize2,
  Trash2,
  X,
} from "lucide-react";
import { api, upload } from "./lib";
import "./photos.css";
import { isAlbumImage, previewOnly } from "../preview/full/runtime.js";
import { appPath } from "./appPath.js";
import { useMediaLibrary } from "./MediaFolders.jsx";

const limit = 24;
const intervals = [0, 5, 15, 30, 60, 300];
const photoPath = /^\/api\/files\/[a-f0-9]{64}\.webp$/;
const getPhotos = (w) =>
  Array.isArray(w.photos)
    ? [
        ...new Set(
          w.photos.filter((p) => typeof p === "string" && (isAlbumImage(p) || photoPath.test(p))),
        ),
      ].slice(0, limit)
    : [];
const duration = (w) =>
  intervals.includes(w.photoInterval) ? w.photoInterval : 15;

function Arrows({ step }) {
  return (
    <>
      <button
        type="button"
        className="albumPrev"
        aria-label="上一张"
        onClick={() => step(-1)}
      >
        <ChevronLeft size={18} />
      </button>
      <button
        type="button"
        className="albumNext"
        aria-label="下一张"
        onClick={() => step(1)}
      >
        <ChevronRight size={18} />
      </button>
    </>
  );
}

function Picture({ src, failed, keep }) {
  // Keep the old slide in place while the next one loads and fades in.
  const [shown, setShown] = useState("");
  const [loaded, setLoaded] = useState("");
  return (
    <>
      {shown && shown !== src && keep(shown) && <img key={shown} src={shown} alt="" />}
      <img
        key={src}
        src={src}
        alt=""
        className={
          shown === src ? "" : loaded === src ? "albumArrival" : "albumPending"
        }
        decoding="async"
        loading="lazy"
        draggable={false}
        onLoad={() => setLoaded(src)}
        onError={() => failed(src)}
        onAnimationEnd={() => setShown(src)}
      />
    </>
  );
}

export function Photos({ w, size, open, data }) {
  const folders = data?.ownerDesktop && !previewOnly && w.photoFolders;
  // An unsaved edit or an imported card ID cannot authorize a directory.
  const saved = folders && data._sync?.base?.desktop?.widgets?.find(item => item.id === w.id);
  const linked = !!folders && JSON.stringify(saved?.photoFolders) === JSON.stringify(folders);
  return <Album key={JSON.stringify([w.id, linked, folders])}
    w={w} size={size} open={open} linked={linked} waiting={!!folders && !linked} />;
}

function Album({ w, size = "m", open, linked, waiting }) {
  const [visible, setVisible] = useState(false);
  const { data, error, pending } = useMediaLibrary("photos", linked && visible, w.id);
  const unavailable = data?.folders.find(f => f.active && (f.failed || f.revoked || f.truncated));
  const status = error || unavailable?.error || (waiting ? "等待桌面同步" :
    linked && !data ? (pending ? "正在读取相册…" : "相册暂不可用") : "");
  const photos = React.useMemo(() => [
    ...getPhotos(w), ...(data?.photos || []).map(file => appPath(file.src)),
  ], [w.photos, data]);
  const seconds = duration(w);
  const [bad, skip] = useState(new Set());
  const [cursor, select] = useState({ src: "", index: 0 });
  const usable = React.useMemo(() => photos.filter(src => !bad.has(src)), [photos, bad]);
  const count = usable.length;
  useEffect(() => { skip(new Set()); }, [photos]);
  const [viewing, view] = useState(false);
  const [hover, pause] = useState(false);
  const root = useRef(null),
    dialog = useRef(null),
    swipe = useRef(null);
  const current = usable.indexOf(cursor.src);
  const i = current >= 0 ? current : cursor.index < count ? cursor.index : 0;
  const setIndex = index => select({ src: usable[index], index });
  useEffect(() => {
    if (cursor.src !== usable[i] || cursor.index !== i) setIndex(i);
  }, [i, usable[i]]);
  const step = delta => setIndex((i + delta + count) % count);
  const failed = src => skip(old => old.has(src) ? old : new Set([...old, src]));
  const picture = () => <Picture src={usable[i]} failed={failed} keep={src => usable.includes(src)} />;
  const title = w.title?.trim() || "照片";

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) =>
      setVisible(entry.isIntersecting),
    );
    observer.observe(root.current);
    return () => observer.disconnect();
  }, [!!count]);

  useEffect(() => {
    if (!seconds || count < 2 || !visible || viewing || hover || unavailable?.failed || error) return;
    const id = setInterval(() => {
      if (
        !document.hidden &&
        !root.current?.querySelector(":focus-visible") &&
        !root.current?.closest("[inert]")
      )
        step(w.photoMode === "random" ? 1 + Math.floor(Math.random() * (count - 1)) : 1);
    }, seconds * 1000);
    return () => clearInterval(id);
  }, [seconds, count, visible, viewing, hover, i, w.photoMode, unavailable?.failed, error]);

  useEffect(() => {
    if (viewing && count) dialog.current.showModal();
    else view(false);
  }, [viewing, count]);

  if (!count)
    return (
      <button
        ref={root}
        className="widget glass albumEmpty"
        type="button"
        onClick={() => open({ type: "widget", item: w })}
      >
        <ImagePlus size={24} />
        {status || (photos.length ? "照片加载失败" : linked ? "相册暂无照片" : "添加照片")}
      </button>
    );

  const gesture = {
    onTouchStart(e) {
      swipe.current = e.touches.length === 1 ? e.touches[0] : null;
    },
    onTouchEnd(e) {
      if (!swipe.current) return;
      const dx = e.changedTouches[0].clientX - swipe.current.clientX;
      const dy = e.changedTouches[0].clientY - swipe.current.clientY;
      if (Math.abs(dx) > Math.max(36, Math.abs(dy) * 1.5) && count > 1) {
        step(dx < 0 ? 1 : -1);
        swipe.current = null;
      }
    },
  };
  const keys = (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      step(e.key === "ArrowLeft" ? -1 : 1);
    }
  };
  // Keep the medium card's two adjacent previews and the large card's
  // five-frame strip bounded even when a full album has been uploaded.
  const start = Math.max(0, Math.min(i - 2, count - 5));
  const thumbs =
    size === "m"
      ? [i + 1, i + 2].slice(0, count - 1).map((n) => n % count)
      : size === "l"
        ? usable.slice(start, start + 5).map((_, n) => start + n)
        : [];
  const position = i + 1 + " / " + count;
  return (
    <>
      <section
        ref={root}
        className={"widget glass photoAlbum album-" + size}
        aria-label={title}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") pause(true);
        }}
        onPointerLeave={() => pause(false)}
        onKeyDown={keys}
      >
        <div className="albumStage">
          <button
            type="button"
            className={"albumPhoto" + (w.photoFit === "contain" ? " fit" : "")}
            aria-label={"查看大图，" + position}
            {...gesture}
            onClick={(e) => {
              if (e.nativeEvent.pointerType !== "touch" || swipe.current)
                view(true);
            }}
          >
            {picture()}
            <span className="albumCaption">
              <b>{status || (size !== "s" || w.title ? title : "")}</b>
              {count > 1 ? <span>{position}</span> : <Maximize2 size={14} />}
            </span>
          </button>
          {count > 1 && <Arrows step={step} />}
        </div>
        {count > 1 && thumbs.length > 0 && (
          <div className="albumStrip">
            {thumbs.map((n) => (
              <button
                type="button"
                key={usable[n]}
                onClick={() => setIndex(n)}
                aria-current={n === i}
                aria-label={"第 " + (n + 1) + " 张"}
              >
                <img src={usable[n]} loading="lazy" decoding="async" alt="" />
              </button>
            ))}
          </div>
        )}
      </section>
      {viewing &&
        createPortal(
          <dialog
            ref={dialog}
            className="albumViewer"
            aria-label={title}
            onClose={() => view(false)}
            onKeyDown={(e) => {
              e.stopPropagation();
              keys(e);
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget) dialog.current.close();
            }}
          >
            <button
              type="button"
              aria-label="关闭大图"
              className="albumClose"
              onClick={() => dialog.current.close()}
            >
              <X size={20} />
            </button>
            <div className="albumFull" {...gesture}>
              {picture()}
            </div>
            {count > 1 && <Arrows step={step} />}
            <div aria-live="polite">
              {title} · {position}
            </div>
          </dialog>,
          document.body,
        )}
    </>
  );
}

// Scale oversized originals locally to stay within the upload limit.
async function prepare(file) {
  if (file.size <= 8 * 1024 * 1024) return file;
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas
      .getContext("2d")
      .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((done) =>
      canvas.toBlob(done, "image/jpeg", 0.92),
    );
    if (!blob || blob.size > 8 * 1024 * 1024) throw Error("图片过大，请换一张");
    return blob;
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}

export function PhotoEditor({ value, change, notify, job }) {
  const photos = getPhotos(value),
    count = photos.length;
  const [choice, select] = useState(0);
  const selected = Math.min(choice, Math.max(0, count - 1));
  const chosenButton = useRef(null);
  useEffect(() => {
    chosenButton.current?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [selected]);
  const [progress, report] = useState("");
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const move = (dir) => {
    const n = selected + dir;
    [photos[n], photos[selected]] = [photos[selected], photos[n]];
    select(n);
    change({ photos });
  };
  const add = async () => {
    const files = await upload(
      "image/jpeg,image/png,image/webp,image/gif",
      true,
    );
    if (!files?.length) return;
    if (files.length + count > limit)
      return notify("还可添加 " + (limit - count) + " 张，请重新选择");
    job(async () => {
      let repeats = 0,
        errors = 0,
        reason;
      try {
        for (const [n, file] of files.entries()) {
          if (!mounted.current) return;
          report("正在添加 " + (n + 1) + " / " + files.length);
          try {
            const image = await prepare(file);
            if (!mounted.current) return;
            const { path } = await api("image?purpose=photo", image);
            if (!isAlbumImage(path)) throw Error("未能保存到本机相册");
            if (photos.includes(path)) repeats++;
            else photos.push(path);
          } catch (e) {
            errors++;
            reason = e.message;
          }
        }
        if (!mounted.current) return;
        if (photos.length > count) {
          change({ photos });
          select(count);
        }
        if (errors)
          notify(
            errors +
              " 张未添加，请检查图片格式或重试" +
              (reason ? " · " + reason : ""),
          );
        else if (repeats) notify("已跳过 " + repeats + " 张重复照片");
      } finally {
        report("");
      }
    });
  };
  return (
    <>
      <fieldset className="albumEditor" disabled={!!progress}>
        {count > 0 && (
          <>
            <div className="albumChoices">
              {photos.map((p, n) => (
                <button
                  key={p}
                  ref={n === selected ? chosenButton : null}
                  type="button"
                  onClick={() => select(n)}
                  aria-pressed={n === selected}
                  aria-label={"选择第 " + (n + 1) + " 张"}
                >
                  <img src={p} alt="" loading="lazy" />
                </button>
              ))}
            </div>
            <div className="albumTools">
              <button
                type="button"
                disabled={!selected}
                onClick={() => move(-1)}
              >
                <ChevronLeft size={16} />
                前移
              </button>
              <span>
                {selected + 1} / {count}
              </span>
              <button
                type="button"
                disabled={selected === count - 1}
                onClick={() => move(1)}
              >
                后移
                <ChevronRight size={16} />
              </button>
              <button
                type="button"
                onClick={() => {
                  change({ photos: photos.filter((_, n) => n !== selected) });
                  select(Math.max(0, Math.min(selected, count - 2)));
                }}
              >
                <Trash2 size={15} />
                移除
              </button>
            </div>
          </>
        )}
        <button
          type="button"
          className="albumAdd"
          onClick={add}
          disabled={count >= limit}
        >
          <ImagePlus size={18} />
          {progress || "添加照片"}
          <small>
            {count} / {limit}
          </small>
        </button>
        <small>可多选 JPG、PNG、WebP 或 GIF 静帧，首张为封面</small>
      </fieldset>
      <label className="field">
        <span>自动轮播</span>
        <select
          value={duration(value)}
          onChange={(e) => change({ photoInterval: Number(e.target.value) })}
        >
          {intervals.map((n) => (
            <option key={n} value={n}>
              {n === 0 ? "手动切换" : n >= 60 ? n / 60 + " 分钟" : n + " 秒"}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>播放方式</span>
        <select value={value.photoMode || "sequential"}
          onChange={e => change({ photoMode: e.target.value })}>
          <option value="sequential">顺序轮播</option>
          <option value="random">随机轮播</option>
        </select>
      </label>
      <label className="field">
        <span>主图显示</span>
        <select
          value={value.photoFit || "cover"}
          onChange={(e) => change({ photoFit: e.target.value })}
        >
          <option value="cover">铺满画面</option>
          <option value="contain">完整显示</option>
        </select>
      </label>
    </>
  );
}
