# Game Night, the desktop app

[Game Night](https://github.com/drowsyprof/socket-forge.game-night) as an app for Windows, macOS and Linux. It is an Electron window around Game Night's own web pages, with everything needed to run them: [Socket Forge](https://github.com/drowsyprof/socket-forge) and Java. There is nothing else to install.

Forge isn't in the download. The first time the app starts, it asks which Forge you want, downloads it (about 400 MB) and builds it on your computer, which takes a few minutes. After that it starts in seconds, and the internet is only for card pictures, updates and playing with people elsewhere.

Game Night plays Magic: The Gathering on [Forge](https://github.com/Card-Forge/forge)'s rules engine. This project isn't part of Forge, and isn't affiliated with Wizards of the Coast.

It replaces an earlier app, Forge Game Night. [That app's releases](https://github.com/drowsyprof/old.card-forge.game-night-releases/releases) are kept as a record of the work that led here.

## What the app adds

The pages are the ones a browser gets. In the app they can also:

- start Forge's Adventure and show it in the same window,
- change which Forge the app runs: the default, main Forge or any fork, each built on this computer,
- let an LLM join a lobby, or give advice on your decisions, when this computer has Claude Code, Codex or Ollama,
- look for a new version of the app.

The app starts a server of its own for you. Other people join it by an invite, as in a browser.

## Run it from source

You need [Node](https://nodejs.org) 22.12 or newer, git, a JDK (17 or newer) and [Maven](https://maven.apache.org).

```bash
git clone --recurse-submodules https://github.com/drowsyprof/socket-forge.game-night.desktop.git
cd socket-forge.game-night.desktop
npm install
npm --prefix game-night install
npm start
```

The first start builds Forge, which takes several minutes.

To work on the pages themselves, use Game Night's repository: it has live reload, and doesn't need this app.

## Build the app

```bash
npm run build             # the app and its installer, in dist/
npm run build -- --dir    # the app only, unpacked: quicker, for trying it
```

A build is for the computer it runs on. [scripts/build-app.mjs](scripts/build-app.mjs) says at its top what it needs and what goes into the app. The first one downloads a JDK and Maven.

| Platform | Installer | The first time you open it |
| --- | --- | --- |
| Windows (x64) | `Game-Night-Setup-<version>.exe` | SmartScreen: **More info**, then **Run anyway** |
| macOS (Apple silicon or Intel) | `Game-Night-<version>-arm64.dmg` or `-x64.dmg` | Open it once, then **Open Anyway** in System Settings → Privacy & Security |
| Linux (x64 or ARM) | `.AppImage` or `.tar.gz` | Make the AppImage executable |

The installers aren't signed with a paid certificate, so the system asks the first time.

## Find your way around

| Path | What it is |
| --- | --- |
| [`src/main.mjs`](src/main.mjs) | The window, the menu, and starting everything below |
| [`src/server.mjs`](src/server.mjs) | How the app runs Socket Forge: its command, settings, port and log |
| [`src/pages.mjs`](src/pages.mjs) | Which pages the window may show |
| [`src/preload.cjs`](src/preload.cjs), [`src/ipc.mjs`](src/ipc.mjs) | What a page can ask of the app (`window.gameNight`) |
| [`src/engines.mjs`](src/engines.mjs), [`src/forks.mjs`](src/forks.mjs) | The Forges to choose from, and building them |
| [`src/setup/`](src/setup) | The page that has the first one built |
| [`src/llm.mjs`](src/llm.mjs) | Starting Game Night's LLM players |
| [`src/updater.mjs`](src/updater.mjs), `updates.mjs`, `macUpdate.mjs` | New versions |
| [`game-night/`](https://github.com/drowsyprof/socket-forge.game-night) | Game Night, as a submodule: the pages, the extensions and the LLM players. Socket Forge is a submodule of it |
| [`scripts/`](scripts) | Building and releasing |

Screens, formats and rules don't belong here: they are Game Night's, or Socket Forge's.

`npm test` runs the tests. They need neither Java nor Forge.

## Where it keeps things

- **Its own settings and logs**: Help → Show Logs opens the folder. The server's own output is `server.log`.
- **The Forges it built**: `forge-builds`, beside the logs' folder: over half a gigabyte each. Uninstalling on Windows deletes them; elsewhere, delete the folder.
- **The server's settings**: `config.json` in Socket Forge's data folder, which is where a password for other players goes ([its settings](https://github.com/drowsyprof/socket-forge/blob/main/docs/settings.md)).
- **Decks, saves and pictures**: Forge's own folders, shared with any Forge on the computer.

[docs/releases.md](docs/releases.md) says how releases are made and how the app updates itself.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[GPL-3.0-or-later](LICENSE). The app carries Socket Forge's source, and names the commit of everything it was built from (`Resources/legal/SOURCE.md`). The icon isn't under the GPL: see Game Night's [NOTICE.md](https://github.com/drowsyprof/socket-forge.game-night/blob/main/NOTICE.md).
