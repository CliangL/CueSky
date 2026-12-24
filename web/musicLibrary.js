import { postApi, appPath } from './appPath.js';

export async function musicRequest(path, body, signal) {
  const api = '/api/music' + path;
  const res = body ? await postApi(api, body, { signal })
    : await fetch(appPath(api), { cache: 'no-store', redirect: 'error', signal });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Error(data?.error || '暂时无法连接曲库');
  return data;
}

export function filterSongs(tracks, term) {
  const words = term.normalize('NFKC').trim().toLowerCase().split(/\s+/);
  if (!words[0]) return tracks;
  return tracks.filter(t => {
    const text = [t.title, t.artist, t.album, t.source].join(' ').normalize('NFKC').toLowerCase();
    return words.every(word => text.includes(word));
  });
}
