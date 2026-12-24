import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { applyLine, buildId, checkFork, Forks, standardForges } from '../src/forks.mjs';

const COMMIT = 'a'.repeat(40);
const [DEFAULT, MAIN] = standardForges({ repository: 'https://github.com/drowsyprof/forge.git', commit: 'c'.repeat(40) });

// Stands in for build-engine.mjs: builds what --ref says, or fails for the ref "broken".
const BUILDER = `
import { mkdirSync, writeFileSync } from 'node:fs';
const arg = name => process.argv[process.argv.indexOf('--' + name) + 1];
const [repo, ref] = [arg('repo'), arg('ref')];
console.log('@@ ' + JSON.stringify({ step: 1, steps: 2, label: 'Downloading' }));
const half = process.env.SOCKET_FORGE_FORGE_FORKS + '/' + repo.replace('/', '__') + '__' + 'd'.repeat(12) + '/src';
if (ref === 'broken' || ref === 'slow') mkdirSync(half, { recursive: true });
if (ref === 'slow') await new Promise(r => setTimeout(r, 60000));
if (ref === 'broken') { console.log('@@ ' + JSON.stringify({ error: 'It does not compile.' })); process.exit(1); }
const commit = '${COMMIT}', id = repo.replace('/', '__') + '__' + commit.slice(0, 12);
const folder = process.env.SOCKET_FORGE_FORGE_FORKS + '/' + id;
mkdirSync(folder, { recursive: true });
writeFileSync(folder + '/engine.json', '{"forge":{}}');
writeFileSync(folder + '/build.json', JSON.stringify({ repo, ref, commit, version: '3', builtAt: '2026-02-02' }));
console.log('@@ ' + JSON.stringify({ done: true, id, commit }));
`;

let dir, lists, restarts, forks, waiting, free;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'game-night-forks-'));
  writeFileSync(join(dir, 'builder.mjs'), BUILDER);
  lists = []; restarts = 0; waiting = null; free = 1e12;
  forks = new Forks({
    folder: join(dir, 'builds'), stateFile: join(dir, 'state', 'forge-engine.json'),
    standard: [DEFAULT, MAIN], pinned: '2.0', freeSpace: () => free,
    command: [process.execPath, join(dir, 'builder.mjs')], env: {},
    changed: list => { lists.push(list); waiting?.(list); }, restart: () => { restarts++; },
  });
});
const finished = () => new Promise(done => { waiting = list => { if (list.build && list.build.state !== 'building') done(list); }; });

test('at first nothing is built or chosen, and the two standard Forges are there to build', () => {
  assert.equal(forks.chosen(), null);
  const list = forks.list();
  assert.equal(list.selected, null);
  assert.equal(list.running, null);
  assert.equal(list.pinned, '2.0');
  assert.deepEqual(list.forks, [DEFAULT, MAIN]);
  assert.equal(DEFAULT.repo, 'drowsyprof/forge');
  assert.match(MAIN.ref, /^[0-9a-f]{40}$/, 'a commit, since master may not build');
});

test('a standard Forge is built like any fork, and listed once', async () => {
  for (const { key, repo, ref } of [DEFAULT, MAIN]) {
    const done = finished();
    forks.build({ repo, ref });
    const list = await done;
    assert.equal(list.forks.length, 2);
    assert.equal(list.forks.find(f => f.key === key).build.id, buildId({ repo, commit: COMMIT }));
    forks.use(key);
    assert.equal(forks.chosen().build.repo, repo);
    assert.equal(forks.list().selected, key);
  }
});

test('a build is refused when the disk is nearly full', () => {
  free = 1e9;
  assert.throws(() => forks.build(MAIN), /2.5 GB free/);
  assert.equal(forks.list().build, undefined);
});

test('a fork is built, chosen and run after a restart', async () => {
  const done = finished();
  assert.equal(forks.build({ repo: 'ann/forge', ref: 'new-cards' }).build.state, 'building');
  assert.throws(() => forks.build({ repo: 'ben/forge' }), /building already/);
  const list = await done;
  assert.equal(list.build.state, 'done');
  assert.ok(lists.some(l => l.build?.label === 'Downloading'), 'its steps are told');
  const id = buildId({ repo: 'ann/forge', commit: COMMIT });
  assert.equal(list.forks[2].build.id, id);

  assert.equal(forks.use('ann/forge@new-cards').restarting, true);
  assert.equal(restarts, 1);
  assert.equal(forks.chosen().id, id);
  forks.setRunning(forks.chosen());
  assert.equal(forks.use('ann/forge@new-cards').restarting, false, 'it runs already');
  assert.equal(restarts, 1);
});

test('a build that fails says why, and stays listed to try again', async () => {
  const done = finished();
  forks.build({ repo: 'ann/forge', ref: 'broken' });
  const list = await done;
  assert.equal(list.build.state, 'failed');
  assert.equal(list.build.error, 'It does not compile.');
  assert.deepEqual(list.forks[2], { key: 'ann/forge@broken', repo: 'ann/forge', ref: 'broken' });
});

const builds = () => readdirSync(join(dir, 'builds'));
const until = async test => { for (let i = 0; i < 200 && !test(); i++) await new Promise(r => setTimeout(r, 50)); assert.ok(test()); };

test('a build that failed or was stopped leaves no files, and finished builds stay', async () => {
  let done = finished();
  forks.build({ repo: 'ann/forge', ref: 'x' });
  await done;
  const kept = [buildId({ repo: 'ann/forge', commit: COMMIT })];
  done = finished();
  forks.build({ repo: 'ben/forge', ref: 'broken' });
  await done;
  await until(() => builds().length === 1);
  assert.deepEqual(builds(), kept);

  forks.build({ repo: 'ben/forge', ref: 'slow' });
  await until(() => builds().length === 2);
  forks.cancel();
  await until(() => builds().length === 1);
  assert.deepEqual(builds(), kept);
});

test('removing a fork deletes its builds', async () => {
  const done = finished();
  forks.build({ repo: 'ann/forge', ref: 'x' });
  await done;
  forks.remove({ repo: 'ann/forge', ref: 'x' });
  assert.equal(existsSync(join(dir, 'builds', buildId({ repo: 'ann/forge', commit: COMMIT }))), false);
  assert.equal(forks.list().forks.length, 2);
});

test("a chosen Forge whose build isn't there anymore stays chosen, to build again", () => {
  mkdirSync(join(dir, 'state'));
  writeFileSync(join(dir, 'state', 'forge-engine.json'), JSON.stringify({ selected: 'main', forks: [] }));
  assert.equal(forks.chosen(), null);
  assert.equal(forks.list().selected, 'main');
  assert.throws(() => forks.use('main'), /no finished build/);
  assert.throws(() => forks.use('nobody/forge@x'), /no finished build/);
});

test("a build no fork in the list has is deleted once another has finished, unless it runs", async () => {
  const old = 'Card-Forge__forge__111111111111', running = 'Card-Forge__forge__222222222222';
  for (const id of [old, running]) {
    mkdirSync(join(dir, 'builds', id), { recursive: true });
    writeFileSync(join(dir, 'builds', id, 'engine.json'), '{}');
    writeFileSync(join(dir, 'builds', id, 'build.json'), JSON.stringify({ repo: 'Card-Forge/forge', ref: 'earlier', commit: '1'.repeat(40), builtAt: '2026-01-01' }));
  }
  forks.setRunning({ id: running });
  const done = finished();
  forks.build(MAIN);
  assert.ok(existsSync(join(dir, 'builds', old)), 'it stays while the new one builds');
  await done;
  await until(() => builds().length === 2);
  assert.deepEqual(builds().sort(), [running, buildId({ repo: MAIN.repo, commit: COMMIT })].sort());
});

test('only GitHub repositories and refs are taken', () => {
  assert.deepEqual(checkFork(' ann/forge.git ', ''), { repo: 'ann/forge', ref: 'master' });
  for (const bad of ['forge', 'a/..', '-x/forge', 'a/b/c']) assert.throws(() => checkFork(bad), /repository/);
  for (const bad of ['--upload-pack=x', 'a..b', 'a/']) assert.throws(() => checkFork('a/b', bad), /branch/);
});

test('a line that is not a step is the last line shown, until the next step', () => {
  const state = { state: 'building' };
  assert.equal(applyLine(state, 'Compiling'), true);
  assert.equal(state.line, 'Compiling');
  assert.equal(applyLine(state, '@@ {"step":2,"steps":3,"label":"Forge"}'), true);
  assert.deepEqual(state, { state: 'building', step: 2, steps: 3, label: 'Forge' });
  assert.equal(applyLine(state, '@@ {'), false);
});
