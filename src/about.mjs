// The About panel (Game Night > About on the Mac, Help > About Game Night elsewhere).
// The app and Socket Forge are GPL-3.0-or-later; Forge is GPL-3.0.

export const FORGE_CREDIT = 'Free software, GPL-3.0-or-later: github.com/drowsyprof/socket-forge.game-night.desktop. '
  + 'Rules engine: Forge (github.com/Card-Forge/forge), GPL-3.0. '
  + 'Socket Forge, which includes Forge, is GPL-3.0-or-later; its source comes with the app and is at github.com/drowsyprof/socket-forge.';

/** Options for app.setAboutPanelOptions. Linux shows no credits, so they go under the copyright there. */
export function aboutOptions({ name, version, platform, iconPath }) {
  const credits = FORGE_CREDIT;
  return platform === 'linux'
    ? { applicationName: name, applicationVersion: version, copyright: credits, iconPath }
    : { applicationName: name, applicationVersion: version, credits, ...(platform === 'win32' ? { iconPath } : {}) };
}
