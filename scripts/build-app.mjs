// Builds Game Night as an app that runs on a computer with nothing else installed. Forge isn't in it: the
// app downloads and builds that the first time it starts (src/forks.mjs).
//
//   npm run build            the app and its installers, in dist/
//   npm run build -- --dir   the app only, unpacked (quicker; for trying a build)
//
// On the Mac it then copies the app into /Applications, replacing the one there, unless that one is
// running or --no-install is given (skipInstall in platform.mjs).
//
// It builds for the computer it runs on: macOS (.dmg), Windows (an installer, .exe) or Linux
// (.AppImage and .tar.gz). The Java runtime can only be made on the platform it is for.
//
// Needs Node and git, and the game-night submodule with its own submodules. Environment:
//   GAMENIGHT_BUILD_CACHE   where the JDK and Maven are kept (default build/cache)
//   GAMENIGHT_JDK           a JDK's folder to use in place of the pinned one (jdk.json)
//   GAMENIGHT_VERSION       builds the app as another version, to try the updater
//
// The app's Resources folder (src/server.mjs starts Socket Forge from it):
//   runtime/        Java, made with jlink, with the compiler
//   ui/             the built UIs
//   extensions/     Game Night's extensions, bundled (bundle.mjs)
//   versions.json   the parts this app was built from (versions.mjs)
//   llm-player/     the LLM players, bundled
//   socket-forge/   Socket Forge's source, which downloads and builds Forges on the player's computer (src/forks.mjs)
//   maven/          Maven, for those builds
//   legal/          the licences, and where to get the source of this build and of Forge (GPL-3.0)
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from '../game-night/socket-forge/scripts/commands.mjs';
import { macUpdateFile, macUpdateInfo } from '../src/macUpdate.mjs';
import { isNewer, publishConfig } from '../src/updates.mjs';
import { bundleExtensions, bundleLlmPlayer } from './bundle.mjs';
import { unpacked } from './download.mjs';
import './open-files.mjs';
import { artifactNames, builderKey, isInstaller, isUpdateFile, jdkAsset, jdkHome, skipInstall, targets, tool } from './platform.mjs';
import { sourceOf } from './versions.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const gameNight = join(root, 'game-night');
const socketForge = join(gameNight, 'socket-forge');
const stage = join(root, 'build', 'resources');
const out = join(root, 'dist');
const cache = process.env.GAMENIGHT_BUILD_CACHE || join(root, 'build', 'cache');
const { platform, arch } = process;
const dirOnly = process.argv.includes('--dir');

const json = file => JSON.parse(readFileSync(file, 'utf8'));
const pin = json(join(socketForge, 'forge-version.json'));
const mavenPin = json(join(root, 'maven.json'));
const jdkPin = json(join(root, 'jdk.json'));
const desktopPackage = json(join(root, 'package.json'));
if (process.env.GAMENIGHT_VERSION) desktopPackage.version = process.env.GAMENIGHT_VERSION;
const { productName } = desktopPackage;

const fail = message => { console.error(`\n${message}\n`); process.exit(1); };
const step = message => console.log(`\n== ${message}`);
const run = (cmd, args, opts = {}) => execSync(cmd, args, { stdio: 'inherit', cwd: root, ...opts });
const output = (cmd, args, opts = {}) => execSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
const commitOf = cwd => output('git', ['rev-parse', 'HEAD'], { cwd });

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

// ---------- Java and Maven ----------

const jdkFile = jdkAsset(jdkPin, platform, arch);
if (!jdkFile && !process.env.GAMENIGHT_JDK) fail(`jdk.json has no JDK for ${platform}-${arch}.`);
const jdk = process.env.GAMENIGHT_JDK || jdkHome(await unpacked({
  cache, name: `${jdkPin.release}-${platform}-${arch}`, url: jdkFile.url, algorithm: 'sha256', sum: jdkFile.sha256,
  ready: folder => existsSync(join(jdkHome(folder, jdkPin.release, platform), 'bin', tool('jlink', platform))),
}), jdkPin.release, platform);
const mavenHome = join(await unpacked({
  cache, name: `maven-${mavenPin.version}`, url: mavenPin.url, algorithm: 'sha512', sum: mavenPin.sha512,
  ready: folder => existsSync(join(folder, `apache-maven-${mavenPin.version}`, 'bin', 'mvn')),
}), `apache-maven-${mavenPin.version}`);

step('Making the Java runtime');
// The Java SE modules, plus what Forge, Netty and libGDX use outside them; those this JDK has.
// jdk.compiler and jdk.jartool: a Forge is compiled, and its cards packed, on the player's computer.
const WANTED = ['java.se', 'jdk.compiler', 'jdk.jartool', 'jdk.unsupported', 'jdk.zipfs', 'jdk.charsets', 'jdk.localedata', 'jdk.crypto.ec',
  'jdk.crypto.cryptoki', 'jdk.crypto.mscapi', 'jdk.net', 'jdk.management', 'jdk.naming.dns', 'jdk.httpserver'];
const available = new Set(output(join(jdk, 'bin', tool('java', platform)), ['--list-modules']).split(/\r?\n/).map(l => l.split('@')[0].trim()));
run(join(jdk, 'bin', tool('jlink', platform)), ['--add-modules', WANTED.filter(m => available.has(m)).join(','), '--strip-debug', '--no-man-pages', '--no-header-files',
  '--output', join(stage, 'runtime')]);

// ---------- Socket Forge ----------

step("Copying Socket Forge's source, which builds Forges");
// The files git knows, and new ones not committed yet; none that it ignores.
for (const f of output('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: socketForge }).split('\n').filter(Boolean)) {
  if (/^(docs|\.github)\//.test(f) || !existsSync(join(socketForge, f))) continue;
  const copy = join(stage, 'socket-forge', f);
  mkdirSync(dirname(copy), { recursive: true });
  copyFileSync(join(socketForge, f), copy);
}

// ---------- Game Night ----------

step('Building the UIs');
if (!existsSync(join(gameNight, 'node_modules'))) run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: gameNight });
run('npm', ['run', 'build'], { cwd: gameNight });
cpSync(join(gameNight, 'dist'), join(stage, 'ui'), { recursive: true });

step('Bundling the extensions and the LLM players');
await bundleExtensions(join(gameNight, 'extensions'), join(stage, 'extensions'));
await bundleLlmPlayer(join(gameNight, 'llm-player'), join(stage, 'llm-player'));

writeFileSync(join(stage, 'versions.json'), `${JSON.stringify({
  app: desktopPackage.version,
  socketForge: { commit: commitOf(socketForge), source: sourceOf(join(stage, 'socket-forge')) },
  gameNight: { commit: commitOf(gameNight) },
}, null, 2)}\n`);

// ---------- Licences and source ----------

const legal = join(stage, 'legal');
mkdirSync(legal, { recursive: true });
copyFileSync(join(root, 'LICENSE'), join(legal, 'LICENSE'));
copyFileSync(join(gameNight, 'NOTICE.md'), join(legal, 'NOTICE.md'));
writeFileSync(join(legal, 'SOURCE.md'), `# Source code

${productName} ${desktopPackage.version} is free software under the GNU General Public License, version 3 or
later (LICENSE). NOTICE.md lists what isn't under that licence. This build was made from:

- The desktop app: https://github.com/drowsyprof/socket-forge.game-night.desktop, commit ${commitOf(root)}.
- The UIs, extensions and LLM players: https://github.com/drowsyprof/socket-forge.game-night, commit ${commitOf(gameNight)}.
- Socket Forge: https://github.com/drowsyprof/socket-forge, commit ${commitOf(socketForge)}. Its source is
  also in this app, in Resources/socket-forge.

Forge (GPL-3.0) isn't in this app. The one you choose is downloaded from its own repository and built on
your computer, the default one from ${pin.repository}, commit
${pin.commit}. Two of its files are patched as it is built; scripts/adventure.mjs in Socket Forge
lists the changes. The app carries Maven for this,
${mavenPin.version} (Apache License 2.0). The Java runtime is ${jdkName()}, made with
jlink (GPL-2.0 with the Classpath Exception).
`);

/** "Eclipse Adoptium 25.0.5.1+2-LTS", from the JDK's release file. */
function jdkName() {
  const release = readFileSync(join(jdk, 'release'), 'utf8');
  const field = k => new RegExp(`^${k}="([^"]*)"`, 'm').exec(release)?.[1];
  return [field('IMPLEMENTOR'), field('JAVA_RUNTIME_VERSION') || field('JAVA_VERSION')].filter(Boolean).join(' ');
}

// ---------- The app ----------

step(dirOnly ? 'Packaging the app' : 'Packaging the app and its installers');
const { build: electronBuild } = await import('electron-builder');
/** Where electron-builder put the unpacked app. */
let appOutDir = null;
const config = {
  appId: 'io.github.drowsyprof.socket-forge.game-night',
  productName,
  electronVersion: desktopPackage.devDependencies.electron,
  extraMetadata: { version: desktopPackage.version },
  directories: { output: out, buildResources: join(root, 'build-resources') },
  files: ['src/**', 'build-resources/icon.png', 'package.json'],
  // Where the app looks for updates (src/updates.mjs). With it, the build writes app-update.yml into the
  // app and, beside the Windows installer and the AppImages, latest.yml or latest-linux[-arm64].yml
  // and a .blockmap: the release must have them for electron-updater. Nothing is uploaded from here.
  publish: [publishConfig],
  npmRebuild: false,
  extraResources: [...readdirSync(stage).map(name => ({ from: join(stage, name), to: name })), { from: mavenHome, to: 'maven' }],
  afterPack: async context => { appOutDir = context.appOutDir; },
  // Not signed with a paid certificate: macOS asks for "Open Anyway" in System Settings >
  // Privacy & Security the first time, and Windows SmartScreen for "More info > Run anyway",
  // as with Forge's own releases.
  // The Mac app updates itself (src/macUpdate.mjs) from latest-mac-<arch>.yml, which the build writes
  // below; electron-builder's latest-mac.yml would be one file for both Macs, and is for Squirrel.Mac.
  mac: { category: 'public.app-category.games', identity: '-', hardenedRuntime: false, gatekeeperAssess: false, artifactName: artifactNames.mac },
  dmg: { writeUpdateInfo: false },
  win: { signAndEditExecutable: true },
  // Unsigned, the installer's app-update.yml has no publisherName, so electron-updater doesn't check
  // the update's signature. The blockmap lets an update download only what changed.
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, differentialPackage: true, include: join(root, 'build-resources', 'installer.nsh'), artifactName: artifactNames.nsis },
  linux: { category: 'Game', executableName: 'socket-forge-game-night', synopsis: desktopPackage.description, artifactName: artifactNames.linux },
};
config[builderKey(platform)].target = targets(platform, arch, dirOnly);
const made = await electronBuild({ projectDir: root, publish: 'never', config });

// The Mac app's update file (macUpdate.mjs), beside the .dmg: one per processor.
if (platform === 'darwin' && !dirOnly) {
  const dmg = made.find(f => f.endsWith('.dmg'));
  if (!dmg) fail('electron-builder made no .dmg.');
  const sha512 = createHash('sha512');
  for await (const chunk of createReadStream(dmg)) sha512.update(chunk);
  const info = join(out, macUpdateFile(arch));
  writeFileSync(info, macUpdateInfo({ version: desktopPackage.version, file: basename(dmg), sha512: sha512.digest('base64'), size: statSync(dmg).size }));
  made.push(info);
}

console.log('\nBuilt:');
for (const f of made.filter(f => isInstaller(f) || isUpdateFile(basename(f)) || dirOnly)) console.log(`  ${f}`);
if (dirOnly) for (const f of readdirSync(out)) console.log(`  ${join(out, f)}`);

// ---------- Installing it (the Mac) ----------

const installedApp = join('/Applications', `${productName}.app`);
const running = () => { try { return output('pgrep', ['-f', `${installedApp}/Contents/MacOS/`]) !== ''; } catch { return false; } };
/** The installedApp app's version, if it is newer than this build. */
const newerInstalled = () => {
  try {
    const v = output('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', join(installedApp, 'Contents', 'Info.plist')]);
    return isNewer(v, desktopPackage.version) ? v : null;
  } catch { return null; }
};
const mac = platform === 'darwin';
const skip = skipInstall({ platform, argv: process.argv, env: process.env, running: mac && running(), newerInstalled: mac && newerInstalled() });
if (skip) {
  if (mac) console.log(`\nNot copied into /Applications: ${skip}.`);
} else {
  step(`Copying the app into ${installedApp}`);
  rmSync(installedApp, { recursive: true, force: true });
  // ditto keeps the bundle's signature, links and extended attributes as they are.
  run('ditto', [join(appOutDir, `${productName}.app`), installedApp]);
  console.log(`  ${installedApp}`);
}
