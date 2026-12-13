#!/usr/bin/env node
/**
 * Measure the pitch pattern of a siren recording, and optionally score one of
 * this project's tones against it.
 *
 *   ffmpeg -i clip.mp3 -ac 1 -ar 48000 -f f32le clip.f32
 *   node tools/measure.mjs clip.f32            # what is in the clip
 *   node tools/measure.mjs clip.f32 wail       # ... and how well `wail` fits it
 *   node tools/measure.mjs clip.f32 wail 2.6   # ... ignoring the first 2.6 s
 *
 * Input is raw mono 32-bit float PCM at 48 kHz. Nothing is written; the
 * numbers go to stdout. This is how docs/measurements.md was produced.
 */

import fs from 'node:fs';
import { DEFAULT_TONES, toneFreq, cyclePeriod } from '../src/dsp/tones.js';

const SR = 48000;
const HOP = 0.002; // seconds between pitch estimates
const WINDOW = 0.012;
const F_MIN = 280;
const F_MAX = 2400;

function load(path) {
  const bytes = fs.readFileSync(path);
  const out = new Float32Array(Math.floor(bytes.length / 4));
  for (let i = 0; i < out.length; i++) out[i] = bytes.readFloatLE(i * 4);
  return out;
}

/** YIN pitch estimate for one window: { f, confidence 0..1 }. */
function yin(x, start, size, minLag, maxLag) {
  const d = new Float64Array(maxLag + 2);
  d[0] = 1;
  let running = 0;
  for (let lag = 1; lag <= maxLag + 1; lag++) {
    let sum = 0;
    for (let i = 0; i < size; i++) {
      const v = x[start + i] - x[start + i + lag];
      sum += v * v;
    }
    running += sum;
    d[lag] = (sum * lag) / (running || 1);
  }
  let lag = -1;
  for (let t = minLag; t <= maxLag; t++) {
    if (d[t] < 0.12) {
      while (t + 1 <= maxLag && d[t + 1] < d[t]) t++;
      lag = t;
      break;
    }
  }
  if (lag < 0) {
    lag = minLag;
    for (let t = minLag; t <= maxLag; t++) if (d[t] < d[lag]) lag = t;
  }
  const curve = d[lag - 1] - 2 * d[lag] + d[lag + 1];
  const shift = curve ? (0.5 * (d[lag - 1] - d[lag + 1])) / curve : 0;
  return { f: SR / (lag + shift), confidence: 1 - d[lag] };
}

/** Pitch track of the confidently pitched, loud-enough frames: [{ t, f }]. */
function track(x) {
  const size = Math.round(WINDOW * SR);
  const hop = Math.round(HOP * SR);
  const minLag = Math.floor(SR / F_MAX);
  const maxLag = Math.ceil(SR / F_MIN);
  const frames = [];
  for (let s = 0; s + size + maxLag + 2 < x.length; s += hop) {
    let energy = 0;
    for (let i = 0; i < size; i++) energy += x[s + i] * x[s + i];
    frames.push({ t: (s + size / 2) / SR, level: Math.sqrt(energy / size), ...yin(x, s, size, minLag, maxLag) });
  }
  const loud = percentile(frames.map((p) => p.level), 0.95) * 0.2;
  const kept = frames.filter((p) => p.level > loud && p.confidence > 0.8);
  // A pitch tracker occasionally lands an octave off for a frame or two where
  // the pitch jumps. A short median filter drops those without moving edges.
  return kept.map((p, i) => {
    const around = kept.slice(Math.max(0, i - 3), i + 4).filter((q) => Math.abs(q.t - p.t) < 0.01);
    return { t: p.t, f: percentile(around.map((q) => q.f), 0.5) };
  });
}

function percentile(values, q) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
}

/** Mean spacing of the times in `at`, by least squares over their index. */
function spacing(at, guess) {
  const k = at.map((t) => Math.round((t - at[0]) / guess));
  const mk = k.reduce((a, b) => a + b, 0) / k.length;
  const mt = at.reduce((a, b) => a + b, 0) / at.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < at.length; i++) {
    num += (k[i] - mk) * (at[i] - mt);
    den += (k[i] - mk) ** 2;
  }
  return den ? num / den : NaN;
}

/** Times at which the track crosses `level` Hz going down. */
function fallsThrough(frames, level) {
  const out = [];
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1];
    const b = frames[i];
    if (b.t - a.t > 0.03 || !(a.f > level && b.f <= level)) continue;
    out.push(a.t + ((a.f - level) / (a.f - b.f)) * (b.t - a.t));
  }
  return out;
}

function describe(frames) {
  const f = frames.map((p) => p.f);
  const lo = percentile(f, 0.02);
  const hi = percentile(f, 0.98);
  console.log(`pitched frames: ${frames.length}; pitch from ${lo.toFixed(0)} to ${hi.toFixed(0)} Hz (2nd to 98th percentile)`);

  // Two-tone or sweep? A two-tone spends nearly all its time at two pitches.
  const near = (target) => f.filter((v) => Math.abs(v / target - 1) < 0.02).length / f.length;
  const q1 = percentile(f, 0.25);
  const q3 = percentile(f, 0.75);
  const mid = Math.sqrt(q1 * q3);
  if (near(q1) + near(q3) > 0.85 && q3 / q1 > 1.1) {
    const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
    const low = mean(f.filter((v) => Math.abs(v / q1 - 1) < 0.02));
    const high = mean(f.filter((v) => Math.abs(v / q3 - 1) < 0.02));
    console.log(`two pitches: ${low.toFixed(1)} and ${high.toFixed(1)} Hz (ratio ${(high / low).toFixed(3)}), high for ${(100 * near(q3) / (near(q1) + near(q3))).toFixed(0)}% of the time`);
  }
  const falls = fallsThrough(frames, mid);
  if (falls.length >= 3) {
    const gaps = falls.slice(1).map((t, i) => t - falls[i]);
    const period = spacing(falls, percentile(gaps, 0.5));
    console.log(`repeats every ${period.toFixed(4)} s = ${(60 / period).toFixed(1)} cycles/min (${falls.length} cycles seen)`);
  } else {
    console.log('too few repeats in the clip to time a cycle');
  }
}

/**
 * RMS pitch error of `tone` against the track, over the best alignment.
 * Frames more than a quarter off (the tracker landing on a subharmonic where
 * the pitch jumps) are counted separately instead of being averaged in.
 */
function score(frames, tone) {
  const nominal = cyclePeriod(tone);
  if (!nominal) {
    console.log(`${tone.id}: only repeating tones can be scored against a pitch track`);
    return;
  }
  const LIMIT = 0.25;
  const points = frames.map((p) => [p.t, Math.log(p.f)]);
  let best = { cost: Infinity };
  for (let stretch = -0.02; stretch <= 0.02001; stretch += 0.001) {
    const period = nominal * (1 + stretch);
    const trial = { ...tone, cpm: 60 / period };
    for (let step = 0; step < 240; step++) {
      const offset = (step / 240) * period;
      let cost = 0;
      let sum = 0;
      let inside = 0;
      for (const [t, logF] of points) {
        const d = Math.abs(Math.log(toneFreq(trial, t + offset)) - logF);
        cost += Math.min(d, LIMIT) ** 2;
        if (d < LIMIT) {
          sum += d * d;
          inside++;
        }
      }
      if (cost < best.cost) best = { cost, period, error: Math.sqrt(sum / Math.max(1, inside)), inside };
    }
  }
  const cents = (1200 * best.error) / Math.LN2;
  const skipped = (100 * (points.length - best.inside)) / points.length;
  console.log(`${tone.id}: RMS pitch error ${(100 * best.error).toFixed(1)}% (${cents.toFixed(0)} cents) at ${(60 / best.period).toFixed(1)} cycles/min; shipped rate is ${tone.cpm}; ${skipped.toFixed(1)}% of frames set aside as tracker glitches`);
}

/** The repeating pattern of half-cycle lengths, for stepped tones like a horn. */
function halfCycles(x) {
  const from = Math.floor(x.length * 0.3);
  const crossings = [];
  for (let i = from; i < x.length - 1 && crossings.length < 2000; i++) {
    if ((x[i] <= 0) !== (x[i + 1] <= 0)) crossings.push(i + x[i] / (x[i] - x[i + 1]));
  }
  const gaps = crossings.slice(1).map((t, i) => t - crossings[i]);
  let best = { diff: Infinity, n: 0 };
  for (let n = 2; n <= 96; n++) {
    let diff = 0;
    let count = 0;
    for (let i = 0; i + n < gaps.length; i++) {
      diff += Math.abs(gaps[i] - gaps[i + n]);
      count++;
    }
    diff /= count;
    if (diff < best.diff * 0.8) best = { diff, n };
  }
  if (best.diff > 0.6) return;
  const pattern = Array.from({ length: best.n }, (_, k) => {
    let sum = 0;
    let count = 0;
    for (let i = k; i < gaps.length; i += best.n) {
      sum += gaps[i];
      count++;
    }
    return sum / count;
  });
  const total = pattern.reduce((a, b) => a + b, 0);
  console.log(`waveform repeats every ${best.n} half-cycles = ${((1000 * total) / SR).toFixed(2)} ms (${(SR / total).toFixed(1)} Hz)`);
  // Pair the half-cycles up, so an uneven duty cycle in the recording cancels.
  const cycles = [];
  for (let i = 0; i + 1 < pattern.length; i += 2) cycles.push(SR / (pattern[i] + pattern[i + 1]));
  console.log(`pitch of each cycle in order: ${cycles.map((f) => f.toFixed(0)).join(' ')} Hz`);
}

const [file, toneId, skip = '0'] = process.argv.slice(2);
if (!file) {
  console.error('usage: node tools/measure.mjs <mono-48k.f32> [tone id] [seconds to skip]');
  process.exit(1);
}
const samples = load(file);
console.log(`${file}: ${(samples.length / SR).toFixed(2)} s`);
const frames = track(samples).filter((p) => p.t >= Number(skip));
if (frames.length > 50) describe(frames);
else console.log('no steady pitch found; looking at the waveform instead');
if (frames.length <= 50 || toneId === 'airhorn') halfCycles(samples);
if (toneId && toneId !== 'airhorn') {
  const tone = DEFAULT_TONES[toneId];
  if (!tone) {
    console.error(`unknown tone id: ${toneId}`);
    process.exit(1);
  }
  score(frames, tone);
}
