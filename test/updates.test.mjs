import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dialogs, isNewer, latestRelease, newestBuild, platformName, releaseDownloads, publishConfig, RELEASES, shouldAsk, updateFile, updateMode } from '../src/updates.mjs';

test('the app updates from the public releases repository', () => {
  assert.deepEqual(RELEASES, { owner: 'drowsyprof', repo: 'socket-forge.game-night.desktop' });
  assert.equal(publishConfig.provider, 'github');
  assert.equal(publishConfig.repo, 'socket-forge.game-night.desktop');
});

test('Windows and an AppImage install with electron-updater, macOS by itself; the .tar.gz only says one is out', () => {
  assert.equal(updateMode({ packaged: true, platform: 'win32' }), 'install');
  assert.equal(updateMode({ packaged: true, platform: 'linux', env: { APPIMAGE: '/home/a/Game-Night.AppImage' } }), 'install');
  assert.equal(updateMode({ packaged: true, platform: 'linux', env: {} }), 'notify');
  assert.equal(updateMode({ packaged: true, platform: 'darwin' }), 'mac');
  for (const platform of ['win32', 'linux', 'darwin']) assert.equal(updateMode({ packaged: false, platform, env: { APPIMAGE: 'x' } }), 'off');
});

test('versions compare by number, and a pre-release comes before its release', () => {
  assert.ok(isNewer('0.2.0', '0.1.0'));
  assert.ok(isNewer('v0.10.0', '0.9.9'));
  assert.ok(isNewer('1.0.0', '0.99.99'));
  assert.ok(!isNewer('0.1.0', '0.1.0'));
  assert.ok(!isNewer('0.1.0', '0.2.0'));
  assert.ok(isNewer('0.2.0', '0.2.0-beta.1'));
  assert.ok(!isNewer('0.2.0-beta.1', '0.2.0'));
  assert.ok(isNewer('0.2.0-beta.10', '0.2.0-beta.9'));
  assert.ok(!isNewer('nightly', '0.1.0'));
});

test('the latest release comes from GitHub, its tag without the v', async () => {
  let asked;
  const fetchFn = async (url, opts) => {
    asked = { url, opts };
    return { ok: true, json: async () => ({ tag_name: 'v0.2.0', html_url: 'https://github.com/drowsyprof/socket-forge.game-night.desktop/releases/tag/v0.2.0' }) };
  };
  assert.deepEqual(await latestRelease(fetchFn), { version: '0.2.0', url: 'https://github.com/drowsyprof/socket-forge.game-night.desktop/releases/tag/v0.2.0', files: [] });
  assert.equal(asked.url, 'https://api.github.com/repos/drowsyprof/socket-forge.game-night.desktop/releases/latest');
  assert.ok(asked.opts.headers['User-Agent']);
  await assert.rejects(latestRelease(async () => ({ ok: false, status: 404 })), /404/);
  await assert.rejects(latestRelease(async () => ({ ok: true, json: async () => ({ tag_name: 'test' }) })), /isn't a version/);
});

test('the app asks about each version once, unless the player checks by hand', () => {
  assert.equal(shouldAsk({ latest: '0.2.0', dismissed: null, byHand: false }), true);
  assert.equal(shouldAsk({ latest: '0.2.0', dismissed: '0.2.0', byHand: false }), false);
  assert.equal(shouldAsk({ latest: '0.3.0', dismissed: '0.2.0', byHand: false }), true);
  assert.equal(shouldAsk({ latest: '0.2.0', dismissed: '0.2.0', byHand: true }), true);
});

test("a release with no build for this platform yet is named, not a 404 (0.9.2 to 0.9.7 had only the Mac's)", async () => {
  const release = await latestRelease(async () => ({ ok: true, json: async () => ({ tag_name: 'v0.9.7', assets: [{ name: 'Game-Night-0.9.7-arm64.dmg' }, { name: 'latest-mac-arm64.yml' }] }) }));
  assert.deepEqual(release.files, ['Game-Night-0.9.7-arm64.dmg', 'latest-mac-arm64.yml']);
  assert.equal(updateFile({ platform: 'win32', arch: 'x64' }), 'latest.yml');
  assert.equal(updateFile({ platform: 'linux', arch: 'x64' }), 'latest-linux.yml');
  assert.equal(updateFile({ platform: 'linux', arch: 'arm64' }), 'latest-linux-arm64.yml');
  assert.ok(!release.files.includes(updateFile({ platform: 'win32', arch: 'x64' })));
  const d = dialogs.notBuilt('0.9.7', '0.9.1', platformName('win32'));
  assert.match(d.message, /0\.9\.7 is out, but not yet for Windows/);
  assert.deepEqual(d.buttons, ['OK']);
});

test('a copy updates to the newest release built for it, past releases without its build', async () => {
  const rel = (tag, files, more = {}) => ({ tag_name: tag, html_url: `page/${tag}`, assets: files.map(name => ({ name })), ...more });
  let asked;
  const fetchFn = async url => {
    asked = url;
    return { ok: true, json: async () => [
      rel('v0.10.0-beta.1', ['latest.yml'], { prerelease: true }),
      rel('v0.9.7', ['latest-mac-arm64.yml']),
      rel('v0.9.10', ['latest-mac-arm64.yml']),
      rel('v0.9.1', ['latest.yml', 'latest-mac-arm64.yml']),
      rel('v0.9.0', ['latest.yml']),
      rel('v0.11.0', ['latest.yml'], { draft: true }),
    ] };
  };
  const win = await newestBuild(fetchFn, 'latest.yml');
  assert.match(asked, /\/releases\?per_page=100$/);
  assert.deepEqual(win, { build: { version: '0.9.1', tag: 'v0.9.1', url: 'page/v0.9.1' }, newest: { version: '0.9.10', url: 'page/v0.9.10' } });
  assert.equal((await newestBuild(fetchFn, 'latest-mac-arm64.yml')).build.version, '0.9.10');
  assert.equal((await newestBuild(fetchFn, 'latest-linux.yml')).build, null);
  assert.equal(releaseDownloads('v0.9.1'), 'https://github.com/drowsyprof/socket-forge.game-night.desktop/releases/download/v0.9.1/');
  assert.match(dialogs.available('0.9.8', '0.9.1', { version: '0.9.10', platform: 'Windows' }).detail, /0\.9\.10 is out too, but not yet for Windows\. Download 0\.9\.8 now\?/);
  await assert.rejects(newestBuild(async () => ({ ok: false, status: 403 }), 'latest.yml'), /403/);
});
