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
