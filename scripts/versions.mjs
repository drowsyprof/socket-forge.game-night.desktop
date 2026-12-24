// The parts an app was built from, written into it as versions.json:
//
//   { app, socketForge: { commit, source }, gameNight: { commit } }
//
// An engine built on a player's computer is kept as long as `source` is the same (src/main.mjs). It is
// a hash, not a commit, so that a change to a document or a test doesn't have every player build Forge
// again.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Of Socket Forge's files, those an engine is made from. */
const ENGINE_FILES = /^(pom\.xml|forge-version\.json|\.mvn\/.*|protocol\/.*|src\/(main|adventure)\/.*|scripts\/(?!.*\.test\.mjs$).*\.mjs)$/;

/** A short hash of a folder's files, their names included; of those whose path `wanted` takes. */
export function hashOf(folder, wanted = () => true) {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
    .map(f => join(f.parentPath, f.name).slice(folder.length + 1).replaceAll('\\', '/')).filter(wanted).sort();
  const hash = createHash('sha256');
  for (const f of files) hash.update(`${f}\0`).update(readFileSync(join(folder, f))).update('\0');
  return hash.digest('hex').slice(0, 10);
}

/** What an engine made by this Socket Forge is called: the folder of its engines. */
export const sourceOf = socketForge => hashOf(socketForge, f => ENGINE_FILES.test(f));
