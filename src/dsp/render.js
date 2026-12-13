/**
 * Offline rendering: turn a tone into samples and a WAV file without touching
 * the Web Audio API.
 */

import { SirenCore } from './core.js';
import { cyclePeriod, toneFreq } from './tones.js';
import { passOptions } from './passby.js';

const PEAK = 0.89; // -1 dBFS

// Scale all `channels` by one gain so the loudest sample sits at `peak`.
function normalize(channels, peak = PEAK) {
  let max = 0;
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i++) {
      const a = Math.abs(samples[i]);
      if (a > max) max = a;
    }
  }
  if (max > 0) {
    const g = peak / max;
    for (const samples of channels) {
      for (let i = 0; i < samples.length; i++) samples[i] *= g;
    }
  }
}

function newCore(sampleRate, { speaker = true, low = false, drive, echo = false } = {}) {
  const core = new SirenCore(sampleRate);
  core.apply({ volume: 1, speaker, split: false, dual: false, low, echo });
  if (drive !== undefined) core.apply({ drive });
  core.volumeNow = 1;
  return core;
}

function fadeEdges(samples, sampleRate, ms = 5) {
  const n = Math.min(samples.length >> 1, Math.round((sampleRate * ms) / 1000));
  for (let i = 0; i < n; i++) {
    const g = i / n;
    samples[i] *= g;
    samples[samples.length - 1 - i] *= g;
  }
  return samples;
}

/**
 * Render one tone to mono samples.
 *
 * Repeating tones (wail, yelp, hi-lo, chirps) are rendered as a seamless loop:
 * the cycle length is rounded to a whole number of samples, the pitch is
 * nudged by a fraction of a cent so the oscillator ends each cycle exactly
 * where it began, and a warm-up cycle is discarded so the speaker filters are
 * already in steady state.
 *
 * The air horn is rendered as a blast of `seconds`, and the manual tone as a
 * press of `holdSeconds` followed by its full coast-down.
 *
 * Options: sampleRate, cycles, minSeconds, seconds, holdSeconds, and the sound
 * switches of SirenCore: speaker (default true), low, drive, echo.
 *
 * @returns {{ samples: Float32Array, sampleRate: number, loop: boolean, seconds: number }}
 */
export function renderTone(tone, options = {}) {
  const {
    sampleRate = 48000,
    cycles = 4,
    minSeconds = 2,
    seconds = 1.5,
    holdSeconds = 3,
  } = options;

  const core = newCore(sampleRate, options);
  const period = cyclePeriod(tone);

  if (period) {
    const cycleFrames = Math.max(1, Math.round(period * sampleRate));
    const exact = { ...tone };
    if (tone.kind === 'chirp') exact.periodMs = (cycleFrames / sampleRate) * 1000;
    else exact.cpm = (60 * sampleRate) / cycleFrames;

    // Total oscillator phase over one cycle, in turns. Chirps restart their
    // phase after each silence, so they repeat exactly without any nudge.
    let scale = 1;
    if (tone.kind !== 'chirp') {
      let turns = 0;
      for (let i = 0; i < cycleFrames; i++) turns += toneFreq(exact, i / sampleRate) / sampleRate;
      if (turns >= 1) scale = Math.round(turns) / turns;
    }

    const count = Math.max(cycles, Math.ceil((minSeconds * sampleRate) / cycleFrames));
    const total = cycleFrames * count;
    const warm = new Float32Array(cycleFrames);
    const samples = new Float32Array(total);
    const unused = new Float32Array(Math.max(cycleFrames, total));

    core.channels[0].freqScale = scale;
    core.apply({ base: [exact, null] });
    core.process(warm, unused, cycleFrames);
    core.process(samples, unused, total);
    normalize([samples]);
    return { samples, sampleRate, loop: true, seconds: total / sampleRate };
  }

  if (tone.kind === 'manual') {
    const hold = Math.round(holdSeconds * sampleRate);
    const tail = Math.round((tone.fallS + 0.25) * sampleRate);
    const samples = new Float32Array(hold + tail);
    const unused = new Float32Array(hold + tail);
    core.apply({ manual: { tone, held: true } });
    core.process(samples, unused, hold);
    core.apply({ manual: { tone, held: false } });
    core.process(samples.subarray(hold), unused, tail);
    normalize([samples]);
    fadeEdges(samples, sampleRate);
    return { samples, sampleRate, loop: false, seconds: samples.length / sampleRate };
  }

  const total = Math.round(seconds * sampleRate);
  const tail = Math.round(0.05 * sampleRate);
  const samples = new Float32Array(total + tail);
  const unused = new Float32Array(total + tail);
  core.apply({ override: tone });
  core.process(samples, unused, total);
  core.apply({ override: null });
  core.process(samples.subarray(total), unused, tail);
  normalize([samples]);
  fadeEdges(samples, sampleRate);
  return { samples, sampleRate, loop: false, seconds: samples.length / sampleRate };
}

/**
 * Render a drive-by in stereo: the tone approaches from the left, passes the
 * listener at the midpoint and recedes to the right, with Doppler shift and
 * distance fall-off.
 *
 * Options: sampleRate; speed (m/s), distance (m) and seconds for the pass (see
 * passby.js); speaker, low, drive, echo as in renderTone().
 *
 * @returns {{ left: Float32Array, right: Float32Array, sampleRate: number, seconds: number }}
 */
export function renderPassBy(tone, options = {}) {
  const { sampleRate = 48000 } = options;
  const pass = passOptions(options);
  const total = Math.round(pass.seconds * sampleRate);
  const left = new Float32Array(total);
  const right = new Float32Array(total);

  const core = newCore(sampleRate, options);
  if (tone.kind === 'manual') core.apply({ manual: { tone, held: true } });
  else if (cyclePeriod(tone) && tone.kind !== 'chirp') core.apply({ base: [tone, null] });
  else core.apply({ override: tone });
  core.apply({ pass });
  core.process(left, right, total);

  normalize([left, right]);
  fadeEdges(left, sampleRate, 30);
  fadeEdges(right, sampleRate, 30);
  return { left, right, sampleRate, seconds: total / sampleRate };
}

/**
 * Encode float samples as a 16-bit PCM WAV file.
 * @param {Float32Array[]} channels one array per channel, equal lengths
 * @param {number} sampleRate
 * @returns {ArrayBuffer}
 */
export function encodeWav(channels, sampleRate) {
  const channelCount = channels.length;
  const frames = channels[0].length;
  const bytesPerFrame = channelCount * 2;
  const dataBytes = frames * bytesPerFrame;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ascii = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerFrame, true);
  view.setUint16(32, bytesPerFrame, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channelCount; c++) {
      const x = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, Math.round(x < 0 ? x * 32768 : x * 32767), true);
      offset += 2;
    }
  }
  return buffer;
}
