// What the app offers its pages, as window.gameNight. The UI's app/desktop.js lists each part and what
// it is for; ipc.mjs answers them.
const { contextBridge, ipcRenderer } = require('electron');

/** A function that asks the app's main process. A refusal comes back as { refused }, so its text arrives as it was written. */
const ask = name => async (...args) => {
  const answer = await ipcRenderer.invoke(name, ...args);
  if (answer?.refused) throw new Error(answer.refused);
  return answer?.value;
};

contextBridge.exposeInMainWorld('gameNight', {
  checkForUpdates: ask('checkForUpdates'),
  setInGame: ask('setInGame'),
  llm: {
    found: ask('llm.found'),
    join: ask('llm.join'),
    advise: ask('llm.advise'),
    stopAdvising: ask('llm.stopAdvising'),
  },
  forks: {
    list: ask('forks.list'),
    build: ask('forks.build'),
    cancel: ask('forks.cancel'),
    remove: ask('forks.remove'),
    use: ask('forks.use'),
    onChange: handler => { ipcRenderer.on('forks.changed', (_event, list) => handler(list)); },
  },
});
