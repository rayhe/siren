/**
 * SirenCore: the whole audio path in plain JavaScript.
 *
 *   two amplifier channels -> PA/radio injection -> two speaker models -> mix
 *     -> low-frequency voice -> drive-by (Doppler, distance, pan) -> street echo
 *
 * It has no dependency on the Web Audio API, so the same code runs inside the
 * AudioWorklet, in the ScriptProcessor fallback, in the offline WAV renderer
 * and in Node tests.
 */

import { Channel } from './channel.js';
import { Speaker, VoiceBand, Woofer, DEFAULT_DRIVE } from './speaker.js';
import { Echo } from './echo.js';
import { passBy, passOptions } from './passby.js';

/** Telemetry is sampled once per block of this many frames. */
export const BLOCK = 128;

const RAW_LEVEL = 0.45; // level of the unfiltered square when the speaker model is off
const MAX_TELEMETRY = 4096;
const PAN_WIDTH = 0.85; // how far a drive-by swings between the two ears
const PASS_ATTACK = 0.25; // per block: how fast level and pan follow a drive-by
const PASS_RELEASE = 0.03; // per block: how gently they return afterwards

export class SirenCore {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.channels = [new Channel(sampleRate), new Channel(sampleRate)];
    this.speakers = [new Speaker(sampleRate), new Speaker(sampleRate)];
    this.voice = new VoiceBand(sampleRate);
    this.woofer = new Woofer(sampleRate);
    this.echo = new Echo(sampleRate);
    this.scratch = [new Float32Array(BLOCK), new Float32Array(BLOCK), new Float32Array(BLOCK)];

    this.dual = false;
    this.aux = 'none'; // 'none' | 'pa' | 'rrb'
    this.auxSource = 'pa'; // which input the aux fade is currently playing
    this.auxLevel = 0;
    this.auxGain = 1;
    this.speakerOn = true;
    this.split = false;
    this.volume = 0.1; // linear output gain
    this.volumeNow = 0.1;
    this.secondaryMix = 0;
    this.smooth = 1 - Math.exp(-1 / (0.006 * sampleRate));

    this.low = false;
    this.drive = DEFAULT_DRIVE;
    this.echoOn = false;
    this.echoMix = 0;
    this.pass = null; // drive-by in progress: { speed, distance, seconds, n, total }
    this.passPitch = 1;
    this.passGain = 1;
    this.passPan = 0;

    /** Set true to collect per-block pitch telemetry for a display. */
    this.telemetry = false;
    this.tele0 = [];
    this.tele1 = [];
  }

  /** Telemetry points per second. */
  get telemetryRate() {
    return this.sampleRate / BLOCK;
  }

  /**
   * Apply a declarative state. Every field is optional; missing fields keep
   * their current value.
   *
   *   base:     [tone|null, tone|null]  latched tone per channel
   *   override: tone|null               air horn / alarm
   *   manual:   { tone, held }          press-and-hold manual tone
   *   aux:      'none' | 'pa' | 'rrb'   microphone or radio takes over
   *   dual:     boolean                 second amplifier fitted
   *   volume:   0..1 linear gain        speaker: boolean   split: boolean
   *   auxGain:  linear gain for the microphone / radio input
   *   low:      boolean                 add the low-frequency voice
   *   drive:    0..1                    how hard the speaker is pushed
   *   echo:     boolean                 street reflections
   *   pass:     { speed, distance, seconds } | null   start or cancel a drive-by
   */
  apply(state) {
    const [primary, secondary] = this.channels;
    if ('dual' in state) this.dual = !!state.dual;
    if ('base' in state) {
      primary.setBase(state.base[0] || null);
      secondary.setBase(this.dual ? state.base[1] || null : null);
    } else if (!this.dual) {
      secondary.setBase(null);
    }
    if ('override' in state) primary.setOverride(state.override || null);
    if ('manual' in state) primary.setManual(state.manual.tone, state.manual.held);
    if ('aux' in state) {
      this.aux = state.aux === 'pa' || state.aux === 'rrb' ? state.aux : 'none';
      if (this.aux !== 'none') this.auxSource = this.aux;
    }
    if ('volume' in state) this.volume = Math.min(1, Math.max(0, +state.volume || 0));
    if ('speaker' in state) this.speakerOn = !!state.speaker;
    if ('split' in state) this.split = !!state.split;
    if ('auxGain' in state) this.auxGain = Math.min(8, Math.max(0, +state.auxGain || 0));
    if ('low' in state) {
      this.low = !!state.low;
      primary.low = this.low;
    }
    if ('drive' in state) {
      for (const speaker of this.speakers) speaker.setDrive(state.drive);
      this.drive = this.speakers[0].drive;
    }
    if ('echo' in state) {
      const on = !!state.echo;
      if (on && !this.echoOn && this.echoMix < 1e-4) this.echo.clear();
      this.echoOn = on;
    }
    if ('pass' in state) {
      if (state.pass) {
        const options = passOptions(state.pass);
        this.pass = { ...options, n: 0, total: Math.round(options.seconds * this.sampleRate) };
      } else {
        this.pass = null;
      }
    }
  }

  /** Progress of the drive-by, 0..1, or -1 when none is running. */
  get passProgress() {
    return this.pass ? this.pass.n / this.pass.total : -1;
  }

  /**
   * Render `n` frames.
   * @param {Float32Array} outL
   * @param {Float32Array} outR
   * @param {number} n
   * @param {Float32Array|null} [mic] PA microphone input
   * @param {Float32Array|null} [radio] radio rebroadcast input
   */
  process(outL, outR, n, mic = null, radio = null) {
    const [primary, secondary] = this.channels;
    const [spk0, spk1] = this.speakers;
    const [buf0, buf1, bufLow] = this.scratch;
    const smooth = this.smooth;
    const sr = this.sampleRate;

    for (let start = 0; start < n; start += BLOCK) {
      const m = Math.min(BLOCK, n - start);

      // The microphone and the radio silence every tone. Air horn, alarm and
      // manual tones come out of the primary speaker only, so the secondary
      // tone is ducked while they sound.
      const auxOn = this.aux !== 'none';
      const special = auxOn || primary.override !== null || primary.manualActive;
      primary.muted = auxOn;
      secondary.muted = special;

      // Drive-by: where the vehicle is over this block. The pitch is exact;
      // level and pan are eased so starting and ending cannot thump.
      const gainFrom = this.passGain;
      const panFrom = this.passPan;
      if (this.pass) {
        const pass = this.pass;
        const end = passBy((pass.n + m) / sr, pass);
        this.passPitch = passBy((pass.n + m / 2) / sr, pass).pitch;
        this.passGain += (end.gain - this.passGain) * PASS_ATTACK;
        this.passPan += (end.pan - this.passPan) * PASS_ATTACK;
        pass.n += m;
        if (pass.n >= pass.total) this.pass = null;
      } else if (this.passGain !== 1 || this.passPan !== 0 || this.passPitch !== 1) {
        this.passPitch += (1 - this.passPitch) * PASS_RELEASE;
        this.passGain += (1 - this.passGain) * PASS_RELEASE;
        this.passPan += (0 - this.passPan) * PASS_RELEASE;
        if (Math.abs(this.passGain - 1) < 1e-4 && Math.abs(this.passPan) < 1e-4 && Math.abs(this.passPitch - 1) < 1e-5) {
          this.passPitch = 1;
          this.passGain = 1;
          this.passPan = 0;
        }
      }
      const passing = gainFrom !== 1 || panFrom !== 0 || this.passGain !== 1 || this.passPan !== 0;
      primary.pitch = this.passPitch;
      secondary.pitch = this.passPitch;

      const lowLive = this.low || primary.gainLow > 1e-5;
      primary.process(buf0, 0, m, lowLive ? bufLow : null);
      secondary.process(buf1, 0, m);

      const input = this.auxSource === 'rrb' ? radio : mic;
      const secondaryTarget = this.dual && secondary.base !== null && !special ? 1 : 0;

      for (let i = 0; i < m; i++) {
        let p = buf0[i];
        let s = buf1[i];

        this.auxLevel += ((auxOn ? 1 : 0) - this.auxLevel) * smooth;
        if (this.auxLevel > 1e-4) {
          const x = input ? input[start + i] : 0;
          p += this.auxLevel * this.voice.process(x * this.auxGain);
        }

        if (this.speakerOn) {
          p = spk0.process(p);
          s = spk1.process(s);
        } else {
          p *= RAW_LEVEL;
          s *= RAW_LEVEL;
        }

        this.secondaryMix += (secondaryTarget - this.secondaryMix) * smooth;
        this.volumeNow += (this.volume - this.volumeNow) * smooth;
        const x2 = this.secondaryMix;

        let l, r;
        if (this.split) {
          l = p;
          r = p * (1 - x2) + s * x2;
        } else {
          l = (p + s) * (1 - 0.35 * x2);
          r = l;
        }

        if (lowLive) {
          // The woofers sit in the middle; the horn gives way a little so the
          // sum stays under the ceiling.
          const duck = 1 / (1 + 0.5 * primary.gainLow);
          const w = this.woofer.process(bufLow[i]);
          l = (l + w) * duck;
          r = (r + w) * duck;
        }

        if (passing) {
          const k = (i + 1) / m;
          const g = gainFrom + (this.passGain - gainFrom) * k;
          const pan = PAN_WIDTH * (panFrom + (this.passPan - panFrom) * k);
          l *= g * Math.sqrt(1 - pan);
          r *= g * Math.sqrt(1 + pan);
        }

        this.echoMix += ((this.echoOn ? 1 : 0) - this.echoMix) * smooth;
        if (this.echoMix > 1e-4) {
          this.echo.process(0.5 * (l + r));
          const dry = 1 - 0.2 * this.echoMix;
          l = (l + this.echoMix * this.echo.left) * dry;
          r = (r + this.echoMix * this.echo.right) * dry;
        }

        l *= this.volumeNow;
        r *= this.volumeNow;
        outL[start + i] = l > 1 ? 1 : l < -1 ? -1 : l;
        outR[start + i] = r > 1 ? 1 : r < -1 ? -1 : r;
      }

      if (this.telemetry && this.tele0.length < MAX_TELEMETRY) {
        this.tele0.push(primary.audible ? primary.freq : 0);
        this.tele1.push(secondary.audible ? secondary.freq : 0);
      }
    }
  }

  /** What each channel is sounding right now. */
  status() {
    const [primary, secondary] = this.channels;
    return {
      source: [primary.audible ? primary.source : null, secondary.audible ? secondary.source : null],
      tone: [primary.audible ? primary.toneId : null, secondary.audible ? secondary.toneId : null],
      aux: this.auxLevel > 0.01 ? this.auxSource : 'none',
      pitch: this.passPitch,
      pass: this.passProgress,
    };
  }

  /** Take the pitch telemetry gathered since the last call. */
  drainTelemetry() {
    const out = {
      f0: Float32Array.from(this.tele0),
      f1: Float32Array.from(this.tele1),
      ...this.status(),
    };
    this.tele0.length = 0;
    this.tele1.length = 0;
    return out;
  }
}
