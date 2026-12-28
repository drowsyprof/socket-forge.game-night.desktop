# Releases

Releases are made by hand, from our own computers. Each computer builds its own platform's installer and uploads it. Windows and Apple silicon Macs can also be built on GitHub Actions, only when asked.

## Making one

You need git and the [GitHub CLI](https://cli.github.com), signed in to an account that can write to this repository.

1. Move `game-night` to the commit to release, commit that, and try the app.
2. `npm run release -- bump <patch|minor|major>` raises the version ([below](#versions)) and commits it. Push to main.
3. `npm run release -- start` tags the commit, pushes the tag and makes the release as a draft, with Socket Forge's source.
4. On a computer of each kind, `npm run release:build` builds the installer and uploads it with its update files.
5. `npm run release -- publish` makes it public. It refuses while a platform is missing, unless you add `--anyway`.

`npm run release` shows what a release has and what it is missing. The top of [scripts/release.mjs](../scripts/release.mjs) lists every option.

A build is made from the release's tag. When this checkout isn't at that tag, the build uses a temporary worktree, and leaves your work alone.

### On GitHub Actions

```bash
gh workflow run windows-release.yml -f version=<version> -f platform=<windows|mac>
gh run download <run id> -D installer
gh release upload v<version> installer/*/*
```

## Versions

Versions follow [Semantic Versioning](https://semver.org). Ask what the change does to people who have the last release:

| Raise | When |
| --- | --- |
| major | Something they have stops working: a player on the last version can't join one on this version, or settings, decks or saves no longer load |
| minor | Something is new or different, and nothing they have breaks |
| patch | Only fixes |

Before 1.0.0 it is one place lower: a break raises the minor version, and anything else the patch.

`bump` refuses a raise that is too small when Socket Forge's protocol version went up. The rest is your judgement.

## How the app updates

Ten seconds after it starts, the app looks for a newer release, and again on **Check for Updates…**. It asks before it downloads and before it installs, asks about each version once, and never restarts during a game. `updates.log` in the log folder says what it did.

| Platform | How | What the release needs |
| --- | --- | --- |
| Windows | `electron-updater` runs the new installer | `latest.yml`, the `.exe` and its `.blockmap` |
| Linux, AppImage | `electron-updater` replaces the file | `latest-linux.yml` or `latest-linux-arm64.yml`, the AppImage and its `.blockmap` |
| Linux, `.tar.gz` | It can't: it offers the release's page | Nothing more |
| macOS | The app replaces itself ([src/macUpdate.mjs](../src/macUpdate.mjs)) | `latest-mac-arm64.yml` or `latest-mac-x64.yml`, and the `.dmg` |

The build writes these files beside the installers.

macOS is different because its usual updater accepts only an app signed with a paid certificate. So the app downloads the disk image, checks its SHA-512, copies the new app beside the old one, and swaps them when it quits. When it can't (it runs from the disk image, or its folder can't be written to), it says why and opens the disk image instead.

To try the updater without a release, build two versions (`GAMENIGHT_VERSION=0.0.1 npm run build`), serve the newer one's files from a folder, and start the older app with `GAMENIGHT_UPDATE_URL` set to that folder's address.

### Coming from Forge Game Night

This app replaces Forge Game Night, which stopped at 0.10.x, so its versions start at 0.11.0. Windows sees the two as different apps, so the installer offers to remove the old one, and a silent install, as an update is, removes it without asking ([installer.nsh](../build-resources/installer.nsh)). `node test/oldApp.mjs` tries that with stand-ins, on Windows. Run it after changing the script or electron-builder.

## Forge's engines

An engine is Socket Forge compiled against one Forge. The app comes with none. It builds the one the player chooses, from Forge's source on GitHub, with the Java, Maven and Socket Forge's source that it carries. Every Forge is built the same way ([src/forks.mjs](../src/forks.mjs)):

| Forge | Which commit |
| --- | --- |
| drowsyprof's, the default | The one Socket Forge pins (`forge-version.json` there) |
| Main Forge | `MAIN_COMMIT` in `src/forks.mjs`, because Socket Forge often doesn't compile against Forge's newest |
| Any other fork | What the player types in Options → Forge Engine. `Card-Forge/forge` and `master` gives Forge's newest |

Before a release, try both standard ones: `node game-night/socket-forge/scripts/build-engine.mjs --repo <owner/name> --ref <commit>` must succeed. Nobody can start the app on one that doesn't build. Move `MAIN_COMMIT` then too.

**Which releases make players build again.** An engine holds the Socket Forge it was built with. The app keeps its engines as long as Socket Forge's code is the same (`versions.json`, made by [scripts/versions.mjs](../scripts/versions.mjs)). A release that changes only the app or Game Night costs players just its own download. One that changes Socket Forge, or moves a standard Forge's commit, has the app download and build Forge again at its next start. So group changes to Socket Forge into few releases.

The setup page's `about 400 MB` and `SPACE` in `src/forks.mjs` are measured by hand. Check them when Forge has grown.
