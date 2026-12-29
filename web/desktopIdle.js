import { useEffect } from "react";

export const idleOptions = [
  [10, "10 秒"],
  [15, "15 秒"],
  [30, "30 秒"],
  [60, "1 分钟"],
  [120, "2 分钟"],
  [0, "从不隐藏"],
];
export function idleSeconds(value) {
  return idleOptions.some(([n]) => n === value) ? value : 15;
}

// Leave React and the WebGL player alone on pointer motion. Only the two
// visibility transitions touch the DOM, and there is at most one timer.
export function useDesktopIdle(seconds) {
  useEffect(() => {
    if (!seconds) return;
    const delay = seconds * 1000;
    const body = document.body;
    let timer,
      deadline,
      wakeTap = false,
      pressed = false,
      hidden = false;
    function check() {
      timer = undefined;
      if (document.hidden || pressed) return;
      const left = deadline - performance.now();
      if (left > 0) {
        timer = setTimeout(check, left);
        return;
      }
      if (
        document.querySelector(
          "dialog[open], [role=dialog], .phoneDesk .categoryDock[data-open], .finder .results, iframe:hover, iframe:focus, input:focus, textarea:focus, select:focus, [contenteditable]:focus, :focus-visible",
        )
      ) {
        timer = setTimeout(check, delay);
        return;
      }
      hidden = true;
      body.dataset.deskIdle = "";
    }
    function activity(e) {
      if (e?.type === "pointerdown") {
        pressed = true;
        // Mobile browsers can hit-test a synthetic click again after
        // the controls have faded in. Keep the visible controls live.
        wakeTap =
          hidden &&
          e.pointerType === "touch" &&
          !e.target.closest(".when, .finder");
      } else if (e?.type === "pointermove") {
        if (!e.buttons) pressed = false;
      } else if (
        e?.type === "pointerup" ||
        e?.type === "pointercancel" ||
        e?.type === "blur" ||
        e?.type === "visibilitychange"
      )
        pressed = false;
      if (hidden) {
        hidden = false;
        delete body.dataset.deskIdle;
      }
      deadline = performance.now() + delay;
      if (timer === undefined && !document.hidden && !pressed)
        timer = setTimeout(check, delay);
    }
    function guardTap(e) {
      if (!wakeTap || !e.detail) return;
      wakeTap = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    const events = [
      "pointermove",
      "pointerdown",
      "pointerup",
      "pointercancel",
      "wheel",
      "scroll",
      "keydown",
      "focusin",
      "focusout",
      "visibilitychange",
    ];
    const options = { capture: true, passive: true };
    for (const type of events)
      document.addEventListener(type, activity, options);
    document.addEventListener("click", guardTap, true);
    window.addEventListener("blur", activity);
    window.addEventListener("focus", activity);
    activity();
    return () => {
      clearTimeout(timer);
      delete body.dataset.deskIdle;
      for (const type of events)
        document.removeEventListener(type, activity, options);
      document.removeEventListener("click", guardTap, true);
      window.removeEventListener("blur", activity);
      window.removeEventListener("focus", activity);
    };
  }, [seconds]);
}
