import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aboutOptions, FORGE_CREDIT } from '../src/about.mjs';

const base = { name: 'Game Night', version: '1.2.3', iconPath: '/icon.png' };

test('the Mac and Windows panels credit Forge and give the licence of the app', () => {
  for (const platform of ['darwin', 'win32']) {
    const o = aboutOptions({ ...base, platform });
    assert.equal(o.applicationVersion, '1.2.3');
    assert.match(o.credits, /Forge/);
    assert.equal(o.copyright, undefined);
  }
});

test('Linux has no credits field, so the credits go under the copyright', () => {
  const o = aboutOptions({ ...base, platform: 'linux' });
  assert.equal(o.copyright, FORGE_CREDIT);
  assert.equal(o.iconPath, '/icon.png');
});

test("the credits name the licence and source of the app, Socket Forge and Forge", () => {
  assert.match(FORGE_CREDIT, /^Free software, GPL-3\.0-or-later: github\.com\/drowsyprof\/socket-forge\.game-night\.desktop/);
  assert.match(FORGE_CREDIT, /Socket Forge, which includes Forge, is GPL-3\.0-or-later/);
});
