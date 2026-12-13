/**
 * Tone library.
 *
 * Every tone is plain data, so it can be edited live, stored, posted to the
 * audio thread and unit-tested. `toneFreq(tone, t)` is the whole definition of
 * what a tone sounds like: the fundamental in Hz at `t` seconds after the tone
 * started (0 means "gated off").
 *
 * The ten Z3 tones below were fitted to pitch tracks measured from the
 * manufacturer's public sample clips (see docs/measurements.md for the method
 * and the error of each fit). No audio from those clips is included: a tone
 * here is a few numbers and the oscillator makes the sound. Low Yelp and the
 * alarm chirp are this project's own additions.
 */

export const LIMITS = Object.freeze({
  fMin: 200,
  fMax: 3000,
  cpmMin: 4,
  cpmMax: 1200,
});

const sweep = (id, name, lo, hi, cpm, rise, curve, fall) => ({
  id, name, kind: 'sweep', lo, hi, cpm, rise, curve, fall, wave: 'square', duty: 0.5,
});

const twoTone = (id, name, lo, hi, cpm, split = 0.5) => ({
  id, name, kind: 'twotone', lo, hi, cpm, split, wave: 'square', duty: 0.5,
});

export const DEFAULT_TONES = Object.freeze({
  wail: sweep('wail', 'Wail', 590, 1660, 12.8, 0.42, 2.0, -0.2),
  yelp: sweep('yelp', 'Yelp', 590, 1665, 197, 0.51, 1.9, -0.2),
  hyperyelp1: sweep('hyperyelp1', 'Hyper-Yelp 1', 560, 1700, 394, 0.525, 2.1, 0),
  hyperyelp2: sweep('hyperyelp2', 'Hyper-Yelp 2', 580, 1685, 263.5, 0.52, 2.0, -0.2),
  hilo1: twoTone('hilo1', 'Hi-Lo 1', 843, 1265, 49.4),
  hilo2: twoTone('hilo2', 'Hi-Lo 2', 721, 1010, 40.8, 0.52),
  hyperlo1: twoTone('hyperlo1', 'Hyper-Lo 1', 841, 1261, 98.5),
  hyperlo2: twoTone('hyperlo2', 'Hyper-Lo 2', 723, 1012, 81.8, 0.52),
  manual: {
    id: 'manual', name: 'Manual Wail', kind: 'manual',
    lo: 500, hi: 1660, riseS: 1.75, fallS: 2.9, curve: 2.0, fall: 0, wave: 'square', duty: 0.5,
  },
  airhorn: {
    // One square oscillator stepping through four pitches, a fixed number of
    // half-cycles each. The round trip repeats 68 times a second, which is
    // what makes it rasp like a horn instead of ringing like a chord.
    id: 'airhorn', name: 'Air Horn', kind: 'horn',
    steps: Object.freeze([846, 632, 1676, 1266]), halves: Object.freeze([6, 5, 12, 9]),
    wave: 'square', duty: 0.5,
  },
  lowyelp: sweep('lowyelp', 'Low Yelp', 500, 1000, 197, 0.51, 1.9, -0.2),
  alarm: {
    id: 'alarm', name: 'Alarm Chirp', kind: 'chirp',
    lo: 1900, hi: 2500, chirpMs: 70, gapMs: 60, count: 3, periodMs: 1000, wave: 'square', duty: 0.5,
  },
});

/** Display order for pickers: the ten Z3 tones, then this project's extras. */
export const TONE_ORDER = Object.freeze([
  'wail', 'yelp', 'hyperyelp1', 'hyperyelp2', 'hilo1', 'hilo2',
  'hyperlo1', 'hyperlo2', 'manual', 'airhorn', 'lowyelp', 'alarm',
]);

/** Tones fitted to measurements of the public sample clips. */
export const MEASURED = Object.freeze(TONE_ORDER.filter((id) => !['lowyelp', 'alarm'].includes(id)));

/** Tones that can be latched on a tone key (continuous, self-running). */
export const LATCHABLE = Object.freeze(TONE_ORDER.filter((id) => !['manual', 'airhorn', 'alarm'].includes(id)));

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

// Cycle position 0..1. The tiny nudge keeps a boundary that falls exactly on a
// sample from landing on either side of it at random, so every cycle is the
// same length.
const cyclePos = (x) => {
  const y = x + 1e-9;
  return y - Math.floor(y);
};

/**
 * Sweep shaping, 0..1 in and out. k = 0 is a straight line in pitch. A
 * positive k bends the ramp like a charging capacitor (fast at first,
 * flattening toward the target), which is how the measured rises behave; a
 * negative k starts slowly and speeds up.
 */
export function shape(x, k) {
  if (Math.abs(k) < 1e-3) return x;
  return (1 - Math.exp(-k * x)) / (1 - Math.exp(-k));
}

/** Position 0..1 between `lo` and `hi`, interpolated in pitch (log frequency). */
export function pitchLerp(lo, hi, s) {
  return lo * Math.pow(hi / lo, s);
}

/**
 * Fundamental frequency in Hz at time `t` (seconds since the tone started).
 * Returns 0 while the tone is gated off (the gaps of a chirp).
 */
export function toneFreq(tone, t) {
  switch (tone.kind) {
    case 'sweep': {
      const u = cyclePos((t * tone.cpm) / 60);
      const r = clamp(tone.rise, 0.02, 0.98);
      const s = u < r
        ? shape(u / r, tone.curve)
        : 1 - shape((u - r) / (1 - r), tone.fall);
      return pitchLerp(tone.lo, tone.hi, s);
    }
    case 'twotone': {
      const u = cyclePos((t * tone.cpm) / 60);
      return u < tone.split ? tone.hi : tone.lo;
    }
    case 'horn': {
      const { ends, period } = hornTiming(tone);
      const tp = cyclePos(t / period) * period;
      let i = 0;
      while (i < ends.length - 1 && tp >= ends[i]) i++;
      return tone.steps[i];
    }
    case 'chirp': {
      const tp = cyclePos((t * 1000) / tone.periodMs) * tone.periodMs;
      const slot = tone.chirpMs + tone.gapMs;
      const n = Math.floor(tp / slot);
      if (n >= tone.count) return 0;
      const x = (tp - n * slot) / tone.chirpMs;
      if (x >= 1) return 0;
      return pitchLerp(tone.lo, tone.hi, x);
    }
    case 'manual':
      // Driven by the channel's press-and-hold state, not by time.
      return tone.lo;
    default:
      return 0;
  }
}

/**
 * The manual tone as a gesture: pitch `t` seconds after the button goes down,
 * when it is held for `hold` seconds and then released. Returns 0 once the
 * tone has coasted back to the bottom. The audio thread integrates the same
 * curves sample by sample; this closed form is for drawing and for tests.
 */
export function manualFreq(tone, hold, t) {
  if (t < 0) return 0;
  const top = Math.min(1, shape(Math.min(hold, tone.riseS) / tone.riseS, tone.curve));
  if (t <= hold) return pitchLerp(tone.lo, tone.hi, Math.min(1, shape(Math.min(t, tone.riseS) / tone.riseS, tone.curve)));
  // The coast runs down the fall curve starting from wherever the climb got to.
  const fallFrom = fallOffset(top, tone.fall);
  const x = fallFrom + (t - hold) / tone.fallS;
  if (x >= 1) return 0;
  return pitchLerp(tone.lo, tone.hi, 1 - shape(x, tone.fall));
}

// Where on the fall curve (0..1) the position `pos` sits.
function fallOffset(pos, k) {
  const y = 1 - pos;
  if (Math.abs(k) < 1e-3) return y;
  return -Math.log(1 - y * (1 - Math.exp(-k))) / k;
}

// When each step of a horn ends within one round trip, in seconds. Cached per
// tone object, because toneFreq() runs for every sample.
const hornCache = new WeakMap();
function hornTiming(tone) {
  let timing = hornCache.get(tone);
  if (!timing || timing.steps !== tone.steps || timing.halves !== tone.halves) {
    const ends = new Float64Array(tone.steps.length);
    let t = 0;
    for (let i = 0; i < ends.length; i++) {
      t += tone.halves[i] / (2 * tone.steps[i]);
      ends[i] = t;
    }
    timing = { ends, period: t, steps: tone.steps, halves: tone.halves };
    hornCache.set(tone, timing);
  }
  return timing;
}

/** Seconds for one round trip through a horn's pitches. */
export function hornPeriod(tone) {
  return hornTiming(tone).period;
}

/** Seconds per cycle for tones with a pitch pattern that repeats, or null. */
export function cyclePeriod(tone) {
  if (tone.kind === 'sweep' || tone.kind === 'twotone') return 60 / tone.cpm;
  if (tone.kind === 'chirp') return tone.periodMs / 1000;
  return null;
}

/** Lowest and highest fundamental a tone reaches. */
export function toneRange(tone) {
  if (tone.kind === 'horn') return [Math.min(...tone.steps), Math.max(...tone.steps)];
  return [tone.lo, tone.hi];
}

const hz = (f) => Math.round(f).toLocaleString('en-US');

/** One-line, human-readable spec of a tone. */
export function describeTone(tone) {
  switch (tone.kind) {
    case 'sweep':
    case 'twotone': {
      const rate = tone.cpm >= 300
        ? `${(tone.cpm / 60).toFixed(1)} cycles/s`
        : `${Number(tone.cpm.toFixed(tone.cpm < 100 ? 1 : 0))} cycles/min`;
      const join = tone.kind === 'twotone' ? ' / ' : '–';
      return `${hz(tone.lo)}${join}${hz(tone.hi)} Hz · ${rate}`;
    }
    case 'horn': {
      const [lo, hi] = toneRange(tone);
      return `${tone.steps.length} pitches, ${hz(lo)}–${hz(hi)} Hz · ${Math.round(1 / hornPeriod(tone))} Hz rasp`;
    }
    case 'chirp':
      return `${tone.count} chirps · ${hz(tone.lo)}–${hz(tone.hi)} Hz`;
    case 'manual':
      return `${hz(tone.lo)}–${hz(tone.hi)} Hz · hold to climb`;
    default:
      return '';
  }
}

const num = (v, fallback, lo, hi) => {
  const n = typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN;
  return clamp(Number.isFinite(n) ? n : fallback, lo, hi);
};

/**
 * Return a safe copy of `tone`: unknown fields dropped, numbers clamped, and
 * anything missing filled in from the default tone with the same id. Use it on
 * everything that comes from storage or from a user.
 */
export function sanitizeTone(tone, fallback = DEFAULT_TONES[tone?.id]) {
  if (!fallback) throw new Error(`Unknown tone: ${tone?.id}`);
  const src = { ...fallback, ...(tone || {}) };
  const out = {
    id: fallback.id,
    name: fallback.name,
    kind: fallback.kind,
    wave: src.wave === 'sine' ? 'sine' : 'square',
    duty: num(src.duty, fallback.duty, 0.1, 0.9),
  };
  const { fMin, fMax, cpmMin, cpmMax } = LIMITS;
  switch (fallback.kind) {
    case 'sweep':
    case 'twotone': {
      out.lo = num(src.lo, fallback.lo, fMin, fMax - 20);
      out.hi = num(src.hi, fallback.hi, out.lo + 20, fMax);
      out.cpm = num(src.cpm, fallback.cpm, cpmMin, cpmMax);
      if (fallback.kind === 'sweep') {
        out.rise = num(src.rise, fallback.rise, 0.02, 0.98);
        out.curve = num(src.curve, fallback.curve, -4, 6);
        out.fall = num(src.fall, fallback.fall, -4, 6);
      } else {
        out.split = num(src.split, fallback.split, 0.1, 0.9);
      }
      break;
    }
    case 'manual':
      out.lo = num(src.lo, fallback.lo, fMin, fMax - 20);
      out.hi = num(src.hi, fallback.hi, out.lo + 20, fMax);
      out.riseS = num(src.riseS, fallback.riseS, 0.2, 10);
      out.fallS = num(src.fallS, fallback.fallS, 0.2, 15);
      out.curve = num(src.curve, fallback.curve, -4, 6);
      out.fall = num(src.fall, fallback.fall, -4, 6);
      break;
    case 'horn': {
      const steps = Array.isArray(src.steps) && src.steps.length >= 1 && src.steps.length <= 8
        ? src.steps
        : fallback.steps;
      out.steps = steps.map((f, i) => num(f, fallback.steps[i % fallback.steps.length], fMin, fMax));
      const halves = Array.isArray(src.halves) ? src.halves : [];
      out.halves = out.steps.map((f, i) => Math.round(num(halves[i], fallback.halves[i % fallback.halves.length], 1, 64)));
      break;
    }
    case 'chirp':
      out.lo = num(src.lo, fallback.lo, fMin, fMax - 20);
      out.hi = num(src.hi, fallback.hi, out.lo + 20, fMax);
      out.chirpMs = num(src.chirpMs, fallback.chirpMs, 10, 500);
      out.gapMs = num(src.gapMs, fallback.gapMs, 5, 500);
      out.count = Math.round(num(src.count, fallback.count, 1, 8));
      out.periodMs = num(src.periodMs, fallback.periodMs, 200, 5000);
      break;
    default:
      break;
  }
  return out;
}

const copyTone = (tone) => (tone.steps ? { ...tone, steps: [...tone.steps], halves: [...tone.halves] } : { ...tone });

/** A fresh, mutable copy of the whole default library. */
export function defaultTones() {
  const out = {};
  for (const id of TONE_ORDER) out[id] = copyTone(DEFAULT_TONES[id]);
  return out;
}
