// Which Forge the app runs on. None comes with the app: each is downloaded and built on this computer
// when the player chooses it, by Socket Forge's build-engine.mjs with the app's own Java and Maven.
// The setup page (setup/) offers the standard ones the first time the app starts, and the UI's
// Options → Forge Engine (its app/forks.js) those and any fork typed in.
//
//   <folder>/<owner>__<name>__<commit12>/   a finished build, an engine (engines.mjs)
//   <stateFile>                             { "selected": <a fork's key or null>, "forks": [{ "repo", "ref" }] }
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statfsSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { readEngine } from './engines.mjs';
import { stopTree } from './server.mjs';

/**
 * The commit of Forge's own repository to offer: one that Socket Forge compiles against, because master
 * soon moves past one. docs/releases.md says when to move it.
 */
export const MAIN_COMMIT = '2e249914d01919ad60cd379fcfa5ebd266979f35';

/**
 * The Forges always in the list, the default first. Each is at one commit, known to build.
 * @param pin Socket Forge's forge-version.json
 */
export const standardForges = pin => [
  {
    key: 'drowsyprof', repo: pin.repository.replace(/^https:\/\/github\.com\/|\.git$/g, ''), ref: pin.commit, default: true,
    label: "drowsyprof's Forge", about: 'Recommended. Main Forge with the Augment mechanic added. Game Night is made for it and tested on it.',
  },
  { key: 'main', repo: 'Card-Forge/forge', ref: MAIN_COMMIT, default: true, label: 'Main Forge', about: "The Forge project's own version." },
];

/** What a build needs free on the disk while it runs, in bytes. */
export const SPACE = 2.5e9;

const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const REF = /^[A-Za-z0-9._][A-Za-z0-9._/-]{0,199}$/;
const ID = /^[A-Za-z0-9-]+__[A-Za-z0-9._-]+__[0-9a-f]{12}$/;
/** What a build's folder is renamed to start with, before it is deleted. */
const DELETING = 'deleting-';

/** A fork as typed: owner/name and a branch, tag or commit. Throws on anything else. */
export function checkFork(repo, ref) {
  const r = String(repo ?? '').trim().replace(/\.git$/, '');
  const f = String(ref ?? '').trim() || 'master';
  if (!REPO.test(r) || /\/\.\.?$/.test(r)) throw new Error(`Not a GitHub repository: "${r}". Give it as owner/name.`);
  if (!REF.test(f) || f.includes('..') || f.endsWith('/') || f.endsWith('.lock')) throw new Error(`Not a branch, tag or commit: "${f}".`);
  return { repo: r, ref: f };
}

const sameFork = (a, b) => a.repo.toLowerCase() === b.repo.toLowerCase() && a.ref === b.ref;

/** How a typed fork is named in the state file and to the pages. The standard ones have names of their own. */
const withKey = f => ({ key: `${f.repo}@${f.ref}`, ...f });

/** The id of a build: the folder build-engine.mjs makes for it. */
export const buildId = ({ repo, commit }) => `${repo.replace('/', '__')}__${commit.slice(0, 12).toLowerCase()}`;

/**
 * Applies one line of build-engine.mjs's output to a build's state. Lines starting "@@ " carry step,
 * steps and label, or error; any other line becomes the last line shown. True if it changed anything.
 * Whether the build is done or failed is known when its program ends.
 */
export function applyLine(state, line) {
  if (!line?.trim()) return false;
  if (!line.startsWith('@@ ')) { state.line = line.length > 300 ? `${line.slice(0, 300)}…` : line; return true; }
  let p;
  try { p = JSON.parse(line.slice(3)); } catch { return false; }
  if (p.error) state.error = String(p.error);
  else if (p.done) return false;
  else { for (const k of ['step', 'steps', 'label']) if (k in p) state[k] = p[k]; delete state.line; }
  return true;
}

/** The bytes free on a folder's disk; no limit when that can't be told. */
function freeSpace(folder) {
  try { const { bavail, bsize } = statfsSync(folder); return bavail * bsize; } catch { return Infinity; }
}

export class Forks {
  #o;
  #running = null;
  #building = null;
  #child = null;
  #state = null;

  /**
   * @param o.folder where builds go
   * @param o.stateFile what the player chose
   * @param o.standard the forks always in the list (standardForges)
   * @param o.pinned the version of Forge that Socket Forge is written for
   * @param o.command the program and arguments that build an engine; --repo and --ref are added
   * @param o.env its environment
   * @param o.changed called with the new list whenever something changed
   * @param o.restart starts the server again, on `chosen()`
   * @param o.freeSpace the bytes free on a folder's disk
   */
  constructor(o) { this.#o = { log() {}, freeSpace, ...o }; }

  /** The engine to run the server on: the chosen fork's newest build. Null when nothing is chosen or it isn't built. */
  chosen() {
    const fork = this.#fork(this.#read().selected);
    return fork ? this.#buildOf(fork) : null;
  }

  /** The server runs on this engine now, or on none (null). */
  setRunning(engine) { this.#running = engine?.id ?? null; this.#changed(); }

  /** The list the page shows. */
  list() {
    const { selected } = this.#read();
    const builds = this.#builds();
    return {
      available: true,
      pinned: this.#o.pinned,
      running: this.#running,
      selected: this.#fork(selected) ? selected : null,
      forks: this.#forks().map(f => {
        const engine = this.#buildOf(f, builds);
        return engine ? { ...f, build: this.#about(engine) } : { ...f };
      }),
      ...(this.#state ? { build: { ...this.#state } } : {}),
    };
  }

  /** Builds a fork, and adds it to the list. */
  build({ repo, ref }) {
    const fork = checkFork(repo, ref);
    if (this.#busy()) throw new Error(`A fork is building already: ${this.#building.repo} ${this.#building.ref}.`);
    mkdirSync(this.#o.folder, { recursive: true });
    if (this.#o.freeSpace(this.#o.folder) < SPACE) throw new Error(`Building Forge needs ${SPACE / 1e9} GB free on the disk. There isn't that much.`);
    const saved = this.#read();
    if (!this.#forks().some(f => sameFork(f, fork))) this.#write({ ...saved, forks: [...saved.forks, fork] });
    this.#sweep();
    this.#building = fork;
    const state = this.#state = { ...fork, state: 'building', step: 0 };
    const [program, ...args] = this.#o.command;
    const child = this.#child = spawn(program, [...args, '--repo', fork.repo, '--ref', fork.ref], {
      env: { ...process.env, ...this.#o.env, SOCKET_FORGE_FORGE_FORKS: this.#o.folder },
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    for (const stream of [child.stdout, child.stderr]) this.#follow(stream, state);
    child.once('error', e => this.#ended(state, e.message));
    child.once('close', code => {
      // Another build may have started since this one was stopped. Its folder isn't finished either.
      if (state === this.#state) this.#sweep();
      this.#ended(state, code ? `The build stopped (exit code ${code}). forge-builds.log in the app's logs says why.` : null);
    });
    this.#changed();
    return this.list();
  }

  /** Stops the build. */
  cancel() {
    if (this.#busy()) {
      this.#state.state = 'cancelled';
      stopTree(this.#child);
      this.#changed();
    }
    return this.list();
  }

  /** Takes a fork off the list and deletes its builds. */
  remove({ repo, ref }) {
    const fork = withKey(checkFork(repo, ref));
    if (this.#busy() && sameFork(this.#building, fork)) throw new Error('That fork is building. Stop the build first.');
    const saved = this.#read();
    this.#write({ selected: saved.selected === fork.key ? null : saved.selected, forks: saved.forks.filter(f => !sameFork(f, fork)) });
    this.#deleteUnused();
    this.#changed();
    return this.list();
  }

  /** Chooses a fork by its key, and starts the server again on it. */
  use(key) {
    const fork = this.#fork(key);
    const engine = fork && this.#buildOf(fork);
    if (!engine) throw new Error('That Forge has no finished build.');
    this.#write({ ...this.#read(), selected: key });
    if (!this.#busy()) this.#state = null;
    const again = engine.id !== this.#running;
    if (again) { this.cancel(); this.#o.restart(); }
    return { ...this.list(), restarting: again };
  }

  // ---------- Building ----------

  #busy() { return this.#state?.state === 'building'; }

  #follow(stream, state) {
    let rest = '', told = 0;
    stream.setEncoding('utf8');
    stream.on('data', chunk => {
      const lines = (rest + chunk).split(/\r?\n/);
      rest = lines.pop();
      for (const line of lines) {
        this.#o.log(line);
        if (state !== this.#state || !applyLine(state, line)) continue;
        // Steps always go out; the lines between them at most four times a second.
        if (line.startsWith('@@ ') || Date.now() - told > 250) { told = Date.now(); this.#changed(); }
      }
    });
  }

  #ended(state, problem) {
    if (state !== this.#state || state.state === 'cancelled') return;
    if (problem) Object.assign(state, { state: 'failed', error: state.error ?? problem });
    else { state.state = 'done'; this.#deleteUnused(); }
    this.#changed();
  }

  #changed() { this.#o.changed(this.list()); }

  // ---------- The list ----------

  #forks() { return [...this.#o.standard, ...this.#read().forks.map(withKey)]; }

  #fork(key) { return this.#forks().find(f => f.key === key) ?? null; }

  /** A fork's newest build, or null. */
  #buildOf(fork, builds = this.#builds()) { return builds.find(b => sameFork(b.build, fork)) ?? null; }

  // ---------- Files ----------

  #about({ id, build }) { return { id, commit: build.commit, version: build.version, builtAt: build.builtAt }; }

  #engine(id) { return ID.test(id) ? readEngine(join(this.#o.folder, id), id) : null; }

  /** The finished builds, newest first. */
  #builds() {
    if (!existsSync(this.#o.folder)) return [];
    return readdirSync(this.#o.folder).map(id => this.#engine(id)).filter(Boolean).sort((a, b) => b.build.builtAt.localeCompare(a.build.builtAt));
  }

  /**
   * Deletes the builds that nothing uses anymore: all but each listed fork's newest and the running
   * one. It is called once a build has finished, so an old one stays until there is a new one.
   */
  #deleteUnused() {
    const builds = this.#builds();
    const used = new Set([this.#running, ...this.#forks().map(f => this.#buildOf(f, builds)?.id)]);
    for (const { id } of builds) if (!used.has(id)) this.#delete(id);
  }

  /** Deletes what builds that failed or were stopped left behind. */
  #sweep() {
    if (!existsSync(this.#o.folder)) return;
    for (const name of readdirSync(this.#o.folder)) {
      if (name.startsWith(DELETING) || (ID.test(name) && !this.#engine(name))) this.#delete(name);
    }
  }

  /**
   * Deletes a build's folder: tens of thousands of files. It is first renamed, which is quick, so the
   * same fork can be built again meanwhile. One still in use is left for the next sweep.
   */
  #delete(name) {
    let old = name;
    if (!name.startsWith(DELETING)) {
      old = `${DELETING}${Date.now()}-${name}`;
      try { renameSync(join(this.#o.folder, name), join(this.#o.folder, old)); } catch { return; }
    }
    rm(join(this.#o.folder, old), { recursive: true, force: true }).catch(e => this.#o.log(`Couldn't delete ${old}: ${e.message}`));
  }

  #read() {
    try {
      const { selected = null, forks = [] } = JSON.parse(readFileSync(this.#o.stateFile, 'utf8'));
      return { selected, forks };
    } catch { return { selected: null, forks: [] }; }
  }

  #write(state) {
    mkdirSync(dirname(this.#o.stateFile), { recursive: true });
    const part = `${this.#o.stateFile}.part`;
    writeFileSync(part, `${JSON.stringify(state, null, 2)}\n`);
    renameSync(part, this.#o.stateFile);
  }
}
