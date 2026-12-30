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

// A URL seen by the browser includes the external port and the gateway prefix.
// A machine's outbound IP alone cannot tell us either of those.
export function addressKind(host) {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (/^(?:localhost|.*\.localhost|127\..*|0\.0\.0\.0|\[::1?\])$/.test(h)) return null;
  if (h.startsWith("[")) {
    if (/^\[(?:fc|fd|fe[89ab])/.test(h)) return "lan";
    if (h.startsWith("[::ffff:")) {
      const [a,b] = h.slice(8,-1).split(":").map(v => parseInt(v,16));
      return addressKind(`${a>>8}.${a&255}.${b>>8}.${b&255}`);
    }
    return /^\[[23][\da-f]{3}:/.test(h) ? "public" : null;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    if (/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|100\.(?:6[4-9]|[78]\d|9\d|1[01]\d|12[0-7])\.)/.test(h)) return "lan";
    if (Number(h.split('.')[0]) >= 224 || h.startsWith('0.')) return null;
  }
  return !h.includes('.') || /\.(?:local|lan|home|internal|home\.arpa|ts\.net)$/.test(h) ? "lan" : "public";
}

export function accessUrls(origin, prefix, system) {
  const current = new URL(prefix + "/", origin);
  const result = { lan: null, public: null };
  const kind = addressKind(current.hostname);
  if (kind) result[kind] = current.href;
  for (const [slot, value] of [["lan", system?.lanUrl], ["public", system?.publicUrl]]) {
    if (!value) continue;
    try {
      const url = new URL(value);
      if (!["https:","http:"].includes(url.protocol) || url.username || url.password ||
          url.search || url.hash || addressKind(url.hostname) !== slot) continue;
      // Native independent ports serve their own root. Administrators may
      // also publish CueSky directly at / or a different proxy path.
      const exact = slot === "lan" ? system?.nativeAccess?.lanUrls?.includes(value)
        : system?.nativeAccess?.configuredPublic;
      if (exact) result[slot] = url.href;
      else {
        if (url.pathname === "/" && prefix) url.pathname = prefix + "/";
        result[slot] ??= url.href;
      }
    } catch { /* A partial deployment URL is not a link. */ }
  }
  return result;
}
