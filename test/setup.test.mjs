import assert from 'node:assert/strict';
import { test } from 'node:test';
import { view } from '../src/setup/view.js';

const FORKS = [{ key: 'drowsyprof', repo: 'drowsyprof/forge', ref: 'c1' }, { key: 'main', repo: 'Card-Forge/forge', ref: 'c2' }];
const MAIN = { repo: 'Card-Forge/forge', ref: 'c2' };
const list = o => ({ forks: FORKS, selected: null, running: null, ...o });
const builtMain = [FORKS[0], { ...FORKS[1], build: { id: 'x' } }];

test('the first time, it asks which Forge, with the default ticked', () => {
  assert.deepEqual(view(list()), { screen: 'choose', again: false, key: 'drowsyprof', problem: null });
});

test('while one builds, it says how far it is', () => {
  const v = view(list({ build: { ...MAIN, state: 'building', step: 3, steps: 13, label: 'Unpacking', line: 'x' } }));
  assert.deepEqual(v, { screen: 'building', again: false, fraction: 2 / 13, step: 'Step 3 of 13: Unpacking', line: 'x' });
  assert.equal(view(list({ build: { ...MAIN, state: 'building', step: 0 } })).fraction, 0);
});

test('a finished one is started, unless the server runs already', () => {
  const done = { build: { ...MAIN, state: 'done' }, forks: builtMain };
  assert.deepEqual(view(list(done)), { screen: 'start', key: 'main' });
  assert.equal(view(list({ ...done, running: 'y' })).screen, 'choose');
});

test('one that failed or was stopped can be tried again', () => {
  const failed = view(list({ build: { ...MAIN, state: 'failed', error: 'No internet.' } }));
  assert.deepEqual(failed, { screen: 'choose', again: false, key: 'main', problem: 'No internet.' });
  assert.equal(view(list({ build: { ...MAIN, state: 'cancelled' } })).problem, null);
});

test("the chosen one is built again by itself when a new version of the app hasn't got it", () => {
  assert.deepEqual(view(list({ selected: 'main' })), { screen: 'build', key: 'main' });
  assert.equal(view(list({ selected: 'main', build: { ...MAIN, state: 'failed', error: 'No.' } })).screen, 'choose', 'once');
  assert.equal(view(list({ selected: 'main', forks: builtMain })).screen, 'choose', 'opened from the menu');
});

test('what the app refused is shown, and not asked for again by itself', () => {
  assert.deepEqual(view(list({ selected: 'main' }), 'The disk is full.'), { screen: 'choose', again: true, key: 'main', problem: 'The disk is full.' });
  assert.equal(view(list({ build: { ...MAIN, state: 'done' }, forks: builtMain }), 'No.').screen, 'choose');
});
