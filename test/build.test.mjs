import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { bundleExtensions, bundleLlmPlayer } from '../scripts/bundle.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { artifactNames, builderKey, isInstaller, isUpdateFile, jdkAsset, jdkHome, skipInstall, targets, tool } from '../scripts/platform.mjs';
import { sourceOf } from '../scripts/versions.mjs';

const jdkPin = JSON.parse(readFileSync(new URL('../jdk.json', import.meta.url), 'utf8'));

test('jdk.json pins a checked JDK for every platform the workflow builds', () => {
  for (const key of ['darwin-arm64', 'darwin-x64', 'win32-x64', 'linux-x64', 'linux-arm64']) {
    const [platform, arch] = key.split('-');
    const asset = jdkAsset(jdkPin, platform, arch);
    assert.ok(asset, key);
    assert.match(asset.sha256, /^[0-9a-f]{64}$/, key);
    assert.ok(asset.url.includes(encodeURIComponent(jdkPin.release)), `${key} is ${jdkPin.release}`);
  }
  assert.equal(jdkAsset(jdkPin, 'win32', 'arm64'), null);
});

test('each platform has its JDK home, tools and installers', () => {
  assert.equal(jdkHome('/c', 'jdk-25', 'darwin'), join('/c', 'jdk-25', 'Contents', 'Home'));
  assert.equal(jdkHome('/c', 'jdk-25', 'linux'), join('/c', 'jdk-25'));
  assert.equal(tool('jlink', 'win32'), 'jlink.exe');
  assert.equal(tool('jlink', 'linux'), 'jlink');
  assert.deepEqual(targets('darwin', 'arm64', false), [{ target: 'dmg', arch: ['arm64'] }]);
  assert.deepEqual(targets('win32', 'x64', false), [{ target: 'nsis', arch: ['x64'] }]);
  assert.deepEqual(targets('linux', 'x64', false).map(t => t.target), ['AppImage', 'tar.gz']);
  assert.deepEqual(targets('linux', 'x64', true), [{ target: 'dir', arch: ['x64'] }]);
  assert.deepEqual(['darwin', 'win32', 'linux'].map(builderKey), ['mac', 'win', 'linux']);
  assert.ok(['a.dmg', 'Game Night Setup 0.1.0.exe', 'a.AppImage', 'a.tar.gz'].every(isInstaller));
  assert.ok(!isInstaller('a.blockmap'));
});

const temporary = name => mkdtempSync(join(tmpdir(), `game-night-${name}-`));

test('an extension is copied with its content, and its program becomes one file that stands alone', async () => {
  const from = temporary('extensions'), to = temporary('bundled');
  const write = (path, text) => { mkdirSync(join(from, path, '..'), { recursive: true }); writeFileSync(join(from, path), text); };
  write('one/extension.json', JSON.stringify({ run: ['node', 'main.mjs'], content: { cards: 'my-cards', banLists: 'bans', rulesSets: ['ABC'] } }));
  write('one/main.mjs', "import { word } from './src/word.mjs';\nconsole.log(word);");
  write('one/src/word.mjs', "export const word = 'hello';");
  write('one/my-cards/a.txt', 'Name:A');
  write('one/test/a.test.mjs', '');
  write('one/bans/Ours.txt', 'Moat');
  write('two/extension.json', '{}');
  write('README.md', '');
  await bundleExtensions(from, to);
  assert.deepEqual(readdirSync(to).sort(), ['one', 'two']);
  assert.deepEqual(readdirSync(join(to, 'one')).sort(), ['bans', 'extension.json', 'main.mjs', 'my-cards']);
  assert.equal(spawnSync(process.execPath, [join(to, 'one/main.mjs')], { encoding: 'utf8' }).stdout.trim(), 'hello');
});

test("the LLM players' programs stand alone too", async () => {
  const to = temporary('llm-player');
  await bundleLlmPlayer(fileURLToPath(new URL('../game-night/llm-player', import.meta.url)), to);
  assert.deepEqual(readdirSync(to).sort(), ['index.mjs', 'mcp-bridge.mjs', 'play.mjs']);
  const { found, joinLobby, advise, stopAdvising } = await import(pathToFileURL(join(to, 'index.mjs')).href);
  for (const fn of [found, joinLobby, advise, stopAdvising]) assert.equal(typeof fn, 'function');
});

test("the installers' names have no spaces, and the update files are known", () => {
  // GitHub turns spaces into dots in uploaded names, and latest*.yml must name the file as uploaded.
  for (const [key, name] of Object.entries(artifactNames)) {
    assert.doesNotMatch(name, /\s/, key);
    assert.match(name, /\$\{version\}/, key);
  }
  assert.match(artifactNames.mac, /\$\{arch\}/);
  assert.match(artifactNames.linux, /\$\{arch\}/);
  for (const f of ['latest.yml', 'latest-linux.yml', 'latest-linux-arm64.yml', 'Game-Night-Setup-0.2.0.exe.blockmap', 'Game-Night-0.2.0-x64.AppImage.blockmap']) assert.ok(isUpdateFile(f), f);
  for (const f of ['builder-debug.yml', 'builder-effective-config.yaml', 'Game-Night-0.2.0-x64.AppImage']) assert.ok(!isUpdateFile(f), f);
});

test('an engine is kept until a file it is made from changes', () => {
  const dir = temporary('source');
  const write = (path, text) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text); };
  write('pom.xml', '1'); write('src/main/java/A.java', '1'); write('src/test/java/ATest.java', '1'); write('scripts/a.test.mjs', '1');
  const first = sourceOf(dir);
  assert.match(first, /^[0-9a-f]{10}$/);
  write('README.md', '2'); write('src/test/java/ATest.java', '2'); write('scripts/a.test.mjs', '2');
  assert.equal(sourceOf(dir), first);
  write('src/main/java/A.java', '2');
  assert.notEqual(sourceOf(dir), first);
});

test('the Mac build is copied into /Applications unless something says not to', () => {
  const mac = { platform: 'darwin', argv: [], env: {}, running: false, newerInstalled: null };
  assert.equal(skipInstall(mac), null);
  assert.equal(skipInstall({ ...mac, argv: ['--dir'] }), null);
  assert.match(skipInstall({ ...mac, platform: 'win32' }), /only the Mac/);
  assert.equal(skipInstall({ ...mac, argv: ['--no-install'] }), '--no-install');
  assert.match(skipInstall({ ...mac, env: { GAMENIGHT_VERSION: '0.0.1' } }), /updater/);
  assert.match(skipInstall({ ...mac, running: true }), /running/);
  assert.match(skipInstall({ ...mac, newerInstalled: '0.2.0' }), /newer \(0\.2\.0\)/);
});
