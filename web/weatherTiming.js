// Foreground precipitation can run twice as often as the full landscape.
// Pair the two before spending any of the scene's spatial/particle budget.
const front = 1000 / 60;
const landscape = 1000 / 30;
export { landscape as landscapeInterval };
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

// A fence missing the start of a refresh need not cost a whole refresh.
// Only one short retry chain can belong to the current animation callback.
// New frames, edits, screen changes and disposal cancel the pending work.
export function windowPaintTask(draw, delay, clock = () => performance.now(),
  post = setTimeout, clear = clearTimeout) {
  let active;
  function cancel() {
    if (active) clear(active.timer);
    active = undefined;
  }
  return {
    cancel,
    submit(start, last, interval) {
      cancel();
      const job = {};
      active = job;
      const attempt = now => {
        if (active !== job) return;
        const age = now - last;
        const wait = age < 66 ? delay(now, age) : 0;
        if (!wait) {
          active = undefined;
          draw(now, interval);
        } else if (now - start + wait <= 13) {
          job.timer = post(() => attempt(clock()), wait);
        } else active = undefined;
      };
      attempt(start);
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

// Local to the browser and origin. Never send a machine's rendering budget
// to the account or bake it into an exported desktop.
export function weatherPacing(mobile = () => false, canBoost = mobile) {
  let spaced = false;
  let paired = false;
  let deadline = 0;
  let slow = 0;
  let stable = 0;
  let detailed = false;
  let retryAfter = 3500;

  return {
    // A compiler workaround is never a quality ceiling. Only a known
    // slow adapter gets a more conservative starting point in automatic.
    reset(modest = false) {
      deadline = slow = stable = 0;
      retryAfter = 3500;
      detailed = paired = false;
      spaced = modest;
      return modest ? .78 : 1;
    },
    get spaced() { return spaced; },
    get detailed() { return detailed; },
    get paired() {
      return mobile() || paired;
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
      return mobile() || paired ? landscape : front;
    },
    due(now, last, interval, nativeWindow = false) {
      // A full window renders traffic and water together. Use the next
      // available refresh up to 60 Hz, retaining the 30 Hz cost budget.
      if (nativeWindow && interval === landscape) {
        deadline = 0;
        return now - last >= front - 2;
      }
      // Keep fractional refresh periods on 75/120/144 Hz panels. Always
      // pass the real elapsed time to physics, never catch up in bursts.
      if (interval !== landscape || !last) {
        deadline = 0;
        return now - last >= interval - 1;
      }
      const next = deadline || last + interval;
      if (!canBoost()) {
        // Desktop clocks may be rounded to integer milliseconds. Keep
        // phase across rounded 32/34 ms gaps and skip missed slots. A
        // window uses the actual callback clock and needs more margin.
        const margin = mobile() ? 4 : 2.5;
        if (now < next - margin || now - last < interval * .58) return false;
        deadline = next + interval * Math.max(1, Math.ceil((now - next) / interval));
        return true;
      }
      if (now < next - 1) return false;
      // Real rAF timestamps are rounded. Re-anchor aligned ticks before
      // sub-millisecond drift can turn them into alternating 50/16 ms gaps.
      const slip = now - next;
      deadline = (Math.abs(slip) < 0.25 || slip > interval / 2 ? now : next) + interval;
      return true;
    },
    observe(interval, elapsed, cost, quality, missed = false) {
      if (missed === null) {
        slow = stable = 0;
        return quality;
      }
      if (interval === resting || !elapsed || elapsed > 500) {
        stable = 0;
        return quality;
      }
      const active = mobile() && interval === landscape;
      const late = (active && missed) ||
        elapsed > interval * (active ? 1.45 : 1.78) || cost > interval * 0.78;
      if (active && !canBoost()) {
        // A desktop window can submit faster than 30 Hz. Count the actual
        // interval, which already includes the previous draw. A 50 ms light
        // update followed by a 17 ms water frame still meets the budget.
        // Cap one-off stalls and never bank credit before a sustained load.
        const debt = missed ? 1 : Math.min(1, (elapsed / interval - 1.06) / .7);
        slow = Math.max(0, Math.min(5, slow + debt));
        stable = slow >= 2.5 ? 0 : stable + elapsed;
      } else {
        slow = Math.max(0, slow + (late ? 1 : active ? -0.1 : -0.4));
        // Occasional compositor jitter must not lock a fast machine into a
        // lower tier forever. A cluster of late frames still cancels recovery.
        stable = late ? (slow >= 3 ? 0 : Math.max(0, stable - 500)) : stable + elapsed;
      }
      if (active && quality === 1 && !detailed && stable >= retryAfter && canBoost()) {
        detailed = true;
        stable = slow = 0;
      } else if (active && detailed && slow >= 5) {
        // On overload shed the extra pixels before reducing effects.
        detailed = false;
        retryAfter = 30000;
        stable = slow = 0;
      } else if (interval === front && slow >= 6) {
        paired = true;
        slow = stable = 0;
      } else if (slow >= (active ? 5 : paired ? 24 : 9) && quality > 0.6) {
        slow = stable = 0;
        // First reuse slow-changing illumination at native resolution.
        // Mobile already has its own cadence and crop budget.
        if (!canBoost() && !spaced) {
          spaced = true;
          return quality;
        }
        return quality > 0.9 ? 0.78 : 0.59;
      } else if (stable > (active ? 30000 : 8500) && (paired || spaced || quality < 1)) {
        slow = stable = 0;
        if (quality < 1) return quality < 0.7 ? 0.78 : 1;
        if (spaced) spaced = false;
        else paired = false;
      }
      return quality;
    },
  };
}
