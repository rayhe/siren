import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Channel, LOW_DIVIDE } from '../src/dsp/channel.js';
import { SirenCore, BLOCK } from '../src/dsp/core.js';
import { Speaker, SPEAKER_CEILING } from '../src/dsp/speaker.js';
import { passBy, passOptions, SPEED_OF_SOUND } from '../src/dsp/passby.js';
import { renderTone, renderPassBy, encodeWav } from '../src/dsp/render.js';
import { DEFAULT_TONES, TONE_ORDER, cyclePeriod, manualFreq, hornPeriod } from '../src/dsp/tones.js';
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
  const half = cyclePeriod(T.hilo1) / 2;
  const out = run(ch, half * 2);
  // The first half of the cycle is the high tone, the second half the low tone.
  const hi = estimateFrequency(out.subarray(seconds(0.05), seconds(half - 0.05)), SR);
  const lo = estimateFrequency(out.subarray(seconds(half + 0.05), seconds(half * 2 - 0.05)), SR);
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

test('the manual ramp follows the measured gesture', () => {
  // The audio thread integrates the ramp; manualFreq() is its closed form.
  const ch = new Channel(SR);
  ch.setManual(T.manual, true);
  run(ch, 0.48);
  assert.ok(Math.abs(ch.freq - manualFreq(T.manual, 0.48, 0.48)) < 2, `after 0.48 s: ${ch.freq}`);
  ch.setManual(null, false);
  run(ch, 0.5);
  assert.ok(Math.abs(ch.freq - manualFreq(T.manual, 0.48, 0.98)) < 2, `0.5 s into the coast: ${ch.freq}`);
});

test('a manual coast hands back at the bottom of the base tone, not below it', () => {
  const ch = new Channel(SR);
  ch.setBase(T.wail);
  run(ch, 0.5);
  ch.setManual(T.manual, true);
  run(ch, 0.3);
  ch.setManual(null, false);
  let lowest = Infinity;
  for (let i = 0; i < 400 && ch.manualActive; i++) {
    run(ch, 0.01);
    if (ch.manualActive) lowest = Math.min(lowest, ch.freq);
  }
  assert.equal(ch.manualActive, false);
  assert.ok(lowest >= T.wail.lo - 5, `coasted down to ${lowest}`);
  assert.equal(ch.source, 'base');
  assert.ok(Math.abs(ch.freq - T.wail.lo) < 15, `resumed at ${ch.freq}`);
});

test('air horn repeats its four-pitch round trip', () => {
  const ch = new Channel(SR);
  ch.setOverride(T.airhorn);
  const out = run(ch, 1);
  // Sixteen cycles per round trip, whatever the pitches in it.
  const cycles = T.airhorn.halves.reduce((a, b) => a + b, 0) / 2;
  const measured = estimateFrequency(out.subarray(seconds(0.1)), SR);
  assert.ok(Math.abs(measured - cycles / hornPeriod(T.airhorn)) < 2, `average pitch ${measured}`);
  // One round trip later the wave is the same again.
  const lag = hornPeriod(T.airhorn) * SR;
  let diff = 0;
  let count = 0;
  for (let i = seconds(0.2); i < seconds(0.8); i++) {
    const j = i + lag * 10; // ten round trips land within a fraction of a sample
    const a = Math.floor(j);
    const later = out[a] + (out[a + 1] - out[a]) * (j - a);
    diff += Math.abs(out[i] - later);
    count++;
  }
  assert.ok(diff / count < 0.12, `mean difference ${diff / count}`);
});

test('the low voice plays the same pattern an octave down, on its own output', () => {
  const plain = new Channel(SR);
  plain.setBase(T.hilo1);
  const dry = run(plain, 0.4);

  const ch = new Channel(SR);
  ch.low = true;
  ch.setBase(T.hilo1);
  const out = new Float32Array(seconds(0.4));
  const low = new Float32Array(seconds(0.4));
  ch.process(out, 0, out.length, low);

  assert.deepEqual(out, dry, 'the main voice is untouched');
  const f = estimateFrequency(low.subarray(seconds(0.05)), SR);
  assert.ok(Math.abs(f - T.hilo1.hi / LOW_DIVIDE) < 1, `low voice at ${f} Hz`);
  assert.equal(LOW_DIVIDE, 2);

  const horn = new Channel(SR);
  horn.low = true;
  horn.setOverride(T.airhorn);
  horn.process(out, 0, out.length, low);
  assert.equal(peak(low), 0, 'the horn has no low voice');
});

test('pitch shifts what is heard but not what the amplifier reports', () => {
  const ch = new Channel(SR);
  ch.pitch = 1.05;
  ch.setBase(T.hilo1);
  const out = run(ch, 0.4);
  const heard = estimateFrequency(out.subarray(seconds(0.05)), SR);
  assert.ok(Math.abs(heard - T.hilo1.hi * 1.05) < 2, `heard ${heard}`);
  assert.equal(ch.freq, T.hilo1.hi);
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

test('speaker drive adds edge without adding much level', () => {
  const level = (drive) => {
    const core = new SirenCore(SR);
    core.apply({ volume: 1, drive, base: [T.hilo1, null] });
    core.volumeNow = 1;
    const l = new Float32Array(seconds(0.4));
    core.process(l, new Float32Array(l.length), l.length);
    const tail = l.subarray(seconds(0.1));
    return { rms: rms(tail), peak: peak(tail), crest: peak(tail) / rms(tail) };
  };
  const clean = level(0);
  const normal = level(0.25);
  const hard = level(1);
  assert.ok(hard.crest < normal.crest && normal.crest < clean.crest, 'more drive squares the wave off');
  assert.ok(hard.peak <= SPEAKER_CEILING + 1e-9 && clean.peak <= SPEAKER_CEILING + 1e-9);
  const db = 20 * Math.log10(hard.rms / clean.rms);
  assert.ok(Math.abs(db) < 6, `full drive is ${db.toFixed(1)} dB from clean`);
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

test('core: the low voice adds energy below the horn and keeps the peak in check', () => {
  const render = (low) => {
    const core = new SirenCore(SR);
    core.apply({ volume: 1, low, base: [T.hilo1, null] });
    core.volumeNow = 1;
    const l = new Float32Array(seconds(0.5));
    const r = new Float32Array(l.length);
    core.process(l, r, l.length);
    return { l, r };
  };
  // Energy at one frequency (Goertzel).
  const at = (x, f) => {
    const w = (2 * Math.PI * f) / SR;
    let s1 = 0;
    let s2 = 0;
    for (let i = seconds(0.1); i < x.length; i++) {
      const s0 = x[i] + 2 * Math.cos(w) * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    return Math.sqrt(s1 * s1 + s2 * s2 - 2 * Math.cos(w) * s1 * s2);
  };
  const off = render(false);
  const on = render(true);
  const lowF = T.hilo1.hi / LOW_DIVIDE;
  assert.ok(at(on.l, lowF) > 50 * at(off.l, lowF), 'low fundamental appears');
  assert.ok(peak(on.l) <= SPEAKER_CEILING + 0.02, `peak ${peak(on.l)}`);
  assert.deepEqual(on.l, on.r, 'woofers sit in the middle');
});

test('core: street echo leaves a tail; without it a stop is silent at once', () => {
  const tailAfterStop = (echo) => {
    const core = new SirenCore(SR);
    core.apply({ volume: 1, echo, base: [T.yelp, null] });
    core.volumeNow = 1;
    const l = new Float32Array(seconds(0.5));
    const r = new Float32Array(l.length);
    core.process(l, r, l.length);
    core.apply({ base: [null, null] });
    const tl = new Float32Array(seconds(0.3));
    const tr = new Float32Array(tl.length);
    core.process(tl, tr, tl.length);
    return { tl, tr, l, r };
  };
  const dry = tailAfterStop(false);
  assert.ok(peak(dry.tl, seconds(0.06)) < 1e-6, 'only the filters ringing down');
  const wet = tailAfterStop(true);
  assert.ok(rms(wet.tl, seconds(0.06), seconds(0.16)) > 0.005, 'reflections ring on');
  assert.ok(peak(wet.l) < 1 && peak(wet.r) < 1);
  assert.notDeepEqual(wet.l, wet.r, 'reflections differ between the ears');
});

test('passBy: pitch drops through the pass, level peaks at the closest point', () => {
  const o = passOptions({ speed: 30, distance: 5, seconds: 10 });
  const start = passBy(0, o);
  const mid = passBy(5, o);
  const end = passBy(10, o);
  // Far away the full speed is along the line of sight.
  assert.ok(Math.abs(start.pitch - SPEED_OF_SOUND / (SPEED_OF_SOUND - 30)) < 0.001, `approach ${start.pitch}`);
  assert.ok(Math.abs(end.pitch - SPEED_OF_SOUND / (SPEED_OF_SOUND + 30)) < 0.001, `recede ${end.pitch}`);
  assert.equal(mid.pitch, 1);
  assert.equal(mid.gain, 1);
  assert.ok(start.gain < 0.05 && end.gain < 0.05);
  assert.ok(start.pan < -0.99 && Math.abs(mid.pan) < 1e-12 && end.pan > 0.99);
  for (let t = 0.1; t <= 10; t += 0.1) assert.ok(passBy(t, o).pitch < passBy(t - 0.1, o).pitch, 'pitch only falls');

  const safe = passOptions({ speed: 1e9, distance: -3, seconds: 'x' });
  assert.ok(safe.speed < SPEED_OF_SOUND / 2 && safe.distance >= 1 && safe.seconds === 9);
});

test('core: a drive-by bends the pitch, swings left to right, then lets go', () => {
  const steady = { ...T.hilo1, cpm: 4 }; // stays on its high pitch for the whole test
  const core = new SirenCore(SR);
  core.apply({ volume: 1, base: [steady, null] });
  core.volumeNow = 1;
  const settle = new Float32Array(seconds(0.3));
  core.process(settle, new Float32Array(settle.length), settle.length);

  core.apply({ pass: { speed: 30, distance: 5, seconds: 4 } });
  const l = new Float32Array(seconds(4));
  const r = new Float32Array(l.length);
  core.process(l, r, l.length);
  assert.equal(core.passProgress, -1, 'finished');

  const window = (from) => [seconds(from), seconds(from + 0.2)];
  const early = estimateFrequency(l.subarray(...window(0.3)), SR);
  const late = estimateFrequency(r.subarray(...window(3.6)), SR);
  assert.ok(early > steady.hi * 1.06, `approaching: ${early}`);
  assert.ok(late < steady.hi * 0.94 && late > steady.hi * 0.9, `receding: ${late}`);
  assert.ok(rms(l, ...window(0.5)) > 2 * rms(r, ...window(0.5)), 'starts on the left');
  assert.ok(rms(r, ...window(3.3)) > 2 * rms(l, ...window(3.3)), 'ends on the right');
  assert.ok(rms(l, ...window(1.9)) > 5 * rms(l, ...window(0.2)), 'loudest in the middle');

  // Afterwards level, balance and pitch come back.
  const after = new Float32Array(seconds(1.5));
  const afterR = new Float32Array(after.length);
  core.process(after, afterR, after.length);
  assert.equal(core.passPitch, 1);
  assert.equal(core.passGain, 1);
  assert.deepEqual(after.subarray(seconds(1.2)), afterR.subarray(seconds(1.2)));

  core.apply({ pass: { seconds: 5 } });
  core.process(settle, new Float32Array(settle.length), settle.length);
  assert.ok(core.passProgress > 0 && core.passProgress < 0.1);
  core.apply({ pass: null });
  assert.equal(core.passProgress, -1, 'can be cancelled');
});

test('render: a drive-by is stereo, bounded and moves left to right', () => {
  const { left, right, seconds: length, sampleRate } = renderPassBy(T.yelp, { seconds: 3, speed: 25 });
  assert.equal(sampleRate, SR);
  assert.equal(left.length, seconds(3));
  assert.equal(right.length, left.length);
  assert.equal(length, 3);
  assert.ok(left.every(Number.isFinite) && right.every(Number.isFinite));
  assert.ok(Math.abs(Math.max(peak(left), peak(right)) - 0.89) < 1e-3);
  assert.ok(rms(left, 0, seconds(1)) > rms(right, 0, seconds(1)));
  assert.ok(rms(right, seconds(2)) > rms(left, seconds(2)));
  assert.ok(Math.abs(left[0]) < 1e-3 && Math.abs(right[right.length - 1]) < 1e-3);
  for (const id of ['airhorn', 'manual', 'alarm']) {
    const out = renderPassBy(T[id], { seconds: 2 });
    assert.ok(rms(out.left) > 0.001, `${id} renders`);
  }
});

test('render: sound switches reach the renderer', () => {
  const plain = renderTone(T.yelp, { cycles: 2, minSeconds: 0 });
  const low = renderTone(T.yelp, { cycles: 2, minSeconds: 0, low: true });
  const raw = renderTone(T.yelp, { cycles: 2, minSeconds: 0, speaker: false });
  assert.notDeepEqual(low.samples, plain.samples);
  assert.notDeepEqual(raw.samples, plain.samples);
  assert.ok(low.samples.every(Number.isFinite));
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
