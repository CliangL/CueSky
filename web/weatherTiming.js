// Foreground precipitation can run twice as often as the full landscape.
// Pair the two before spending any of the scene's spatial/particle budget.
const front = 1000 / 60;
const landscape = 1000 / 30;
const resting = 250;
export const inputWindow = 180;

// A microtask still runs inside the browser's rendering update. Post one
// task from rAF so the browser can finish layout and paint the edit first.
export function lakePaintTask(draw, post = setTimeout, cancel = clearTimeout) {
  let pending;
  return {
    enqueue(now, interval) {
      if (pending) {
        // A late task consumes only the newest tick, without restarting its
        // timer on every key or catching up on missed frames in a burst.
        pending.now = now;
        pending.interval = interval;
        return;
      }
      const job = { now, interval };
      pending = job;
      job.timer = post(() => {
        if (pending !== job) return;
        pending = undefined;
        draw(job.now, job.interval);
      }, 0);
    },
    cancel() {
      if (!pending) return;
      cancel(pending.timer);
      pending = undefined;
    },
  };
}

// The rAF timestamp belongs to the refresh, not the start of our callback.
// Don't bunch two expensive lake submissions after a late callback. Give
// a fresh edit a paint opportunity, bounded even for an IME key repeat.
export function lakePaintDue(now, previous, activity) {
  const age = now - previous;
  const recent = now - activity;
  if (recent < front + 5 && age < 55) return false;
  // Allow a few ms of callback jitter on either side of the vsync.
  return age >= (recent < inputWindow ? landscape + front : landscape) - 4;
}

export function weatherPacing() {
  let paired = false;
  let slow = 0;
  let stable = 0;

  return {
    get paired() {
      return paired;
    },
    interval(idle, fast, last, inputAt, now, lakeEditing = false) {
      if (idle) return resting;
      if (!fast) return landscape;
      // Age uses the event clock: the rAF timestamp may predate the key.
      // The caller measures the deadline from the last *draw*, so another
      // key cannot keep pushing the weather into the future.
      if (last && now - inputAt < inputWindow) {
        if (lakeEditing || inputAt > last) return landscape + front;
        return landscape;
      }
      return paired ? landscape : front;
    },
    observe(interval, elapsed, cost, quality) {
      if (interval === resting || !elapsed || elapsed > 500) {
        stable = 0;
        return quality;
      }
      const late = elapsed > interval * 1.78 || cost > interval * 0.78;
      slow = Math.max(0, slow + (late ? 1 : -0.4));
      stable = late ? 0 : stable + elapsed;
      if (interval === front && slow >= 6) {
        paired = true;
        slow = stable = 0;
      } else if (slow >= 24 && quality > 0.6) {
        slow = stable = 0;
        return quality > 0.9 ? 0.78 : 0.59;
      } else if (stable > 8500 && (paired || quality < 1)) {
        slow = stable = 0;
        if (quality < 1) return quality < 0.7 ? 0.78 : 1;
        paired = false;
      }
      return quality;
    },
  };
}
