/**
 * Tone definitions modeled from the published Z3 tone list and the
 * manufacturer's public tone samples/manual specifications.
 *
 * Frequencies are the oscillator fundamental in Hz. Sweep tones use a
 * raised-cosine contour in log-frequency space, which closely matches the
 * way electronic sirens dwell near the ends of each sweep.
 */
export const TONES = Object.freeze({
  wail: {
    id: 'wail', label: 'Wail', kind: 'sweep', low: 650, high: 1600,
    cyclesPerMinute: 12, momentary: false,
    description: 'Long rise-and-fall approach tone.'
  },
  yelp: {
    id: 'yelp', label: 'Yelp', kind: 'sweep', low: 650, high: 1600,
    cyclesPerMinute: 194, momentary: false,
    description: 'Fast sweep for intersections and close traffic.'
  },
  hyperYelp1: {
    id: 'hyperYelp1', label: 'Hyper-Yelp 1', kind: 'sweep', low: 650, high: 1600,
    cyclesPerMinute: 390, momentary: false,
    description: 'Fastest priority sweep.'
  },
  hyperYelp2: {
    id: 'hyperYelp2', label: 'Hyper-Yelp 2', kind: 'sweep', low: 650, high: 1600,
    cyclesPerMinute: 260, momentary: false,
    description: 'Intermediate priority sweep.'
  },
  hiLo1: {
    id: 'hiLo1', label: 'Hi-Lo 1', kind: 'two-tone', low: 843, high: 1265,
    cyclesPerMinute: 48, momentary: false,
    description: 'Two-tone alternating signal, 3:2 interval.'
  },
  hiLo2: {
    id: 'hiLo2', label: 'Hi-Lo 2', kind: 'two-tone', low: 720, high: 1010,
    cyclesPerMinute: 45, momentary: false,
    description: 'Lower two-tone alternating signal.'
  },
  hyperLo1: {
    id: 'hyperLo1', label: 'Hyper-Lo 1', kind: 'two-tone', low: 843, high: 1260,
    cyclesPerMinute: 96, momentary: false,
    description: 'Fast version of Hi-Lo 1.'
  },
  hyperLo2: {
    id: 'hyperLo2', label: 'Hyper-Lo 2', kind: 'two-tone', low: 720, high: 1010,
    cyclesPerMinute: 83, momentary: false,
    description: 'Fast version of Hi-Lo 2.'
  },
  manualWail: {
    id: 'manualWail', label: 'Manual Wail', kind: 'manual', low: 500, high: 900,
    cyclesPerMinute: 0, momentary: true,
    description: 'Hold to wind up; release to decay.'
  },
  airHorn: {
    id: 'airHorn', label: 'Air Horn 1', kind: 'horn', low: 750, high: 750,
    cyclesPerMinute: 0, momentary: true,
    description: 'Momentary electronic air horn.'
  }
});

export const TONE_ORDER = Object.freeze([
  'wail', 'yelp', 'hyperYelp1', 'hyperYelp2',
  'hiLo1', 'hiLo2', 'hyperLo1', 'hyperLo2',
  'manualWail', 'airHorn'
]);

const clamp01 = (value) => Math.min(1, Math.max(0, value));

/** Raised-cosine position in [0,1] for a phase in cycles. */
export function sweepPosition(phase) {
  return 0.5 - 0.5 * Math.cos(2 * Math.PI * phase);
}

/**
 * Fundamental frequency for a tone at elapsed seconds.
 * `manualAmount` is only used by Manual Wail: 0 is rest, 1 is full wind-up.
 */
export function frequencyAt(toneOrId, elapsedSeconds, manualAmount = 0) {
  const tone = typeof toneOrId === 'string' ? TONES[toneOrId] : toneOrId;
  if (!tone) throw new RangeError(`Unknown siren tone: ${toneOrId}`);
  const t = Math.max(0, elapsedSeconds || 0);

  if (tone.kind === 'horn') return tone.low;
  if (tone.kind === 'manual') {
    const amount = clamp01(manualAmount);
    // Ease the top of the wind-up so it feels mechanical rather than linear.
    const eased = 1 - Math.pow(1 - amount, 1.6);
    return tone.low * Math.pow(tone.high / tone.low, eased);
  }

  const phase = (t * tone.cyclesPerMinute / 60) % 1;
  if (tone.kind === 'two-tone') return phase < 0.5 ? tone.high : tone.low;

  const position = sweepPosition(phase);
  return tone.low * Math.pow(tone.high / tone.low, position);
}

/** A short human-readable specification for UIs and documentation. */
export function describeTone(toneOrId) {
  const tone = typeof toneOrId === 'string' ? TONES[toneOrId] : toneOrId;
  if (!tone) throw new RangeError(`Unknown siren tone: ${toneOrId}`);
  if (tone.kind === 'horn') return `${tone.low} Hz`;
  if (tone.kind === 'manual') return `${tone.low}-${tone.high} Hz, hold/release`;
  return `${tone.low}-${tone.high} Hz, ${tone.cyclesPerMinute} cycles/min`;
}
