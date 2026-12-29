import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Use the real install guides and rules, not a second copy of their version regex.
test('installation pins and build versions are independent until a formal release', t => {
  const root = mkdtempSync(join(tmpdir(), 'cuesky-versions-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  for (const file of ['package.json','package-lock.json','README.md','README.en.md','NOTICE.txt',
    'fnos/manifest','fnos/Dockerfile','community/Dockerfile','community/compose.release.yaml',
    'community/UPGRADE.md','community/SERVER.md','community/version.mjs']) {
    cpSync(join(import.meta.dirname, '..', file), join(root, file));
  }
  const run = (...args) => spawnSync(process.execPath, ['community/version.mjs', ...args], { cwd: root, encoding: 'utf8' });
  const read = file => readFileSync(join(root, file), 'utf8');
  const write = (file, body) => writeFileSync(join(root, file), body);
  const compose = 'community/compose.release.yaml';
  const install = read(compose);
  const store = read('fnos/manifest');
  const version = JSON.parse(read('package.json')).version;
  const stable = read('README.md').match(/^release=v(.+)$/m)[1];
  assert.equal(run().status, 0);
  assert.equal(run('--release').status, stable === version ? 0 : 1);
  write('package.json', JSON.stringify({...JSON.parse(read('package.json')), version: '99.2.3'}));
  assert.equal(run('--sync').status, 0);
  assert.equal(read(compose), install);
  assert.equal(read('fnos/manifest'), store);
  assert.equal(run().status, 0);
  assert.match(run('--release').stderr, /Release requires matching/);
  write(compose, install.replace('cuesky:' + stable, 'cuesky:99.2.3'));
  assert.notEqual(run().status, 0);
  write(compose, install);
  write('README.en.md', read('README.en.md').replace('release=v' + stable, 'release=v99.2.3'));
  assert.match(run().stderr, /Install guides disagree/);
});
