// Running Socket Forge, apart from Electron so it can be tested (test/server.test.mjs): what to run,
// with which environment, on which port, and what its output says.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { delimiter, join } from 'node:path';
import { engineCommand } from './engines.mjs';

/**
 * How the built app starts Socket Forge: { command, args, env }. The app's own Java runs the engine,
 * and everything else goes in environment variables (Socket Forge's docs/settings.md).
 *
 * @param o.resources the app's Resources folder, as scripts/build-app.mjs fills it
 * @param o.engine the engine to run on (engines.mjs)
 * @param o.electron the app's executable, which runs Node programs too
 */
export function serverCommand({ resources, engine, electron, port, adventurePort, platform, env, totalMemory }) {
  const java = join(resources, 'runtime', 'bin', platform === 'win32' ? 'java.exe' : 'java');
  const { mainClass, adventureMainClass } = engine.info;
  const maxHeapMb = heapMb(totalMemory);
  const [command, ...args] = engineCommand(engine, mainClass, { java, maxHeapMb });
  return {
    command, args,
    env: {
      ...env,
      PORT: String(port),
      FORGE_RES: join(engine.folder, engine.info.res),
      SOCKET_FORGE_FRONTEND: join(resources, 'ui'),
      SOCKET_FORGE_EXTENSIONS: [join(resources, 'extensions'), env.SOCKET_FORGE_EXTENSIONS].filter(Boolean).join(delimiter),
      // The extensions' programs run on the app's Electron, as Node.
      SOCKET_FORGE_NODE: electron,
      ELECTRON_RUN_AS_NODE: '1',
      ...(adventureMainClass ? {
        SOCKET_FORGE_ADVENTURE_COMMAND: JSON.stringify(engineCommand(engine, adventureMainClass, { java, maxHeapMb })),
        SOCKET_FORGE_ADVENTURE_PORT: String(adventurePort),
      } : {}),
    },
  };
}

/**
 * The most memory (MB) that Socket Forge and Adventure may each take: a quarter of the computer's,
 * as Java's own default is, but at least 1 GB and at most 4 GB, so the two together can't take a
 * large computer's memory.
 */
export function heapMb(totalBytes) {
  const quarter = Math.floor((totalBytes || 0) / 4 / 1048576);
  return Math.max(1024, Math.min(4096, quarter || 4096));
}

/** The address in the line Socket Forge prints once it listens, with the admin key after its #, or null for another line. */
export function addressIn(line, port) {
  const m = /^Open (http:\/\/\S+)$/.exec(line.trim());
  return m && new URL(m[1]).port === String(port) ? m[1] : null;
}

/** A line for the log, without the admin key: people send their logs with bug reports. */
export const withoutKey = line => line.replace(/#admin=\S+/, '#admin=…');

/** Socket Forge's data folder (its docs/settings.md). */
export function dataFolder({ platform, env, home }) {
  if (env.SOCKET_FORGE_DATA) return env.SOCKET_FORGE_DATA;
  if (platform === 'win32') return join(env.APPDATA || home, 'Socket Forge');
  if (platform === 'darwin') return join(home, 'Library/Application Support/Socket Forge');
  return join(env.XDG_DATA_HOME || join(home, '.local/share'), 'socket-forge');
}

/** Socket Forge's settings (config.json), or {} before its first start. */
export function readConfig(folder) {
  try { return JSON.parse(readFileSync(join(folder, 'config.json'), 'utf8')); } catch { return {}; }
}

/** The first port from `from` up that nothing listens on and isn't in `taken`. */
export async function freePort(from, taken = [], isListening = listening) {
  for (let p = from; p < from + 100; p++) {
    if (!taken.includes(p) && !await isListening(p)) return p;
  }
  throw new Error(`No free port from ${from} to ${from + 99}.`);
}

/** True if something is listening on the port on this computer. */
export function listening(port) {
  return new Promise(done => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => { socket.destroy(); done(true); });
    socket.once('error', () => done(false));
    socket.setTimeout(1000, () => { socket.destroy(); done(false); });
  });
}

/**
 * Stops the server and what it started: extensions, Adventure and, from the repository, Maven's Java.
 * On Windows a signal ends only the process it is sent to, so taskkill ends the tree.
 */
export function stopTree(child, platform = process.platform, spawnFn = spawn) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (platform === 'win32') spawnFn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGTERM');
}

/**
 * The PATH a login shell sets, or `fallback` if it can't be read. An app opened from the Dock or a
 * launcher doesn't get it, and `claude`, `codex` and `ollama` are found through it. Windows apps have
 * the user's PATH already. `run(shell, args)` returns the command's output.
 */
export function loginPath({ platform, shell, fallback, run }) {
  if (platform === 'win32') return fallback;
  try {
    const out = String(run(shell || '/bin/zsh', ['-ilc', 'printf "\n__PATH__%s" "$PATH"']));
    return out.split('__PATH__').pop().trim() || fallback;
  } catch { return fallback; }
}
