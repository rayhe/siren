import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Channel } from '../src/dsp/channel.js';
import { SirenCore, BLOCK } from '../src/dsp/core.js';
import { Speaker, SPEAKER_CEILING } from '../src/dsp/speaker.js';
import { renderTone, encodeWav } from '../src/dsp/render.js';
import { DEFAULT_TONES, TONE_ORDER, cyclePeriod } from '../src/dsp/tones.js';
import { estimateFrequency, rms, peak } from './helpers.js';

const SR = 48000;
const T = DEFAULT_TONES;
const seconds = (s) => Math.round(s * SR);

function run(channel, s) {
  const out = new Float32Array(seconds(s));
  channel.process(out, 0, out.length);
  return out;
}

const largestStep = (x) => {
  let max = 0;
  for (let i = 1; i < x.length; i++) max = Math.max(max, Math.abs(x[i] - x[i - 1]));
  return max;
};

test('a silent channel outputs exact silence', () => {
  const out = run(new Channel(SR), 0.05);
  assert.equal(peak(out), 0);
});

test('hi-lo plays its two pitches', () => {
  const ch = new Channel(SR);
  ch.setBase(T.hilo1);
  const out = run(ch, 1);
  // First half second is the high tone, second half the low tone.
  const hi = estimateFrequency(out.subarray(seconds(0.05), seconds(0.45)), SR);
  const lo = estimateFrequency(out.subarray(seconds(0.55), seconds(0.95)), SR);
  assert.ok(Math.abs(hi - T.hilo1.hi) < 2, `high tone measured ${hi}`);
  assert.ok(Math.abs(lo - T.hilo1.lo) < 2, `low tone measured ${lo}`);
});

test('output is bounded and has no DC offset', () => {
  for (const id of ['wail', 'yelp', 'hyperyelp1', 'hilo1']) {
    const ch = new Channel(SR);
    ch.setBase(T[id]);
    const out = run(ch, 1);
    assert.ok(peak(out) < 1.5, `${id} peak ${peak(out)}`);
    const mean = out.reduce((a, b) => a + b, 0) / out.length;
    assert.ok(Math.abs(mean) < 0.02, `${id} mean ${mean}`);
  }
});

test('starting and stopping fade instead of clicking', () => {
  const ch = new Channel(SR);
  ch.setBase(T.hilo1);
  const start = run(ch, 0.02);
  assert.ok(Math.abs(start[0]) < 0.01, 'starts from silence');
  run(ch, 0.2);
  ch.setBase(null);
  const stop = run(ch, 0.08);
  assert.ok(rms(stop, 0, seconds(0.002)) > 0.1, 'still fading right after the stop');
  assert.equal(peak(stop, seconds(0.06)), 0, 'exactly silent 60 ms after stopping');
  assert.equal(ch.audible, false);
});

test('switching tones keeps the oscillator phase continuous', () => {
  const sine = (tone) => ({ ...tone, wave: 'sine' });
  const ch = new Channel(SR);
  ch.setBase(sine(T.wail));
  run(ch, 0.7);
  ch.setBase(sine(T.yelp));
  const after = run(ch, 0.01);
  // A 1.5 kHz sine moves at most ~0.2 per sample at 48 kHz; a phase reset
  // would show up as a much larger jump.
  assert.ok(largestStep(after) < 0.25, `largest step ${largestStep(after)}`);
});

test('override beats manual beats base, and each hands back', () => {
  const ch = new Channel(SR);
  ch.setBase(T.wail);
  run(ch, 0.1);
  assert.equal(ch.source, 'base');

  ch.setManual(T.manual, true);
  run(ch, 0.1);
  assert.equal(ch.source, 'manual');

  ch.setOverride(T.airhorn);
  run(ch, 0.1);
  assert.equal(ch.source, 'override');
  assert.equal(ch.toneId, 'airhorn');

  ch.setOverride(null);
  run(ch, 0.01);
  assert.equal(ch.source, 'manual');

  ch.setManual(null, false);
  run(ch, T.manual.fallS + 0.5);
  assert.equal(ch.source, 'base');
  assert.equal(ch.toneId, 'wail');
});

test('manual climbs to the top, holds, and coasts down to silence', () => {
  const ch = new Channel(SR);
  ch.setManual(T.manual, true);
  run(ch, 0.05);
  assert.ok(ch.freq < T.manual.lo * 1.2, 'starts near the bottom');

  run(ch, T.manual.riseS + 0.1);
  assert.ok(Math.abs(ch.freq - T.manual.hi) < 1, `reaches the top, got ${ch.freq}`);
  run(ch, 1);
  assert.ok(Math.abs(ch.freq - T.manual.hi) < 1, 'holds at the top');

  ch.setManual(null, false);
  run(ch, T.manual.fallS / 2);
  const mid = ch.freq;
  assert.ok(mid < T.manual.hi && mid > T.manual.lo, 'coasting down');
  assert.equal(ch.manualActive, true);

  run(ch, T.manual.fallS / 2 + 0.2);
  assert.equal(ch.manualActive, false);
  assert.equal(ch.audible, false, 'silent with no base tone to return to');
});

test('pressing manual again mid-coast climbs from the current pitch', () => {
  const ch = new Channel(SR);
  ch.setManual(T.manual, true);
  run(ch, T.manual.riseS + 0.1);
  ch.setManual(null, false);
  run(ch, 1);
  const before = ch.freq;
  ch.setManual(null, true);
  run(ch, 0.02);
  assert.ok(ch.freq >= before && ch.freq < before * 1.1, `${before} -> ${ch.freq}`);
});

test('manual pressed over a live tone starts from that pitch', () => {
  const ch = new Channel(SR);
  ch.setBase(T.hilo1);
  run(ch, 0.2); // sounding 880 Hz
  ch.setManual(T.manual, true);
  run(ch, 0.005);
  assert.ok(Math.abs(ch.freq - T.hilo1.hi) < 30, `started at ${ch.freq}`);
});

test('a muted channel is silent but keeps time', () => {
  const ch = new Channel(SR);
  ch.setBase(T.wail);
  ch.muted = true;
  const out = run(ch, 0.5);
  assert.equal(peak(out), 0);
  assert.equal(ch.baseN, SR / 2);
});

test('speaker model rejects lows, favours 1-3 kHz and never exceeds its ceiling', () => {
  const spk = new Speaker(SR);
  assert.ok(spk.response(100) < 0.05 * spk.response(1500), 'deep bass is gone');
  assert.ok(spk.response(1500) > spk.response(500), 'mid peak');
  assert.ok(spk.response(10000) < 0.3 * spk.response(1500), 'highs roll off');
  let max = 0;
  for (let i = 0; i < SR / 10; i++) max = Math.max(max, Math.abs(spk.process(i % 40 < 20 ? 50 : -50)));
  assert.ok(max <= SPEAKER_CEILING + 1e-9);
});

test('core: volume scales output and the result never clips', () => {
  const core = new SirenCore(SR);
  const l = new Float32Array(SR);
  const r = new Float32Array(SR);
  core.apply({ base: [T.yelp, null], volume: 1 });
  core.process(l, r, SR);
  const loud = rms(l, SR / 2);
  assert.ok(peak(l) <= 1);
  assert.ok(loud > 0.1);

  core.apply({ volume: 0.25 });
  core.process(l, r, SR);
  const quiet = rms(l, SR / 2);
  assert.ok(Math.abs(quiet / loud - 0.25) < 0.03, `ratio ${quiet / loud}`);
});

test('core: mono mix by default, primary left and secondary right when split', () => {
  const core = new SirenCore(SR);
  const l = new Float32Array(SR / 2);
  const r = new Float32Array(SR / 2);
  core.apply({ dual: true, base: [T.hilo1, T.hyperlo1], volume: 1 });
  core.process(l, r, l.length);
  assert.deepEqual(l, r, 'mono mix is identical on both sides');

  core.apply({ split: true });
  core.process(l, r, l.length);
  let diff = 0;
  for (let i = 0; i < l.length; i++) diff = Math.max(diff, Math.abs(l[i] - r[i]));
  assert.ok(diff > 0.2, 'sides differ when split');
});

test('core: the secondary tone needs the dual switch', () => {
  const core = new SirenCore(SR);
  const l = new Float32Array(SR / 4);
  const r = new Float32Array(SR / 4);
  core.apply({ dual: false, base: [T.wail, T.yelp], volume: 1 });
  core.process(l, r, l.length);
  assert.deepEqual(core.status().tone, ['wail', null]);
});

test('core: air horn ducks the secondary tone, then it returns', () => {
  const core = new SirenCore(SR);
  const l = new Float32Array(SR / 4);
  const r = new Float32Array(SR / 4);
  core.apply({ dual: true, base: [T.wail, T.yelp], volume: 1 });
  core.process(l, r, l.length);
  assert.deepEqual(core.status().tone, ['wail', 'yelp']);

  core.apply({ override: T.airhorn });
  core.process(l, r, l.length);
  assert.deepEqual(core.status().tone, ['airhorn', null]);

  core.apply({ override: null });
  core.process(l, r, l.length);
  assert.deepEqual(core.status().tone, ['wail', 'yelp']);
});

test('core: the microphone silences every tone and passes voice through', () => {
  const core = new SirenCore(SR);
  const n = SR / 2;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  const mic = new Float32Array(n);

  core.apply({ base: [T.wail, null], aux: 'pa', volume: 1 });
  core.process(l, r, n, mic);
  assert.ok(rms(l, n / 2) < 1e-4, 'silent mic means silence, not siren');
  assert.equal(core.status().aux, 'pa');
  assert.deepEqual(core.status().tone, [null, null]);

  for (let i = 0; i < n; i++) mic[i] = 0.3 * Math.sin((2 * Math.PI * 1000 * i) / SR);
  core.process(l, r, n, mic);
  assert.ok(rms(l, n / 2) > 0.05, 'voice comes through');
  const f = estimateFrequency(l.subarray(n / 2), SR);
  assert.ok(Math.abs(f - 1000) < 5, `voice pitch preserved, got ${f}`);

  core.apply({ aux: 'none' });
  core.process(l, r, n, mic);
  assert.deepEqual(core.status().tone, ['wail', null], 'the tone returns');
});

test('core: telemetry reports one pitch per block', () => {
  const core = new SirenCore(SR);
  core.telemetry = true;
  const n = BLOCK * 40;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  core.apply({ base: [T.hilo1, null] });
  core.process(l, r, n);
  const t = core.drainTelemetry();
  assert.equal(t.f0.length, 40);
  assert.equal(t.f1.length, 40);
  assert.equal(t.f0[39], T.hilo1.hi);
  assert.equal(t.f1[39], 0);
  assert.equal(core.drainTelemetry().f0.length, 0, 'drained');
  assert.equal(core.telemetryRate, SR / BLOCK);
});

test('render: repeating tones come back as seamless loops', () => {
  for (const id of ['wail', 'yelp', 'hilo1', 'hyperyelp1', 'hyperlo1', 'alarm']) {
    const tone = T[id];
    const { samples, sampleRate, loop } = renderTone(tone, { cycles: 2, minSeconds: 0 });
    assert.equal(loop, true);
    const cycle = Math.round(cyclePeriod(tone) * sampleRate);
    assert.equal(samples.length, cycle * 2, `${id} is a whole number of cycles`);
    assert.ok(Math.abs(peak(samples) - 0.89) < 1e-3, `${id} is normalised`);
    // Seamless: the second cycle repeats the first, so the wrap is just another sample step.
    let worst = 0;
    for (let i = 0; i < cycle; i++) worst = Math.max(worst, Math.abs(samples[i] - samples[i + cycle]));
    assert.ok(worst < 0.02, `${id} cycles differ by ${worst}`);
  }
});

test('render: one-shot tones are faded at both ends', () => {
  for (const id of ['airhorn', 'manual']) {
    const { samples, loop } = renderTone(T[id]);
    assert.equal(loop, false);
    assert.ok(Math.abs(samples[0]) < 1e-3);
    assert.ok(Math.abs(samples[samples.length - 1]) < 1e-3);
    assert.ok(rms(samples) > 0.05);
  }
});

test('render: every tone renders without NaN', () => {
  for (const id of TONE_ORDER) {
    const { samples } = renderTone(T[id], { cycles: 1, minSeconds: 0, seconds: 0.2, holdSeconds: 0.2 });
    assert.ok(samples.every(Number.isFinite), id);
  }
});

test('encodeWav writes a valid 16-bit PCM header and samples', () => {
  const wav = encodeWav([Float32Array.of(0, 1, -1, 0.5), Float32Array.of(0, 0, 0, 0)], 44100);
  const v = new DataView(wav);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  assert.equal(tag(0), 'RIFF');
  assert.equal(tag(8), 'WAVE');
  assert.equal(tag(12), 'fmt ');
  assert.equal(tag(36), 'data');
  assert.equal(wav.byteLength, 44 + 4 * 2 * 2);
  assert.equal(v.getUint32(4, true), wav.byteLength - 8);
  assert.equal(v.getUint16(20, true), 1);
  assert.equal(v.getUint16(22, true), 2);
  assert.equal(v.getUint32(24, true), 44100);
  assert.equal(v.getUint32(28, true), 44100 * 4);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(v.getUint32(40, true), 16);
  assert.equal(v.getInt16(44, true), 0);
  assert.equal(v.getInt16(48, true), 32767);
  assert.equal(v.getInt16(52, true), -32768);
  assert.equal(v.getInt16(56, true), 16384);
});
