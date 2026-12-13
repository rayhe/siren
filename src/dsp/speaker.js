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

/** Default position of the drive control (0..1). */
export const DEFAULT_DRIVE = 0.25;

const BASE_GAIN = 0.55; // gain into the saturator at the default drive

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
    this.setDrive(DEFAULT_DRIVE);
  }

  /**
   * How hard the amplifier pushes the driver, 0..1. Low settings stay nearly
   * clean; high settings square the wave off and add edge. The output level is
   * pulled back as the drive rises, so the control changes the tone more than
   * the loudness.
   */
  setDrive(drive) {
    const d = Math.min(1, Math.max(0, +drive || 0));
    this.drive = d;
    this.gain = BASE_GAIN * Math.pow(8, d - DEFAULT_DRIVE);
    this.level = SPEAKER_CEILING * Math.min(1, Math.sqrt(BASE_GAIN / this.gain));
  }

  process(x) {
    let y = x;
    const s = this.stages;
    for (let i = 0; i < s.length; i++) y = s[i].process(y);
    // The amplifier and diaphragm saturate gently instead of clipping hard.
    return this.level * Math.tanh(this.gain * y);
  }

  /** Small-signal magnitude response at `f` Hz (linear gain). */
  response(f) {
    let g = this.level * this.gain;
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

/**
 * The path for the low-frequency voice. Low-frequency siren add-ons drive
 * woofers, not the horn, so this voice skips the horn model: it is only
 * rounded off and limited.
 */
export class Woofer {
  constructor(sampleRate) {
    this.hp = new Biquad().highpass(sampleRate, 70, 0.7);
    this.lp = new Biquad().lowpass(sampleRate, 1100, 0.7);
  }

  process(x) {
    return 0.5 * Math.tanh(1.2 * this.lp.process(this.hp.process(x)));
  }
}
