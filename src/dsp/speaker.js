/**
 * A small model of a 100 W siren speaker (compression driver on a re-entrant
 * horn), plus the voice-band conditioning used for the PA microphone.
 *
 * A siren speaker is nothing like a hi-fi speaker: it barely reproduces
 * anything below ~400 Hz, is most efficient between 1 and 3 kHz, and rolls off
 * quickly above that. Feeding it a square wave is what gives a siren its bite.
 */

/** Second-order filter section (RBJ cookbook), transposed direct form II. */
export class Biquad {
  constructor() {
    this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0;
    this.z1 = 0; this.z2 = 0;
  }

  set(b0, b1, b2, a0, a1, a2) {
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
    this.a1 = a1 / a0; this.a2 = a2 / a0;
    return this;
  }

  highpass(sampleRate, f, q) {
    const w = (2 * Math.PI * f) / sampleRate;
    const c = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    return this.set((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + alpha, -2 * c, 1 - alpha);
  }

  lowpass(sampleRate, f, q) {
    const w = (2 * Math.PI * f) / sampleRate;
    const c = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    return this.set((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + alpha, -2 * c, 1 - alpha);
  }

  peaking(sampleRate, f, q, gainDb) {
    const A = Math.pow(10, gainDb / 40);
    const w = (2 * Math.PI * f) / sampleRate;
    const c = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    return this.set(1 + alpha * A, -2 * c, 1 - alpha * A, 1 + alpha / A, -2 * c, 1 - alpha / A);
  }

  process(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }

  /** Magnitude response at `f` Hz (linear gain). */
  response(sampleRate, f) {
    const w = (2 * Math.PI * f) / sampleRate;
    const c1 = Math.cos(w), s1 = Math.sin(w);
    const c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
    const nr = this.b0 + this.b1 * c1 + this.b2 * c2;
    const ni = -(this.b1 * s1 + this.b2 * s2);
    const dr = 1 + this.a1 * c1 + this.a2 * c2;
    const di = -(this.a1 * s1 + this.a2 * s2);
    return Math.hypot(nr, ni) / Math.hypot(dr, di);
  }
}

/** Output never exceeds this, whatever goes in. */
export const SPEAKER_CEILING = 0.8;

export class Speaker {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.stages = [
      new Biquad().highpass(sampleRate, 380, 0.7), // horn cutoff, 4th order
      new Biquad().highpass(sampleRate, 380, 1.1),
      new Biquad().peaking(sampleRate, 1500, 0.9, 6), // where the horn is efficient
      new Biquad().peaking(sampleRate, 3000, 2.0, 5), // driver resonance: the "bite"
      new Biquad().lowpass(sampleRate, 5200, 0.8),
      new Biquad().lowpass(sampleRate, 7000, 0.7),
    ];
  }

  process(x) {
    let y = x;
    const s = this.stages;
    for (let i = 0; i < s.length; i++) y = s[i].process(y);
    // The amplifier and diaphragm saturate gently instead of clipping hard.
    return SPEAKER_CEILING * Math.tanh(0.55 * y);
  }

  /** Small-signal magnitude response at `f` Hz (linear gain). */
  response(f) {
    let g = SPEAKER_CEILING * 0.55;
    for (const stage of this.stages) g *= stage.response(this.sampleRate, f);
    return g;
  }
}

/** Telephone-band filter and compression for the PA microphone / radio input. */
export class VoiceBand {
  constructor(sampleRate) {
    this.hp = new Biquad().highpass(sampleRate, 300, 0.7);
    this.lp = new Biquad().lowpass(sampleRate, 3400, 0.7);
  }

  process(x) {
    const y = this.lp.process(this.hp.process(x));
    return Math.tanh(3 * y);
  }
}
