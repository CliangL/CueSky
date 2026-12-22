// SPDX-License-Identifier: MPL-2.0
// This is a browser-side preference. CueSky never fetches the destination.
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

export function deviceURL(input, origin) {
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
