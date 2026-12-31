import test from 'node:test';
import assert from 'node:assert/strict';
import { brainfmUrl, placementEnabled, placements } from '../src/lib/brainfm';

test('approved destination and independent Brain.fm switches', () => {
  assert.equal(brainfmUrl, 'https://www.brain.fm/focusflight');
  assert.deepEqual(Object.keys(placements).sort(), ['boarding_pass', 'homepage']);
  for (const homepage of [true, false]) {
    for (const boarding_pass of [true, false]) {
      const flags = { homepage, boarding_pass };
      assert.equal(Boolean(placementEnabled('homepage', flags)), homepage);
      assert.equal(Boolean(placementEnabled('boarding_pass', flags)), boarding_pass);
    }
  }
});
