// SPDX-License-Identifier: MPL-2.0
// Installation-wide checks. No browser identifier, URL from a visitor or code execution.
import { createHash } from "node:crypto";
import { sourceRoot, fetchUpdate, officialCenter } from "./gallery/sources.mjs";

const pattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.(0|[1-9]\d*))?$/;
function parse(v) {
  if (typeof v !== "string" || v.length > 40) return;
  const m = pattern.exec(v);
  if (m) return m.slice(1).map((x) => (x === undefined ? Infinity : Number(x)));
}
export function newerVersion(candidate, installed) {
  const a = parse(candidate),
    b = parse(installed);
  if (!a || !b) return null;
  for (let i = 0; i < a.length; i++)
    if (a[i] !== b[i]) return a[i] > b[i] ? candidate : null;
  return null;
}

export function summary(notices) {
  if (!notices?.checkedAt || notices.failed) return null;
  const { additions, updates } = notices;
  const ids = (list) => list.map((row) => row.hash).sort();
  const marker = createHash("sha256")
    .update(JSON.stringify([ids(additions), ids(updates)]))
    .digest("hex");
  return { additions: additions.length, updates: updates.length, marker };
}

export function createUpdates({ base, version, hours = 6 }) {
  if (base && !/^https?:\/\//.test(base))
    throw Error("请配置 HTTPS 管理中心或本机演练地址");
  const url = base && sourceRoot(base);
  const control = new AbortController();
  let program = null,
    timer,
    pending;

  async function load() {
    try {
      const response = await fetchUpdate(url + "updates.json", {
        redirect: "error",
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: {
          "user-agent": parse(version) ? "CueSky/" + version : "CueSky",
        },
        signal: AbortSignal.any([control.signal, AbortSignal.timeout(url === officialCenter ? 35000 : 10000)]),
      });
      if (response.status !== 200) {
        await response.body?.cancel();
        throw Error();
      }
      const chunks = [];
      let bytes = 0;
      for await (const chunk of response.body) {
        if ((bytes += chunk.length) > 16384) throw Error();
        chunks.push(chunk);
      }
      const data = JSON.parse(Buffer.concat(chunks));
      program =
        data?.schema === "cuesky-updates-v1"
          ? newerVersion(data.program?.version, version)
          : null;
    } catch {
      program = null;
    }
  }
  function check() {
    if (!url || control.signal.aborted || !Number(hours)) return;
    pending ??= load().finally(() => {
      pending = undefined;
    });
    return pending;
  }
  function start() {
    if (!url || control.signal.aborted || !Number(hours) || timer) return;
    check();
    timer = setInterval(check, Number(hours) * 3600000);
    timer.unref();
  }
  function stop() {
    control.abort();
    clearInterval(timer);
  }
  return {
    start,
    stop,
    check,
    version: () => program,
    feed: url && url + "wallpapers/",
  };
}
