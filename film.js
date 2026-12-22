const get = id => document.getElementById(id);
const film = get('film'), resume = get('resume'), sound = get('sound');
const modes = [...document.querySelectorAll('[data-mode]')];
const english = new URLSearchParams(location.search).get('lang') === 'en';
if (english) {
  document.documentElement.lang = 'en';
  get('name').textContent = 'A window onto all four seasons.';
  document.title = 'CueSky · ' + get('name').textContent;
  get('demo').textContent = 'Try CueSky';
  get('listen').textContent = 'Sound on';
  get('res').setAttribute('aria-label', 'Video quality');
  get('fallback').textContent = 'Open the 1080p video';
  document.querySelector('.brand').href += '/blob/main/README.en.md';
}
resume.textContent = english ? '▶ Play film' : '▶ 播放影片';
let mode, generation = 0;
async function play(ticket) {
  try {
    await film.play();
  } catch (error) {
    if (ticket !== generation || error.name !== 'NotAllowedError') return;
    film.muted = true;
    try { await film.play(); }
    catch (e) { if (ticket === generation && e.name === 'NotAllowedError') resume.hidden = false; }
  }
}
function choose(next) {
  if (next === mode) return;
  const ticket = ++generation;
  const at = film.ended ? 0 : film.currentTime;
  const run = !mode || !film.paused || film.error || film.ended;
  mode = next;
  modes.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === next)));
  film.src = next === '4k' ? 'cuesky-4k.mp4' : 'cuesky-hd.mp4';
  if (at > 0) film.currentTime = at;
  if (run) play(ticket);
}
film.addEventListener('volumechange', () => {sound.hidden = !film.muted && film.volume > 0;});
film.addEventListener('playing', () => {resume.hidden = true;});
film.addEventListener('error', () => {
  if (mode === '4k') choose('hd');
  else {get('fallback').hidden = false; resume.hidden = true;}
});
function enableSound() {
  film.muted = false;
  if (film.volume === 0) film.volume = 1;
  if (film.paused) play(generation);
}
resume.onclick = sound.onclick = enableSound;
modes.forEach(b => b.onclick = () => choose(b.dataset.mode));
const net = navigator.connection;
const light = net?.saveData || (net?.downlink > 0 && net.downlink < 6) || innerWidth < 980;
choose(light ? 'hd' : '4k');
