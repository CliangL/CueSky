import React, { useEffect, useRef, useState } from "react";

import { cacheStats } from "./wallpaperCache.js";

const diagnostics = new URLSearchParams(location.search).get("diagnostics") === "1";
const graphics = {
  webgl2: "WebGL 2 暂不可用，已显示静态壁纸",
  "context-lost": "图形连接中断，正在等待浏览器恢复",
  "optics-limited": "高级光影不可用，部分效果已暂停",
  "texture-size": "显卡不支持此壁纸尺寸",
  "texture-units": "显卡可用纹理单元不足",
  "viewport-limit": "画面超出显卡尺寸限制",
};
const transient = /^(scene-assets|scene-map-http-(408|5\d\d)|landscape-render|engine-start|season-start|render)$/;

// Only record state codes and elapsed times, never URLs, user configuration,
// raw exceptions or pixels. The timeline stays in this tab until exported.
function download(events) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(events, null, 2)], {
    type: "application/json",
  }));
  a.download = "CueSky-render.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const stateNames = { ready: "动态运行", loading: "载入中", degraded: "部分受限",
  paused: "已暂停", failed: "加载失败", static: "静态画面" };
const shortId = value => /^[a-f0-9]{64}$/.test(value ?? "") ? value.slice(0, 12) : undefined;
export function SceneHealth({ layer, world, scene, restart, attempt }) {
  const [sample, setSample] = useState("");
  const [status, setStatus] = useState("");
  const [failure, setFailure] = useState("");
  const events = useRef([]);
  const tried = useRef(false);
  useEffect(() => {
    const host = layer.current, canvas = world.current;
    let timer, last, longTasks;
    function record(event, extra) {
      if (!diagnostics) return;
      const list = events.current;
      list.push({ ms: Math.round(performance.now()), event, ...extra });
      if (list.length > 200) list.shift();
    }
    let start, previous, peak = 0, count = 0;
    if (diagnostics) {
      record("scene", { revision: shortId(scene?.revision), season: shortId(scene?.seasonId),
        display: shortId(scene?.displayHash), cache: cacheStats() });
      // Count completed scene submissions only. No extra render loop or GPU reads.
      canvas.cueFrame = workers => {
        const now = performance.now();
        if (document.hidden) return;
        if (previous != null) {
          if (previous === now) return;
          peak = Math.max(peak, now - previous);
          count++;
        } else start = now;
        previous = now;
        if (now - start < 2000) return;
        const fps = Math.round(count * 10000 / (now - start)) / 10;
        const cache = cacheStats(), pool = workers();
        const { width, height, dataset: { pipeline, renderFeatures } } = canvas;
        record("playback", { width, height, fps, longestMs: Math.round(peak),
          pipeline, renderFeatures, cache, pool });
        setSample(width + "×" + height + " · " + fps + " 帧/秒 · 最长 " +
          Math.round(peak) + " ms · 工作线程峰值 " + pool.peak + "/" + pool.limit +
          " · 缓存命中 " + cache.hits + " · 下载 " + cache.downloads);
        count = peak = 0;
        start = now;
      };
    }
    function inspect() {
      const { engineStatus, engineReason } = host.dataset;
      const shown = canvas.style.display === "block";
      const reason = /^[a-z0-9-]{1,50}$/.test(engineReason || "") ? engineReason : "";
      const state = [engineStatus, reason, shown, document.hidden, navigator.onLine].join();
      if (last === state) return;
      last = state;
      if (document.hidden || !shown) {
        previous = undefined;
        peak = count = 0;
        if (diagnostics) setSample("");
      }
      clearTimeout(timer);
      record("state", { engineStatus, reason, shown, attempt, hidden: document.hidden,
        reducedMotion: !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
        pixelRatio: globalThis.devicePixelRatio,
        width: canvas.width, height: canvas.height });
      if (diagnostics) setStatus([stateNames[engineStatus] ?? "准备中",
        reason === "frame-budget" ? "帧预算保护" : reason,
        globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches && "系统减少动态效果",
        shortId(scene?.revision)].filter(Boolean).join(" · "));
      const failed = !shown && ["degraded", "failed"].includes(engineStatus);
      const retry = failed && transient.test(reason) && !tried.current &&
        !document.hidden && navigator.onLine !== false;
      setFailure((["degraded", "failed"].includes(engineStatus) && Object.hasOwn(graphics, reason))
        ? reason : failed && !retry && (transient.test(reason) || reason.startsWith("scene-map-http-"))
        ? reason : "");
      if (retry) {
        timer = setTimeout(() => {
          if (document.hidden || !host.isConnected || canvas.style.display === "block") return;
          tried.current = true;
          record("retry");
          restart();
        }, 1800);
      }
    }
    const observer = new MutationObserver(inspect);
    observer.observe(host, { attributes: true, attributeFilter: ["data-engine-status", "data-engine-reason"] });
    observer.observe(canvas, { attributes: true, attributeFilter: ["style"] });
    const context = event => record(event.type);
    if (diagnostics && globalThis.PerformanceObserver?.supportedEntryTypes?.includes("longtask")) {
      longTasks = new PerformanceObserver(list => {
        for (const task of list.getEntries()) record("longtask", { duration: Math.round(task.duration) });
      });
      longTasks.observe({ type: "longtask" });
    }
    canvas.addEventListener("webglcontextlost", context);
    canvas.addEventListener("webglcontextrestored", context);
    document.addEventListener("visibilitychange", inspect);
    window.addEventListener("online", inspect);
    window.addEventListener("offline", inspect);
    inspect();
    return () => {
      clearTimeout(timer);
      if (diagnostics) delete canvas.cueFrame;
      observer.disconnect();
      longTasks?.disconnect();
      canvas.removeEventListener("webglcontextlost", context);
      canvas.removeEventListener("webglcontextrestored", context);
      document.removeEventListener("visibilitychange", inspect);
      window.removeEventListener("online", inspect);
      window.removeEventListener("offline", inspect);
    };
  }, [layer, world, restart, attempt, scene?.revision, scene?.seasonId, scene?.displayHash]);
  if (!diagnostics && !failure) return null;
  return <div className="sceneHealth">
    {failure && <span role="status">{graphics[failure] ?? (failure.startsWith("scene-map") || failure === "scene-assets"
      ? "壁纸素材加载失败" : "动态壁纸启动失败")}</span>}
    {diagnostics && <span>{[status, sample].filter(Boolean).join(" · ")}</span>}
    <button type="button" onClick={restart}>重试动态壁纸</button>
    {diagnostics && <button type="button" onClick={() => download(events.current)}>导出诊断</button>}
  </div>;
}
