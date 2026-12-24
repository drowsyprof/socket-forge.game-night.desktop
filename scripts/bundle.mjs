// Bundles Game Night's Node programs with esbuild, each into one file, so the app needs no
// node_modules: the extensions, and the LLM players. They run on the app's Electron, as Node.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const OPTIONS = {
  bundle: true, platform: 'node', format: 'esm', target: 'node22', outExtension: { '.js': '.mjs' }, logLevel: 'warning',
  // ws uses these native helpers only if they are installed.
  external: ['bufferutil', 'utf-8-validate'],
  // CommonJS packages call require, which an ES module doesn't have.
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
};

/**
 * Copies each extension's folder: its extension.json, every folder that its `content` names, and
 * its program, bundled.
 */
export async function bundleExtensions(from, to) {
  rmSync(to, { recursive: true, force: true });
  for (const name of readdirSync(from).filter(n => existsSync(join(from, n, 'extension.json')))) {
    const source = join(from, name), target = join(to, name);
    const manifest = JSON.parse(readFileSync(join(source, 'extension.json'), 'utf8'));
    mkdirSync(target, { recursive: true });
    cpSync(join(source, 'extension.json'), join(target, 'extension.json'));
    for (const folder of Object.values(manifest.content ?? {}).filter(value => typeof value === 'string')) cpSync(join(source, folder), join(target, folder), { recursive: true });
    if (!manifest.run) continue;
    const [node, program, ...rest] = manifest.run;
    if (node !== 'node' || rest.length) throw new Error(`${name}: the app can only bundle an extension whose "run" is node and one file.`);
    await build({ ...OPTIONS, entryPoints: [join(source, program)], outdir: target });
  }
}

/** The LLM players' programs, which start each other by these names in one folder (llm-player/src/index.mjs). */
export const LLM_PROGRAMS = ['index', 'play', 'mcp-bridge'];

export async function bundleLlmPlayer(from, to) {
  rmSync(to, { recursive: true, force: true });
  await build({ ...OPTIONS, entryPoints: LLM_PROGRAMS.map(name => join(from, 'src', `${name}.mjs`)), outdir: to });
}
