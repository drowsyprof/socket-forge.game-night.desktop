# Contributing

This repository is the app around Game Night: its window, installers and updates, and setting up Forge. Screens, modes and formats are in [Game Night's repository](https://github.com/drowsyprof/socket-forge.game-night), whose [contributing guide](https://github.com/drowsyprof/socket-forge.game-night/blob/main/CONTRIBUTING.md#which-repository) says which repository a change belongs in.

[The project board](https://github.com/users/drowsyprof/projects/2) has the work planned in all of them. Take something from **Ready**: say so on its issue, and we'll assign it to you. For a large change that isn't there, open an issue first.

## Set up and test

Follow [Run it from source](README.md#run-it-from-source), then:

```bash
npm test                  # needs neither Java nor Forge
npm run build -- --dir    # the app unpacked, for trying what only a built app does
```

## Before you open a pull request

- Add a test that fails without your fix. Logic worth testing goes in a module that doesn't need Electron, as `src/updates.mjs` does.
- Say which systems you tried it on, and what you didn't test.
- If you change how the app updates or installs, read [docs/releases.md](docs/releases.md). A mistake there can leave people unable to update.
- Give a page as few abilities as it needs. [`src/ipc.mjs`](src/ipc.mjs) is all a page can ask of the app.

To change Game Night or Socket Forge, make the change in its repository first. Once it is merged, move the `game-night` submodule's commit here.

You may use LLMs. You are the author either way: understand the change and be ready to explain it.
