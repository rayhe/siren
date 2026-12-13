/**
 * SirenController: the control-head logic, with no audio and no DOM.
 *
 * It takes button presses and vehicle inputs and decides what should sound.
 * The rules follow the published behaviour of modern 100/200 W siren
 * amplifiers:
 *
 *   Priority, highest first:
 *     PA microphone > radio rebroadcast > air horn > alarm > manual > tone keys
 *
 *   Horn ring   The steering-wheel horn button. It only talks to the siren
 *               while a tone is live; otherwise the vehicle horn sounds.
 *   Hit-N-Go    A horn-ring press swaps the live tone for its alternate for
 *               eight seconds.
 *   Scroll      A short horn-ring press steps to the next tone key; a long
 *               press sounds the air horn. "Scroll On/Off" adds an OFF stop.
 *   Hands-free  The horn ring scrolls even from silence; a long press turns
 *               the current key off. Hit-N-Go is unavailable.
 *   Park kill   Shifting into park puts the tones in standby (the key blinks).
 *               Leaving park keeps them in standby until the key is pressed
 *               again. Air horn and alarm ignore standby.
 *   Mic lockout Holding push-to-talk for 30 seconds drops the microphone
 *               until it is released.
 *   Alert level The slide switch: 0 off, 1 lights, 2 lights and Wail, 3 lights
 *               and Yelp. Tone keys still work at any level.
 *
 * Time comes from an injected clock so tests can run it instantly.
 */

import { defaultTones, sanitizeTone, LATCHABLE, DEFAULT_TONES } from './dsp/tones.js';

export const HIT_N_GO_MS = 8000;
export const LONG_PRESS_MS = 600;
export const MIC_LOCKOUT_MS = 30000;

export const HORN_MODES = Object.freeze(['hitngo', 'scroll', 'scrollOff']);

/** The tone key each alert level latches (null: no tone at that level). */
export const LEVEL_KEYS = Object.freeze([null, null, 'wail', 'yelp']);
export const KEY_SLOTS = Object.freeze(['primary', 'hit', 'secondary', 'secondaryHit']);

/**
 * Factory layout of the tone keys. `primary` plays on the first amplifier,
 * `secondary` on the second when dual tone is on, and the `hit` slots are the
 * Hit-N-Go alternates.
 */
export const DEFAULT_KEYS = Object.freeze([
  { id: 'wail', label: 'Wail', primary: 'wail', hit: 'yelp', secondary: 'yelp', secondaryHit: 'lowyelp' },
  { id: 'yelp', label: 'Yelp', primary: 'yelp', hit: 'hyperyelp1', secondary: 'hyperyelp1', secondaryHit: 'lowyelp' },
  { id: 'hilo', label: 'Hi-Lo', primary: 'hilo1', hit: 'hyperyelp2', secondary: 'hyperlo1', secondaryHit: 'lowyelp' },
  { id: 'hyper', label: 'Hyper', primary: 'hyperyelp1', hit: 'hyperlo2', secondary: 'hyperyelp2', secondaryHit: 'lowyelp' },
]);

export const realClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};

const copyKeys = (keys) => keys.map((k) => ({ ...k }));

export class SirenController {
  /**
   * @param {object} [options]
   * @param {object} [options.clock] { now, setTimeout, clearTimeout }
   * @param {(view: object) => void} [options.onChange] called after every change
   */
  constructor({ clock = realClock, onChange = null } = {}) {
    this.clock = clock;
    this.onChange = onChange;
    this.tones = defaultTones();
    this.keys = copyKeys(DEFAULT_KEYS);
    this.state = {
      level: 0, // alert slide switch, 0..3
      active: null, // id of the latched tone key
      standby: false, // the latched key is held silent by park kill
      park: false,
      handsFree: false,
      alarm: false,
      rrb: false,
      dual: false,
      hornMode: 'hitngo',
      held: { manual: false, airhorn: false, horn: false, ptt: false },
      hitUntil: 0, // clock time when Hit-N-Go ends; 0 when idle
      hornLong: false, // horn ring held past the long-press threshold
      vehicleHorn: false, // horn ring is passing through to the vehicle horn
      pttLocked: false,
      audition: null, // tone id being previewed from the tone lab
    };
    this._hornRole = null;
    this._timers = {};
    this._keyHold = null;
  }

  // ---- inputs -------------------------------------------------------------

  /** Press a tone key. */
  pressKey(id) {
    const s = this.state;
    if (!this.keys.some((k) => k.id === id)) return;
    if (s.active === id) {
      if (s.standby && !s.park) {
        // Blinking key, out of park: a short press resumes, a long press cancels.
        this._keyHold = id;
        this._setTimer('key', LONG_PRESS_MS, () => {
          this._keyHold = null;
          this._clearTones();
          this._emit();
        });
        return;
      }
      this._clearTones();
    } else {
      s.active = id;
      s.standby = s.park;
      this._endHit();
    }
    this._emit();
  }

  /** Release a tone key. */
  releaseKey(id) {
    if (this._keyHold !== id) return;
    this._keyHold = null;
    this._clearTimer('key');
    this.state.standby = false;
    this._emit();
  }

  /** Press a momentary input: 'manual' | 'airhorn' | 'horn' | 'ptt'. */
  press(input) {
    const s = this.state;
    if (!(input in s.held) || s.held[input]) return;
    s.held[input] = true;
    if (input === 'ptt') {
      this._setTimer('ptt', MIC_LOCKOUT_MS, () => {
        s.pttLocked = true;
        this._emit();
      });
    } else if (input === 'horn') {
      this._hornDown();
    }
    this._emit();
  }

  /** Release a momentary input. */
  release(input) {
    const s = this.state;
    if (!(input in s.held) || !s.held[input]) return;
    s.held[input] = false;
    if (input === 'ptt') {
      this._clearTimer('ptt');
      s.pttLocked = false;
    } else if (input === 'horn') {
      this._hornUp();
    }
    this._emit();
  }

  /** Change a switch: park, handsFree, alarm, rrb, dual (booleans) or hornMode. */
  set(option, value) {
    const s = this.state;
    switch (option) {
      case 'park':
        s.park = !!value;
        if (s.park) {
          if (s.active) s.standby = true;
          this._endHit();
        } else if (!s.active) {
          s.standby = false;
        }
        break;
      case 'handsFree':
        s.handsFree = !!value;
        if (s.handsFree) this._endHit();
        break;
      case 'alarm':
      case 'rrb':
      case 'dual':
        s[option] = !!value;
        break;
      case 'hornMode':
        if (!HORN_MODES.includes(value)) return;
        s.hornMode = value;
        this._endHit();
        break;
      default:
        return;
    }
    this._emit();
  }

  /** Move the alert slide switch to 0, 1, 2 or 3. */
  setLevel(level) {
    const n = Math.round(Number(level));
    if (!(n >= 0 && n < LEVEL_KEYS.length)) return;
    const s = this.state;
    s.level = n;
    const keyId = LEVEL_KEYS[n];
    if (!keyId) {
      this._clearTones();
    } else if (s.active !== keyId) {
      s.active = keyId;
      s.standby = s.park;
      this._endHit();
    }
    this._emit();
  }

  /** Everything off: latched tones and the alert level. */
  allOff() {
    this._clearTones();
    this.state.level = 0;
    this._emit();
  }

  /** Hold a tone from the tone lab to hear it (null to stop). */
  audition(toneId) {
    this.state.audition = toneId && this.tones[toneId] ? toneId : null;
    this._emit();
  }

  // ---- configuration ------------------------------------------------------

  /** Edit a tone's parameters. Values are clamped to safe ranges. */
  setTone(id, patch) {
    if (!this.tones[id]) return;
    this.tones[id] = sanitizeTone({ ...this.tones[id], ...patch });
    this._emit();
  }

  resetTone(id) {
    if (!DEFAULT_TONES[id]) return;
    this.tones[id] = sanitizeTone(DEFAULT_TONES[id]);
    this._emit();
  }

  /** Assign a tone to one slot of a tone key. */
  assign(keyId, slot, toneId) {
    const key = this.keys.find((k) => k.id === keyId);
    if (!key || !KEY_SLOTS.includes(slot) || !LATCHABLE.includes(toneId)) return;
    key[slot] = toneId;
    this._emit();
  }

  resetKeys() {
    this.keys = copyKeys(DEFAULT_KEYS);
    this._emit();
  }

  /** Everything worth saving between visits. */
  toJSON() {
    const { handsFree, dual, hornMode } = this.state;
    return {
      version: 2,
      tones: this.tones,
      keys: this.keys.map(({ id, primary, hit, secondary, secondaryHit }) => ({ id, primary, hit, secondary, secondaryHit })),
      options: { handsFree, dual, hornMode }, // park is a vehicle state, not a setting
    };
  }

  /** Restore from `toJSON()` output. Unknown or damaged fields are ignored. */
  load(data) {
    if (!data || typeof data !== 'object') return;
    if (data.tones && typeof data.tones === 'object') {
      for (const id of Object.keys(this.tones)) {
        const saved = data.tones[id];
        if (saved && typeof saved === 'object') this.tones[id] = sanitizeTone({ ...saved, id });
      }
    }
    if (Array.isArray(data.keys)) {
      for (const saved of data.keys) {
        const key = this.keys.find((k) => k.id === saved?.id);
        if (!key) continue;
        for (const slot of KEY_SLOTS) {
          if (LATCHABLE.includes(saved[slot])) key[slot] = saved[slot];
        }
      }
    }
    const o = data.options;
    if (o && typeof o === 'object') {
      const s = this.state;
      s.handsFree = !!o.handsFree;
      s.dual = !!o.dual;
      if (HORN_MODES.includes(o.hornMode)) s.hornMode = o.hornMode;
    }
    this._emit();
  }

  // ---- output -------------------------------------------------------------

  /**
   * Work out what should sound. Returns:
   *   sounding   which rung of the priority ladder wins
   *   requests   every rung that is currently asking to sound
   *   dsp        the state to hand to SirenCore.apply()
   *   keys       lamp state per tone key: 'on' | 'standby' | 'off'
   *   level      alert slide switch position; `lights` is true from level 1
   */
  resolve() {
    const s = this.state;
    const now = this.clock.now();
    const key = this.keys.find((k) => k.id === s.active) || null;
    const hit = !!key && !s.standby && s.hitUntil > now;
    const tonesLive = !!key && !s.standby;

    const requests = {
      pa: s.held.ptt && !s.pttLocked,
      rrb: s.rrb,
      airhorn: s.held.airhorn || s.hornLong || s.audition !== null,
      alarm: s.alarm,
      manual: s.held.manual && !s.park,
      tone: tonesLive,
    };
    const sounding = ['pa', 'rrb', 'airhorn', 'alarm', 'manual', 'tone'].find((r) => requests[r]) || 'idle';

    const T = (id) => this.tones[id] || null;
    const voiceOnly = requests.pa || requests.rrb;
    let override = null;
    if (!voiceOnly) {
      if (s.held.airhorn || s.hornLong) override = T('airhorn');
      else if (s.audition && s.audition !== 'manual') override = T(s.audition);
      else if (s.alarm) override = T('alarm');
    }

    const primaryId = key ? (hit ? key.hit : key.primary) : null;
    const secondaryId = key ? (hit ? key.secondaryHit : key.secondary) : null;

    return {
      sounding,
      requests,
      level: s.level,
      lights: s.level >= 1,
      activeKey: key ? key.id : null,
      standby: !!key && s.standby,
      hit,
      hitRemainingMs: hit ? s.hitUntil - now : 0,
      vehicleHorn: s.vehicleHorn,
      pttLocked: s.pttLocked,
      audition: s.audition,
      primaryTone: tonesLive ? primaryId : null,
      secondaryTone: tonesLive && s.dual ? secondaryId : null,
      keys: Object.fromEntries(this.keys.map((k) => [
        k.id,
        k.id !== s.active ? 'off' : s.standby ? 'standby' : 'on',
      ])),
      dsp: {
        dual: s.dual,
        base: [
          tonesLive ? T(primaryId) : null,
          tonesLive && s.dual ? T(secondaryId) : null,
        ],
        override,
        manual: {
          tone: T('manual'),
          held: requests.manual || s.audition === 'manual',
        },
        aux: requests.pa ? 'pa' : requests.rrb ? 'rrb' : 'none',
      },
    };
  }

  // ---- internals ----------------------------------------------------------

  _hornDown() {
    const s = this.state;
    const tonesLive = s.active !== null && !s.standby;
    s.hornLong = false;

    if (s.handsFree) {
      // Scroll from anywhere; a long press turns the current key off.
      this._hornRole = 'scroll';
      this._setTimer('horn', LONG_PRESS_MS, () => {
        this._hornRole = null;
        this._clearTones();
        this._emit();
      });
    } else if (!tonesLive) {
      this._hornRole = 'vehicle';
      s.vehicleHorn = true;
    } else if (s.hornMode === 'hitngo') {
      this._hornRole = 'hit';
      s.hitUntil = this.clock.now() + HIT_N_GO_MS;
      this._setTimer('hit', HIT_N_GO_MS, () => {
        s.hitUntil = 0;
        this._emit();
      });
    } else {
      // Scroll: decide between a step and the air horn when we know how long
      // the press lasted.
      this._hornRole = 'scroll';
      this._setTimer('horn', LONG_PRESS_MS, () => {
        this._hornRole = 'airhorn';
        s.hornLong = true;
        this._emit();
      });
    }
  }

  _hornUp() {
    const s = this.state;
    this._clearTimer('horn');
    if (this._hornRole === 'scroll') this._scroll(!s.handsFree && s.hornMode === 'scrollOff');
    this._hornRole = null;
    s.hornLong = false;
    s.vehicleHorn = false;
  }

  _scroll(withOff) {
    const s = this.state;
    const index = this.keys.findIndex((k) => k.id === s.active);
    const next = index + 1;
    this._endHit();
    if (next >= this.keys.length) {
      if (withOff) {
        this._clearTones();
        return;
      }
      s.active = this.keys[0].id;
    } else {
      s.active = this.keys[next].id;
    }
    s.standby = s.park;
  }

  _clearTones() {
    this.state.active = null;
    this.state.standby = false;
    this._endHit();
  }

  _endHit() {
    this.state.hitUntil = 0;
    this._clearTimer('hit');
  }

  _setTimer(name, ms, fn) {
    this._clearTimer(name);
    this._timers[name] = this.clock.setTimeout(() => {
      delete this._timers[name];
      fn();
    }, ms);
  }

  _clearTimer(name) {
    if (name in this._timers) {
      this.clock.clearTimeout(this._timers[name]);
      delete this._timers[name];
    }
  }

  _emit() {
    if (this.onChange) this.onChange(this.resolve());
  }
}
