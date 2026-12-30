import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, ImagePlus, X } from "lucide-react";
import { dwellTime, photoRound } from "./photoPlayback.js";
import "./photos.css";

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

function Picture({ src, direction, effect, failed, keep, presented }) {
  // Decode in the same keyed DOM node that will be displayed. Pending
  // requests disappear on a second swipe, including their late callbacks.
  const [frame, setFrame] = useState({ shown: "", old: "" });
  const shown = frame.shown && keep(frame.shown) ? frame.shown : "";
  const old = frame.old && keep(frame.old) && frame.old !== src ? frame.old : "";
  const pending = shown !== src;
  React.useLayoutEffect(() => {
    // A rapid reversal reuses an already decoded image, so no new load event fires.
    if (frame.old === src) setFrame({ shown: src, old: shown, direction, effect });
  }, [src, frame.old, shown, direction, effect]);
  useEffect(() => {
    if (shown && !pending) presented?.(shown);
  }, [shown, pending, presented]);
  useEffect(() => {
    if (!frame.old) return;
    // Also release the previous surface if animations are disabled or cancelled.
    const id = setTimeout(() => setFrame(f => ({ ...f, old: "" })), 1100);
    return () => clearTimeout(id);
  }, [frame.old, frame.shown]);
  async function ready(event) {
    const node = event.currentTarget;
    try {
      await node.decode?.();
    } catch {
      if (node.isConnected) failed(src);
      return;
    }
    if (!node.isConnected) return;
    const move = matchMedia("(prefers-reduced-motion: no-preference)").matches;
    setFrame({ shown: src, old: move ? shown : "", direction, effect });
  }
  const layers = [old, shown, pending && src].filter(Boolean);
  return layers.map(url => <img
    key={url}
    src={url}
    alt=""
    className={url === old ? "albumLeaving" : url !== shown ? "albumPending" : old ? "albumArrival" : ""}
    data-effect={frame.effect}
    data-reverse={frame.direction < 0 || undefined}
    decoding="async"
    loading="lazy"
    draggable={false}
    onLoad={url !== shown && url === src ? ready : undefined}
    onError={() => failed(url)}
    onAnimationEnd={url === shown && old ? () => {
      setFrame(f => f.shown === url ? {...f, old:""} : f);
    } : undefined}
  />);
}

export function PhotoCarousel({
  photos, seconds, random, size = "m", w, open, status, onVisible, blocked,
}) {
  const [visible, setVisible] = useState(false);
  const [bad, skip] = useState(new Set());
  const usable = React.useMemo(() => photos.filter(src => !bad.has(src)), [photos, bad]);
  const count = usable.length;
  useEffect(() => { skip(new Set()); }, [photos]);
  const [viewing, view] = useState(false);
  const [hover, pause] = useState(false);
  const [drag, preview] = useState(null);
  const suppressClick = useRef(false);
  const [focused, focus] = useState(false);
  const [presented, present] = useState("");
  const [hidden, hide] = useState(document.hidden);
  const root = useRef(null), dialog = useRef(null), swipe = useRef(null);
  const round = useRef(null);
  // Seed once, even when a NAS supplies the first batch asynchronously.
  const [seed] = useState(Math.random);
  const [cursor, select] = useState({ src: "", index: 0 });
  const current = usable.indexOf(cursor.src);
  const i = current >= 0 ? current : !cursor.src && random && seconds
    ? Math.floor(seed * count) : Math.min(cursor.index, Math.max(0, count - 1));
  const src = usable[i];
  useEffect(() => {
    if (cursor.src !== src || cursor.index !== i)
      select({ src, index: i });
  }, [i, src, cursor]);
  useEffect(() => {
    // A periodic scan that returns the same URLs must not reshuffle.
    const last = round.current?.list;
    if (last && (last.length !== count || last.some((url, n) => url !== usable[n])))
      round.current = null;
  }, [usable, count]);
  function setIndex(index, direction = index < i ? -1 : 1) {
    round.current = null;
    select({ src: usable[index], index, direction });
  }
  const step = delta => setIndex((i + delta + count) % count, Math.sign(delta));
  const failed = src => skip(old => old.has(src) ? old : new Set([...old, src]));
  const picture = onShown => {
    const peek = drag && drag.full === !onShown && usable.includes(drag.src) && drag.src;
    return <>
      <Picture src={usable[i]} direction={cursor.direction} effect={cursor.effect}
        failed={failed} keep={src => usable.includes(src)} presented={onShown} />
      {peek && <img key={peek} className="albumPeek" src={peek} alt="" draggable={false}
        decoding="async" data-forward={drag.direction > 0 || undefined}
        onLoad={async event => {
          const node = event.currentTarget;
          try { await node.decode?.(); }
          catch { if (node.isConnected) failed(peek); return; }
          node.dataset.decoded = "true";
        }}
        onError={() => failed(peek)}/>}
    </>;
  };
  const title = w.title?.trim() || "照片";

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
      onVisible?.(entry.isIntersecting);
    });
    observer.observe(root.current);
    const visibility = () => hide(document.hidden);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [!!count, onVisible]);

  const pendingImage = presented !== src;
  const advancing = !!seconds && count > 1 && visible && !viewing && !hover && !drag &&
    !focused && !hidden && !pendingImage && !blocked;
  const advance = React.useEffectEvent(() => {
    if (swipe.current || root.current?.closest("[inert]")) return false;
    let index = (i + 1) % count;
    if (random) {
      let order = round.current?.order;
      if (!order?.length) {
        order = photoRound(count, i, !round.current);
        round.current = { list: usable, order };
      }
      index = order.pop();
    } else {
      round.current = null;
    }
    // No two consecutive automatic transitions use the same motion.
    const effects = ["dissolve", "drift", "push"].filter(f => f !== cursor.effect);
    const effect = effects[Math.floor(Math.random() * effects.length)];
    select({ src: usable[index], index, direction: 1, effect });
    return true;
  });
  useEffect(() => {
    if (!advancing) return;
    // Start a fresh dwell only after decode. Never queue ticks behind a slow NAS.
    let timer;
    const schedule = () => {
      timer = setTimeout(() => { if (!advance()) schedule(); }, dwellTime(seconds));
    };
    schedule();
    return () => clearTimeout(timer);
  }, [advancing, seconds, presented]);

  useEffect(() => {
    if (viewing && count) dialog.current.showModal();
    else view(false);
  }, [viewing, count]);

  if (!count)
    return (
      <button
        ref={root}
        className="widget glass albumEmpty"
        aria-label={status || (photos.length ? "照片加载失败" : "添加照片")}
        type="button"
        onClick={() => open({ type: "widget", item: w })}
      >
        <ImagePlus size={24} />
      </button>
    );

  // Only track horizontal drags. Native vertical panning and pinch zoom remain available.
  // A single neighbouring image is requested when the direction becomes known.
  function release(event, cancel = false) {
    const state = swipe.current;
    if (!state || state.id !== event.pointerId) return;
    swipe.current = null;
    const el = event.currentTarget;
    delete el.dataset.dragging;
    if (el.hasPointerCapture(state.id)) el.releasePointerCapture(state.id);
    el.style.removeProperty("--slide");
    if (!state.direction) return;
    suppressClick.current = true;
    const speed = Math.abs(state.dx) / Math.max(1, event.timeStamp - state.at);
    const advance = !cancel && (Math.abs(state.dx) > Math.min(84, state.width * .24)
      || (Math.abs(state.dx) > 18 && speed > .48));
    if (advance) {
      step(state.direction);
      if (state.motion && el.querySelector(".albumPeek[data-decoded]")) {
        // Start at the last dragged position and settle on the nearest frame.
        el.style.setProperty("--from", state.dx + "px");
        el.dataset.snap = state.direction > 0 ? "next" : "prev";
      }
    }
    preview(null);
  }
  const gesture = {
    onPointerDown(e) {
      if (!e.isPrimary || e.button !== 0 || swipe.current) return;
      suppressClick.current = false;
      if (count < 2 || pendingImage) return;
      const el = e.currentTarget;
      delete el.dataset.snap;
      swipe.current = { id:e.pointerId, x:e.clientX, y:e.clientY, at:e.timeStamp,
        width:el.clientWidth, motion:matchMedia("(prefers-reduced-motion: no-preference)").matches };
      el.setPointerCapture(e.pointerId);
    },
    onPointerMove(e) {
      const state = swipe.current;
      if (!state || state.id !== e.pointerId) return;
      const dx = e.clientX - state.x, dy = e.clientY - state.y;
      if (!state.direction && Math.abs(dx) < Math.max(6, Math.abs(dy) * 1.25)) return;
      const el = e.currentTarget;
      const direction = dx < 0 ? 1 : -1;
      state.dx = Math.sign(dx) * Math.min(Math.abs(dx), state.width * .92);
      if (state.motion) {
        if (state.direction !== direction)
          preview({full:!!viewing, direction, src:usable[(i + direction + count) % count]});
        el.dataset.dragging = "true";
        el.style.setProperty("--slide", state.dx + "px");
      }
      state.direction = direction;
    },
    onPointerCancel(e) { release(e, true); },
    onLostPointerCapture(e) { release(e, true); },
    onPointerUp(e) { release(e); },
    onAnimationEnd(e) {
      if (e.animationName === "albumSnapIn") delete e.currentTarget.dataset.snap;
    },
  };
  const keys = (e) => {
    if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setIndex(e.key === "Home" ? 0 : count - 1);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      step(e.key === "ArrowLeft" ? -1 : 1);
    }
  };

  const active = pendingImage ? usable.indexOf(presented) : i;
  const position = (active < 0 ? i : active) + 1 + " / " + count;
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
        onFocus={event => focus(event.target.matches(":focus-visible"))}
        onBlur={() => focus(false)}
        onKeyDown={keys}
      >
        <div className="albumStage">
          <button
            type="button"
            className={"albumPhoto" + (w.photoFit === "contain" ? " fit" : "")}
            aria-label={"查看大图，" + position}
            aria-busy={pendingImage}
            {...gesture}
            onClick={(e) => {
              if (!e.detail || !suppressClick.current) view(true);
            }}
          >
            {picture(present)}
          </button>
        </div>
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
