// The app's updates: asking, downloading and installing. updates.mjs has the logic and the dialogs,
// and says how each platform updates; macUpdate.mjs how the Mac app replaces itself. It asks before
// downloading and again before restarting to install, asks about each version once, and doesn't offer
// to restart while a game is going on.
import { app, dialog, shell } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, createWriteStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { appBundle, cantInstallWhy, macUpdateFile, parseMacUpdateInfo, releaseFileUrl, stagedPaths, swapCommand } from './macUpdate.mjs';
import { dialogs, isNewer, latestRelease, newestBuild, platformName, RELEASES, releaseDownloads, shouldAsk, updateFile, updateMode } from './updates.mjs';

const updates = updateMode({ packaged: app.isPackaged, platform: process.platform, env: process.env });
/** Whether this copy updates itself: not when run from the repository. */
export const canUpdate = updates !== 'off';

/** The app's window, or null; and whether a game is going on. Set by startUpdates. */
let window = () => null;
let playing = () => false;

/** Looks for a new version a few seconds after the start. */
export function startUpdates(of) {
  window = of.window;
  playing = of.playing;
  setTimeout(() => { if (canUpdate) checkForUpdates(false); }, 10_000);
}

/** electron-updater's autoUpdater, set up on first use ('install' mode only). */
let updater = null;
/** True while a check or download is under way, so a second check waits for it. */
let updateBusy = false;
/** The version downloaded and waiting to install, once there is one: { version, mac }. */
let updateReady = null;
/** On the Mac, whether the swap after quitting should open the new app (Restart now). */
let reopenAfterUpdate = false;

const ask = async options => (await dialog.showMessageBox(window() ?? undefined, { cancelId: options.buttons.length - 1, ...options })).response;

/** updates.log in the app's log folder, for the Mac updater and electron-updater. */
let updateLog = null;
function logUpdate(level, ...parts) {
  if (!updateLog) {
    mkdirSync(app.getPath('logs'), { recursive: true });
    updateLog = createWriteStream(join(app.getPath('logs'), 'updates.log'), { flags: 'a' });
  }
  updateLog.write(`${new Date().toISOString()} ${level} ${parts.join(' ')}\n`);
}

/** The version the player said "Not now" to, kept in the app's user data folder. */
const updateSettings = () => join(app.getPath('userData'), 'updates.json');
function dismissedVersion() {
  try { return JSON.parse(readFileSync(updateSettings(), 'utf8')).dismissed ?? null; } catch { return null; }
}
function dismiss(version) {
  try { writeFileSync(updateSettings(), JSON.stringify({ dismissed: version })); } catch (e) { logUpdate('warn', `Couldn't save updates.json: ${e.message}`); }
}

/** electron-updater, logging to updates.log. */
async function loadUpdater() {
  if (updater) return updater;
  const mod = await import('electron-updater');
  updater = (mod.default ?? mod).autoUpdater;
  const line = level => (...parts) => logUpdate(level, ...parts);
  updater.logger = { info: line('info'), warn: line('warn'), error: line('error'), debug: () => {} };
  // It asks before downloading, and installs on quit unless the player restarts for it.
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true;
  return updater;
}

/** Offers to restart for the downloaded update, unless a game is going on. */
async function offerRestart() {
  const busy = playing();
  if (await ask(dialogs.downloaded(updateReady.version, busy)) !== 1 || busy || playing()) return;
  if (updateReady.mac) { reopenAfterUpdate = true; app.quit(); }
  // Quitting runs before-quit, which stops the server; the installer then opens the new version.
  else updater.quitAndInstall(true, true);
}

// GAMENIGHT_UPDATE_URL, for trying the Mac updater: a folder URL with latest-mac-<arch>.yml and the
// .dmg it names, in place of the latest public release.
const macSource = process.env.GAMENIGHT_UPDATE_URL;
const macFileUrl = (version, file) => (macSource ? new URL(file, macSource).href : releaseFileUrl(RELEASES, version, file));

async function fetchOk(url) {
  const response = await fetch(url, { headers: { 'User-Agent': 'Game-Night-updater' } });
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}.`);
  return response;
}

/** Downloads the .dmg into the temporary folder, checking its SHA-512 against the update file's. */
async function downloadDmg(info) {
  const dir = join(app.getPath('temp'), 'Game Night update');
  mkdirSync(dir, { recursive: true });
  const dmg = join(dir, info.file);
  const response = await fetchOk(macFileUrl(info.version, info.file));
  const total = Number(response.headers.get('content-length')) || info.size || 0;
  const hash = createHash('sha512');
  let got = 0;
  logUpdate('info', `Downloading ${response.url} to ${dmg}`);
  try {
    await pipeline(Readable.fromWeb(response.body), async function* (chunks) {
      for await (const c of chunks) {
        hash.update(c);
        got += c.length;
        if (total) window()?.setProgressBar(got / total);
        yield c;
      }
    }, createWriteStream(dmg));
  } finally {
    window()?.setProgressBar(-1);
  }
  const sum = hash.digest('base64');
  if (sum !== info.sha512) { rmSync(dmg, { force: true }); throw new Error(`The download's SHA-512 doesn't match the release's (${info.file}).`); }
  return dmg;
}

const run = (cmd, args) => new Promise((done, failed) => execFile(cmd, args, { maxBuffer: 16 << 20 }, (e, stdout, stderr) => (e ? failed(new Error(`${cmd} ${args[0]} failed: ${stderr || e.message}`)) : done(stdout))));

/** Mounts the .dmg and copies its app beside this one, hidden, for the swap when the app quits. */
async function stageMacApp(dmg, bundle, version) {
  const { staged, old } = stagedPaths(bundle);
  rmSync(staged, { recursive: true, force: true });
  rmSync(old, { recursive: true, force: true });
  const mount = mkdtempSync(join(app.getPath('temp'), 'game-night-dmg-'));
  await run('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, dmg]);
  try {
    const found = readdirSync(mount).find(f => f.endsWith('.app'));
    if (!found) throw new Error(`${basename(dmg)} has no app in it.`);
    await run('ditto', [join(mount, found), staged]);
  } finally {
    await run('hdiutil', ['detach', mount, '-force']).catch(e => logUpdate('warn', e.message));
    rmSync(mount, { recursive: true, force: true });
  }
  const plist = join(staged, 'Contents', 'Info.plist');
  const got = (await run('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleShortVersionString', plist])).trim();
  if (got !== version) { rmSync(staged, { recursive: true, force: true }); throw new Error(`The disk image holds Game Night ${got}, not ${version}.`); }
  logUpdate('info', `Staged ${version} at ${staged}`);
}

/**
 * The newest release with this copy's update file (newestBuild), or null when there is none newer
 * than `current`; then Check for Updates… says why: up to date, or newer but not yet for this platform.
 * Also returns the newer release that has no build for this platform yet, to name in the dialog.
 */
async function newerBuild(file, current, byHand) {
  const { build, newest } = await newestBuild(fetch, file);
  const platform = platformName(process.platform);
  const notYet = newest && build?.version !== newest.version && isNewer(newest.version, current) ? { version: newest.version, platform } : null;
  if (build && isNewer(build.version, current)) return { build, notYet };
  if (byHand) await ask(notYet ? dialogs.notBuilt(notYet.version, current, platform) : dialogs.upToDate(current));
  return null;
}

/** The Mac's check: latest-mac-<arch>.yml, then the .dmg, then the app staged beside this one. */
async function checkMac(byHand, current) {
  const file = macUpdateFile(process.arch);
  let infoUrl = macSource && new URL(file, macSource).href, notYet = null;
  if (!macSource) {
    const found = await newerBuild(file, current, byHand);
    if (!found) return;
    infoUrl = releaseDownloads(found.build.tag) + file;
    notYet = found.notYet;
  }
  const info = parseMacUpdateInfo(await (await fetchOk(infoUrl)).text());
  if (!isNewer(info.version, current)) { if (byHand) await ask(dialogs.upToDate(current)); return; }
  if (!shouldAsk({ latest: info.version, dismissed: dismissedVersion(), byHand })) return;
  if (await ask(dialogs.available(info.version, current, notYet)) !== 0) { dismiss(info.version); return; }
  const dmg = await downloadDmg(info);
  const bundle = appBundle(process.execPath);
  const why = cantInstallWhy(bundle, dir => { try { accessSync(dir, constants.W_OK); return true; } catch { return false; } });
  if (why) {
    logUpdate('info', `Can't install in place: ${why}`);
    if (await ask(dialogs.cantInstall(info.version, why)) === 0) shell.openPath(dmg);
    return;
  }
  await stageMacApp(dmg, bundle, info.version);
  rmSync(dmg, { force: true });
  updateReady = { version: info.version, mac: true };
  await offerRestart();
}

/**
 * Looks for a new version. `byHand` is Check for Updates…: it also says when there is none, or why
 * the check failed, and asks about a version the player turned down before. The check a few seconds
 * after start only speaks up about a version it hasn't asked about.
 */
export async function checkForUpdates(byHand) {
  if (updates === 'off') { if (byHand) await ask(dialogs.off()); return; }
  if (updateBusy) return;
  const current = app.getVersion();
  if (updateReady) {
    if (byHand) await offerRestart();
    return;
  }
  updateBusy = true;
  try {
    if (updates === 'mac') { await checkMac(byHand, current); return; }
    if (updates === 'notify') {
      const latest = await latestRelease(fetch);
      if (!isNewer(latest.version, current)) { if (byHand) await ask(dialogs.upToDate(current)); return; }
      if (!shouldAsk({ latest: latest.version, dismissed: dismissedVersion(), byHand })) return;
      if (await ask(dialogs.notify(latest.version, current)) === 0) shell.openExternal(latest.url);
      else dismiss(latest.version);
      return;
    }
    // A release can be out before its build for this platform: update to the newest release that
    // has it, through electron-updater's generic feed on that release's downloads.
    const found = await newerBuild(updateFile({ platform: process.platform, arch: process.arch }), current, byHand);
    if (!found) return;
    const u = await loadUpdater();
    u.setFeedURL({ provider: 'generic', url: releaseDownloads(found.build.tag) });
    const result = await u.checkForUpdates();
    const latest = result?.updateInfo?.version;
    if (!result?.isUpdateAvailable || !latest) { if (byHand) await ask(dialogs.upToDate(current)); return; }
    if (!shouldAsk({ latest, dismissed: dismissedVersion(), byHand })) return;
    if (await ask(dialogs.available(latest, current, found.notYet)) !== 0) { dismiss(latest); return; }
    await u.downloadUpdate();
    updateReady = { version: latest, mac: false };
    await offerRestart();
  } catch (e) {
    logUpdate('error', e.stack || e.message);
    if (byHand) await ask(dialogs.failed(e.message));
  } finally {
    updateBusy = false;
  }
}

/** On the Mac, once the app has quit: the staged app replaces this one (macUpdate.mjs SWAP_SCRIPT). */
export function swapOnQuit() {
  if (!updateReady?.mac) return;
  const [cmd, args] = swapCommand({ pid: process.pid, bundle: appBundle(process.execPath), reopen: reopenAfterUpdate });
  logUpdate('info', `Installing ${updateReady.version} after quitting${reopenAfterUpdate ? ', then opening it' : ''}`);
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
  updateReady = null;
}
