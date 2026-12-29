// Read older desktops without changing any saved values or image sources.
function slider(value, fallback, max, step = 1) {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(0, Math.round(value / step) * step));
}

export function iconGlass(value) {
  return {
    enabled: value?.enabled === true,
    transparency: slider(value?.transparency, 82, 100),
    frost: slider(value?.frost, 2, 24, 0.5),
    tone: value?.tone === "white" ? "white" : "color",
  };
}

export function iconGlassProps(value) {
  const { enabled, transparency, frost, tone } = iconGlass(value);
  if (!enabled) return {};
  return {
    "data-icon-glass": tone,
    style: {
      "--icon-tint": (100 - transparency) / 100,
      "--icon-frost": frost + "px",
    },
  };
}

// A desktop monitor preference belongs to this browser, not to the synced
// account or a phone layout. Never write during a preview.
export const desktopIconSize = { min: 40, max: 104, step: 2, standard: 70 };
const sizeKey = "cuesky.desktop.iconSize.v1";
export function readIconSize() {
  const { min, max, step, standard } = desktopIconSize;
  try {
    const value = Number(localStorage.getItem(sizeKey));
    if (value >= min && value <= max && value % step === 0) return value;
  } catch { /* Private browsing can disable storage. */ }
  return standard;
}

export function saveIconSize(size) {
  try {
    localStorage.setItem(sizeKey, String(size));
    return true;
  } catch {
    return false;
  }
}
