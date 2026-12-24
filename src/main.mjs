// The desktop app: Game Night in a window. It runs Socket Forge on this computer (server.mjs) and shows
// the page it serves, as its admin. The page asks the app for what a browser can't do (preload.cjs):
// LLM players, building Forges, updates.
//
// The built app has everything but Forge in its Resources folder. It downloads and builds that the first
// time it starts (setup/, forks.mjs). From the repository (`npm start`), the
// game-night submodule's own `npm start` builds the UIs and runs Socket Forge with Maven.
//
// Environment: PORT, in place of the port in Socket Forge's settings.
import { app, BrowserWindow, Menu, nativeImage, shell } from 'electron';
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { homedir, totalmem } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { aboutOptions } from './about.mjs';
import { Forks, standardForges } from './forks.mjs';
import { answer } from './ipc.mjs';
import { llmPlayers } from './llm.mjs';
import { isOurPage, loadingPage } from './pages.mjs';
import { addressIn, dataFolder, freePort, listening, loginPath, readConfig, serverCommand, stopTree, withoutKey } from './server.mjs';
import { canUpdate, checkForUpdates, startUpdates, swapOnQuit } from './updater.mjs';

/** The app's own data and logs, apart from Socket Forge's and Forge's. */
const DATA_FOLDER = 'Socket Forge Game Night';
const appDir = fileURLToPath(new URL('..', import.meta.url));
const repository = join(appDir, 'game-night');
const built = app.isPackaged;
const resources = process.resourcesPath;
const iconPath = join(appDir, 'build-resources', 'icon.png');

app.setPath('userData', join(app.getPath('appData'), DATA_FOLDER));
app.setAppLogsPath(process.platform === 'darwin' ? join(homedir(), 'Library/Logs', DATA_FOLDER) : join(app.getPath('userData'), 'logs'));
const logs = app.getPath('logs');
// An AppImage can't carry Chromium's setuid sandbox helper, and recent Ubuntu blocks the namespace
// sandbox for unconfined apps, so Electron would not start. The window shows only our own pages.
if (process.platform === 'linux' && process.env.APPIMAGE) app.commandLine.appendSwitch('no-sandbox');
// `claude`, `codex` and `ollama` are looked for on the PATH a terminal would have.
if (built) {
  process.env.PATH = loginPath({
    platform: process.platform, shell: process.env.SHELL, fallback: process.env.PATH,
    run: (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }),
  });
}

/** A log in the app's logs folder. The last run's is kept beside it, to read after a crash and a restart. */
function openLog(name) {
  mkdirSync(logs, { recursive: true });
  try { renameSync(join(logs, `${name}.log`), join(logs, `${name}.previous.log`)); } catch { /* no earlier run */ }
  const file = createWriteStream(join(logs, `${name}.log`));
  return line => { file.write(`${withoutKey(line)}\n`); };
}

// ---------- The window ----------

let win = null;
const openWindow = () => (win && !win.isDestroyed() ? win : null);

/** Shows a page. Going elsewhere before it has loaded isn't a failure. */
async function show(url) {
  try { await openWindow()?.loadURL(url); } catch (e) { if (e.code !== 'ERR_ABORTED') throw e; }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 960, minHeight: 600, backgroundColor: '#000000', title: 'Game Night', icon: iconPath,
    webPreferences: { preload: join(appDir, 'src', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  // Links to anywhere else open in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => { openLink(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event, url) => { if (!isOurs(url)) { event.preventDefault(); openLink(url); } });
  win.webContents.on('did-navigate', (_event, url) => { if (onAdventure(url)) backWhenAdventureEnds(); });
}

function openLink(url) { if (/^https?:/.test(url)) shell.openExternal(url); }

/** The page that has the first Forge built. It is a file of the app's. */
const setupPage = pathToFileURL(join(appDir, 'src', 'setup', 'setup.html')).href;
const isOurs = url => url === setupPage || isOurPage(url, [server.port, server.adventurePort]);
const onAdventure = url => url.startsWith('http://') && Number(new URL(url).port) === server.adventurePort;

/** Forge's own Exit in Adventure ends its program: the window goes back to Game Night then. */
async function backWhenAdventureEnds() {
  while (openWindow() && onAdventure(win.webContents.getURL())) {
    if (!await listening(server.adventurePort)) { showGameNight(); return; }
    await new Promise(r => setTimeout(r, 1000));
  }
}

// ---------- Socket Forge ----------

/** Socket Forge as it runs: its process, its ports, and the address that opens it as its admin. */
const server = { process: null, port: null, adventurePort: null, address: null, stopping: false };

const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
/** The parts this app was built from (scripts/versions.mjs). */
const versions = built ? readJson(join(resources, 'versions.json')) : null;
const pin = built ? readJson(join(resources, 'socket-forge', 'forge-version.json')) : null;

/**
 * An engine holds the Socket Forge it was built with, so each Socket Forge has a folder: a new version of
 * the app with the same one keeps its engines.
 */
const buildsFolder = join(app.getPath('userData'), 'forge-builds');
const forks = built ? new Forks({
  folder: join(buildsFolder, versions.socketForge.source),
  stateFile: join(app.getPath('userData'), 'forge-engine.json'),
  standard: standardForges(pin),
  pinned: pin.version,
  command: [process.execPath, join(resources, 'socket-forge', 'scripts', 'build-engine.mjs'), '--m2', join(buildsFolder, 'maven')],
  env: { ELECTRON_RUN_AS_NODE: '1', JAVA_HOME: join(resources, 'runtime'), PATH: `${join(resources, 'maven', 'bin')}${delimiter}${process.env.PATH}` },
  changed: list => openWindow()?.webContents.send('forks.changed', list),
  restart: () => restart(),
  log: openLog('forge-builds'),
}) : null;

/** Deletes the engines of other Socket Forges. The Maven repository stays: builds share it. */
function deleteOldBuilds() {
  if (!existsSync(buildsFolder)) return;
  for (const name of readdirSync(buildsFolder)) {
    if (name !== versions.socketForge.source && name !== 'maven') rm(join(buildsFolder, name), { recursive: true, force: true }).catch(() => {}); // the next start tries again
  }
}

/** Starts Socket Forge, and resolves with the address that opens it once it listens. It loads Forge after that, while the menus show. */
async function startServer() {
  const settings = readConfig(dataFolder({ platform: process.platform, env: process.env, home: homedir() }));
  server.port = await freePort(Number(process.env.PORT) || settings.port || 7171);
  server.adventurePort = await freePort(server.port + 10, [server.port]);
  const log = openLog('server');
  const child = built ? await startBuilt() : startFromRepository();
  Object.assign(server, { process: child, stopping: false });
  return new Promise((done, failed) => {
    const read = stream => createInterface({ input: stream }).on('line', line => {
      log(line);
      if (!built) console.log(line);
      const address = addressIn(line, server.port);
      if (address) { server.address = address; done(address); }
    });
    read(child.stdout);
    read(child.stderr);
    child.once('error', e => failed(new Error(`Socket Forge didn't start: ${e.message}`)));
    child.once('exit', () => {
      forks?.setRunning(null);
      const wanted = server.stopping;
      Object.assign(server, { process: null, address: null });
      const why = `Socket Forge stopped. Its log says why: ${join(logs, 'server.log')}`;
      failed(new Error(why));
      if (!wanted) show(loadingPage('Game Night has to start again', why));
    });
  });
}

async function startBuilt() {
  const engine = forks.chosen();
  forks.setRunning(engine);
  const { command, args, env } = serverCommand({
    resources, engine, electron: process.execPath, port: server.port, adventurePort: server.adventurePort,
    platform: process.platform, env: process.env, totalMemory: totalmem(),
  });
  return spawn(command, args, { cwd: homedir(), env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}

function startFromRepository() {
  return spawn(process.env.npm_node_execpath || 'node', [join(repository, 'scripts/start.mjs')], {
    cwd: repository, env: { ...process.env, PORT: String(server.port), SOCKET_FORGE_ADVENTURE_PORT: String(server.adventurePort) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function stopServer() {
  if (!server.process) return;
  server.stopping = true;
  stopTree(server.process);
}

async function restart() {
  const old = server.process;
  if (old) {
    const ended = new Promise(r => old.once('exit', r));
    stopServer();
    await ended;
  }
  await showGameNight();
}

/** Shows Game Night, starting Socket Forge first unless it runs, or the setup page when there is no Forge to run it on. */
async function showGameNight() {
  try {
    if (!server.address) {
      if (forks && !forks.chosen()) { await show(setupPage); return; }
      const wait = built ? '' : 'The first start builds Forge, which takes a few minutes. The terminal shows how far it is.';
      show(loadingPage('Starting Game Night…', wait));
      await startServer();
    }
    await show(server.address);
  } catch (e) {
    show(loadingPage("Game Night didn't start", e.message));
  }
}

// ---------- What the pages ask for (preload.cjs) ----------

let playing = false;
const llm = llmPlayers({
  path: built ? join(resources, 'llm-player', 'index.mjs') : join(repository, 'llm-player/src/index.mjs'),
  server: () => ({
    url: new URL(server.address).origin,
    password: readConfig(dataFolder({ platform: process.platform, env: process.env, home: homedir() })).password ?? undefined,
  }),
  log: openLog('llm-players'),
});
const notBuilt = { available: false, why: 'Only the installed app can switch to another Forge.', pinned: null, running: null, selected: null, forks: [] };
answer({
  checkForUpdates: () => checkForUpdates(true),
  setInGame: now => { playing = Boolean(now); },
  ...llm.answers,
  'forks.list': () => forks?.list() ?? notBuilt,
  'forks.build': fork => forks.build(fork),
  'forks.cancel': () => forks.cancel(),
  'forks.remove': fork => forks.remove(fork),
  'forks.use': key => {
    const list = forks.use(key);
    // Chosen on the setup page, opened from the menu, and it runs already.
    if (!list.restarting && openWindow()?.webContents.getURL() === setupPage) showGameNight();
    return list;
  },
}, isOurs);

// ---------- The app ----------

const mac = process.platform === 'darwin';
const about = [{ label: `About ${app.name}`, click: () => app.showAboutPanel() }];
const updateItem = canUpdate ? [{ label: 'Check for Updates…', click: () => checkForUpdates(true) }] : [];

const menu = Menu.buildFromTemplate([
  ...(mac ? [{ label: app.name, submenu: [{ role: 'about' }, ...updateItem, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }] : []),
  {
    label: 'File',
    submenu: [
      { label: 'Restart Socket Forge', click: () => restart() },
      // Also a way to another Forge when the chosen one doesn't start.
      ...(built ? [{ label: 'Choose a Forge…', click: () => show(setupPage) }] : []),
      { type: 'separator' },
      { role: mac ? 'close' : 'quit' },
    ],
  },
  { role: 'editMenu' },
  { role: 'viewMenu' },
  { role: 'windowMenu' },
  {
    role: 'help',
    submenu: [
      ...(mac ? [] : [...about, ...updateItem, { type: 'separator' }]),
      { label: 'Show Logs', click: () => shell.openPath(logs) },
      { label: 'Source Code', click: () => shell.openExternal('https://github.com/drowsyprof/socket-forge.game-night.desktop') },
    ],
  },
]);

// A second start shows the window that is open: two copies would run two servers on one data folder.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (openWindow()) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    app.setAboutPanelOptions(aboutOptions({ name: app.name, version: app.getVersion(), platform: process.platform, iconPath }));
    // A built Mac app has its icon in the bundle; run from the repository, the Dock would show Electron's.
    if (mac && !built) app.dock?.setIcon(nativeImage.createFromPath(iconPath));
    Menu.setApplicationMenu(menu);
    if (built) deleteOldBuilds();
    createWindow();
    showGameNight();
    startUpdates({ window: openWindow, playing: () => playing || onAdventure(openWindow()?.webContents.getURL() ?? '') });
    app.on('activate', () => { if (!openWindow()) { createWindow(); showGameNight(); } });
  });
}

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { forks?.cancel(); llm.stop(); stopServer(); });
app.on('will-quit', swapOnQuit);
