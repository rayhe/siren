import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_TONES, TONE_ORDER, LATCHABLE, LIMITS,
  toneFreq, cyclePeriod, describeTone, sanitizeTone, shape, defaultTones,
} from '../src/dsp/tones.js';

const sampleCycle = (tone, steps = 2000) => {
  const period = cyclePeriod(tone);
  return Array.from({ length: steps }, (_, i) => toneFreq(tone, (i / steps) * period));
};

test('every tone in the order list exists and is self-consistent', () => {
  assert.deepEqual([...TONE_ORDER].sort(), Object.keys(DEFAULT_TONES).sort());
  for (const id of TONE_ORDER) {
    const tone = DEFAULT_TONES[id];
    assert.equal(tone.id, id);
    assert.ok(tone.name.length > 0);
    assert.ok(describeTone(tone).length > 0, `${id} has a description`);
    assert.deepEqual(sanitizeTone(tone), { ...tone }, `${id} survives sanitizing unchanged`);
  }
});

test('sweeps stay inside their range and touch both ends', () => {
  for (const id of ['wail', 'yelp', 'hyperyelp1', 'hyperyelp2', 'lowyelp']) {
    const tone = DEFAULT_TONES[id];
    const f = sampleCycle(tone);
    const min = Math.min(...f);
    const max = Math.max(...f);
    assert.ok(min >= tone.lo - 1e-6 && max <= tone.hi + 1e-6, `${id} stays in range`);
    assert.ok(min < tone.lo * 1.02, `${id} reaches its low end`);
    assert.ok(max > tone.hi * 0.98, `${id} reaches its high end`);
    assert.ok(Math.abs(f[0] - tone.lo) < 1, `${id} starts at the bottom`);
  }
});

test('sweeps rise for the rise fraction of the cycle, then fall', () => {
  const tone = DEFAULT_TONES.wail;
  const f = sampleCycle(tone, 1000);
  const top = f.indexOf(Math.max(...f)) / f.length;
  assert.ok(Math.abs(top - tone.rise) < 0.01, `peak at ${top}`);
  for (let i = 1; i < f.length; i++) {
    const rising = i / f.length <= tone.rise;
    assert.ok(rising ? f[i] >= f[i - 1] - 1e-9 : f[i] <= f[i - 1] + 1e-9, `monotonic at ${i}`);
  }
});

test('default rates sit inside the envelopes siren standards describe', () => {
  const { wail, yelp } = DEFAULT_TONES;
  assert.ok(wail.cpm >= 10 && wail.cpm <= 30, 'wail is 10-30 cycles/min');
  assert.ok(yelp.cpm >= 150 && yelp.cpm <= 250, 'yelp is 150-250 cycles/min');
  for (const id of LATCHABLE) {
    const t = DEFAULT_TONES[id];
    assert.ok(t.lo >= 500 && t.hi <= 2000, `${id} stays within 500-2000 Hz`);
  }
});

test('two-tone alternates between exactly two pitches, high first', () => {
  const tone = DEFAULT_TONES.hilo1;
  const f = sampleCycle(tone, 1000);
  assert.deepEqual([...new Set(f)].sort((a, b) => a - b), [tone.lo, tone.hi]);
  assert.equal(f[0], tone.hi);
  assert.equal(f[999], tone.lo);
  assert.equal(f.filter((x) => x === tone.hi).length, 500);
});

test('chirp gates off between chirps', () => {
  const tone = DEFAULT_TONES.alarm;
  assert.ok(toneFreq(tone, 0.01) > 0, 'inside the first chirp');
  assert.equal(toneFreq(tone, 0.1), 0, 'gap after the first chirp');
  assert.ok(toneFreq(tone, 0.14) > 0, 'second chirp');
  assert.equal(toneFreq(tone, 0.7), 0, 'silent for the rest of the period');
  assert.ok(toneFreq(tone, 1.01) > 0, 'repeats');
});

test('air horn settles onto its fundamental', () => {
  const tone = DEFAULT_TONES.airhorn;
  assert.ok(toneFreq(tone, 0) > tone.f);
  assert.ok(Math.abs(toneFreq(tone, 1) - tone.f) < 0.01);
});

test('shape is a straight line at k = 0 and bows upward for k > 0', () => {
  assert.equal(shape(0.5, 0), 0.5);
  assert.ok(shape(0.5, 2) > 0.5);
  assert.ok(Math.abs(shape(0, 2)) < 1e-12);
  assert.ok(Math.abs(shape(1, 2) - 1) < 1e-12);
});

test('sanitizeTone clamps hostile input and keeps identity fields', () => {
  const t = sanitizeTone({
    id: 'wail', name: '<script>', kind: 'horn', lo: -5, hi: 1e9, cpm: 'fast', rise: 7, curve: NaN, wave: 'noise', extra: 1,
  });
  assert.equal(t.name, 'Wail');
  assert.equal(t.kind, 'sweep');
  assert.equal(t.lo, LIMITS.fMin);
  assert.equal(t.hi, LIMITS.fMax);
  assert.equal(t.cpm, DEFAULT_TONES.wail.cpm);
  assert.equal(t.rise, 0.98);
  assert.equal(t.curve, DEFAULT_TONES.wail.curve);
  assert.equal(t.wave, 'square');
  assert.equal('extra' in t, false);
  assert.throws(() => sanitizeTone({ id: 'nope' }));
});

test('sanitizeTone keeps hi above lo', () => {
  const t = sanitizeTone({ id: 'yelp', lo: 1800, hi: 900 });
  assert.ok(t.hi > t.lo);
});

test('defaultTones returns independent copies', () => {
  const a = defaultTones();
  a.wail.lo = 1;
  assert.equal(DEFAULT_TONES.wail.lo, 650);
  assert.equal(defaultTones().wail.lo, 650);
});
