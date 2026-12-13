import { TONES, frequencyAt } from './tones.js';

const DEFAULTS = {
  volume: 0.35,
  speakerSimulation: true,
  dualTone: false,
  banshee: false,
  doppler: 1,
  drive: 0.35
};

function makePeriodicWave(context, harmonics) {
  const real = new Float32Array(harmonics.length + 1);
  const imag = new Float32Array(harmonics.length + 1);
  harmonics.forEach((amplitude, index) => { imag[index + 1] = amplitude; });
  return context.createPeriodicWave(real, imag, { disableNormalization: false });
}

function distortionCurve(amount) {
  const samples = 1024;
  const curve = new Float32Array(samples);
  const k = 1 + amount * 35;
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * x) / Math.tanh(k);
  }
  return curve;
}

function impulseResponse(context, seconds = 0.55, decay = 2.8) {
  const rate = context.sampleRate;
  const length = Math.floor(rate * seconds);
  const buffer = context.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return buffer;
}

/**
 * Procedural Web Audio siren. No samples are used.
 *
 * const siren = new SirenEngine();
 * await siren.start('wail');
 * siren.setTone('yelp');
 * siren.stop();
 */
export class SirenEngine {
  constructor(options = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.context = options.audioContext || null;
    this.ownsContext = !options.audioContext;
    this.toneId = null;
    this.startedAt = 0;
    this.manualAmount = 0;
    this.manualTarget = 0;
    this.voices = [];
    this.timer = null;
    this.currentFrequency = 0;
    this.onFrequency = options.onFrequency || null;
  }

  async ensureContext() {
    if (!this.context) {
      const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioContext) throw new Error('Web Audio is not supported in this browser.');
      this.context = new AudioContext({ latencyHint: 'interactive' });
      this.buildGraph();
    }
    if (this.context.state === 'suspended') await this.context.resume();
    return this.context;
  }

  buildGraph() {
    const ctx = this.context;
    this.input = ctx.createGain();
    this.input.gain.value = 0.9;

    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = distortionCurve(this.options.drive);
    this.shaper.oversample = '4x';

    this.highpass = ctx.createBiquadFilter();
    this.highpass.type = 'highpass';
    this.highpass.frequency.value = 420;
    this.highpass.Q.value = 0.7;

    this.presence = ctx.createBiquadFilter();
    this.presence.type = 'peaking';
    this.presence.frequency.value = 1450;
    this.presence.Q.value = 0.8;
    this.presence.gain.value = 5;

    this.lowpass = ctx.createBiquadFilter();
    this.lowpass.type = 'lowpass';
    this.lowpass.frequency.value = 5200;
    this.lowpass.Q.value = 0.5;

    this.dry = ctx.createGain();
    this.dry.gain.value = 0.92;
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.08;
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = impulseResponse(ctx);

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -18;
    this.compressor.knee.value = 12;
    this.compressor.ratio.value = 8;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.18;

    this.master = ctx.createGain();
    this.master.gain.value = this.options.volume;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.72;

    this.input.connect(this.shaper).connect(this.highpass).connect(this.presence).connect(this.lowpass);
    this.lowpass.connect(this.dry).connect(this.compressor);
    this.lowpass.connect(this.convolver).connect(this.wet).connect(this.compressor);
    this.compressor.connect(this.master).connect(this.analyser).connect(ctx.destination);
    this.applySpeakerSimulation();
  }

  applySpeakerSimulation() {
    if (!this.context) return;
    const on = this.options.speakerSimulation;
    this.highpass.frequency.setTargetAtTime(on ? 420 : 40, this.context.currentTime, 0.03);
    this.lowpass.frequency.setTargetAtTime(on ? 5200 : 16000, this.context.currentTime, 0.03);
    this.presence.gain.setTargetAtTime(on ? 5 : 0, this.context.currentTime, 0.03);
    this.wet.gain.setTargetAtTime(on ? 0.08 : 0.0, this.context.currentTime, 0.03);
    this.shaper.curve = distortionCurve(on ? this.options.drive : 0.02);
  }

  setOptions(options = {}) {
    Object.assign(this.options, options);
    if (!this.context) return;
    if (options.volume !== undefined) {
      this.master.gain.setTargetAtTime(Math.min(1, Math.max(0, options.volume)), this.context.currentTime, 0.02);
    }
    if (options.speakerSimulation !== undefined || options.drive !== undefined) this.applySpeakerSimulation();
    if ((options.dualTone !== undefined || options.banshee !== undefined) && this.toneId) {
      const tone = this.toneId;
      this.stopVoices();
      this.startVoices(tone);
    }
  }

  createVoice({ gain = 0.5, pan = 0, detune = 0, phaseOffset = 0, frequencyScale = 1, horn = false }) {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    oscillator.setPeriodicWave(makePeriodicWave(ctx,
      horn ? [1, 0.42, 0.24, 0.13, 0.07, 0.035] : [1, 0.28, 0.16, 0.09, 0.045, 0.02]));
    oscillator.detune.value = detune;

    const voiceGain = ctx.createGain();
    voiceGain.gain.value = 0;
    const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    oscillator.connect(voiceGain);
    if (panner) {
      panner.pan.value = pan;
      voiceGain.connect(panner).connect(this.input);
    } else {
      voiceGain.connect(this.input);
    }
    oscillator.start();
    voiceGain.gain.setTargetAtTime(gain, ctx.currentTime, 0.012);
    return { oscillator, gain: voiceGain, phaseOffset, frequencyScale };
  }

  startVoices(toneId) {
    const tone = TONES[toneId];
    const horn = tone.kind === 'horn';
    this.voices = [this.createVoice({ gain: horn ? 0.62 : 0.55, pan: -0.08, horn })];
    if (this.options.dualTone) {
      // Second amplifier: opposing sweep phase, slightly detuned and panned.
      this.voices.push(this.createVoice({
        gain: 0.42, pan: 0.18, detune: 7,
        phaseOffset: tone.kind === 'sweep' ? 0.5 / (tone.cyclesPerMinute / 60) : 0,
        horn
      }));
    }
    if (this.options.banshee && !horn) {
      // Low-frequency companion at one-half the fundamental.
      this.voices.push(this.createVoice({ gain: 0.34, pan: 0, frequencyScale: 0.5 }));
    }
  }

  stopVoices() {
    if (!this.context) return;
    const now = this.context.currentTime;
    for (const voice of this.voices) {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setTargetAtTime(0, now, 0.018);
      try { voice.oscillator.stop(now + 0.09); } catch { /* already stopped */ }
    }
    this.voices = [];
  }

  async start(toneId = 'wail') {
    if (!TONES[toneId]) throw new RangeError(`Unknown siren tone: ${toneId}`);
    await this.ensureContext();
    if (this.toneId === toneId && this.voices.length) return;
    this.stopVoices();
    this.toneId = toneId;
    this.startedAt = this.context.currentTime;
    this.manualAmount = toneId === 'manualWail' ? this.manualAmount : 0;
    this.manualTarget = toneId === 'manualWail' ? 1 : 0;
    this.startVoices(toneId);
    this.tick();
    if (!this.timer) this.timer = setInterval(() => this.tick(), 10);
  }

  async setTone(toneId) {
    return this.start(toneId);
  }

  setManualHeld(held) {
    this.manualTarget = held ? 1 : 0;
  }

  tick() {
    if (!this.context || !this.toneId) return;
    const now = this.context.currentTime;
    const elapsed = now - this.startedAt;

    // Manual wind-up/decay time constants, in seconds.
    const rate = this.manualTarget > this.manualAmount ? 0.42 : 0.65;
    this.manualAmount += (this.manualTarget - this.manualAmount) * (1 - Math.exp(-0.01 / rate));
    if (this.toneId === 'manualWail' && this.manualTarget === 0 && this.manualAmount < 0.015) {
      this.stop();
      return;
    }

    for (const voice of this.voices) {
      const frequency = frequencyAt(this.toneId, elapsed + voice.phaseOffset, this.manualAmount)
        * voice.frequencyScale * this.options.doppler;
      voice.oscillator.frequency.setTargetAtTime(frequency, now, 0.008);
      if (voice === this.voices[0]) this.currentFrequency = frequency;
    }
    this.onFrequency?.(this.currentFrequency, this.toneId);
  }

  stop() {
    this.toneId = null;
    this.manualTarget = 0;
    this.currentFrequency = 0;
    this.stopVoices();
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.onFrequency?.(0, null);
  }

  getAnalyser() {
    return this.analyser || null;
  }

  async dispose() {
    this.stop();
    if (this.ownsContext && this.context) await this.context.close();
    this.context = null;
  }
}
