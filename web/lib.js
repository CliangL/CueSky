import { demoApi as api } from "../preview/full/runtime.js";
import { appPath } from "./appPath.js";
export {api};
export const sessionChanges = typeof window !== "undefined" && "BroadcastChannel" in window ? new BroadcastChannel("cuesky.session") : null;
// Static builds and older servers do not expose an account endpoint.
export async function readAccount(signal) {
  try {
    const response = await fetch(appPath("/api/account"), {
      signal,
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) return null;
    const data = await response.json();
    return typeof data?.initialized === "boolean" &&
      typeof data.authenticated === "boolean"
      ? data
      : null;
  } catch {
    return null;
  }
}
export { localId as uid } from "../preview/full/runtime.js";
export const pad = (n) => String(n).padStart(2, "0");
export const showTime = (t) =>
  pad(Math.floor((t || 0) / 60)) + ":" + pad(Math.floor(t || 0) % 60);
export const valid = (s) => {
  try {
    return ["http:", "https:"].includes(new URL(s).protocol);
  } catch {
    return false;
  }
};
export const full = (s) =>
  s && !s.includes("://") ? "https://" + s.trim() : s?.trim() || "";
export function upload(accept, multi = false) {
  return new Promise((resolve) => {
    let input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multi;
    input.onchange = () => resolve(multi ? [...input.files] : input.files[0]);
    input.oncancel = () => resolve(null);
    input.click();
  });
}
export const image = async () => {
  const f = await upload("image/jpeg,image/png,image/webp,image/gif");
  return f ? (await api("image", f)).path : null;
};
export const groups = ["常用", "全部"];
export const engines = {
  Google: "https://www.google.com/search?q=",
  百度: "https://www.baidu.com/s?wd=",
  Bing: "https://www.bing.com/search?q=",
  站内: "",
};
