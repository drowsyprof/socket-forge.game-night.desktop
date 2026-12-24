// How the built app updates itself, apart from Electron so it can be tested (test/updates.test.mjs).
//
// Updates come from this repository's releases. The app asks
// before downloading and again before installing, asks only once about each version unless the
// player checks by hand, and never restarts during a game.
// - Windows (the NSIS install) and an AppImage: electron-updater downloads and installs.
// - macOS: the app downloads the .dmg and replaces itself (macUpdate.mjs), since electron-updater's
//   Mac updater needs a paid signature.
// - The Linux .tar.gz: the app says a new version is out, and opens its page if asked to.

/** The repository whose releases the app updates from. */
export const RELEASES = { owner: 'drowsyprof', repo: 'socket-forge.game-night.desktop' };

/** electron-builder's publish setting: where it says, in the app and in latest*.yml, updates are. */
export const publishConfig = { provider: 'github', owner: RELEASES.owner, repo: RELEASES.repo, releaseType: 'release' };

/**
 * How this copy of the app updates:
 * - 'install': electron-updater downloads the new version and installs it (Windows, an AppImage).
 * - 'mac': the app downloads the .dmg and replaces itself (macUpdate.mjs).
 * - 'notify': the app says a new version is out (the Linux .tar.gz, which nothing can update).
 * - 'off': run from the repository, where git updates it.
 */
export function updateMode({ packaged, platform, env = {} }) {
  if (!packaged) return 'off';
  if (platform === 'win32') return 'install';
  if (platform === 'darwin') return 'mac';
  return env.APPIMAGE ? 'install' : 'notify';
}

/**
 * Whether to tell the player about a new version: always on Check for Updates…, otherwise only if
 * they haven't turned this version down already (`dismissed`, kept in the app's settings).
 */
export const shouldAsk = ({ latest, dismissed, byHand }) => byHand || latest !== dismissed;

/** A version's numbers and pre-release part: "v0.2.0-beta.1" → { nums: [0, 2, 0], pre: 'beta.1' }. */
function parse(version) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(version).trim());
  return m ? { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? '' } : null;
}

/** True if `latest` is a later version than `current`. A pre-release comes before its release. */
export function isNewer(latest, current) {
  const a = parse(latest), b = parse(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a.nums[i] !== b.nums[i]) return a.nums[i] > b.nums[i];
  if (a.pre === b.pre) return false;
  if (!a.pre) return true;
  if (!b.pre) return false;
  return a.pre.localeCompare(b.pre, 'en', { numeric: true }) > 0;
}

export const releasesPage = `https://github.com/${RELEASES.owner}/${RELEASES.repo}/releases`;
const latestApi = `https://api.github.com/repos/${RELEASES.owner}/${RELEASES.repo}/releases/latest`;

/**
 * The latest public release, from GitHub's API: { version, url }. GitHub's "latest" leaves out
 * drafts and pre-releases. `fetchFn` is fetch in the app.
 */
export async function latestRelease(fetchFn) {
  const response = await fetchFn(latestApi, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Game-Night-updater' } });
  if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status}.`);
  const release = await response.json();
  const version = String(release.tag_name ?? '').replace(/^v/, '');
  if (!parse(version)) throw new Error(`The latest release's tag, "${release.tag_name}", isn't a version.`);
  return { version, url: release.html_url || `${releasesPage}/tag/${release.tag_name}`, files: (release.assets ?? []).map(a => a.name) };
}

/**
 * The file electron-updater reads from a release to update this copy ('install' mode): latest.yml on
 * Windows, latest-linux.yml or latest-linux-arm64.yml for an AppImage. A release is made by hand, one
 * platform at a time, so it can be out before its build for this platform is.
 */
export function updateFile({ platform, arch }) {
  if (platform === 'win32') return 'latest.yml';
  return arch === 'arm64' ? 'latest-linux-arm64.yml' : 'latest-linux.yml';
}

const releasesApi = `https://api.github.com/repos/${RELEASES.owner}/${RELEASES.repo}/releases?per_page=100`;

/** A release's download folder: electron-updater's generic feed and the Mac updater read its files there. */
export const releaseDownloads = tag => `https://github.com/${RELEASES.owner}/${RELEASES.repo}/releases/download/${tag}/`;

/**
 * The newest public release that has `file`, this copy's update file (updateFile, macUpdateFile), and
 * the newest public release of all: { build: { version, tag, url } | null, newest: { version, url } | null }.
 * A release can be published before its build for every platform is (`release publish --anyway`),
 * so a copy updates to the newest version built for it rather than failing on the latest release.
 * Drafts and pre-releases don't count, as in GitHub's "latest".
 */
export async function newestBuild(fetchFn, file) {
  const response = await fetchFn(releasesApi, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Game-Night-updater' } });
  if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status}.`);
  const releases = (await response.json())
    .filter(r => !r.draft && !r.prerelease && parse(String(r.tag_name ?? '').replace(/^v/, '')))
    .map(r => ({
      version: String(r.tag_name).replace(/^v/, ''),
      tag: r.tag_name,
      url: r.html_url || `${releasesPage}/tag/${r.tag_name}`,
      files: (r.assets ?? []).map(a => a.name),
    }))
    .sort((a, b) => (isNewer(a.version, b.version) ? -1 : isNewer(b.version, a.version) ? 1 : 0));
  const pick = r => r && { version: r.version, tag: r.tag, url: r.url };
  const newest = releases[0];
  return { build: pick(releases.find(r => r.files.includes(file))) ?? null, newest: newest ? { version: newest.version, url: newest.url } : null };
}

/** The platform's name, for the player. */
export const platformName = platform => ({ win32: 'Windows', darwin: 'macOS', linux: 'Linux' })[platform] ?? platform;


/** The dialogs the app shows, as Electron's showMessageBox options. The first button is the default. */
export const dialogs = {
  /** A new version is out, and this copy can download and install it. */
  available: (latest, current, notYet) => ({
    type: 'info',
    message: `Game Night ${latest} is out.`,
    detail: `You have ${current}.${notYet ? ` ${notYet.version} is out too, but not yet for ${notYet.platform}.` : ''} Download ${latest} now? Game Night asks again before installing it.`,
    buttons: ['Download', 'Not now'],
  }),
  /**
   * The new version is downloaded. Restarting stops the server, so it is offered only when no game is
   * going on, and waiting is the default.
   */
  downloaded: (latest, inGame) => (inGame
    ? {
      type: 'info',
      message: `Game Night ${latest} is ready to install.`,
      detail: 'A game is in progress, so it installs when you quit Game Night.',
      buttons: ['OK'],
    }
    : {
      type: 'info',
      message: `Game Night ${latest} is ready to install.`,
      detail: 'Restart now to install it, or it installs when you quit Game Night. Adventure keeps what it last saved.',
      buttons: ['Install when I quit', 'Restart now'],
    }),
  /** The Mac app downloaded the new version but can't replace itself where it is (macUpdate.mjs cantInstallWhy). */
  cantInstall: (latest, why) => ({
    type: 'warning',
    message: `Game Night ${latest} is downloaded, but it can't install itself here.`,
    detail: `${why} Or open the downloaded disk image and drag Game Night to Applications, replacing this one. Forge's data, settings and Adventure saves stay where they are.`,
    buttons: ['Open the disk image', 'Not now'],
  }),
  /** A new version is out, and this copy (the Linux .tar.gz) can't install it itself. */
  notify: (latest, current) => ({
    type: 'info',
    message: `Game Night ${latest} is out.`,
    detail: `You have ${current}. Download the .tar.gz for your machine and unpack it over this copy, or use the AppImage, which updates itself. Forge's data, settings and Adventure saves stay where they are.`,
    buttons: ['Open the download page', 'Not now'],
  }),
  /** A new version is out, but no newer version has a build for this platform yet (newestBuild). */
  notBuilt: (latest, current, platform) => ({
    type: 'info',
    message: `Game Night ${latest} is out, but not yet for ${platform}.`,
    detail: `You have ${current}, the newest version for ${platform}. This copy updates once the ${platform} build of ${latest} is published.`,
    buttons: ['OK'],
  }),
  /** A copy run from the repository, which doesn't update itself. */
  off: () => ({ type: 'info', message: 'This copy of Game Night does not update itself.', detail: 'It runs from the repository. Pull and rebuild it, or install a release.', buttons: ['OK'] }),
  upToDate: current => ({ type: 'info', message: `Game Night ${current} is the latest version.`, buttons: ['OK'] }),
  failed: why => ({ type: 'warning', message: "Game Night couldn't check for updates.", detail: String(why), buttons: ['OK'] }),
};
