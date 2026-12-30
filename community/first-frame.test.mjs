import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchFirstFrame, stagePreview, watchPhoto } from '../web/firstFrame.js';

function mount(t, revision = 'current') {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let notify;
  class Observer {
    constructor(fn) { this.fn = fn; }
    observe() { notify = this.fn; }
    disconnect() { notify = null; }
  }
  const globals = {
    MutationObserver: Observer,
    getComputedStyle: () => ({ visibility: 'visible' }),
    requestAnimationFrame: (f) => setTimeout(f, 1),
    cancelAnimationFrame: clearTimeout,
  };
  for (const [name, value] of Object.entries(globals)) {
    assert(!(name in globalThis));
    globalThis[name] = value;
    t.after(() => { delete globalThis[name]; });
  }
  const root = Object.assign(new EventTarget(), { dataset: { sunrise: '' } });
  const canvas = { isConnected: true, dataset: { startup: 'current' } };
  const scene = {
    dataset: { engineStatus: 'loading', opening: 'current' }, isConnected: true,
    querySelector: () => canvas.isConnected ? canvas : null,
  };
  const world = { style: {} };
  const image = Object.assign(new EventTarget(), { complete: true, naturalWidth: 100 });
  const dispose = watchFirstFrame(root, scene, world, image, true, false, revision);
  return {
    root: root.dataset, dispose, tick: ms => t.mock.timers.tick(ms),
    native(key) {
      world.dataset = { prelight: 'active' };
      world.previousElementSibling = { isConnected: true, dataset: { revision: key, prelight: 'native' } };
      notify?.();
    },
    finish: () => root.dispatchEvent(Object.assign(new Event('transitionend'), {
      pseudoElement: '::after', propertyName: 'opacity',
    })),
    lost() {
      canvas.isConnected = false;
      delete scene.dataset.opening;
      scene.dataset.openingFailure = 'Error';
      notify?.();
    },
    paint() {
      world.style.display = 'block';
      scene.dataset.engineStatus = 'ready';
      notify?.();
    },
    still(season, status = 'ready') { scene.dataset.stillStatus = status; scene.dataset.stillSeason = season; notify?.(); },
    watching: () => !!notify,
  };
}

for (const phase of ['before', 'during', 'after']) {
  test(`loss ${phase} poster fade keeps the poster until native paint`, t => {
    const h = mount(t);
    h.tick(1);
    if (phase !== 'before') {
      h.tick(1);
      assert.equal(h.root.sunrise, 'leaving');
      if (phase === 'after') {
        h.finish();
        assert.deepEqual(h.root, {});
      }
    }
    h.lost();
    h.finish(); // A stale CSS event or fallback cannot drop the restored cover.
    h.tick(1000);
    assert.deepEqual(h.root, { sunrise: '' });
    h.paint();
    h.tick(1); h.tick(1);
    assert.equal(h.root.sunrise, 'leaving');
    h.tick(950);
    assert.deepEqual(h.root, {});
    assert(!h.watching());
    h.dispose();
  });
}

test('a late opening loss never covers a painted world', t => {
  const h = mount(t);
  h.tick(1); h.tick(1); h.finish();
  h.paint(); h.lost();
  assert.deepEqual(h.root, {});
  assert(!h.watching());
  h.dispose();
});

test('switching scenes revokes old poster callbacks and fallback timers', t => {
  const h = mount(t);
  h.tick(1); h.tick(1);
  h.dispose();
  assert.deepEqual(h.root, {});
  h.root.sunrise = 'new';
  h.lost(); h.finish(); h.tick(50000);
  assert.deepEqual(h.root, { sunrise: 'new' });
  assert(!h.watching());
});

test('only a drawn native frame of the current revision may dismiss the poster early', t => {
  const h = mount(t, 'next');
  h.native('current');
  h.tick(1); h.tick(1);
  assert.deepEqual(h.root, { sunrise: '' });
  h.native('next');
  h.tick(1); h.tick(1);
  assert.deepEqual(h.root, { sunrise: 'leaving', opening: '' });
  h.dispose();
});

test('a stale revision cannot dismiss the current poster', t => {
  const h = mount(t, 'next');
  h.tick(1); h.tick(1);
  assert.deepEqual(h.root, { sunrise: '' });
  h.dispose();
});

test('a decoded image can replace the poster after 1.2 seconds even during loading', t => {
  const h = mount(t);
  h.tick(1); h.tick(1); h.finish();
  h.tick(998); h.lost();
  h.tick(199);
  assert.equal(h.root.sunrise, '');
  h.tick(1); h.tick(1); h.tick(1);
  assert.equal(h.root.sunrise, 'leaving');
  h.dispose();
});

import * as routes from '../preview/full/catalog.js';
function directory() {
  const alpine = { hash: 'a'.repeat(64), revision: 'f'.repeat(64) };
  const wallpapers = ['b', 'c'].map((ch) => {
    const hash = ch.repeat(64),
      wall = `/api/files/${hash}.jpg`;
    return {
      id: 'w-' + hash.slice(0, 12),
      wall,
      wallSky: { path: wall, hash, revision: hash, seasonId: hash },
    };
  });
  const entries = [{ id: 'alpine', wallSky: alpine }, ...wallpapers].map(
    ({ id, wallSky }, i) => ({
      id,
      revision: wallSky.revision,
      aliases: [['ridge', 'river', 'room'][i]],
    }),
  );
  entries[2].aliases.push('indoor');
  return {
    alpine,
    wallpapers,
    previews: { version: 1, default: entries[2].id, entries },
  };
}
test('one installed directory drives default, old aliases, renamed and reordered previews', () => {
  const c = directory(),
    [river, room] = c.wallpapers;
  c.wallpapers.reverse();
  const d = routes.previewDirectory(c);
  assert.equal(d.home, room.wall);
  for (const alias of ['room', 'indoor']) {
    const chosen = d.linked('#preview-' + alias);
    assert.equal(chosen.wall, room.wall);
    assert.equal(chosen.wallSky, room.wallSky);
    assert.equal(chosen.previewHash, '#preview-' + alias);
    assert.equal(d.master(chosen), room.wall);
  }
  assert.equal(d.linked('#preview-river').wall, river.wall);
  assert(!d.linked('#preview-ridge').wall);
  for (const hash of [
    '#preview-constructor',
    '#preview-__proto__',
    '#preview-room?x',
    '#preview-%72oom',
    '#preview-../room',
    room.wall,
    '#preview-' + room.id,
    '',
  ])
    assert.equal(d.linked(hash), null);
  assert(!d.master({ wall: room.wall, wallSky: river.wallSky }));
  assert(!d.master({ wall: 'blob:local', wallSky: room.wallSky }));
  assert(
    !d.master({
      wall: room.wall,
      wallSky: { ...room.wallSky, revision: 'a'.repeat(64) },
    }),
  );
});
test('withdrawn scenes, bad approval and stale local settings never supply preview URLs', () => {
  for (const alter of [
    (c) => c.wallpapers.pop(),
    (c) => c.previews.entries.pop(),
    (c) => (c.previews.version = 2),
    (c) => (c.previews.default = 'unknown'),
    (c) => (c.previews.entries[2].aliases = ['river']),
    (c) => (c.previews.entries[1].revision = '0'.repeat(64)),
    (c) => (c.wallpapers[1].wall = 'https://example.invalid/room'),
    (c) => (c.previews = null),
  ]) {
    const c = directory();
    alter(c);
    assert.equal(routes.previewDirectory(c).linked('#preview-room'), null);
  }
  const c = directory();
  const active = routes.publicConfig(
    { previews: c.previews, wall: 'blob:local', landscape: false, weatherFx: false, idleSeconds: 0 },
    c,
  );
  assert.equal(active.wall, 'blob:local');
  assert.equal(active.landscape, true);
  assert.equal(active.weatherFx, true);
  assert.equal(active.idleSeconds, 0);
  assert(!Object.hasOwn(active, 'previews'));
});
test('legacy links work only for a matching installed scene and do not override a newer table', () => {
  const c = directory();
  const hash = 'f67db774d480' + '1'.repeat(52);
  const wall = '/api/files/' + hash + '.jpg';
  const row = {
    id: 'w-' + hash.slice(0, 12),
    wall,
    wallSky: { path: wall, hash, revision: hash, seasonId: hash },
  };
  c.wallpapers[0] = row;
  c.previews.entries[1] = {
    id: row.id,
    revision: hash,
    aliases: ['new-river'],
  };
  assert.equal(routes.previewDirectory(c).linked('#preview-jiangnan'), null);
  delete c.previews;
  const old = routes.previewDirectory(c);
  assert.equal(old.linked('#preview-jiangnan').wall, wall);
  assert(!old.linked('#preview-alpine').wall);
  assert.equal(old.linked('#preview-room'), null);
  c.wallpapers.shift();
  assert.equal(routes.previewDirectory(c).linked('#preview-jiangnan'), null);
});

test('even a matching legacy frame must wait for native paint', t => {
  const h = mount(t, 'next');
  h.still('old'); h.tick(1); h.tick(1);
  assert.equal(h.root.sunrise, '');
  h.still('season', 'retained'); h.tick(1); h.tick(1);
  assert.equal(h.root.sunrise, '');
  h.still('season'); h.tick(1); h.still('season', 'loading'); h.tick(1);
  assert.equal(h.root.sunrise, '');
  h.still('season'); h.tick(1); h.tick(1);
  assert.equal(h.root.sunrise, '');
  h.paint(); h.tick(1); h.tick(1);
  assert.equal(h.root.sunrise, 'leaving');
  h.dispose();
});


test('a full resolution photo replaces the preview even with a missing load notification', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let finish, preview;
  const photo = {
    complete: false, naturalWidth: 0, getAttribute: () => 'photo.jpg',
    parentElement: { style: { removeProperty() {} } },
    decode: () => new Promise(resolve => { finish = resolve; }),
  };
  const host = { dataset: {} }, seen = [];
  const stop = watchPhoto(photo,'photo.jpg',url => seen.push(url));
  const previous = globalThis.Image;
  globalThis.Image = class { constructor() { preview = this; } };
  t.after(() => { if (previous) globalThis.Image = previous; else delete globalThis.Image; });
  const cancel = stagePreview(host, photo, '2560.webp', 2560);
  t.mock.timers.tick(250);
  assert.equal(preview.src, '2560.webp');
  cancel();
  preview = undefined;
  const clean = stagePreview(host, photo, '3840.webp', 3840);
  t.mock.timers.tick(5999);
  assert.equal(preview,undefined);
  t.mock.timers.tick(1);
  assert.equal(preview.src,'3840.webp');
  photo.complete = true;
  photo.naturalWidth = 3840;
  finish();
  await Promise.resolve();
  preview.onload();
  assert.deepEqual(seen,['photo.jpg']);
  assert.equal(host.dataset.previewReady,undefined);
  clean();
  stop();
  assert.equal(stagePreview(host, photo, '3840.webp', 3840),undefined);
  watchPhoto(photo,'photo.jpg',url => seen.push(url))();
  assert.equal(seen.length,2);
  photo.complete = false;
  watchPhoto(photo,'photo.jpg',url => seen.push(url))();
  photo.complete = true;
  finish();
  await Promise.resolve();
  assert.equal(seen.length,2);
});

test('an installed photo pending local lookup still permits a stalled 4K preview', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let preview;
  const previous = globalThis.Image;
  globalThis.Image = class { constructor() { preview = this; } };
  t.after(() => { if (previous) globalThis.Image = previous; else delete globalThis.Image; });
  const photo = { complete: true, dataset: { originalPending: '' },
    parentElement: { style: { removeProperty() {} } } };
  const host = { dataset: {} };
  const stop = stagePreview(host, photo, '3840.webp', 3840);
  t.mock.timers.tick(6000);
  preview.onload();
  assert.equal(host.dataset.previewReady, '');
  stop();
  assert.equal(host.dataset.previewReady, undefined);
});
