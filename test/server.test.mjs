import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { isOurPage, loadingPage } from '../src/pages.mjs';
import { addressIn, dataFolder, freePort, heapMb, listening, loginPath, serverCommand, stopTree, withoutKey } from '../src/server.mjs';

const GB = 1024 ** 3;
const ENGINE = { folder: '/R/engine', info: { classpath: ['host/a.jar', 'host/lib/*'], jvmArgs: ['--x'], mainClass: 'Main', adventureMainClass: 'Adventure', res: 'res' } };
const start = (o = {}) => serverCommand({ resources: '/R', engine: ENGINE, electron: '/app/Game Night', port: 7172, adventurePort: 7182, platform: 'linux', env: { HOME: '/h' }, totalMemory: 16 * GB, ...o });

test("the built app runs its own Java on the engine, with Game Night's UI and extensions", () => {
  const { command, args, env } = start();
  assert.equal(command, join('/R', 'runtime', 'bin', 'java'));
  assert.deepEqual(args, ['-Xmx4096m', '--x', '-cp', [join('/R/engine', 'host/a.jar'), join('/R/engine', 'host/lib/*')].join(delimiter), 'Main']);
  assert.equal(env.HOME, '/h');
  assert.equal(env.PORT, '7172');
  assert.equal(env.FORGE_RES, join('/R/engine', 'res'));
  assert.equal(env.SOCKET_FORGE_FRONTEND, join('/R', 'ui'));
  assert.equal(env.SOCKET_FORGE_EXTENSIONS, join('/R', 'extensions'));
  assert.equal(env.SOCKET_FORGE_NODE, '/app/Game Night');
  assert.equal(env.ELECTRON_RUN_AS_NODE, '1');
  assert.ok(start({ platform: 'win32' }).command.endsWith('java.exe'));
});

test('extensions named in the environment stay', () => {
  const { env } = start({ env: { SOCKET_FORGE_EXTENSIONS: '/mine' } });
  assert.equal(env.SOCKET_FORGE_EXTENSIONS, [join('/R', 'extensions'), '/mine'].join(delimiter));
});

test('Socket Forge can start Adventure when the engine has it', () => {
  const { env } = start();
  const command = JSON.parse(env.SOCKET_FORGE_ADVENTURE_COMMAND);
  assert.equal(command[0], join('/R', 'runtime', 'bin', 'java'));
  assert.equal(command.at(-1), 'Adventure');
  assert.equal(env.SOCKET_FORGE_ADVENTURE_PORT, '7182');
  const without = start({ engine: { ...ENGINE, info: { ...ENGINE.info, adventureMainClass: undefined } } });
  assert.equal(without.env.SOCKET_FORGE_ADVENTURE_COMMAND, undefined);
});

test('each Java program may take a quarter of the memory, at least 1 GB and at most 4 GB', () => {
  assert.equal(heapMb(32 * GB), 4096);
  assert.equal(heapMb(8 * GB), 2048);
  assert.equal(heapMb(2 * GB), 1024);
  assert.equal(heapMb(0), 4096, 'unknown');
});

test("the address comes from Socket Forge's own line, and the key stays out of the log", () => {
  const line = 'Open http://localhost:7172/#admin=secret';
  assert.equal(addressIn(line, 7172), 'http://localhost:7172/#admin=secret');
  assert.equal(addressIn('Open http://localhost:7182/#admin=secret', 7172), null, "Adventure's");
  assert.equal(addressIn('Loading Forge', 7172), null);
  assert.equal(withoutKey(line), 'Open http://localhost:7172/#admin=…');
});

test("Socket Forge's data folder", () => {
  assert.equal(dataFolder({ platform: 'win32', env: { APPDATA: '/roaming' }, home: '/h' }), join('/roaming', 'Socket Forge'));
  assert.equal(dataFolder({ platform: 'darwin', env: {}, home: '/h' }), join('/h', 'Library/Application Support/Socket Forge'));
  assert.equal(dataFolder({ platform: 'linux', env: {}, home: '/h' }), join('/h', '.local/share', 'socket-forge'));
  assert.equal(dataFolder({ platform: 'linux', env: { SOCKET_FORGE_DATA: '/data' }, home: '/h' }), '/data');
});

test('listening tells a used port from a free one', async () => {
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const { port } = server.address();
  assert.equal(await listening(port), true);
  await new Promise(r => server.close(r));
  assert.equal(await listening(port), false);
});

test('freePort skips ports in use and ports already taken', async () => {
  const used = async p => [7171, 7172].includes(p);
  assert.equal(await freePort(7171, [], used), 7173);
  assert.equal(await freePort(7171, [7173], used), 7174);
});

test('stopping the server ends its whole tree on Windows', () => {
  const calls = [];
  const spawn = (cmd, args) => calls.push([cmd, ...args]);
  const child = { pid: 42, exitCode: null, signalCode: null, kill: signal => calls.push(['kill', signal]) };
  stopTree(child, 'win32', spawn);
  stopTree(child, 'darwin', spawn);
  stopTree({ ...child, exitCode: 0 }, 'win32', spawn);
  assert.deepEqual(calls, [['taskkill', '/pid', '42', '/T', '/F'], ['kill', 'SIGTERM']]);
});

test("the login shell's PATH is read past anything the shell prints first", () => {
  const run = () => 'Welcome!\n__PATH__/opt/homebrew/bin:/usr/bin\n';
  assert.equal(loginPath({ platform: 'darwin', shell: '/bin/zsh', fallback: '/usr/bin', run }), '/opt/homebrew/bin:/usr/bin');
  assert.equal(loginPath({ platform: 'linux', fallback: '/usr/bin', run: () => { throw new Error('no shell'); } }), '/usr/bin');
  assert.equal(loginPath({ platform: 'win32', fallback: 'C:\\Windows', run }), 'C:\\Windows');
});

test('the window shows only pages of this computer on our ports, and its own', () => {
  const ports = [7171, 7181];
  assert.equal(isOurPage('http://localhost:7171/', ports), true);
  assert.equal(isOurPage('http://127.0.0.1:7181/', ports), true);
  assert.equal(isOurPage(loadingPage('Starting'), ports), true);
  assert.equal(isOurPage('http://localhost:5173/', ports), false);
  assert.equal(isOurPage('https://scryfall.com/', ports), false);
  assert.equal(isOurPage('not a url', ports), false);
});

test('the loading page escapes what it shows', () => {
  const html = decodeURIComponent(loadingPage('<b>', 'a & b').split(',')[1]);
  assert.ok(html.includes('&lt;b&gt;'));
  assert.ok(html.includes('a &amp; b'));
});
