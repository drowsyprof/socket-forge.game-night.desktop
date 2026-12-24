// LLM players and advice, for the pages (preload.cjs). The work is in Game Night's llm-player, which
// runs the `claude`, `codex` or `ollama` that this computer has.
import { pathToFileURL } from 'node:url';

/**
 * @param o.path llm-player's index.mjs
 * @param o.server () => what a player needs to reach the server: { url, password }
 * @param o.log a line of a player's output, for the log
 */
export function llmPlayers({ path, server, log }) {
  let loading = null;
  const load = () => (loading ??= import(pathToFileURL(path).href));
  const players = new Set();
  return {
    answers: {
      'llm.found': async () => (await load()).found(),
      'llm.advise': async question => (await load()).advise(question),
      'llm.stopAdvising': async () => (await load()).stopAdvising(),
      'llm.join': async ({ code, driver, model, effort, persona }) => {
        const { joinLobby } = await load();
        const player = joinLobby({
          ...server(), code, driver, model, effort, persona,
          log: line => log(`[${driver}] ${line}`),
          onEnd: ({ error }) => { players.delete(player); if (error) log(`[${driver}] ${error}`); },
        });
        players.add(player);
      },
    },
    stop() { for (const player of players) player.stop(); },
  };
}
