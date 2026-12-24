import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchFirstFrame } from '../web/firstFrame.js';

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
  const image = new EventTarget();
  const dispose = watchFirstFrame(root, scene, world, image, true, false, revision);
  return {
    root: root.dataset, dispose, tick: ms => t.mock.timers.tick(ms),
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
    still() { scene.dataset.stillStatus = 'ready'; notify?.(); },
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

test('a stale revision cannot dismiss the current poster', t => {
  const h = mount(t, 'next');
  h.tick(1); h.tick(1);
  assert.deepEqual(h.root, { sunrise: '' });
  h.dispose();
});

test('losing the opening does not renew the original 20 + 25 second still deadline', t => {
  const h = mount(t);
  h.tick(1); h.tick(1); h.finish();
  h.tick(19998); h.still(); h.lost();
  h.tick(24999);
  assert.equal(h.root.sunrise, '');
  h.tick(1); h.tick(1); h.tick(1);
  assert.equal(h.root.sunrise, 'leaving');
  h.dispose();
});
