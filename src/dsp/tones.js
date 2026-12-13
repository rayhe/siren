/**
 * Tone library.
 *
 * Every tone is plain data, so it can be edited live, stored, posted to the
 * audio thread and unit-tested. `toneFreq(tone, t)` is the whole definition of
 * what a tone sounds like: the fundamental in Hz at `t` seconds after the tone
 * started (0 means "gated off").
 *
 * The numbers below are this project's own starting points, chosen to sit
 * inside the envelopes that siren standards describe (wail 10-30 cycles/min,
 * yelp 150-250 cycles/min, energy in the 1-2 kHz octave bands). They were not
 * measured from, and are not copies of, any manufacturer's tones.
 */

export const LIMITS = Object.freeze({
  fMin: 200,
  fMax: 3000,
  cpmMin: 4,
  cpmMax: 1200,
});

const sweep = (id, name, lo, hi, cpm, rise, curve) => ({
  id, name, kind: 'sweep', lo, hi, cpm, rise, curve, wave: 'square', duty: 0.5,
});

const twoTone = (id, name, lo, hi, cpm, split = 0.5) => ({
  id, name, kind: 'twotone', lo, hi, cpm, split, wave: 'square', duty: 0.5,
});

export const DEFAULT_TONES = Object.freeze({
  wail: sweep('wail', 'Wail', 650, 1500, 13, 0.42, 2.2),
  yelp: sweep('yelp', 'Yelp', 650, 1550, 190, 0.45, 1.6),
  hilo1: twoTone('hilo1', 'Hi-Lo 1', 660, 880, 60),
  hilo2: twoTone('hilo2', 'Hi-Lo 2', 540, 720, 45),
  hyperyelp1: sweep('hyperyelp1', 'Hyper-Yelp 1', 800, 1800, 720, 0.12, 0.8),
  hyperyelp2: sweep('hyperyelp2', 'Hyper-Yelp 2', 700, 1600, 420, 0.5, 1.2),
  hyperlo1: twoTone('hyperlo1', 'Hyper-Lo 1', 700, 940, 300),
  hyperlo2: twoTone('hyperlo2', 'Hyper-Lo 2', 600, 900, 420),
  lowyelp: sweep('lowyelp', 'Low Yelp', 500, 1000, 190, 0.45, 1.6),
  manual: {
    id: 'manual', name: 'Manual Wail', kind: 'manual',
    lo: 600, hi: 1500, riseS: 1.6, fallS: 3.2, wave: 'square', duty: 0.5,
  },
  airhorn: {
    id: 'airhorn', name: 'Air Horn', kind: 'horn',
    f: 370, ratio: 1.26, partnerGain: 0.7, bend: 0.04, bendMs: 70, wave: 'square', duty: 0.3,
  },
  alarm: {
    id: 'alarm', name: 'Alarm Chirp', kind: 'chirp',
    lo: 1900, hi: 2500, chirpMs: 70, gapMs: 60, count: 3, periodMs: 1000, wave: 'square', duty: 0.5,
  },
});

/** Display order for pickers. */
export const TONE_ORDER = Object.freeze([
  'wail', 'yelp', 'hilo1', 'hilo2', 'hyperyelp1', 'hyperyelp2',
  'hyperlo1', 'hyperlo2', 'lowyelp', 'manual', 'airhorn', 'alarm',
]);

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
 * Sweep shaping. k = 0 is a straight line in pitch; larger k bends the ramp
 * like a charging capacitor (fast at first, flattening toward the target),
 * which is how the control voltage of an analog siren behaves.
 */
export function shape(x, k) {
  if (k < 1e-3) return x;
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
        : 1 - shape((u - r) / (1 - r), tone.curve);
      return pitchLerp(tone.lo, tone.hi, s);
    }
    case 'twotone': {
      const u = cyclePos((t * tone.cpm) / 60);
      return u < tone.split ? tone.hi : tone.lo;
    }
    case 'horn': {
      // A short downward pitch settle at the start, like air pressure building.
      const b = tone.bend * Math.exp((-t * 1000) / tone.bendMs);
      return tone.f * (1 + b);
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

/** Seconds per cycle for self-repeating tones, or null. */
export function cyclePeriod(tone) {
  if (tone.kind === 'sweep' || tone.kind === 'twotone') return 60 / tone.cpm;
  if (tone.kind === 'chirp') return tone.periodMs / 1000;
  return null;
}

/** Lowest and highest fundamental a tone reaches. */
export function toneRange(tone) {
  if (tone.kind === 'horn') return [tone.f, tone.f * (1 + Math.max(0, tone.bend))];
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
        : `${Math.round(tone.cpm)} cycles/min`;
      const join = tone.kind === 'twotone' ? ' / ' : '–';
      return `${hz(tone.lo)}${join}${hz(tone.hi)} Hz · ${rate}`;
    }
    case 'horn':
      return `${hz(tone.f)} Hz + ${hz(tone.f * tone.ratio)} Hz`;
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
        out.curve = num(src.curve, fallback.curve, 0, 6);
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
      break;
    case 'horn':
      out.f = num(src.f, fallback.f, fMin, 1000);
      out.ratio = num(src.ratio, fallback.ratio, 1.05, 2);
      out.partnerGain = num(src.partnerGain, fallback.partnerGain, 0, 1);
      out.bend = num(src.bend, fallback.bend, 0, 0.2);
      out.bendMs = num(src.bendMs, fallback.bendMs, 5, 500);
      break;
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

/** A fresh, mutable copy of the whole default library. */
export function defaultTones() {
  const out = {};
  for (const id of TONE_ORDER) out[id] = { ...DEFAULT_TONES[id] };
  return out;
}
