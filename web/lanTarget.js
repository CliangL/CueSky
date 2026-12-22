// Only one saved LAN origin is tested. Do not use a bookmark path
// or credentials during the reachability check.
export function lanOrigin(input) {
  try {
    const u = new URL(input),
      h = u.hostname;
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return;
    if (
      (/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)\d/.test(h) &&
        /^\d+\.\d+\.\d+\.\d+$/.test(h)) ||
      (/^\[f[cd][a-f\d]{2}:/.test(h) && !h.startsWith("[fd7a:115c:a1e0:")) ||
      /^[a-z\d.-]+\.(?:lan|local|home\.arpa)$/.test(h)
    )
      return u.origin;
  } catch {}
}
export function lanPreference(stored, legacy) {
  return ["lan", "wan", "auto"].includes(stored)
    ? stored
    : legacy
      ? "lan"
      : "wan";
}
export function lanWorker(origin) {
  return (
    "fetch(" +
    JSON.stringify(origin + "/favicon.ico") +
    ',{credentials:"omit",mode:"no-cors",cache:"no-store",referrerPolicy:"no-referrer",targetAddressSpace:"local"})' +
    ".then(()=>postMessage(true),()=>postMessage(false))"
  );
}

// Never connect to every configured endpoint. In automatic mode one
// explicitly selected local service is the signal for this browser.
export function useLocalRoute(item, preference, global, confirmed) {
  if (!lanOrigin(item.lan)) return false;
  if (preference === "auto") return !!confirmed;
  if (preference === "lan" || preference === "wan") return preference==="lan";
  return !!global;
}
