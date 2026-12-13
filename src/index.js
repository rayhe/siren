/**
 * Library entry point. Everything here works without the page in index.html.
 *
 *   Siren            control head + sound, ready to use in a browser
 *   SirenController  the control-head rules alone (no audio, no DOM; runs in Node)
 *   SirenEngine      the Web Audio host for the DSP core
 *   SirenCore        the DSP itself (plain JavaScript; runs anywhere)
 *   renderTone, renderPassBy, encodeWav   offline rendering to samples and WAV
 */

export { Siren } from './siren.js';
export {
  SirenController, DEFAULT_KEYS, KEY_SLOTS, HORN_MODES, LEVEL_KEYS,
  HIT_N_GO_MS, LONG_PRESS_MS, MIC_LOCKOUT_MS,
} from './controller.js';
export { SirenEngine } from './engine.js';
export { SirenCore } from './dsp/core.js';
export {
  DEFAULT_TONES, TONE_ORDER, MEASURED, LATCHABLE, LIMITS,
  toneFreq, manualFreq, cyclePeriod, hornPeriod, toneRange, describeTone, sanitizeTone, defaultTones,
} from './dsp/tones.js';
export { renderTone, renderPassBy, encodeWav } from './dsp/render.js';
export { passBy, passOptions, PASS_DEFAULTS, SPEED_OF_SOUND } from './dsp/passby.js';
