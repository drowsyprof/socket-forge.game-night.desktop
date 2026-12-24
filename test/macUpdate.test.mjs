import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appBundle, cantInstallWhy, latestFileUrl, macUpdateFile, macUpdateInfo, parseMacUpdateInfo, releaseFileUrl, stagedPaths, swapCommand } from '../src/macUpdate.mjs';
import { RELEASES } from '../src/updates.mjs';

test('each Mac build has its own update file, which reads back as written', () => {
  assert.equal(macUpdateFile('arm64'), 'latest-mac-arm64.yml');
  assert.equal(macUpdateFile('x64'), 'latest-mac-x64.yml');
  const text = macUpdateInfo({ version: '0.2.0', file: 'Game-Night-0.2.0-arm64.dmg', sha512: 'abc+/=', size: 402301086, date: new Date('2026-11-26T00:00:00Z') });
  assert.match(text, /^version: 0\.2\.0$/m);
  assert.match(text, /^releaseDate: '2026-11-26T00:00:00\.000Z'$/m);
  assert.deepEqual(parseMacUpdateInfo(text), { version: '0.2.0', file: 'Game-Night-0.2.0-arm64.dmg', sha512: 'abc+/=', size: 402301086 });
});

test('an update file without its fields, or naming a path, is refused', () => {
  assert.throws(() => parseMacUpdateInfo('version: 0.2.0\n'), /no version, path or sha512/);
  assert.throws(() => parseMacUpdateInfo('version: 0.2.0\npath: ../x.dmg\nsha512: a\n'), /not a file/);
});

test('the update downloads from the public release of its version', () => {
  assert.equal(releaseFileUrl(RELEASES, '0.2.0', 'Game-Night-0.2.0-arm64.dmg'), 'https://github.com/drowsyprof/socket-forge.game-night.desktop/releases/download/v0.2.0/Game-Night-0.2.0-arm64.dmg');
  assert.equal(latestFileUrl(RELEASES, 'latest-mac-x64.yml'), 'https://github.com/drowsyprof/socket-forge.game-night.desktop/releases/latest/download/latest-mac-x64.yml');
});

// Only the Mac app stages an update this way, and its paths aren't Windows ones.
test('the new app is staged hidden beside the running one', { skip: process.platform === 'win32' }, () => {
  const bundle = appBundle('/Applications/Game Night.app/Contents/MacOS/Game Night');
  assert.equal(bundle, '/Applications/Game Night.app');
  assert.deepEqual(stagedPaths(bundle), { staged: '/Applications/.Game Night update.app', old: '/Applications/.Game Night old.app' });
});

test("the app says why it can't replace itself where it runs", () => {
  const yes = () => true, no = () => false;
  assert.equal(cantInstallWhy('/Applications/Game Night.app', yes), null);
  assert.equal(cantInstallWhy('/Users/a/Games/Game Night.app', yes), null);
  assert.match(cantInstallWhy('/Volumes/Game Night 0.1.0-arm64/Game Night.app', yes), /disk image/);
  assert.match(cantInstallWhy('/private/var/folders/x/T/AppTranslocation/ABC/d/Game Night.app', yes), /read-only copy/);
  assert.match(cantInstallWhy('/Applications/Game Night.app', no), /can't write to \/Applications/);
});

/** A fake app bundle holding one file that says which version it is. */
function fakeApp(path, version) {
  mkdirSync(join(path, 'Contents'), { recursive: true });
  writeFileSync(join(path, 'Contents', 'version'), version);
}

test('after the app exits, the swap puts the new app in its place and removes the old', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'gn-swap-'));
  const bundle = join(dir, 'Game Night.app');
  fakeApp(bundle, '0.1.0');
  fakeApp(stagedPaths(bundle).staged, '0.2.0');
  // A process that has already exited stands for the app.
  const gone = spawnSync('true').pid;
  const [cmd, args] = swapCommand({ pid: gone, bundle, reopen: false });
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(bundle, 'Contents', 'version'), 'utf8'), '0.2.0');
  assert.ok(!existsSync(stagedPaths(bundle).staged));
  assert.ok(!existsSync(stagedPaths(bundle).old));
});

test('if nothing was staged, the swap leaves the app as it was', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'gn-swap-'));
  const bundle = join(dir, 'Game Night.app');
  fakeApp(bundle, '0.1.0');
  const [cmd, args] = swapCommand({ pid: spawnSync('true').pid, bundle, reopen: false });
  spawnSync(cmd, args);
  assert.equal(readFileSync(join(bundle, 'Contents', 'version'), 'utf8'), '0.1.0');
});
