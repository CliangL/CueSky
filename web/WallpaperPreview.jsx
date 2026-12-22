import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Maximize, Minimize2 } from "lucide-react";
import "./wallpaperPreview.css";

// Explicit empty surfaces only. A double-click on anything inside a widget,
// the search results or the category rail belongs to that control.
const blank = [
  "html",
  "body",
  "#root",
  "#root > header",
  ".board",
  ".homeTop",
  ".desktopBody",
  ".gridPlane",
  ".dailyQuote",
].join(",");

export default function WallpaperPreview({ disabled }) {
  const pane = useRef(null);
  useEffect(() => {
    if (disabled) return;
    const dialog = pane.current;
    let timer, touch, lastTap;
    const reveal = () => {
      clearTimeout(timer);
      delete dialog.dataset.idle;
      timer = setTimeout(() => (dialog.dataset.idle = ""), 2350);
    };
    const exit = () => {
      clearTimeout(timer);
      dialog.close();
    };
    function available(e) {
      if (
        e.defaultPrevented ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey
      )
        return false;
      if (dialog.open) return e.target === dialog;
      return (
        e.target.matches?.(blank) &&
        !document.querySelector(".panel, [role=dialog], dialog[open]")
      );
    }
    function toggle(e) {
      e.preventDefault();
      if (dialog.open) exit();
      else dialog.showModal();
    }
    function doubleClick(e) {
      if (e.button === 0 && available(e)) toggle(e);
    }
    function down(e) {
      touch =
        e.pointerType === "touch" && e.isPrimary && available(e) ? e : null;
      if (!touch) lastTap = null;
    }
    // Resolve a touch pair on click, after the browser has discarded swipes
    // and pinches. Closing on pointerup could send the click to a shortcut.
    function tap(e) {
      const start = touch;
      touch = null;
      if (!start || e.timeStamp - start.timeStamp > 450 || !available(e)) {
        lastTap = null;
        return;
      }
      if (
        lastTap &&
        e.timeStamp - lastTap.timeStamp < 360 &&
        Math.hypot(e.clientX - lastTap.clientX, e.clientY - lastTap.clientY) <
          30
      ) {
        lastTap = null;
        toggle(e);
      } else lastTap = e;
    }
    function keys(e) {
      if (!dialog.open) return;
      // Escape must not also clear the desktop's stored search text.
      e.stopPropagation();
      reveal();
      if (e.key === "Escape") {
        e.preventDefault();
        exit();
      } else if (
        ["PageUp", "PageDown", "ArrowUp", "ArrowDown", "Home", "End"].includes(
          e.key,
        )
      ) {
        e.preventDefault();
      }
    }
    dialog.addEventListener("focusin", reveal);
    dialog.addEventListener("pointermove", reveal);
    dialog.addEventListener("pointerdown", reveal);
    dialog.addEventListener("wheel", blockScroll, { passive: false });
    window.addEventListener("keydown", keys, true);
    document.addEventListener("dblclick", doubleClick);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("click", tap);
    return () => {
      window.removeEventListener("keydown", keys, true);
      document.removeEventListener("dblclick", doubleClick);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("click", tap);
      dialog.removeEventListener("focusin", reveal);
      dialog.removeEventListener("pointermove", reveal);
      dialog.removeEventListener("pointerdown", reveal);
      dialog.removeEventListener("wheel", blockScroll);
      exit();
    };
  }, [disabled]);

  return (
    <>
      <button
        type="button"
        className="pill previewButton"
        disabled={disabled}
        aria-label="预览壁纸"
        aria-haspopup="dialog"
        title="预览壁纸，也可双击桌面空白处"
        onClick={() => pane.current.showModal()}
      >
        <Maximize size={18} strokeWidth={1.9} aria-hidden="true" />
      </button>
      {createPortal(
        <dialog className="wallPreview" aria-label="壁纸预览" ref={pane}>
          <button
            type="button"
            className="pill"
            aria-label="返回桌面"
            title="双击空白处或按 Esc 返回桌面"
            onClick={() => pane.current.close()}
          >
            <Minimize2 size={16} />
            返回桌面
            <kbd>Esc</kbd>
          </button>
        </dialog>,
        document.body,
      )}
    </>
  );
}

function blockScroll(event) {
  if (!event.ctrlKey) event.preventDefault();
}
