// The build's two downloads, pinned with their checksums: the JDK (jdk.json) and Maven (maven.json).
// Each is kept in the build cache once it is unpacked.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * Downloads an archive into its own folder of `cache` and unpacks it, unless `ready(folder)` finds it
 * there. Returns the folder.
 *
 * @param o.name the folder's name
 * @param o.sum the archive's checksum, by `algorithm` (sha256, sha512)
 */
export async function unpacked({ cache, name, url, algorithm, sum, ready }) {
  const folder = join(cache, name);
  if (ready(folder)) return folder;
  console.log(`\n== Downloading ${url} (first build only)`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const archive = join(folder, url.endsWith('.zip') ? 'archive.zip' : 'archive.tar.gz');
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The download failed: HTTP ${response.status} for ${url}`);
  const hash = createHash(algorithm);
  await pipeline(
    Readable.fromWeb(response.body),
    async function* (chunks) { for await (const c of chunks) { hash.update(c); yield c; } },
    createWriteStream(archive),
  );
  const got = hash.digest('hex');
  if (got !== sum) {
    rmSync(folder, { recursive: true, force: true });
    throw new Error(`${url} has the ${algorithm} ${got}, not ${sum}.`);
  }
  // Windows' own tar unpacks a .zip too; Git's doesn't, and may come first on the PATH.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, ['-xf', archive, '-C', folder], { stdio: 'inherit' });
  rmSync(archive);
  if (!existsSync(folder) || !ready(folder)) throw new Error(`${url} doesn't hold what was expected.`);
  return folder;
}
