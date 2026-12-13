/**
 * AudioWorklet host for SirenCore. Runs on the audio thread.
 *
 * Messages in:  { type: 'state', state }   -> SirenCore.apply(state)
 * Messages out: pitch telemetry, a few times per animation frame.
 */

import { SirenCore } from './dsp/core.js';

const BLOCKS_PER_REPORT = 6; // ~16 ms at 48 kHz

class SirenProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.core = new SirenCore(sampleRate);
    this.core.telemetry = true;
    this.blocks = 0;
    this.port.onmessage = (event) => {
      if (event.data && event.data.type === 'state') this.core.apply(event.data.state);
    };
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const left = out[0];
    const right = out[1] || out[0];
    const input = inputs[0] || [];
    this.core.process(left, right, left.length, input[0] || null, input[1] || null);

    if (++this.blocks >= BLOCKS_PER_REPORT) {
      this.blocks = 0;
      const report = this.core.drainTelemetry();
      this.port.postMessage(report, [report.f0.buffer, report.f1.buffer]);
    }
    return true;
  }
}

registerProcessor('siren', SirenProcessor);
