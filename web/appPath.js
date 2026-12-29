// SPDX-License-Identifier: MPL-2.0
// The fnOS unified gateway serves CueSky under a path prefix such as
// /app/com-cliang-cuesky. The server injects that prefix into index.html as a meta tag;
// every same-origin absolute URL the frontend builds goes through appPath().
// Without the meta tag (standalone, Docker, preview) the prefix is empty and
// URLs are unchanged.
export const appPrefix =
  typeof document !== "undefined"
    ? document.querySelector('meta[name="cuesky-prefix"]')?.content || ""
    : "";

// Labels only: never infer authorization from a browser-visible route or label.
export function gatewayLabels(host) {
  if (host === "fnos" || host === "fnos-port") return {
    music:"请在飞牛应用设置中填写音乐路径，授予只读权限并重启 CueSky",
    network:host === "fnos-port" ? "飞牛局域网 HTTP" : "飞牛统一网关", status:"由飞牛应用中心更新",
    detail:"程序更新由飞牛应用中心负责，请在飞牛的应用管理中检查更新。壁纸中心的官方壁纸更新不受影响。",
  };
  if (host === "site") return {
    music:"请在站点配置授权的本地音乐目录。",
    network:"站点网关", status:"由站点管理员更新",
    detail:"程序随站点统一更新，无需在这里操作。",
  };
  return null;
}

export function appPath(path) {
  // Only same-origin absolute paths get the prefix; external URLs, data: and
  // blob: URLs stored in user data pass through untouched.
  return typeof path === "string" && path.startsWith("/") && !path.startsWith("//")
    ? appPrefix + path
    : path;
}

// Location pathname with the gateway prefix removed, for route checks that
// compare against app routes such as /login or /admin.
export function appRoute(pathname = location.pathname) {
  return appPrefix && pathname.startsWith(appPrefix)
    ? pathname.slice(appPrefix.length) || "/"
    : pathname;
}

// Ask the app itself for a short-lived, user/action-bound proof immediately
// before a gateway write. No token or extra fetch on standalone installs.
export async function writeHeaders(action, signal) {
  const headers = { "X-CueSky-Action": action };
  if (!appPrefix) return headers;
  headers["X-CueSky-Origin"] = location.origin;
  const response = await fetch(appPath("/api/gateway/write-token"), {
    mode: "same-origin", credentials: "same-origin", redirect: "error",
    cache: "no-store", headers, signal,
  });
  const data = response.ok && await response.json();
  if (!/^[a-f0-9]{64}$/.test(data?.token))
    throw Error("无法确认网关登录状态，请从原入口重新打开 CueSky。");
  return { ...headers, "X-CueSky-CSRF": data.token };
}

// Only accept unprefixed API routes. Neither a proof nor a gallery credential
// may follow a redirect, or be sent to a URL supplied by a caller.
export async function postApi(path, payload, { signal, token, beforeSend } = {}) {
  const route = typeof path === "string" &&
    /^\/api\/(account|profile|gallery|music|containers|system-update)(?:\/[a-z0-9-]+)*$/.exec(path);
  if (!route || (token && route[1] !== "gallery") ||
      (route[1] === "profile" && path !== "/api/profile/desktop")) throw Error("无效的写入接口");
  const action = route[1] === "profile" ? "account" : route[1];
  const file = path === "/api/gallery/import";
  const headers = await writeHeaders(action, signal);
  // A preference may have changed in another tab while obtaining the proof.
  if (beforeSend && !beforeSend()) throw Error("桌面同步状态已改变，请刷新");
  headers["Content-Type"] = file ? "application/octet-stream" : "application/json";
  if (token) headers.Authorization = "Bearer " + token;
  return fetch(appPath(path), {
    method: "POST", mode: "same-origin", credentials: "same-origin",
    redirect: "error", cache: "no-store", signal, headers,
    // Send the File itself so the browser can stream large wallpaper packages.
    body: file ? payload : JSON.stringify(payload),
  });
}

// Use one route for both the transfer and its read-only timing lookup.
export function mapPartPath(path, part) {
  const still = path.startsWith("/api/season-still/");
  const suffix = part.query
    ? "-part6-" + part.query.slice("?part6=".length) + ".bin"
    : still
      ? ".webp"
      : ".png";
  const base = still
    ? path.replace("/api/season-still/", "/runtime/still/")
    : path.replace("/api/scene-map/", "/runtime/map/");
  return appPath(base + suffix);
}
