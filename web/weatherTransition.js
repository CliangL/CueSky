import { climateDuration, climateProgress } from "./landscape/conditions.js";

// The screen layer is a single transparent canvas. Retire droplets while
// they're still moving, swap the particle family only at zero opacity,
// then bring in the new precipitation. No extra full-screen copy is needed.
const mix = (a, b, t) => a + (b - a) * t;
const numeric = [
  "intensity",
  "surfaceRain",
  "wind",
  "gust",
  "speed",
  "mist",
  "cover",
];
export function weatherTransition() {
  let from, destination, start, level, swap;
  function sample(now, reduced = false) {
    const elapsed = Math.max(0, (now - start) / 1000);
    if (!from || reduced || elapsed >= climateDuration) {
      from = null;
      return { profile: destination, alpha: 1, active: false };
    }
    const progress = climateProgress(elapsed);
    if (swap) {
      const fadeOut = 0.36;
      if (elapsed < fadeOut * climateDuration)
        return {
          profile: from,
          alpha: level * (1 - climateProgress(elapsed / fadeOut)),
          active: true,
        };
      return {
        profile: destination,
        alpha: climateProgress(
          (elapsed - fadeOut * climateDuration) / (1 - fadeOut),
        ),
        active: true,
      };
    }
    const profile = { ...destination };
    for (const key of numeric)
      profile[key] = mix(from[key], destination[key], progress);
    return { profile, alpha: mix(level, 1, progress), active: true };
  }
  function move(next, now, instant = false) {
    const visible = sample(now);
    start = now;
    destination = next;
    if (instant || !next) {
      from = null;
      return;
    }
    from = visible.profile ?? next;
    level = visible.profile ? visible.alpha : 0;
    swap = from.mode !== next.mode || from.night !== next.night;
    if (!swap && level === 1 && numeric.every((k) => from[k] === next[k]))
      from = null;
  }
  return { sample, move };
}
