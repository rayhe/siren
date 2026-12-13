/**
 * One siren amplifier channel: a phase-continuous oscillator that plays
 * whichever program currently wins inside the channel.
 *
 *   override (air horn / alarm)  >  manual wail  >  latched base tone
 *
 * The oscillator never restarts its phase when the program changes, so
 * switching tones cannot click; only starting and stopping are faded.
 */

import { toneFreq, pitchLerp } from './tones.js';

const TWO_PI = Math.PI * 2;

// The manual ramp is an exponential approach that aims slightly past its
// target, so it actually arrives instead of creeping forever.
const OVERSHOOT = 0.08;
const ARRIVAL = Math.log((1 + OVERSHOOT) / OVERSHOOT);

/** Band-limiting correction for a step at phase 0 (polyBLEP). */
function polyblep(p, dp) {
  if (p < dp) {
    const x = p / dp;
    return x + x - x * x - 1;
  }
  if (p > 1 - dp) {
    const x = (p - 1) / dp;
    return x * x + x + x + 1;
  }
  return 0;
}

function oscillator(p, dp, wave, duty) {
  if (wave === 'sine') return Math.sin(TWO_PI * p);
  // Band-limited pulse; a siren amplifier drives its speaker with a square wave.
  let v = p < duty ? 1 : -1;
  v += polyblep(p, dp);
  let q = p - duty;
  if (q < 0) q += 1;
  v -= polyblep(q, dp);
  return v - (2 * duty - 1); // remove the DC offset of an asymmetric pulse
}

export class Channel {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.dt = 1 / sampleRate;

    // Programs are timed by counting frames, so a tone's cycle is the same
    // number of samples every time.
    this.base = null;
    this.baseN = 0;
    this.override = null;
    this.overrideN = 0;

    this.manualTone = null;
    this.manualHeld = false;
    this.manualActive = false;
    this.manualPos = 0; // 0 = bottom of the manual range, 1 = top
    this.upCoef = 0;
    this.downCoef = 0;

    /** When true the channel is silenced (PA, radio, or ducked) but keeps time. */
    this.muted = false;
    /** Multiplies every frequency; the WAV renderer uses it to phase-lock loops. */
    this.freqScale = 1;

    /** What is sounding right now: 'override' | 'manual' | 'base' | null. */
    this.source = null;
    /** Id of the sounding tone, or null. */
    this.toneId = null;
    /** Last sounding fundamental in Hz. */
    this.freq = 0;

    this.phase0 = 0;
    this.phase1 = 0;
    this.gain0 = 0;
    this.gain1 = 0;
    this.wave = 'square';
    this.duty = 0.5;
    this.ratio = 1.26;
    this.fadeCoef = 1 - Math.exp(-1 / (0.004 * sampleRate)); // 4 ms on/off fade
  }

  /** Latch a continuous tone, or pass null to clear it. */
  setBase(tone) {
    if (tone && (!this.base || this.base.id !== tone.id)) this.baseN = 0;
    this.base = tone || null;
  }

  /** Force a tone over everything else in this channel, or null to release. */
  setOverride(tone) {
    if (tone && (!this.override || this.override.id !== tone.id)) this.overrideN = 0;
    this.override = tone || null;
  }

  /**
   * Press-and-hold manual tone. While held the pitch climbs to the top and
   * stays there; on release it coasts down and, at the bottom, hands back to
   * the base tone. Pressing again mid-coast climbs from the current pitch.
   */
  setManual(tone, held) {
    if (tone) {
      this.manualTone = tone;
      this.upCoef = 1 - Math.exp(-ARRIVAL / (tone.riseS * this.sampleRate));
      this.downCoef = 1 - Math.exp(-ARRIVAL / (tone.fallS * this.sampleRate));
    }
    const m = this.manualTone;
    if (held && m && !this.manualActive) {
      // Start from whatever pitch is sounding, so the ramp never jumps.
      const sounding = this.source !== null && this.freq > 0;
      const pos = sounding ? Math.log(this.freq / m.lo) / Math.log(m.hi / m.lo) : 0;
      this.manualPos = pos < 0 ? 0 : pos > 1 ? 1 : pos;
      this.manualActive = true;
    }
    this.manualHeld = !!held && !!m;
  }

  /** True while the channel is producing sound (including fades). */
  get audible() {
    return this.gain0 > 0.01;
  }

  /** Render `n` samples into `out` starting at `offset`. */
  process(out, offset, n) {
    const dt = this.dt;
    const sr = this.sampleRate;
    const fade = this.fadeCoef;

    for (let i = 0; i < n; i++) {
      // 1. Advance the manual ramp. It keeps moving even while something
      //    louder is overriding it, as a held button would.
      if (this.manualActive) {
        if (this.manualHeld) {
          this.manualPos += (1 + OVERSHOOT - this.manualPos) * this.upCoef;
          if (this.manualPos > 1) this.manualPos = 1;
        } else {
          this.manualPos += (-OVERSHOOT - this.manualPos) * this.downCoef;
          if (this.manualPos <= 0) {
            this.manualPos = 0;
            this.manualActive = false;
            this.baseN = 0; // the base tone resumes from the bottom of its cycle
          }
        }
      }

      // 2. Pick the winning program.
      let tone = null;
      let f = 0;
      let source = null;
      if (!this.muted) {
        if (this.override) {
          tone = this.override;
          f = toneFreq(tone, this.overrideN / sr);
          source = 'override';
        } else if (this.manualActive) {
          tone = this.manualTone;
          f = pitchLerp(tone.lo, tone.hi, this.manualPos);
          source = 'manual';
        } else if (this.base) {
          tone = this.base;
          f = toneFreq(tone, this.baseN / sr);
          source = 'base';
        }
      }
      if (this.override) this.overrideN++;
      if (this.base) this.baseN++;

      // 3. Oscillator. A frequency of 0 means "gated off": keep the last pitch
      //    and let the gain fade.
      const on = tone !== null && f > 0;
      let partner = 0;
      if (on) {
        if (this.gain0 <= 1e-5) {
          // Starting from silence: always begin at the same point of the wave.
          this.phase0 = 0;
          this.phase1 = 0;
        }
        this.freq = f * this.freqScale;
        this.wave = tone.wave;
        this.duty = tone.duty;
        if (tone.kind === 'horn') {
          partner = tone.partnerGain;
          this.ratio = tone.ratio;
        }
      }
      this.source = tone ? source : null;
      this.toneId = tone ? tone.id : null;

      this.gain0 += ((on ? 1 : 0) - this.gain0) * fade;
      this.gain1 += (partner - this.gain1) * fade;

      let v = 0;
      if (this.gain0 > 1e-5) {
        const dp = this.freq * dt;
        v = this.gain0 * oscillator(this.phase0, dp, this.wave, this.duty);
        this.phase0 += dp;
        if (this.phase0 >= 1) this.phase0 -= 1;

        if (this.gain1 > 1e-5) {
          const dp1 = dp * this.ratio;
          v += this.gain1 * oscillator(this.phase1, dp1, this.wave, this.duty);
          this.phase1 += dp1;
          if (this.phase1 >= 1) this.phase1 -= 1;
          v /= 1 + 0.4 * this.gain1; // keep a two-voice horn about as loud as one voice
        }
      }
      out[offset + i] = v;
    }
  }
}
