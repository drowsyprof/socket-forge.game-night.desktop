import assert from 'node:assert/strict';
import { test } from 'node:test';
import { artifactNames } from '../scripts/platform.mjs';
import {
  BUMPS, PLATFORMS, compareVersions, nextVersion, smallestBump, missingKeys, platformByKey, releaseNotes, releasesMissing, releaseStatus, sourceName, tagOf, uploadsFor, versionOfArg,
} from '../scripts/release-plan.mjs';

test('each platform\'s installer is named as electron-builder names it', () => {
  const fill = (pattern, arch, ext) => pattern.replace('${version}', '0.2.0').replace('${arch}', arch).replace('${ext}', ext);
  assert.equal(platformByKey('win32-x64').installer('0.2.0'), fill(artifactNames.nsis, 'x64', 'exe'));
  assert.equal(platformByKey('darwin-arm64').installer('0.2.0'), fill(artifactNames.mac, 'arm64', 'dmg'));
  assert.equal(platformByKey('darwin-x64').installer('0.2.0'), fill(artifactNames.mac, 'x64', 'dmg'));
  assert.equal(platformByKey('linux-x64').installer('0.2.0'), fill(artifactNames.linux, 'x64', 'AppImage'));
  assert.equal(platformByKey('linux-arm64').installer('0.2.0'), fill(artifactNames.linux, 'arm64', 'AppImage'));
  assert.equal(new Set(PLATFORMS.map(p => p.installer('1.0.0'))).size, PLATFORMS.length, 'no two clash');
});

test('a release says which installers it has and which are missing', () => {
  const assets = ['Game-Night-Setup-0.2.0.exe', 'latest.yml', sourceName('0.2.0'), 'Game-Night-0.2.0-arm64.dmg'];
  const s = releaseStatus('0.2.0', assets);
  assert.equal(s.source, true);
  assert.deepEqual(s.platforms.filter(p => p.present).map(p => p.key), ['win32-x64', 'darwin-arm64']);
  assert.deepEqual(missingKeys('0.2.0', assets), ['darwin-x64', 'linux-x64', 'linux-arm64']);
  assert.deepEqual(missingKeys('0.3.0', assets).length, PLATFORMS.length, 'another version\'s files don\'t count');
  assert.equal(tagOf('0.2.0'), 'v0.2.0');
});

test('a build uploads its installer with its blockmap and update file, and nothing else', () => {
  const dist = ['Game-Night-Setup-0.2.0.exe', 'Game-Night-Setup-0.2.0.exe.blockmap', 'latest.yml', 'builder-debug.yml', 'win-unpacked'];
  assert.deepEqual(uploadsFor('win32-x64', '0.2.0', dist), ['Game-Night-Setup-0.2.0.exe', 'Game-Night-Setup-0.2.0.exe.blockmap', 'latest.yml']);
  assert.deepEqual(uploadsFor('darwin-arm64', '0.2.0', ['Game-Night-0.2.0-arm64.dmg', 'latest-mac.yml', 'latest-mac-arm64.yml', 'latest-mac-x64.yml']),
    ['Game-Night-0.2.0-arm64.dmg', 'latest-mac-arm64.yml'], 'each Mac its own update file, never the shared latest-mac.yml');
  assert.equal(uploadsFor('linux-x64', '0.2.0', dist), null, 'no installer, nothing to upload');
  assert.equal(uploadsFor('beos-x86', '0.2.0', dist), null);
});

test('a version is named with or without its v', () => {
  assert.equal(versionOfArg('0.1.10'), '0.1.10');
  assert.equal(versionOfArg('v0.1.10'), '0.1.10');
  assert.equal(versionOfArg(' v1.2.3-beta.1 '), '1.2.3-beta.1');
  assert.equal(versionOfArg('0.1'), null);
  assert.equal(versionOfArg('main'), null);
  assert.equal(versionOfArg(undefined), null);
});

test('versions sort by number, not as text', () => {
  assert.deepEqual(['0.1.9', '0.1.11', '0.1.10', '0.2.0', '0.0.12'].sort(compareVersions), ['0.0.12', '0.1.9', '0.1.10', '0.1.11', '0.2.0']);
});

test('the releases missing a platform\'s installer, newest first', () => {
  const full = v => PLATFORMS.map(p => p.installer(v));
  const releases = [
    { version: '0.1.9', draft: false, assets: full('0.1.9') },
    { version: '0.1.11', draft: false, assets: ['Game-Night-0.1.11-arm64.dmg', sourceName('0.1.11')] },
    { version: '0.1.10', draft: false, assets: full('0.1.10').filter(f => !f.endsWith('.exe')) },
  ];
  const win = releasesMissing('win32-x64', releases);
  assert.deepEqual(win.map(r => r.version), ['0.1.11', '0.1.10']);
  assert.deepEqual(win[1].missing, ['win32-x64']);
  assert.deepEqual(win[0].missing, ['win32-x64', 'darwin-x64', 'linux-x64', 'linux-arm64']);
  assert.deepEqual(releasesMissing('darwin-arm64', releases), [], 'every release has the Apple silicon installer');
});

test('the notes name each installer and the Forges the app offers', () => {
  const notes = releaseNotes('0.2.0', { version: '2.0.16', commit: 'abc123', repository: 'https://github.com/drowsyprof/forge.git' });
  assert.match(notes, /Game-Night-Setup-0\.2\.0\.exe/);
  assert.match(notes, /Forge 2\.0\.16 \(commit abc123 of https:\/\/github\.com\/drowsyprof\/forge\)/);
  assert.match(notes, /first start needs the internet.*or main Forge/);
  assert.match(notes, /socket-forge-0\.2\.0-source\.tar\.gz/);
});

test('a raise resets the places below it', () => {
  assert.equal(nextVersion('0.2.0', 'patch'), '0.2.1');
  assert.equal(nextVersion('0.2.7', 'minor'), '0.3.0');
  assert.equal(nextVersion('0.2.7', 'major'), '1.0.0');
  assert.equal(nextVersion('1.4.2-beta.1', 'patch'), '1.4.3');
  assert.throws(() => nextVersion('0.2.0', 'huge'));
  assert.deepEqual(BUMPS, ['patch', 'minor', 'major']);
});

test('a raised PROTOCOL needs a major raise, or a minor one before 1.0.0', () => {
  assert.equal(smallestBump('0.2.0', false), 'patch');
  assert.equal(smallestBump('0.2.0', true), 'minor');
  assert.equal(smallestBump('1.3.0', true), 'major');
  assert.equal(smallestBump('1.3.0', false), 'patch');
});
