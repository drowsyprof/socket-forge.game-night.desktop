// What a public release of Game Night holds, and what one is missing: the logic of release.mjs,
// apart from git, gh and the build, so it can be tested (test/release.test.mjs).

/** This repository, which holds the releases too. */
export const REPO = 'drowsyprof/socket-forge.game-night.desktop';

/**
 * The installers a release has, one per platform and processor, by the key each build machine has
 * (process.platform-process.arch). `installer` is the file electron-builder makes (platform.mjs artifactNames);
 * `update` is the update file that goes with it: electron-updater's, or on a Mac our own
 * (macUpdate.mjs), one per processor so the two Macs' builds don't overwrite each other's.
 */
export const PLATFORMS = [
  { key: 'win32-x64', name: 'Windows', installer: v => `Game-Night-Setup-${v}.exe`, update: 'latest.yml' },
  { key: 'darwin-arm64', name: 'macOS (Apple silicon)', installer: v => `Game-Night-${v}-arm64.dmg`, update: 'latest-mac-arm64.yml' },
  { key: 'darwin-x64', name: 'macOS (Intel)', installer: v => `Game-Night-${v}-x64.dmg`, update: 'latest-mac-x64.yml' },
  { key: 'linux-x64', name: 'Linux (x64)', installer: v => `Game-Night-${v}-x64.AppImage`, update: 'latest-linux.yml' },
  { key: 'linux-arm64', name: 'Linux (ARM)', installer: v => `Game-Night-${v}-arm64.AppImage`, update: 'latest-linux-arm64.yml' },
];

/** The platform with this key, or null. */
export const platformByKey = key => PLATFORMS.find(p => p.key === key) ?? null;

/** The tag of a version: v0.1.1. */
export const tagOf = version => `v${version}`;

/** Socket Forge's source in a release: GitHub's own source archives leave submodules out. */
export const sourceName = version => `socket-forge-${version}-source.tar.gz`;

/**
 * Each platform's state in a release, from the release's asset names: { key, name, installer,
 * present }, and whether Socket Forge's source is there.
 */
export function releaseStatus(version, assetNames) {
  const have = new Set(assetNames);
  return {
    source: have.has(sourceName(version)),
    platforms: PLATFORMS.map(p => ({ key: p.key, name: p.name, installer: p.installer(version), present: have.has(p.installer(version)) })),
  };
}

/** The keys of the platforms a release is missing. */
export const missingKeys = (version, assetNames) => releaseStatus(version, assetNames).platforms.filter(p => !p.present).map(p => p.key);

/**
 * The files of one platform's build to upload, from the build's output folder listing: its
 * installer, the installer's blockmap, and its update file. Null when the installer isn't there.
 */
export function uploadsFor(key, version, distNames) {
  const p = platformByKey(key);
  if (!p) return null;
  const installer = p.installer(version);
  if (!distNames.includes(installer)) return null;
  return [installer, `${installer}.blockmap`, p.update].filter(f => f && distNames.includes(f));
}

/** The version a command line names: 0.1.10 or v0.1.10 gives 0.1.10. Null when it isn't one. */
export function versionOfArg(arg) {
  const m = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(String(arg ?? '').trim());
  return m ? m[1] : null;
}

/** Compares two versions (major.minor.patch, numerically), for sorting newest first or last. */
export function compareVersions(a, b) {
  const parts = v => v.split('-')[0].split('.').map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The releases missing this platform's installer, newest first, from the public releases:
 * [{ version, draft, assets: [names] }]. Each comes back with the other platforms it is missing.
 */
export function releasesMissing(key, releases) {
  return releases
    .map(r => ({ ...r, missing: missingKeys(r.version, r.assets) }))
    .filter(r => r.missing.includes(key))
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** The release notes: how to install each platform's file, how updates arrive, and the source. */
export function releaseNotes(version, forge) {
  const f = key => `\`${platformByKey(key).installer(version)}\``;
  return `**Install:** Windows: ${f('win32-x64')}, then More info → Run anyway. Mac: ${f('darwin-arm64')} for Apple silicon, ${f('darwin-x64')} for Intel; open the app once, then Open Anyway in System Settings → Privacy & Security. Linux: ${f('linux-x64')}, or ${f('linux-arm64')} for ARM.

**The first start needs the internet.** The app downloads Forge (about 400 MB) and builds it on your computer, which takes a few minutes. It offers our fork, Forge ${forge.version} (commit ${forge.commit} of ${forge.repository.replace(/\.git$/, '')}), or main Forge. Options → Forge Engine changes it later, to any fork. \`${sourceName(version)}\` is Socket Forge's source. The app and Socket Forge are GPL-3.0-or-later.
`;
}

/** The kinds of version raise, smallest first (semver: major.minor.patch). */
export const BUMPS = ['patch', 'minor', 'major'];

/** The version after `version` raised by `kind`: 0.2.0 → patch 0.2.1, minor 0.3.0, major 1.0.0. */
export function nextVersion(version, kind) {
  const [major, minor, patch] = version.split('-')[0].split('.').map(Number);
  if (kind === 'major') return `${major + 1}.0.0`;
  if (kind === 'minor') return `${major}.${minor + 1}.0`;
  if (kind === 'patch') return `${major}.${minor}.${patch + 1}`;
  throw new Error(`Unknown kind of raise "${kind}": ${BUMPS.join(', ')}.`);
}

/**
 * The smallest raise a release may take (docs/releases.md, Versions). A raised protocol means that
 * players of the last release can't play with this one: that breaks, so it needs a major raise, or a
 * minor one while the version is 0.x.
 */
export function smallestBump(version, protocolRaised) {
  if (!protocolRaised) return 'patch';
  return Number(version.split('.')[0]) === 0 ? 'minor' : 'major';
}
