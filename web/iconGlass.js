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

// Only render local vector alternatives for the exact bundled icon and
// destination pair. Edited links, custom starter profiles and uploaded
// images keep their own source. No origin is contacted for identification.
const starterArtwork = new Map([
  ["https://github.com/", ["github",
    "/starter-icons/fb41458a5f0b948f9b475c5a5b48a31d16ac208f336b9197f0204ed5f9db652e.webp"]],
  ["https://chatgpt.com/", ["chatgpt",
    "/starter-icons/3ff0042d02622324160591120b22f7cb10eb677957a23ffa42324847ed2c4e92.webp"]],
  ["https://www.cloudflare.com/", ["cloudflare",
    "/starter-icons/ff9863e5a1256c07a766c2a012128fd9de90c0943deb6ee698b4928b6ed06305.webp"]],
  ["https://www.feishu.cn/", ["feishu",
    "/starter-icons/1998c82b0acbfbf717e76f1dbf7029962b2ce3df3612d6e6241550a31cb9d9ab.webp"]],
  ["https://www.bilibili.com/", ["bilibili",
    "/starter-icons/f9c443d588f64ce85dd6df6b7be5d277a1a804244c4aa186af261deda2a6389a.webp"]],
  ["https://www.youtube.com/", ["youtube",
    "/starter-icons/b1f2bdfdc54bfaec37fe66cac2ce5ebfdf42a795ebb090d5ae58558105726b74.webp"]],
  ["https://www.zhihu.com/", ["zhihu",
    "/starter-icons/4e28fb74ae46f6832f39012d7fcb631e4369e7ce2c887fa871684cacfd44d5f7.webp"]],
  ["https://cloud.tencent.com/", ["tencent",
    "/starter-icons/ffb4e677bcece49b27c1975f4425f624879c9a551bdafb0dec321753d4bb26f0.webp"]],
  ["https://www.aliyun.com/", ["aliyun",
    "/starter-icons/de4d987c0d6ab84be9e162fd0f48c22d740a20e25e06d15a65d5c7fc0cc75068.webp"]],
]);

export function starterMark({ icon, url, originalIcon, iconSource, serviceIcon, lan }) {
  if (!icon || originalIcon || iconSource || serviceIcon || lan) return;
  const entry = starterArtwork.get(url);
  if (entry?.[1] === icon) return entry[0];
}
