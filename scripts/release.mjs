#!/usr/bin/env node
// Makes releases of Game Night, by hand, from our own computers. A release has one installer per
// platform, the update files and Socket Forge's source. Each computer builds its own platform's
// installer and uploads it; the Windows one can instead be built by the Windows release build
// workflow and uploaded from here.
//
//   npm run release                          what the release of package.json's version has and is missing
//   npm run release -- status [version]      the same, for any version
//   npm run release -- bump <patch|minor|major>  raise the version and commit it (docs/releases.md, Versions)
//   npm run release -- start                 tag this commit and make the release, as a draft
//   npm run release -- publish [version]     publish the draft: everyone can download it, and apps update
//                                            (--anyway: with installers missing)
//
//   npm run release:build                    the releases missing this computer's installer; builds the newest
//   npm run release:build -- <version>       build this computer's installer for that release and upload it
//   npm run release:build -- --list          only list them
//   --force                                  build and upload it again when the release has it already
//
// A build is made from the release's tag. When this checkout is at the tag with nothing changed, it
// builds here; otherwise in a temporary worktree at the tag, so this checkout is left alone.
//
// Needs git and the GitHub CLI (gh), signed in to an account that can write to the repository.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from '../game-night/socket-forge/scripts/commands.mjs';
import {
  BUMPS, PLATFORMS, REPO, compareVersions, missingKeys, nextVersion, smallestBump, platformByKey, releaseNotes, releasesMissing, releaseStatus,
  sourceName, tagOf, uploadsFor, versionOfArg,
} from './release-plan.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const currentVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const thisKey = `${process.platform}-${process.arch}`;

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
const tryRun = (cmd, args, opts) => { try { return run(cmd, args, opts); } catch { return null; } };
const say = line => console.log(line);
function fail(message) { console.error(`\n${message}`); process.exit(1); }

/** The public release of a version: { version, draft, assets: [names] }, or null when there is none yet. */
function release(version) {
  const out = tryRun('gh', ['release', 'view', tagOf(version), '-R', REPO, '--json', 'isDraft,assets']);
  if (!out) return null;
  const r = JSON.parse(out);
  return { version, draft: r.isDraft, assets: r.assets.map(a => a.name) };
}

/** The public releases, newest first (the latest 30), with their assets. */
function releases() {
  const list = JSON.parse(run('gh', ['release', 'list', '-R', REPO, '-L', '30', '--json', 'tagName']));
  return list.map(r => versionOfArg(r.tagName)).filter(Boolean).map(release).filter(Boolean);
}

const tagCommit = version => tryRun('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tagOf(version)}^{commit}`]);
const head = () => run('git', ['rev-parse', 'HEAD']);
const changed = () => run('git', ['status', '--porcelain', '--untracked-files=no']) !== '';

function status(version) {
  const tag = tagOf(version);
  const r = release(version);
  say(`Game Night ${version} (${tag})`);
  const t = tagCommit(version);
  say(`  Tag: ${t ? t.slice(0, 7) : version === currentVersion ? 'not made yet (npm run release -- start)' : 'not on this computer (git fetch --tags)'}`);
  if (!r) { say(`  Public release: none yet`); return; }
  say(`  Public release: ${r.draft ? 'draft, not published' : 'published'} · https://github.com/${REPO}/releases/tag/${tag}`);
  const s = releaseStatus(version, r.assets);
  say(`  Socket Forge's source: ${s.source ? 'there' : 'missing'}`);
  for (const p of s.platforms) say(`  ${p.present ? '✓' : '·'} ${p.name.padEnd(22)} ${p.present ? p.installer : 'missing'}${p.key === thisKey ? '  (this computer)' : ''}`);
  const missing = missingKeys(version, r.assets);
  if (!missing.length) { say(r.draft ? `\nEverything is there. Publish it: npm run release -- publish${version === currentVersion ? '' : ` ${version}`}` : '\nEverything is there.'); return; }
  say('');
  if (missing.includes(thisKey)) say(`Build this computer's: npm run release:build -- ${version}`);
  const others = missing.filter(k => k !== thisKey).map(k => platformByKey(k).name);
  if (others.length) say(`The others are built on a computer of that kind, with the same command: ${others.join(', ')}.`);
}

// Socket Forge is a submodule of game-night, which is a submodule of this repository.
const gameNight = join(root, 'game-night');
const socketForge = join(gameNight, 'socket-forge');

/** The commit that a repository's ref names for one of its submodules, fetched if it isn't on this computer. */
function submoduleCommit(repository, ref, name) {
  const m = /^160000 commit ([0-9a-f]{40})/.exec(run('git', ['ls-tree', ref, name], { cwd: repository }));
  if (!m) fail(`${ref} has no ${name} submodule.`);
  const cwd = join(repository, name);
  if (tryRun('git', ['cat-file', '-e', m[1]], { cwd }) === null) run('git', ['fetch', '--quiet', 'origin'], { cwd });
  return m[1];
}

/** Socket Forge's commit at a ref of this repository. */
const socketForgeAt = ref => submoduleCommit(gameNight, submoduleCommit(root, ref, 'game-night'), 'socket-forge');

/** A file of Socket Forge's as it was at a ref of this repository. */
const socketForgeFile = (ref, path) => run('git', ['show', `${socketForgeAt(ref)}:${path}`], { cwd: socketForge });

/** Socket Forge's source at the tag. */
function sourceArchive(version, dir) {
  const file = join(dir, sourceName(version));
  run('git', ['archive', '--format=tar.gz', `--prefix=socket-forge-${version}/`, '-o', file, socketForgeAt(tagOf(version))], { cwd: socketForge });
  return file;
}

function start() {
  const version = currentVersion;
  const tag = tagOf(version);
  if (changed()) fail('Commit or put away your changes first: the release is built from a commit.');
  run('git', ['fetch', '--quiet', 'origin', 'main', '--tags']);
  let t = tagCommit(version);
  if (!t) {
    // merge-base --is-ancestor says yes by succeeding, with no output.
    if (tryRun('git', ['merge-base', '--is-ancestor', 'HEAD', 'origin/main']) === null) {
      fail('Push this commit to main first: a release is made from a commit on main.');
    }
    run('git', ['tag', '-a', tag, '-m', `Game Night ${version}`]);
    run('git', ['push', '--quiet', 'origin', `refs/tags/${tag}`]);
    t = head();
    say(`Tagged ${t.slice(0, 7)} as ${tag} and pushed the tag.`);
  } else say(`${tag} is already ${t.slice(0, 7)}.`);
  if (release(version)) { say('The public release exists already.'); return status(version); }
  const dir = mkdtempSync(join(tmpdir(), 'gn-release-'));
  try {
    const forge = JSON.parse(socketForgeFile(tag, 'forge-version.json'));
    writeFileSync(join(dir, 'notes.md'), releaseNotes(version, forge));
    run('gh', ['release', 'create', tag, sourceArchive(version, dir), '-R', REPO, '--draft', '--title', `Game Night ${version}`, '--notes-file', join(dir, 'notes.md')]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  say(`Made the public release ${tag} as a draft, with Socket Forge's source.\n`);
  status(version);
}

function needRelease(version) {
  const r = release(version);
  if (!r) fail(`There is no public release ${tagOf(version)}.${version === currentVersion ? ' Make it first: npm run release -- start' : ''}`);
  return r;
}

function upload(version, files, from) {
  run('gh', ['release', 'upload', tagOf(version), '--clobber', '-R', REPO, ...files.map(f => join(from, f))], { stdio: ['ignore', 'pipe', 'inherit'] });
  for (const f of files) say(`  uploaded ${f}`);
}

/** Lists the releases missing this computer's installer, newest first. */
function listMissing(p) {
  const missing = releasesMissing(thisKey, releases());
  if (!missing.length) { say(`Every release has the ${p.name} installer.`); return missing; }
  say(`Releases missing the ${p.name} installer (this computer):`);
  for (const r of missing) {
    const others = r.missing.filter(k => k !== thisKey).map(k => platformByKey(k).name);
    say(`  ${r.version.padEnd(10)} ${r.draft ? 'draft    ' : 'published'}${others.length ? `  also missing: ${others.join(', ')}` : ''}`);
  }
  return missing;
}

/**
 * A checkout of the tag to build in, and how to tidy it away: this one when it is at the tag with
 * nothing changed, else a temporary worktree.
 */
function checkoutAt(version) {
  const tag = tagOf(version);
  const t = tagCommit(version);
  if (head() === t && !changed()) return { dir: root, done: () => {} };
  const dir = join(tmpdir(), `game-night-build-${version}`);
  tryRun('git', ['worktree', 'remove', '--force', dir]);
  rmSync(dir, { recursive: true, force: true });
  tryRun('git', ['worktree', 'prune']);
  say(`Checking out ${tag} into ${dir}`);
  run('git', ['worktree', 'add', '--quiet', '--detach', dir, tag]);
  const done = () => { tryRun('git', ['worktree', 'remove', '--force', dir]); rmSync(dir, { recursive: true, force: true }); tryRun('git', ['worktree', 'prune']); };
  try {
    run('git', ['submodule', 'update', '--init', '--recursive', '--quiet'], { cwd: dir });
    say('\nInstalling packages');
    execSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' });
  } catch (e) { done(); throw e; }
  return { dir, done };
}

function build(versionArg, { force, list }) {
  const p = platformByKey(thisKey);
  if (!p) fail(`Game Night has no installer for ${thisKey}.`);
  let version = versionArg;
  if (!version) {
    const missing = listMissing(p);
    if (list || !missing.length) return;
    version = missing[0].version;
    say(`\nBuilding the newest: ${version}. Name another with: npm run release:build -- <version>\n`);
  }
  const r = needRelease(version);
  if (r.assets.includes(p.installer(version)) && !force) {
    say(`The release has ${p.installer(version)} already. Build it again with: npm run release:build -- ${version} --force`);
    return;
  }
  tryRun('git', ['fetch', '--quiet', 'origin', '--tags']);
  if (!tagCommit(version)) fail(`There is no tag ${tagOf(version)} in this repository.`);
  const { dir, done } = checkoutAt(version);
  try {
    say(`\nBuilding ${p.name}: ${p.installer(version)}\n`);
    execFileSync(process.execPath, [join(dir, 'scripts/build-app.mjs')], { cwd: dir, stdio: 'inherit' });
    const dist = join(dir, 'dist');
    const files = existsSync(dist) ? uploadsFor(thisKey, version, readdirSync(dist)) : null;
    if (!files) fail(`The build made no ${p.installer(version)} in ${dist}.`);
    say('');
    upload(version, files, dist);
  } finally { done(); }
  say('');
  status(version);
}

function publish(version, anyway) {
  const r = needRelease(version);
  const tag = tagOf(version);
  if (!r.draft) { say(`${tag} is published already.`); return; }
  const missing = missingKeys(version, r.assets);
  if (missing.length && !anyway) {
    fail(`The release is missing ${missing.map(k => platformByKey(k).name).join(', ')}. Publish anyway with: npm run release -- publish ${version} --anyway`);
  }
  run('gh', ['release', 'edit', tag, '-R', REPO, '--draft=false', '--latest']);
  say(`Published ${tag}: https://github.com/${REPO}/releases/tag/${tag}`);
}

/** Socket Forge's protocol version at a commit (or in the working tree, with none). */
function protocolAt(ref) {
  const path = 'src/main/java/socketforge/protocol/Messages.java';
  const text = !ref ? readFileSync(join(socketForge, path), 'utf8')
    : socketForgeFile(ref, path);
  const m = /static final int PROTOCOL = (\d+);/.exec(text);
  if (!m) fail(`Can't find PROTOCOL in ${path}${ref ? ` at ${ref}` : ''}.`);
  return Number(m[1]);
}

function bump(kind) {
  if (!BUMPS.includes(kind)) fail(`Say how much to raise the version: npm run release -- bump <${BUMPS.join('|')}>.`);
  const files = ['package.json', 'package-lock.json'];
  if (run('git', ['status', '--porcelain', '--', ...files])) fail(`Commit or put away your changes to ${files.join(' and ')} first.`);
  if (!tagCommit(currentVersion)) fail(`${currentVersion} has no tag yet: release it (npm run release -- start) before raising the version again.`);
  const last = run('git', ['tag', '-l', 'v*']).split('\n').map(versionOfArg).filter(Boolean).sort(compareVersions).pop();
  const raised = protocolAt() > protocolAt(tagOf(last));
  const least = smallestBump(currentVersion, raised);
  if (BUMPS.indexOf(kind) < BUMPS.indexOf(least)) {
    fail(`Socket Forge's protocol has gone up since ${last}, so players of ${last} can't play with this one. That needs at least a ${least} raise: npm run release -- bump ${least}`);
  }
  const next = nextVersion(currentVersion, kind);
  const set = (file, find) => {
    const path = join(root, file);
    const text = readFileSync(path, 'utf8');
    const out = text.replace(find, m => m.replace(`"${currentVersion}"`, `"${next}"`));
    if (out === text) fail(`Can't find version ${currentVersion} in ${file}.`);
    writeFileSync(path, out);
  };
  set(files[0], /"version": "[^"]+"/);
  set(files[1], /"version": "[^"]+"/);
  set(files[1], /"": \{\s*"name": "[^"]+",\s*"version": "[^"]+"/);
  run('git', ['commit', '--quiet', '-m', `Game Night ${next}`, '--', ...files]);
  say(`Raised the version ${currentVersion} → ${next} (${kind}) and committed it. Push it, then: npm run release -- start`);
}

const [command = 'status', ...rest] = process.argv.slice(2);
if (command === 'bump') { bump(rest[0]); process.exit(0); }
const flags = new Set(rest.filter(a => a.startsWith('--')));
const words = rest.filter(a => !a.startsWith('--'));
if (words.length > 1) fail(`Name one version at most, not ${words.join(' ')}.`);
const named = words.length ? versionOfArg(words[0]) : null;
if (words.length && !named) fail(`"${words[0]}" isn't a version. Name one like ${currentVersion}.`);
if (!tryRun('gh', ['--version'])) fail('This needs the GitHub CLI: https://cli.github.com, then gh auth login.');
switch (command) {
  case 'status': status(named ?? currentVersion); break;
  case 'start': if (named && named !== currentVersion) fail(`start makes the release of this version, ${currentVersion}. Raise it for another: npm run release -- bump.`); start(); break;
  case 'build': build(named, { force: flags.has('--force'), list: flags.has('--list') }); break;
  case 'publish': publish(named ?? currentVersion, flags.has('--anyway')); break;
  default: fail(`Unknown command "${command}". Commands: status, bump, start, build, publish. Platforms: ${PLATFORMS.map(p => p.key).join(', ')}.`);
}
