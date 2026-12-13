/**
 * SirenEngine: connects SirenCore to the Web Audio API.
 *
 *   microphone ─┐
 *               ├─ merger ─ SirenCore (AudioWorklet) ─ speakers
 *   radio file ─┘
 *
 * The core normally runs in an AudioWorklet. Where a worklet cannot be loaded
 * the same core runs on the main thread through a ScriptProcessorNode.
 */

import { SirenCore, BLOCK } from './dsp/core.js';

export class SirenEngine {
  /**
   * @param {object} [options]
   * @param {(report: object) => void} [options.onTelemetry] pitch reports for a display
   */
  constructor({ onTelemetry = () => {} } = {}) {
    this.onTelemetry = onTelemetry;
    this.ctx = null;
    this.mode = 'off'; // 'off' | 'worklet' | 'main-thread'
    this.state = {};
    this._post = null;
    this._starting = null;
    this._mic = null;
    this._radio = null;
  }

  get running() {
    return !!this.ctx && this.ctx.state === 'running' && !!this._post;
  }

  /** Pitch reports per second once started. */
  get telemetryRate() {
    return this.ctx ? this.ctx.sampleRate / BLOCK : 375;
  }

  /**
   * Start audio. Browsers only allow this from a click or key press, so call
   * it from an input handler. Safe to call repeatedly.
   */
  start() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return this._starting;
    }
    const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Ctx) return Promise.reject(new Error('This browser has no Web Audio support.'));
    this.ctx = new Ctx({ latencyHint: 'interactive' });
    this._starting = this._build();
    return this._starting;
  }

  async _build() {
    const ctx = this.ctx;
    this._input = ctx.createChannelMerger(2);
    let node;
    try {
      await ctx.audioWorklet.addModule(new URL('./worklet.js', import.meta.url));
      node = new AudioWorkletNode(ctx, 'siren', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'discrete',
      });
      node.port.onmessage = (event) => this.onTelemetry(event.data);
      this._post = (state) => node.port.postMessage({ type: 'state', state });
      this.mode = 'worklet';
    } catch (error) {
      // No worklet (old browser, or a host that blocks worklet modules).
      const core = new SirenCore(ctx.sampleRate);
      core.telemetry = true;
      node = ctx.createScriptProcessor(1024, 2, 2);
      node.onaudioprocess = (event) => {
        const input = event.inputBuffer;
        const output = event.outputBuffer;
        core.process(
          output.getChannelData(0), output.getChannelData(1), output.length,
          input.getChannelData(0), input.getChannelData(1),
        );
        this.onTelemetry(core.drainTelemetry());
      };
      this._post = (state) => core.apply(state);
      this.mode = 'main-thread';
    }
    this._input.connect(node);
    node.connect(ctx.destination);
    this._post(this.state);
    delete this.state.pass; // a drive-by is an event, not a setting to replay
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
  }

  /** Merge `patch` into the DSP state (see SirenCore.apply). Works before start(). */
  apply(patch) {
    Object.assign(this.state, patch);
    if (this._post) {
      this._post(patch);
      delete this.state.pass;
    }
  }

  /**
   * Ask for the microphone and connect it as the PA input.
   * Rejects if the browser or the user refuses.
   */
  async enableMic() {
    if (this._mic) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('This browser cannot open a microphone here.');
    }
    await this.start();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this._mic = this.ctx.createMediaStreamSource(stream);
    this._mic.connect(this._input, 0, 0);
  }

  get micReady() {
    return !!this._mic;
  }

  /** Use an audio file as the "radio" for radio rebroadcast. */
  async loadRadio(file) {
    await this.start();
    if (!this._radio) {
      const audio = new Audio();
      audio.loop = true;
      const source = this.ctx.createMediaElementSource(audio);
      source.connect(this._input, 0, 1);
      this._radio = { audio, url: null };
    }
    const { audio } = this._radio;
    audio.pause();
    if (this._radio.url) URL.revokeObjectURL(this._radio.url);
    this._radio.url = URL.createObjectURL(file);
    audio.src = this._radio.url;
    await new Promise((resolve, reject) => {
      audio.addEventListener('canplay', resolve, { once: true });
      audio.addEventListener('error', () => reject(new Error('That file could not be decoded as audio.')), { once: true });
    });
  }

  get radioReady() {
    return !!this._radio && !!this._radio.url;
  }

  /** Start or pause the radio source. */
  setRadioPlaying(on) {
    if (!this.radioReady) return;
    const { audio } = this._radio;
    if (on) audio.play().catch(() => {});
    else audio.pause();
  }
}
