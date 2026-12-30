import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ImagePlus, Trash2 } from "lucide-react";
import { PhotoCarousel } from "./PhotoCarousel.jsx";
import { photoIntervals, dwellRange } from "./photoPlayback.js";
import { api, upload } from "./lib";
import { isAlbumImage, previewOnly } from "../preview/full/runtime.js";
import { appPath } from "./appPath.js";
import { useMediaLibrary } from "./MediaFolders.jsx";

const limit = 24;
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
  photoIntervals.includes(w.photoInterval) ? w.photoInterval : 15;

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
    ...getPhotos(w).map(appPath), ...(data?.photos || []).map(file => appPath(file.src)),
  ], [w.photos, data]);
  const { photoMode = "random" } = w;
  return <PhotoCarousel w={w} size={size} open={open} photos={photos}
    seconds={duration(w)} random={photoMode === "random"}
    onVisible={setVisible} status={status} blocked={!!error || !!unavailable?.failed} />;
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
                  <img src={appPath(p)} alt="" loading="lazy" />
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
        <small>可多选 JPG、PNG、WebP 或 GIF 静帧</small>
      </fieldset>
      <label className="field">
        <span>每张停留时间</span>
        <select
          value={duration(value)}
          onChange={(e) => change({ photoInterval: Number(e.target.value) })}
        >
          {photoIntervals.map((n) => (
            <option key={n} value={n}>
              {n === 0 ? "手动切换" : "随机 " + dwellRange(n).join("–") + " 秒"}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>播放方式</span>
        <select value={value.photoMode || "random"}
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
