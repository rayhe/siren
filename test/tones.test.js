import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_TONES, TONE_ORDER, LATCHABLE, MEASURED, LIMITS,
  toneFreq, manualFreq, cyclePeriod, hornPeriod, describeTone, sanitizeTone, shape, defaultTones,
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
    assert.deepEqual(sanitizeTone(tone), JSON.parse(JSON.stringify(tone)), `${id} survives sanitizing unchanged`);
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

test('the measured defaults are the fitted values', () => {
  // docs/measurements.md is the source for these; change both together.
  const T = DEFAULT_TONES;
  const pick = (id, ...keys) => keys.map((k) => T[id][k]);
  assert.deepEqual(pick('wail', 'lo', 'hi', 'cpm', 'rise'), [590, 1660, 12.8, 0.42]);
  assert.deepEqual(pick('yelp', 'lo', 'hi', 'cpm', 'rise'), [590, 1665, 197, 0.51]);
  assert.deepEqual(pick('hyperyelp1', 'lo', 'hi', 'cpm', 'rise'), [560, 1700, 394, 0.525]);
  assert.deepEqual(pick('hyperyelp2', 'lo', 'hi', 'cpm', 'rise'), [580, 1685, 263.5, 0.52]);
  assert.deepEqual(pick('hilo1', 'lo', 'hi', 'cpm'), [843, 1265, 49.4]);
  assert.deepEqual(pick('hilo2', 'lo', 'hi', 'cpm'), [721, 1010, 40.8]);
  assert.deepEqual(pick('hyperlo1', 'lo', 'hi', 'cpm'), [841, 1261, 98.5]);
  assert.deepEqual(pick('hyperlo2', 'lo', 'hi', 'cpm'), [723, 1012, 81.8]);
  assert.deepEqual([...T.airhorn.steps], [846, 632, 1676, 1266]);
  assert.deepEqual([...T.airhorn.halves], [6, 5, 12, 9]);
  assert.equal(MEASURED.length, 10);
  assert.ok(!MEASURED.includes('lowyelp') && !MEASURED.includes('alarm'));
});

test('air horn steps through its pitches, a fixed number of half-cycles each', () => {
  const tone = DEFAULT_TONES.airhorn;
  const period = hornPeriod(tone);
  assert.ok(Math.abs(1 / period - 68.3) < 0.2, `round trip ${1 / period} Hz`);
  assert.equal(cyclePeriod(tone), null, 'a horn is a blast, not a loop');

  // Walk one round trip and count how long each pitch lasts.
  const dt = 1e-6;
  const held = new Map();
  for (let t = dt / 2; t < period; t += dt) {
    const f = toneFreq(tone, t);
    held.set(f, (held.get(f) || 0) + dt);
  }
  assert.deepEqual([...held.keys()], [...tone.steps], 'pitches come in order');
  tone.steps.forEach((f, i) => {
    const halves = held.get(f) * 2 * f;
    assert.ok(Math.abs(halves - tone.halves[i]) < 0.02, `${f} Hz lasts ${halves} half-cycles`);
  });
  assert.equal(toneFreq(tone, period * 3 + 1e-5), tone.steps[0], 'repeats');
});

test('shape is a straight line at k = 0, bows upward for k > 0 and sags for k < 0', () => {
  assert.equal(shape(0.5, 0), 0.5);
  assert.ok(shape(0.5, 2) > 0.5);
  assert.ok(shape(0.5, -2) < 0.5);
  for (const k of [2, -2]) {
    assert.ok(Math.abs(shape(0, k)) < 1e-12);
    assert.ok(Math.abs(shape(1, k) - 1) < 1e-12);
  }
});

test('wail falls in a straighter line than it rises', () => {
  // Measured: the rise flattens toward the top, the fall is nearly straight in pitch.
  const tone = DEFAULT_TONES.wail;
  const period = cyclePeriod(tone);
  const pos = (t) => Math.log(toneFreq(tone, t) / tone.lo) / Math.log(tone.hi / tone.lo);
  const midRise = pos(period * tone.rise * 0.5);
  const midFall = pos(period * (tone.rise + (1 - tone.rise) * 0.5));
  assert.ok(midRise > 0.7, `halfway up the rise the pitch is at ${midRise}`);
  assert.ok(Math.abs(midFall - 0.5) < 0.06, `halfway down the fall the pitch is at ${midFall}`);
});

test('manual gesture: climbs while held, coasts down after release, then stops', () => {
  const tone = DEFAULT_TONES.manual;
  assert.equal(manualFreq(tone, 1, 0), tone.lo);
  assert.ok(manualFreq(tone, 1, 0.5) > manualFreq(tone, 1, 0.25));
  assert.ok(Math.abs(manualFreq(tone, 10, tone.riseS) - tone.hi) < 0.01, 'reaches the top after the climb time');
  assert.equal(manualFreq(tone, 10, 5), tone.hi, 'holds at the top');
  const atRelease = manualFreq(tone, 0.48, 0.48);
  assert.ok(atRelease > 850 && atRelease < 940, `a 0.48 s press reaches ${atRelease} Hz, as in the measured clip`);
  assert.ok(Math.abs(manualFreq(tone, 0.48, 0.4801) - atRelease) < 1, 'no jump at release');
  assert.ok(manualFreq(tone, 0.48, 0.9) < atRelease);
  assert.equal(manualFreq(tone, 0.48, 0.48 + tone.fallS), 0, 'silent after the coast');
});

test('sanitizeTone repairs a damaged horn', () => {
  const t = sanitizeTone({ id: 'airhorn', steps: [900, 'x', 1e9], halves: [0, 4.4] });
  assert.deepEqual(t.steps, [900, DEFAULT_TONES.airhorn.steps[1], LIMITS.fMax]);
  assert.deepEqual(t.halves, [1, 4, DEFAULT_TONES.airhorn.halves[2]]);
  assert.deepEqual(sanitizeTone({ id: 'airhorn', steps: 'nope' }).steps, [...DEFAULT_TONES.airhorn.steps]);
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
  const original = DEFAULT_TONES.wail.lo;
  const a = defaultTones();
  a.wail.lo = 1;
  a.airhorn.steps[0] = 1;
  assert.equal(DEFAULT_TONES.wail.lo, original);
  assert.equal(defaultTones().wail.lo, original);
  assert.equal(defaultTones().airhorn.steps[0], DEFAULT_TONES.airhorn.steps[0]);
});
