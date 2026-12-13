import test from 'node:test';
import assert from 'node:assert/strict';
import { TONES, TONE_ORDER, frequencyAt, describeTone } from '../src/tones.js';

test('contains the complete published Z3 tone set', () => {
  assert.deepEqual(TONE_ORDER, [
    'wail', 'yelp', 'hyperYelp1', 'hyperYelp2',
    'hiLo1', 'hiLo2', 'hyperLo1', 'hyperLo2',
    'manualWail', 'airHorn'
  ]);
  assert.equal(Object.keys(TONES).length, 10);
});

test('sweep tones stay inside their modeled fundamental range', () => {
  for (const id of ['wail', 'yelp', 'hyperYelp1', 'hyperYelp2']) {
    for (let t = 0; t < 10; t += 0.013) {
      const frequency = frequencyAt(id, t);
      assert.ok(frequency >= TONES[id].low - 0.001, `${id} below range at ${t}`);
      assert.ok(frequency <= TONES[id].high + 0.001, `${id} above range at ${t}`);
    }
  }
});

test('wail reaches low and high ends once per five-second cycle', () => {
  assert.ok(Math.abs(frequencyAt('wail', 0) - 650) < 0.001);
  assert.ok(Math.abs(frequencyAt('wail', 2.5) - 1600) < 0.001);
  assert.ok(Math.abs(frequencyAt('wail', 5) - 650) < 0.001);
});

test('two-tone and horn frequencies match the modeled values', () => {
  assert.equal(frequencyAt('hiLo1', 0), 1265);
  assert.equal(frequencyAt('hiLo1', 0.7), 843);
  assert.equal(frequencyAt('hiLo2', 0), 1010);
  assert.equal(frequencyAt('airHorn', 123), 750);
});

test('manual wail maps rest and full hold to its endpoints', () => {
  assert.equal(frequencyAt('manualWail', 0, 0), 500);
  assert.ok(Math.abs(frequencyAt('manualWail', 0, 1) - 900) < 0.001);
});

test('unknown tones fail loudly', () => {
  assert.throws(() => frequencyAt('nope', 0), /Unknown siren tone/);
  assert.throws(() => describeTone('nope'), /Unknown siren tone/);
});
