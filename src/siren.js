/**
 * Siren: the control head wired to the sound. This is the short way to use
 * the project from another page; the app's own UI is built on it too.
 *
 *   const siren = new Siren();
 *   button.onclick = () => { siren.start(); siren.tap('wail'); };
 *
 * `controller` (logic) and `engine` (audio) stay reachable for everything the
 * shortcuts below do not cover.
 */

import { SirenController } from './controller.js';
import { SirenEngine } from './engine.js';

export class Siren {
  /**
   * @param {object} [options]
   * @param {(view: object) => void} [options.onChange] called with SirenController.resolve() after every change
   * @param {(report: object) => void} [options.onTelemetry] pitch reports for a display
   * @param {object} [options.clock] replaces the timers (for tests)
   */
  constructor({ onChange = null, onTelemetry, clock } = {}) {
    this.engine = new SirenEngine({ onTelemetry });
    this.controller = new SirenController({
      clock,
      onChange: (view) => {
        this.engine.apply(view.dsp);
        if (onChange) onChange(view);
      },
    });
    this.engine.apply(this.controller.resolve().dsp);
  }

  /** Start audio. Browsers require this to come from a click or key press. */
  start() {
    return this.engine.start();
  }

  /** What is sounding and why (see SirenController.resolve). */
  get view() {
    return this.controller.resolve();
  }

  /** Press and release a tone key: 'wail' | 'yelp' | 'hilo' | 'hyper'. Toggles it. */
  tap(keyId) {
    this.controller.pressKey(keyId);
    this.controller.releaseKey(keyId);
  }

  /** Hold a momentary input: 'manual' | 'airhorn' | 'horn' | 'ptt'. */
  hold(input) {
    this.controller.press(input);
  }

  release(input) {
    this.controller.release(input);
  }

  /** Alert slide switch: 0 off, 1 lights, 2 Wail, 3 Yelp. */
  setLevel(level) {
    this.controller.setLevel(level);
  }

  /**
   * Sound settings, all optional: volume (0..1 linear gain), speaker, split,
   * low, echo (booleans) and drive (0..1).
   */
  setSound(settings) {
    const patch = {};
    for (const key of ['volume', 'speaker', 'split', 'low', 'drive', 'echo']) {
      if (key in settings) patch[key] = settings[key];
    }
    this.engine.apply(patch);
  }

  /** Play a drive-by over whatever is sounding: { speed (m/s), distance (m), seconds }. */
  driveBy(options = {}) {
    this.engine.apply({ pass: { ...options } });
  }

  cancelDriveBy() {
    this.engine.apply({ pass: null });
  }

  /** Everything off. */
  allOff() {
    this.controller.allOff();
  }
}
