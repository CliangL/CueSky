import { appPath } from './appPath.js';

export async function musicRequest(path, body, signal) {
  const res = await fetch(appPath('/api/music' + path), {
    cache: 'no-store', redirect: 'error', signal,
    ...(body && {method:'POST', headers:{'X-CueSky-Action':'music','Content-Type':'application/json'},body:JSON.stringify(body)}),
  });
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
