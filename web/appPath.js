// SPDX-License-Identifier: MPL-2.0
// The fnOS unified gateway serves CueSky under a path prefix such as
// /app/cuesky. The server injects that prefix into index.html as a meta tag;
// every same-origin absolute URL the frontend builds goes through appPath().
// Without the meta tag (standalone, Docker, preview) the prefix is empty and
// URLs are unchanged.
export const appPrefix =
  typeof document !== "undefined"
    ? document.querySelector('meta[name="cuesky-prefix"]')?.content || ""
    : "";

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
