// Tries the Windows installer's removal of the old app, Forge Game Night (build-resources/installer.nsh),
// with small stand-ins that have app IDs and folders of their own: `node test/oldApp.mjs` on Windows. It
// isn't part of `npm test`: it installs and uninstalls them, for this user only. An old app installed for
// all users needs Windows' permission, so try that by hand.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'electron-builder';

const OLD = '5d0a4f1e-7c1b-4f63-9a55-0d6c3b1f7a01', NEW = '5d0a4f1e-7c1b-4f63-9a55-0d6c3b1f7a02';
const work = mkdtempSync(join(tmpdir(), 'game-night-old-app-'));
const include = join(work, 'include.nsh');
const script = fileURLToPath(new URL('../build-resources/installer.nsh', import.meta.url));
writeFileSync(include, `!define OLD_APP "${OLD}"\n!define OLD_APP_UPDATES "game-night-stand-in-updater"\n!include "${script}"\n`);

/** Builds an installer around a folder with one small program and a marker; returns its path. */
async function installer(name, guid, extra = {}) {
  const app = join(work, name, 'app'), project = join(work, name, 'project');
  mkdirSync(join(app, 'resources'), { recursive: true });
  mkdirSync(project, { recursive: true });
  copyFileSync(join(process.env.SystemRoot, 'System32', 'whoami.exe'), join(app, `${name}.exe`));
  writeFileSync(join(app, `${name}.txt`), name);
  writeFileSync(join(project, 'package.json'), JSON.stringify({ name: guid, version: '1.0.0', description: name, author: 'test' }));
  const made = await build({
    projectDir: project, prepackaged: app, publish: 'never',
    config: { appId: guid, productName: name, electronVersion: '45.5.0', directories: { output: join(work, name, 'out') }, publish: null,
      win: { target: [{ target: 'nsis', arch: ['x64'] }] },
      nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, differentialPackage: false, guid, ...extra } },
  });
  return made.find(f => f.endsWith('.exe'));
}

const registered = guid => spawnSync('reg', ['query', `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${guid}`]).status === 0;
const install = (exe, dir) => execFileSync(exe, ['/S', '/currentuser', `/D=${dir}`]);
const updates = join(process.env.LOCALAPPDATA, 'game-night-stand-in-updater');
/** Uninstalls what a case left, by its own uninstaller. */
function clear(dir, name) {
  const exe = join(dir, `Uninstall ${name}.exe`);
  if (existsSync(exe)) execFileSync(exe, ['/S', '/currentuser', `_?=${dir}`]);
}

const oldName = 'StandInOld', newName = 'StandInNew';
try {
  const oldExe = await installer(oldName, OLD), newExe = await installer(newName, NEW, { include });
  for (const [title, oldDir, newDir] of [
    ['in a folder of its own', join(work, 'A'), join(work, 'B')],
    ['in the folder the new app uses', join(work, 'C'), join(work, 'C')],
  ]) {
    install(oldExe, oldDir);
    mkdirSync(updates, { recursive: true });
    writeFileSync(join(updates, 'installer.exe'), '');
    assert.ok(registered(OLD) && existsSync(join(oldDir, `${oldName}.txt`)), 'the old one is installed');
    install(newExe, newDir);
    assert.ok(!registered(OLD), 'Windows no longer lists the old one');
    assert.ok(!existsSync(join(oldDir, `${oldName}.txt`)), 'its files are gone');
    assert.ok(!existsSync(updates), "and its updater's installers");
    assert.ok(registered(NEW) && readFileSync(join(newDir, `${newName}.txt`), 'utf8') === newName, 'the new one is installed');
    console.log(`ok: an old app ${title}`);

    // Someone who kept both: a silent update of the new app leaves the old one.
    if (oldDir !== newDir) {
      install(oldExe, oldDir);
      install(newExe, newDir);
      assert.ok(registered(OLD) && existsSync(join(oldDir, `${oldName}.txt`)), 'an update leaves it');
      console.log('ok: an update of the new app leaves an old one that was kept');
      clear(oldDir, oldName);
    }
    clear(newDir, newName);
    assert.ok(!registered(OLD) && !registered(NEW));
  }
} finally {
  for (const [dir, name] of [['A', oldName], ['B', newName], ['C', newName], ['C', oldName]]) clear(join(work, dir), name);
  rmSync(updates, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
