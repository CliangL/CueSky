// SPDX-License-Identifier: MPL-2.0
// A personal link may be synchronized. Only the browser opens its destination.
function localHost(name) {
  if (/^(localhost|.+\.(?:local|lan|home\.arpa))\.?$/i.test(name)) return true;
  if (/^\[(?:::1|f[cd][\da-f]{2}:.*|fe[89ab][\da-f]:.*)\]$/i.test(name))
    return true;
  if (!/^\d+(?:\.\d+){3}$/.test(name)) return false;
  const [a, b] = name.split(".").map(Number);
  return (
    a === 10 ||
    a === 127 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31)
  );
}

// Share links can carry a token or signature. Never transfer login material.
export function acceptsPrivateParams(url) {
  if (url.username || url.password) return false;
  const fragment = url.hash.slice(1);
  const paramsList = [url.searchParams, new URLSearchParams(fragment)];
  if (fragment.includes("?"))
    paramsList.push(new URLSearchParams(fragment.slice(fragment.indexOf("?") + 1)));
  for (const params of paramsList) {
    for (const name of params.keys()) {
      const key = name.toLowerCase().replace(/[\s_.\[\]-]/g, "");
      if (
        /password|passwd|passphrase|passcode|session|cookie|secret|privatekey|authorization/.test(key) ||
        /^(?:user|username|pass|pwd|sid|phpsessid|code|otp|totp|pin|auth|apikey|authkey|bearer|jwt|credentials?)$/.test(key) ||
        /^(?:access|refresh|id|auth|login|admin|csrf|bearer)token$|(?:login|auth|verification|verify|onetime|otp|mfa)code$/.test(key)
      ) return false;
    }
  }
  return true;
}

function panelURL(input, origin, personal) {
  if (
    typeof input !== "string" ||
    input.length > 2048 ||
    /[\s\\\x00-\x1f]/.test(input.trim()) ||
    !/^https?:\/\//i.test(input.trim())
  )
    return "";
  try {
    const url = new URL(input);
    if (url.origin === origin || url.username || url.password) return "";
    if (
      url.protocol !== "https:" &&
      !(url.protocol === "http:" && localHost(url.hostname))
    )
      return "";
    if (personal) return acceptsPrivateParams(url) ? url.href : "";
    const hash = url.hash.slice(1).split("?").at(-1);
    for (const params of [url.searchParams, new URLSearchParams(hash)]) {
      for (const key of params.keys()) {
        if (
          /(?:^user(name)?$|^pass$|password|passcode|secret|token|auth|api[_-]?key|signature|session|cookie|^sid$|^code$)/i.test(
            key,
          )
        )
          return "";
      }
    }
    return url.href;
  } catch {
    return "";
  }
}

// Administrator-configured services retain the stricter policy.
export const deviceURL = (input, origin) => panelURL(input, origin, false);
export const personalDeviceURL = (input, origin) => panelURL(input, origin, true);

export function legacyDeviceLinks(ownerDesktop) {
  if (!("localStorage" in globalThis)) return {};
  try {
    const key = "cuesky.device-links.v1" + (ownerDesktop ? ".owner" : "");
    const raw = localStorage.getItem(key);
    if (raw == null) return {};
    const saved = JSON.parse(raw);
    if (!saved || Object.getPrototypeOf(saved) !== Object.prototype) throw Error();
    const links = {};
    for (const [id, entry] of Object.entries(saved)) {
      const href = personalDeviceURL(entry?.href, globalThis.location?.origin);
      if (!["monitor", "topology"].includes(id) || !href || typeof entry.enabled !== "boolean")
        throw Error();
      links[id] = { href, enabled: entry.enabled };
    }
    return links;
  } catch {
    throw Error("无法读取本机设备地址，请检查浏览器存储。");
  }
}
