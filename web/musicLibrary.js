import { postApi, appPath } from './appPath.js';

export async function musicRequest(path, body, signal) {
  const api = '/api/music' + path;
  const res = body ? await postApi(api, body, { signal })
    : await fetch(appPath(api), { cache: 'no-store', redirect: 'error', signal });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Object.assign(Error(data?.error || '暂时无法连接曲库'), {status:res.status});
  return data;
}

export async function photoRequest(params, signal) {
  const res = await fetch(appPath("/api/photos?" + new URLSearchParams(params)), {
    cache: "no-store", redirect: "error", signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data)
    throw Object.assign(Error(data?.error || "暂时无法连接相册"), { status: res.status });
  return data;
}

// Resolve the input locally. Only the existing grant ID and a relative child
// may cross the API boundary. The service still checks access on every read.
export async function mediaFolder(input, folders) {
  const path = input.trim().replace(/\/+$/, "");
  if (!path.startsWith("/") || /[\\\x00-\x1f]/.test(path) ||
      path.slice(1).split("/").some(p => !p || p.startsWith(".")))
    throw Error("请填写完整的绝对路径，不能包含隐藏目录或上级目录");
  const roots = folders.filter(f => !f.subdir);
  let root = roots.filter(f => f.path && (path === f.path || path.startsWith(f.path + "/")))
    .sort((a,b) => b.path.length - a.path.length)[0];
  let prefix = root?.path;
  // Personal sites hide host paths. Compare only against their opaque IDs.
  if (!root && roots.some(f => !f.path) && globalThis.crypto?.subtle) {
    const encoder = new TextEncoder();
    for (prefix = path; prefix; prefix = prefix.slice(0, prefix.lastIndexOf("/"))) {
      if (!roots.some(f => !f.path && prefix.endsWith("/" + f.name))) continue;
      const hash = await crypto.subtle.digest("SHA-256", encoder.encode(prefix));
      const id = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
      root = roots.find(f => f.id === id);
      if (root) break;
    }
  }
  if (!root) return null;
  const subdir = path.slice(prefix.length + 1);
  if (subdir.length > 1024) throw Error("子目录路径过长");
  return { id: root.id, subdir };
}

// Find the next surviving entry in the former order after a rescan.
export function nextSong(queue, current, step, random, failed, previous = queue) {
  const available = queue.filter(song => !failed.has(song.id));
  if (!available.length) return;
  if (random) {
    const others = available.filter(song => song.id !== current?.id);
    return others[Math.floor(Math.random() * others.length)] ?? available[0];
  }
  const byId = new Map(available.map(song => [song.id, song]));
  const index = previous.findIndex(song => song.id === current?.id);
  for (let n = 1; n <= previous.length; n++) {
    const song = previous[(index + n * step + previous.length) % previous.length];
    if (byId.has(song.id)) return byId.get(song.id);
  }
  return available[0];
}

export function filterSongs(tracks, term) {
  const words = term.normalize('NFKC').trim().toLowerCase().split(/\s+/);
  if (!words[0]) return tracks;
  return tracks.filter(t => {
    const text = [t.title, t.artist, t.album, t.source].join(' ').normalize('NFKC').toLowerCase();
    return words.every(word => text.includes(word));
  });
}

// Local LRC and plain-text imports share one representation. Parse only on
// track change. Multiple stamps can repeat a line or pair it with a translation.
export function lyricSheet(input) {
  const timed = [], plain = [];
  let offset = 0;
  for (const row of input.split(/\r\n?|\n/)) {
    const line = row.trim();
    if (!line) continue;
    const shift = /^\[offset:\s*([+-]?\d+)\]$/i.exec(line);
    if (shift) {
      offset = Number(shift[1]) / 1000;
      if (!Number.isFinite(offset)) offset = 0;
      continue;
    }
    if (/^\[(?:ar|al|ti|au|length|by|re|ve|tool|language):.*\]$/i.test(line)) continue;
    const stamp = /\[(\d{1,4}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;
    const text = line.replace(stamp, "").replace(/<\d{1,4}:\d{1,2}(?:[.:]\d{1,3})?>/g,"").trim();
    if (!text) continue;
    let stamps = 0;
    for (const [,minute,second,fraction] of line.matchAll(stamp)) {
      timed.push({time: Number(minute)*60 + Number(second) + Number("0." + (fraction || 0)), text});
      if (++stamps === 32 || timed.length === 4096) break;
    }
    if (!stamps && plain.length < 4096) plain.push({time:null, text});
    if (timed.length === 4096) break;
  }
  if (!timed.length) return plain;
  timed.sort((a,b) => a.time-b.time);
  const result = [];
  for (const item of timed) {
    const previous = result.at(-1);
    const time = Math.max(0, item.time - offset);
    if (time === previous?.time) {
      if (previous.text !== item.text) previous.text += " · " + item.text;
    } else result.push({time, text:item.text});
  }
  return result;
}

export function activeLyric(lines, time) {
  if (!lines.length || lines[0].time === null) return -1;
  let start = 0, end = lines.length;
  while (start < end) {
    const middle = (start + end) >> 1;
    if (lines[middle].time <= time) start = middle + 1;
    else end = middle;
  }
  return start - 1;
}
