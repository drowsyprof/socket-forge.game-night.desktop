// How the Mac app installs an update itself, apart from Electron so it can be tested
// (test/macUpdate.test.mjs).
//
// Squirrel.Mac (electron-updater's Mac updater) installs only an update whose code signature
// satisfies the running app's designated requirement. Our app is ad-hoc signed, so its requirement
// is its own build's hash and no other build passes. So the app does it itself:
//
// 1. Reads latest-mac-<arch>.yml from the latest public release (the build writes it beside the
//    .dmg: macUpdateInfo) and downloads that .dmg, checking its SHA-512.
// 2. Mounts the .dmg with hdiutil and copies Game Night.app with ditto to a hidden folder beside
//    the running app (stagedPaths), on the same disk so the swap is two renames.
// 3. When the app quits, a shell script waits for it to exit, moves the old app aside, moves the
//    new one into its place and deletes the old one (SWAP_SCRIPT). After "Restart now" it opens it.
//
// A file the app downloads itself gets no quarantine attribute (only browsers, Mail and the like
// set one), and neither does the copy from the mounted .dmg, so Gatekeeper doesn't stop the new
// app: like a copy built on this Mac, it opens without Open Anyway.
import { basename, dirname, join, resolve } from 'node:path';

/** The update file for a Mac build: one per processor, so the two Macs' builds don't clash. */
export const macUpdateFile = arch => `latest-mac-${arch}.yml`;

/** latest-mac-<arch>.yml for a .dmg, in electron-builder's latest*.yml layout. */
export function macUpdateInfo({ version, file, sha512, size, date = new Date() }) {
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${file}`,
    `    sha512: ${sha512}`,
    `    size: ${size}`,
    `path: ${file}`,
    `sha512: ${sha512}`,
    `releaseDate: '${date.toISOString()}'`,
    '',
  ].join('\n');
}

/** { version, file, sha512, size } from a latest-mac-<arch>.yml (only the layout above). */
export function parseMacUpdateInfo(text) {
  const top = {};
  let size = null;
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([A-Za-z0-9]+):\s*(.*)$/.exec(line);
    if (m) top[m[1]] = m[2].replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');
    const s = /^\s+size:\s*(\d+)\s*$/.exec(line);
    if (s && size == null) size = Number(s[1]);
  }
  if (!top.version || !top.path || !top.sha512) throw new Error("The release's Mac update file has no version, path or sha512.");
  if (top.path.includes('/') || top.path.includes('\\')) throw new Error(`The release's Mac update file names "${top.path}", not a file.`);
  return { version: top.version, file: top.path, sha512: top.sha512, size };
}

/** The .app bundle the app runs from, from its executable (process.execPath): …/Game Night.app (or Game Night.app, installed before the rename). */
export const appBundle = execPath => resolve(dirname(execPath), '..', '..');

/** Where the new app is copied to, and where the old one is moved aside: hidden, beside the app. */
export function stagedPaths(bundle) {
  const dir = dirname(bundle), name = basename(bundle, '.app');
  return { staged: join(dir, `.${name} update.app`), old: join(dir, `.${name} old.app`) };
}

/**
 * Why the app can't replace itself where it is, or null if it can. `writable(dir)` is true when the
 * folder can be written to (fs.accessSync with W_OK in the app).
 * - Run from the mounted .dmg: read-only.
 * - App Translocation: macOS runs a downloaded app that wasn't moved out of its folder from a
 *   read-only copy at a random path.
 * - A folder the user can't write to: /Applications for a user who isn't an administrator.
 */
export function cantInstallWhy(bundle, writable) {
  if (!bundle.endsWith('.app')) return "Game Night isn't running from an app bundle.";
  if (bundle.startsWith('/Volumes/')) return 'Game Night is running from its disk image. Drag it to Applications first; then it can update itself.';
  if (bundle.includes('/AppTranslocation/')) return 'macOS is running Game Night from a read-only copy, as it does for an app that was opened from the folder it was downloaded to. Move Game Night to Applications and open it from there; then it can update itself.';
  if (!writable(dirname(bundle))) return `Game Night can't write to ${dirname(bundle)}, where it is installed.`;
  return null;
}

/**
 * The swap, run by /bin/sh -c after the app quits: sh -c SWAP_SCRIPT sh <pid> <app> <staged> <old> <open>.
 * The paths are arguments, never part of the script. If the second rename fails it puts the old app
 * back. With <open> = 1 it opens the app afterwards, new or old.
 */
export const SWAP_SCRIPT = `pid="$1"; app="$2"; staged="$3"; old="$4"; reopen="$5"
while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done
rm -rf "$old"
if mv "$app" "$old"; then
  if mv "$staged" "$app"; then rm -rf "$old"; else mv "$old" "$app"; fi
fi
if [ "$reopen" = 1 ]; then open "$app"; fi
`;

/** The command that runs the swap: [command, args]. */
export const swapCommand = ({ pid, bundle, reopen }) => {
  const { staged, old } = stagedPaths(bundle);
  return ['/bin/sh', ['-c', SWAP_SCRIPT, 'sh', String(pid), bundle, staged, old, reopen ? '1' : '0']];
};

/** The release's download URL for a file of a version. */
export const releaseFileUrl = (releases, version, file) =>
  `https://github.com/${releases.owner}/${releases.repo}/releases/download/v${version}/${encodeURIComponent(file)}`;

/** The latest release's download URL for a file: GitHub redirects it to the latest non-draft release. */
export const latestFileUrl = (releases, file) =>
  `https://github.com/${releases.owner}/${releases.repo}/releases/latest/download/${encodeURIComponent(file)}`;
