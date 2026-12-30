import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Heart, Pause, Play, Search, SkipBack, SkipForward, Upload, X} from 'lucide-react';
import {api, showTime, upload} from './lib';
import {appPath} from './appPath.js';
import {filterSongs} from './musicLibrary.js';

export async function importMusic(d, patch) {
  const files = await upload('audio/*,.flac,.mp3,.m4a', true);
  if (!files?.length) return;
  const tracks = [...d.tracks];
  for (const file of files) {
    const song = await api('audio?ext=' + encodeURIComponent(file.name.split('.').pop()), file);
    if (!tracks.some(t => t.id === song.id)) tracks.push(song);
  }
  await patch({tracks}, false);
  return true;
}

export function MusicRange({m}) {
  if (!m.folders.length) return null;
  return <select aria-label="播放范围" value={m.folder} style={{width:"100%"}}
    onChange={e => m.chooseFolder(e.target.value)}>
    <option value="">全部歌曲</option>
    {m.folders.map(f => <option key={f.id} value={f.id}>{f.path || f.name}</option>)}
  </select>;
}

function SongRow({m, song}) {
  const active = m.play && m.current?.id === song.id;
  const favorite = m.favorites.includes(song.id);
  return <div className="deckRow">
    <button className="deckTrack" onClick={() => active ? m.toggle() : m.start(song)}>
      {active ? <Pause size={16}/> : <Play size={16}/>}
      <span><strong>{song.title}</strong><small>{[song.artist, song.album || song.source].filter(Boolean).join(' · ')}</small></span>
      <small>{active ? '暂停' : song.nas ? 'NAS 播放' : '本机播放'}</small>
    </button>
    <button className="deckHeart" aria-label={(favorite ? '取消收藏 ' : '收藏 ') + song.title}
      aria-pressed={favorite} onClick={() => m.favorite(song.id)}>
      <Heart size={16} fill={favorite ? 'currentColor' : 'none'}/>
    </button>
  </div>;
}

const LyricPane = React.memo(function LyricPane({lines, index, nas, audio, duration, viewport}) {
  const current = useRef(null);
  const [follow, setFollow] = useState(true);
  const timed = lines[0]?.time != null;
  useEffect(() => {
    const row = current.current, box = viewport.current;
    if (!row || !box || !follow) return;
    const delta = row.getBoundingClientRect().top - box.getBoundingClientRect().top;
    box.scrollTo({
      top: box.scrollTop + delta - (box.clientHeight - row.offsetHeight) / 2,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }, [index, follow, viewport, lines]);
  if (!lines.length) return <p className="deckEmpty">
    {nas ? "在歌曲旁放入同名 .lrc 文件，重新扫描即可显示歌词。" : "在「管理歌曲」中选择歌曲，再通过「更换歌词」导入 LRC 或文本。"}
  </p>;
  function browse() {
    if (timed && duration) setFollow(false);
  }
  return <div className="deckLyrics" onWheel={browse} onTouchMove={browse}
    onKeyDown={event => {if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) browse();}}>
    {!follow && <button className="lyricFollow" onClick={() => setFollow(true)}>跟随播放</button>}
    {lines.map((line, i) => timed
      ? <button key={i} ref={i === index ? current : null}
          className="lyricRow" aria-current={i === index ? "true" : undefined}
          disabled={!duration || line.time > duration}
          onClick={() => {audio.current.currentTime = line.time; setFollow(true);}}>
          <small>{showTime(line.time)}</small>{line.text}
        </button>
      : <p key={i}>{line.text}</p>)}
  </div>;
});

export default function MusicDeck({m, modal, open, d, patch, notify, busy}) {
  const [tab, choose] = useState(modal.tab || 'list');
  const body = useRef();
  const scroll = useRef(modal.restore?.top || 0);
  React.useLayoutEffect(() => {
    body.current.scrollTop = scroll.current;
    scroll.current = 0;
  }, [tab]);
  const [term, query] = useState(modal.q || '');
  const [limit, more] = useState(modal.restore?.limit || 50);
  const [loading, wait] = useState(false);
  const current = m.current;
  const close = () => open('');
  const songs = useMemo(() => {
    if (tab === 'lyrics') return [];
    if (tab === 'list') return filterSongs(m.tracks, term);
    const map = new Map(m.tracks.map(song => [song.id, song]));
    return filterSongs((tab === 'favorites' ? m.favorites : m.history).map(id => map.get(id)).filter(Boolean), term);
  }, [tab, term, m.tracks, m.history, m.favorites]);
  const tabs = [['list','播放列表'], ['lyrics','歌词'], ['favorites','收藏'], ['history','历史']];
  return <div className="scrim deckScrim" onMouseDown={e => {if (e.target === e.currentTarget) close();}}>
    <section role="dialog" aria-modal="true" aria-label="音乐播放器" className="panel glass musicDeck">
      <div className="row spread deckHead"><h2>音乐</h2><button aria-label="收起播放器" onClick={close}><X/></button></div>
      <div className="deckNow">
        <img alt="" src={appPath(current?.cover || '/album.svg')}/>
        <span><strong>{current?.title || '暂无可播放的歌曲'}</strong>
          <small>{current ? [current.artist, current.nas ? 'NAS 曲库' : '本机曲库'].filter(Boolean).join(' · ') : m.canLink ? '导入音频或关联 NAS 文件夹' : '导入本机音频'}</small></span>
        <button disabled={!current} aria-label="上一首" onClick={() => m.skip(-1)}><SkipBack size={19}/></button>
        <button className="deckPlay" disabled={!current} aria-label={m.play ? '暂停' : '播放'} onClick={m.toggle}>{m.play ? <Pause/> : <Play/>}</button>
        <button disabled={!current} aria-label="下一首" onClick={() => m.skip()}><SkipForward size={19}/></button>
      </div>
      <div className="deckTime">{showTime(m.time)}
        <input aria-label="播放进度" type="range" min={0} max={m.duration || 1} value={m.time}
          aria-valuetext={showTime(m.time) + " / " + showTime(m.duration)}
          step="0.25" disabled={!m.duration} onChange={e => {m.audio.current.currentTime = Number(e.target.value);}}/>
        {showTime(m.duration)}
      </div>
      <MusicRange m={m}/>
      <div className="musicTabs" role="group" aria-label="曲库视图">{tabs.map(([id,label]) => <button key={id} aria-pressed={id === tab} onClick={() => {choose(id); query(''); more(50);}}>{label}</button>)}</div>
      <div className="deckBody" ref={body}>
        {tab === "lyrics" ? <LyricPane key={current?.id} lines={m.lines} index={m.lyricIndex}
          nas={current?.nas} audio={m.audio} duration={m.duration} viewport={body}/> : <>
        <label className="deckFilter"><Search size={16}/><input type="search" aria-label="搜索我的歌曲" placeholder="歌名、歌手、专辑或文件夹" value={term} onChange={e => {query(e.target.value); more(50);}}/></label>
        {songs.slice(0,limit).map(song => <SongRow key={song.id} song={song} m={m}/>)}
        {songs.length > limit && <button className="pill" onClick={() => more(limit+50)}>显示更多</button>}
        {!songs.length && <p className="deckEmpty" role="status">{term ? '没有匹配的歌曲' : tab === 'favorites' ? '点击歌曲旁的爱心即可收藏' : tab === 'history' ? '播放过的歌曲会显示在这里' : '还没有导入歌曲'}</p>}
        </>}
      </div>
      <footer className="row spread">
        <button className="pill" disabled={loading || busy} onClick={async () => {
          wait(true);
          try {
            if (await importMusic(d, patch)) {
              m.chooseFolder('');
              choose('list');
              query('');
            }
          }
          catch (error) {notify(error.message);}
          finally {wait(false);}
        }}><Upload size={15}/>{loading ? '导入中…' : '导入音乐'}</button>
        <button autoFocus={!!modal.restore} onClick={() => open({
          type: 'music',
          back: {type: 'player', tab, q: term, restore: {limit, top: body.current.scrollTop}},
        })}>管理歌曲</button>
      </footer>
    </section>
  </div>;
}
