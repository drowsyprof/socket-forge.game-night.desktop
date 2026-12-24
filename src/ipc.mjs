// Answers what the pages ask of the app (preload.cjs). A refusal goes back as { refused }: Electron
// would put its own words around a thrown error's.
import { ipcMain } from 'electron';

/** `answers`: { [name]: function }, each given what the page sent. `allowed(url)` says whether a page may ask. */
export function answer(answers, allowed) {
  for (const [name, fn] of Object.entries(answers)) {
    ipcMain.handle(name, async (event, ...args) => {
      if (!allowed(event.senderFrame?.url ?? '')) return { refused: 'This page is not one of the app\'s.' };
      try { return { value: await fn(...args) }; } catch (e) { return { refused: e.message }; }
    });
  }
}
