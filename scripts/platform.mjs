// What the desktop build does differently on each platform, apart from the build so it can be
// tested (test/build.test.mjs).
import { join } from 'node:path';

/** jdk.json's entry for this platform and processor, or null. */
export const jdkAsset = (pin, platform, arch) => pin[`${platform}-${arch}`] ?? null;

/** Where the JDK's home is inside the folder its archive was unpacked into. */
export const jdkHome = (dir, release, platform) => (platform === 'darwin' ? join(dir, release, 'Contents', 'Home') : join(dir, release));

/** A JDK tool's file name: java, jlink. */
export const tool = (name, platform) => (platform === 'win32' ? `${name}.exe` : name);

/** electron-builder's config section for a platform. */
export const builderKey = platform => (platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : 'linux');

/** electron-builder's targets for this platform: what a player downloads, or with dirOnly the app unpacked. */
export function targets(platform, arch, dirOnly) {
  const names = dirOnly ? ['dir'] : platform === 'darwin' ? ['dmg'] : platform === 'win32' ? ['nsis'] : ['AppImage', 'tar.gz'];
  return names.map(target => ({ target, arch: [arch] }));
}

/**
 * Why a build won't be copied into /Applications, or null if it will. Only the Mac's build is;
 * --no-install skips it, a GAMENIGHT_VERSION build is an older version made to try the updater,
 * and an installed app that is running, or newer than this build, is left alone.
 */
export function skipInstall({ platform, argv, env, running, newerInstalled }) {
  if (platform !== 'darwin') return 'only the Mac build is installed';
  if (argv.includes('--no-install')) return '--no-install';
  if (env.GAMENIGHT_VERSION) return 'GAMENIGHT_VERSION builds are for trying the updater';
  if (running) return 'the installed app is running; quit it and copy the app yourself';
  if (newerInstalled) return `the installed app is newer (${newerInstalled})`;
  return null;
}

/** The installers electron-builder made, by file name. */
export const isInstaller = name => /\.(dmg|exe|AppImage|tar\.gz)$/.test(name);

/** What electron-updater reads beside the installers in a release: latest*.yml and the blockmaps. */
export const isUpdateFile = name => /^latest(-[a-z0-9]+)*\.yml$/.test(name) || /\.blockmap$/.test(name);

/**
 * The installers' file names, for electron-builder's artifactName. No spaces: GitHub turns a space
 * in an uploaded file's name into a dot, and latest*.yml must name the file as it is in the release.
 * The processor is always in the name, so the two Macs' and the two Linuxes' don't clash.
 */
export const artifactNames = {
  mac: 'Game-Night-${version}-${arch}.${ext}',
  nsis: 'Game-Night-Setup-${version}.${ext}',
  linux: 'Game-Night-${version}-${arch}.${ext}',
};
