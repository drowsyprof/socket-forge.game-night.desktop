// npm start: runs the app from the repository with Electron.
//
// On the Mac the Dock, the menu bar and the About panel take the app's name and icon from the
// bundle, which from the repository is Electron's own (Electron.app); app.setName doesn't change
// them. So this runs a copy, build/dev-app/Game Night.app, with our name and icon in its
// Info.plist. The copy is an APFS clone (cp -c), so it takes almost no space, and is remade when
// Electron or the icon changes. Its bundle id ends in .dev, so macOS keeps it apart from the
// installed app. Elsewhere it runs Electron as it is.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(desktopDir, 'package.json'), 'utf8'));
const electron = createRequire(import.meta.url)('electron'); // the path of Electron's executable

const executable = process.platform === 'darwin' ? devBundle() : electron;
const child = spawn(executable, [desktopDir, ...process.argv.slice(2)], { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 0));

/** Makes build/dev-app/<productName>.app if it is missing or stale; returns its executable. */
function devBundle() {
  const source = join(dirname(electron), '..', '..'); // .../Electron.app
  const icon = join(desktopDir, 'build-resources', 'icon.png');
  const dir = join(desktopDir, 'build', 'dev-app');
  const bundle = join(dir, `${pkg.productName}.app`);
  const executable = join(bundle, 'Contents', 'MacOS', 'Electron');
  const stampFile = join(dir, 'stamp');
  const stamp = createHash('sha256').update(pkg.devDependencies.electron).update(pkg.productName).update(readFileSync(icon)).digest('hex');
  if (existsSync(executable) && existsSync(stampFile) && readFileSync(stampFile, 'utf8') === stamp) return executable;

  console.log(`== Making ${bundle} (Electron with our name and icon)`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execFileSync('cp', ['-Rc', source, bundle]); // a clone on APFS; a plain copy elsewhere
  const plist = join(bundle, 'Contents', 'Info.plist');
  for (const [key, value] of [['CFBundleName', pkg.productName], ['CFBundleDisplayName', pkg.productName], ['CFBundleIdentifier', 'io.github.drowsyprof.socket-forge.game-night.dev']]) {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${value}`, plist]);
  }
  writeFileSync(join(bundle, 'Contents', 'Resources', 'electron.icns'), icns(icon, dir));
  // Editing the bundle breaks Electron's signature, and Apple silicon won't run it unsigned.
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'ignore' });
  writeFileSync(stampFile, stamp);
  return executable;
}

/** The Mac icon file for a 1024-pixel PNG, made with sips and iconutil. */
function icns(png, dir) {
  const set = join(dir, 'icon.iconset');
  mkdirSync(set, { recursive: true });
  for (const size of [16, 32, 128, 256, 512]) {
    execFileSync('sips', ['-z', String(size), String(size), png, '--out', join(set, `icon_${size}x${size}.png`)], { stdio: 'ignore' });
    execFileSync('sips', ['-z', String(size * 2), String(size * 2), png, '--out', join(set, `icon_${size}x${size}@2x.png`)], { stdio: 'ignore' });
  }
  const out = join(dir, 'icon.icns');
  execFileSync('iconutil', ['-c', 'icns', set, '-o', out]);
  rmSync(set, { recursive: true, force: true });
  return readFileSync(out);
}
