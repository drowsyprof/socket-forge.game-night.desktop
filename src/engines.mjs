// Forge's engines: Socket Forge compiled against one Forge (its docs/engines.md), built on the player's
// computer (forks.mjs). Each is a folder: engine.json, build.json, host/, res/.
import { readFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

/** The engine in a folder: { id, folder, info (engine.json), build (build.json) }, or null when it isn't a whole one. */
export function readEngine(folder, id = null) {
  try {
    const info = JSON.parse(readFileSync(join(folder, 'engine.json'), 'utf8'));
    const build = JSON.parse(readFileSync(join(folder, 'build.json'), 'utf8'));
    return { id, folder, info, build };
  } catch { return null; }
}

/** The command that runs one of an engine's programs, as an array: `java`, the engine's flags and class path, and the class. */
export function engineCommand(engine, mainClass, { java, maxHeapMb }) {
  const { classpath, jvmArgs = [] } = engine.info;
  return [java, `-Xmx${maxHeapMb}m`, ...jvmArgs, '-cp', classpath.map(p => join(engine.folder, p)).join(delimiter), mainClass];
}
