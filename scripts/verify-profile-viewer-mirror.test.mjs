import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { changedPaths, mirrorDifferences } from './verify-profile-viewer-mirror.mjs';

const canonical = 'web/profile-viewer/';
const mirror = 'aep-prototypes/AEP Profile/03 Profile Viewer/public/';

test('changed paths include tracked and untracked files without splitting names containing spaces', () => {
  const calls = [];
  const run = (_command, args) => {
    calls.push(args);
    return calls.length === 1 ? `${canonical}one file.js\0${mirror}one file.js\0` : `${canonical}new.js\0`;
  };
  assert.deepEqual(changedPaths('/fixture', 'base-sha', run), [
    `${canonical}one file.js`, `${mirror}one file.js`, `${canonical}new.js`,
  ]);
  assert.equal(calls[0].includes('base-sha'), true);
  assert.throws(() => changedPaths('/fixture', '--invalid', run), /valid Git base/);
});

test('changed mirrors detect content, additions, deletions and symlink drift', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'profile-viewer-mirror-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (prefix, name, contents) => {
    const file = path.join(root, prefix, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  };
  put(canonical, 'same.js', 'same');
  put(mirror, 'same.js', 'same');
  put(canonical, 'different.js', 'canonical');
  put(mirror, 'different.js', 'mirror');
  put(canonical, 'added.js', 'new');
  put(mirror, 'deleted.js', 'old');
  put(canonical, 'unchanged-drift.js', 'canonical');
  put(mirror, 'unchanged-drift.js', 'mirror');
  fs.symlinkSync('same.js', path.join(root, canonical, 'link'));
  fs.symlinkSync('different.js', path.join(root, mirror, 'link'));

  assert.deepEqual(mirrorDifferences(root, [
    `${canonical}same.js`, `${mirror}same.js`, `${canonical}different.js`,
    `${canonical}added.js`, `${mirror}deleted.js`, `${canonical}link`,
    `${canonical}removed-on-both.js`, 'unrelated/file.js',
  ]), ['added.js', 'deleted.js', 'different.js', 'link']);

  put(mirror, 'added.js', 'new');
  put(mirror, 'different.js', 'canonical');
  fs.rmSync(path.join(root, mirror, 'deleted.js'));
  fs.rmSync(path.join(root, mirror, 'link'));
  fs.symlinkSync('same.js', path.join(root, mirror, 'link'));
  assert.deepEqual(mirrorDifferences(root, [
    `${canonical}added.js`, `${canonical}different.js`, `${mirror}deleted.js`, `${canonical}link`,
  ]), []);
});
