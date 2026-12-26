import { postApi, appPath } from './appPath.js';

export async function musicRequest(path, body, signal) {
  const api = '/api/music' + path;
  const res = body ? await postApi(api, body, { signal })
    : await fetch(appPath(api), { cache: 'no-store', redirect: 'error', signal });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Object.assign(Error(data?.error || '暂时无法连接曲库'), {status:res.status});
  return data;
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
