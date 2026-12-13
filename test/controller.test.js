import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SirenController, DEFAULT_KEYS, HIT_N_GO_MS, LONG_PRESS_MS, MIC_LOCKOUT_MS,
} from '../src/controller.js';
import { DEFAULT_TONES } from '../src/dsp/tones.js';
import { FakeClock } from './helpers.js';

function setup() {
  const clock = new FakeClock();
  const views = [];
  const c = new SirenController({ clock, onChange: (v) => views.push(v) });
  const tap = (input, ms = 50) => {
    c.press(input);
    clock.advance(ms);
    c.release(input);
  };
  const tapKey = (id, ms = 50) => {
    c.pressKey(id);
    clock.advance(ms);
    c.releaseKey(id);
  };
  return { c, clock, views, tap, tapKey };
}

const ids = (view) => view.dsp.base.map((t) => (t ? t.id : null));

test('starts idle and silent', () => {
  const { c } = setup();
  const v = c.resolve();
  assert.equal(v.sounding, 'idle');
  assert.deepEqual(ids(v), [null, null]);
  assert.equal(v.dsp.override, null);
  assert.equal(v.dsp.aux, 'none');
  assert.deepEqual(Object.values(v.keys), ['off', 'off', 'off', 'off']);
});

test('tone keys latch, swap and toggle off', () => {
  const { c, tapKey } = setup();
  tapKey('wail');
  assert.equal(c.resolve().sounding, 'tone');
  assert.deepEqual(ids(c.resolve()), ['wail', null]);
  assert.equal(c.resolve().keys.wail, 'on');

  tapKey('yelp');
  assert.deepEqual(ids(c.resolve()), ['yelp', null]);
  assert.equal(c.resolve().keys.wail, 'off');

  tapKey('yelp');
  assert.equal(c.resolve().sounding, 'idle');
});

test('dual tone adds the secondary tone of the key', () => {
  const { c, tapKey } = setup();
  c.set('dual', true);
  tapKey('wail');
  assert.deepEqual(ids(c.resolve()), ['wail', 'yelp']);
  assert.equal(c.resolve().dsp.dual, true);
});

test('priority ladder: pa > rrb > air horn > alarm > manual > tone', () => {
  const { c, tapKey } = setup();
  tapKey('wail');
  assert.equal(c.resolve().sounding, 'tone');

  c.press('manual');
  assert.equal(c.resolve().sounding, 'manual');
  assert.equal(c.resolve().dsp.manual.held, true);

  c.set('alarm', true);
  assert.equal(c.resolve().sounding, 'alarm');
  assert.equal(c.resolve().dsp.override.id, 'alarm');

  c.press('airhorn');
  assert.equal(c.resolve().sounding, 'airhorn');
  assert.equal(c.resolve().dsp.override.id, 'airhorn');

  c.set('rrb', true);
  assert.equal(c.resolve().sounding, 'rrb');
  assert.equal(c.resolve().dsp.aux, 'rrb');
  assert.equal(c.resolve().dsp.override, null, 'radio silences the air horn');

  c.press('ptt');
  assert.equal(c.resolve().sounding, 'pa');
  assert.equal(c.resolve().dsp.aux, 'pa');

  // Everything below is still requesting; releasing from the top hands down in order.
  const r = c.resolve().requests;
  assert.deepEqual(r, { pa: true, rrb: true, airhorn: true, alarm: true, manual: true, tone: true });
  c.release('ptt');
  assert.equal(c.resolve().sounding, 'rrb');
  c.set('rrb', false);
  assert.equal(c.resolve().sounding, 'airhorn');
  c.release('airhorn');
  assert.equal(c.resolve().sounding, 'alarm');
  c.set('alarm', false);
  assert.equal(c.resolve().sounding, 'manual');
  c.release('manual');
  assert.equal(c.resolve().sounding, 'tone');
});

test('horn ring passes through to the vehicle horn when no tone is live', () => {
  const { c } = setup();
  c.press('horn');
  const v = c.resolve();
  assert.equal(v.vehicleHorn, true);
  assert.equal(v.sounding, 'idle');
  c.release('horn');
  assert.equal(c.resolve().vehicleHorn, false);
});

test('Hit-N-Go swaps to the alternate tones for eight seconds', () => {
  const { c, clock, tap, tapKey } = setup();
  c.set('dual', true);
  tapKey('wail');
  tap('horn');
  let v = c.resolve();
  assert.equal(v.hit, true);
  assert.deepEqual(ids(v), ['yelp', 'lowyelp']);
  assert.ok(v.hitRemainingMs > HIT_N_GO_MS - 100);

  clock.advance(HIT_N_GO_MS - 200);
  assert.equal(c.resolve().hit, true, 'still active just before eight seconds');
  clock.advance(200);
  v = c.resolve();
  assert.equal(v.hit, false);
  assert.deepEqual(ids(v), ['wail', 'yelp']);
});

test('Hit-N-Go restarts on a second press and ends when the key changes', () => {
  const { c, clock, tap, tapKey } = setup();
  tapKey('wail');
  tap('horn');
  clock.advance(5000);
  tap('horn');
  clock.advance(5000);
  assert.equal(c.resolve().hit, true, 'second press restarted the timer');

  tapKey('hilo');
  assert.equal(c.resolve().hit, false);
  assert.deepEqual(ids(c.resolve()), ['hilo1', null]);
});

test('scroll: short horn presses step through the keys and wrap', () => {
  const { c, tap, tapKey } = setup();
  c.set('hornMode', 'scroll');
  tapKey('wail');
  const seen = [];
  for (let i = 0; i < DEFAULT_KEYS.length; i++) {
    tap('horn');
    seen.push(c.resolve().activeKey);
  }
  assert.deepEqual(seen, ['yelp', 'hilo', 'hyper', 'wail']);
});

test('scroll: a long horn press sounds the air horn while held', () => {
  const { c, clock, tapKey } = setup();
  c.set('hornMode', 'scroll');
  tapKey('wail');
  c.press('horn');
  clock.advance(LONG_PRESS_MS - 1);
  assert.equal(c.resolve().sounding, 'tone');
  clock.advance(1);
  assert.equal(c.resolve().sounding, 'airhorn');
  c.release('horn');
  const v = c.resolve();
  assert.equal(v.sounding, 'tone');
  assert.equal(v.activeKey, 'wail', 'a long press does not step');
});

test('scroll on/off adds an OFF stop after the last key', () => {
  const { c, tap, tapKey } = setup();
  c.set('hornMode', 'scrollOff');
  tapKey('hyper');
  tap('horn');
  assert.equal(c.resolve().activeKey, null);
  assert.equal(c.resolve().sounding, 'idle');
  // With the tones off the horn ring belongs to the vehicle again.
  c.press('horn');
  assert.equal(c.resolve().vehicleHorn, true);
  c.release('horn');
});

test('hands-free: horn ring scrolls from silence, long press turns the key off', () => {
  const { c, clock, tap } = setup();
  c.set('handsFree', true);
  tap('horn');
  assert.equal(c.resolve().activeKey, 'wail');
  tap('horn');
  assert.equal(c.resolve().activeKey, 'yelp');

  c.press('horn');
  clock.advance(LONG_PRESS_MS);
  assert.equal(c.resolve().activeKey, null);
  c.release('horn');
  assert.equal(c.resolve().activeKey, null, 'releasing after a long press does not scroll');
});

test('hands-free disables Hit-N-Go', () => {
  const { c, tap, tapKey } = setup();
  c.set('handsFree', true);
  tapKey('wail');
  tap('horn');
  const v = c.resolve();
  assert.equal(v.hit, false);
  assert.equal(v.activeKey, 'yelp', 'the press scrolled instead');
});

test('park kill puts the tone in standby; it resumes only when the key is pressed', () => {
  const { c, tapKey } = setup();
  tapKey('wail');
  c.set('park', true);
  let v = c.resolve();
  assert.equal(v.standby, true);
  assert.equal(v.keys.wail, 'standby');
  assert.equal(v.sounding, 'idle');
  assert.deepEqual(ids(v), [null, null]);

  c.set('park', false);
  v = c.resolve();
  assert.equal(v.standby, true, 'still in standby after leaving park');
  assert.equal(v.sounding, 'idle');

  tapKey('wail');
  v = c.resolve();
  assert.equal(v.standby, false);
  assert.equal(v.sounding, 'tone');
});

test('a long press on a standby key turns it off', () => {
  const { c, clock, tapKey } = setup();
  tapKey('wail');
  c.set('park', true);
  c.set('park', false);
  c.pressKey('wail');
  clock.advance(LONG_PRESS_MS);
  c.releaseKey('wail');
  const v = c.resolve();
  assert.equal(v.activeKey, null);
  assert.equal(v.keys.wail, 'off');
});

test('in park: keys latch into standby, manual is blocked, air horn and alarm still work', () => {
  const { c, tapKey } = setup();
  c.set('park', true);
  tapKey('yelp');
  assert.equal(c.resolve().keys.yelp, 'standby');
  assert.equal(c.resolve().sounding, 'idle');

  c.press('manual');
  assert.equal(c.resolve().sounding, 'idle');
  assert.equal(c.resolve().dsp.manual.held, false);
  c.release('manual');

  c.press('airhorn');
  assert.equal(c.resolve().sounding, 'airhorn');
  c.release('airhorn');

  c.set('alarm', true);
  assert.equal(c.resolve().sounding, 'alarm');

  tapKey('yelp');
  assert.equal(c.resolve().activeKey, null, 'pressing the standby key in park cancels it');
});

test('microphone lockout trips after 30 seconds and clears on release', () => {
  const { c, clock, tapKey } = setup();
  tapKey('wail');
  c.press('ptt');
  clock.advance(MIC_LOCKOUT_MS - 1);
  assert.equal(c.resolve().sounding, 'pa');
  clock.advance(1);
  let v = c.resolve();
  assert.equal(v.pttLocked, true);
  assert.equal(v.sounding, 'tone', 'the tone returns while the mic is locked out');
  assert.equal(v.dsp.aux, 'none');

  c.release('ptt');
  c.press('ptt');
  v = c.resolve();
  assert.equal(v.pttLocked, false);
  assert.equal(v.sounding, 'pa');
});

test('allOff clears the latched tone and any Hit-N-Go', () => {
  const { c, tap, tapKey } = setup();
  tapKey('wail');
  tap('horn');
  c.allOff();
  const v = c.resolve();
  assert.equal(v.activeKey, null);
  assert.equal(v.hit, false);
});

test('alert levels: 1 is lights only, 2 latches Wail, 3 latches Yelp, 0 clears', () => {
  const { c } = setup();
  assert.equal(c.resolve().lights, false);

  c.setLevel(1);
  assert.equal(c.resolve().lights, true);
  assert.equal(c.resolve().sounding, 'idle');

  c.setLevel(2);
  assert.deepEqual(ids(c.resolve()), ['wail', null]);
  c.setLevel(3);
  assert.deepEqual(ids(c.resolve()), ['yelp', null]);
  assert.equal(c.resolve().level, 3);

  c.setLevel(1);
  assert.equal(c.resolve().sounding, 'idle');
  assert.equal(c.resolve().lights, true);

  c.setLevel(3);
  c.setLevel(0);
  assert.equal(c.resolve().sounding, 'idle');
  assert.equal(c.resolve().lights, false);

  for (const bad of [4, -1, 'x', NaN]) c.setLevel(bad);
  assert.equal(c.resolve().level, 0);
});

test('alert levels leave the tone keys free, respect park, and clear with allOff', () => {
  const { c, tapKey } = setup();
  c.setLevel(1);
  tapKey('hilo');
  assert.deepEqual(ids(c.resolve()), ['hilo1', null]);
  assert.equal(c.resolve().level, 1, 'a key press does not move the switch');

  c.setLevel(2);
  tapKey('wail');
  assert.equal(c.resolve().sounding, 'idle', 'the lit key still toggles off');
  assert.equal(c.resolve().lights, true);

  c.set('park', true);
  c.setLevel(3);
  assert.equal(c.resolve().standby, true, 'in park the tone waits in standby');
  assert.equal(c.resolve().keys.yelp, 'standby');

  c.allOff();
  assert.equal(c.resolve().level, 0);
  assert.equal(c.resolve().lights, false);
  assert.equal(c.resolve().activeKey, null);
});

test('audition plays a lab tone as an override, manual as a held manual', () => {
  const { c } = setup();
  c.audition('hyperlo2');
  assert.equal(c.resolve().dsp.override.id, 'hyperlo2');
  c.audition('manual');
  assert.equal(c.resolve().dsp.override, null);
  assert.equal(c.resolve().dsp.manual.held, true);
  c.audition(null);
  assert.equal(c.resolve().sounding, 'idle');
  c.audition('not-a-tone');
  assert.equal(c.resolve().audition, null);
});

test('tone edits reach the DSP state and are clamped', () => {
  const { c, tapKey } = setup();
  tapKey('wail');
  c.setTone('wail', { hi: 1700, cpm: 99999 });
  const tone = c.resolve().dsp.base[0];
  assert.equal(tone.hi, 1700);
  assert.equal(tone.cpm, 1200);
  c.resetTone('wail');
  assert.deepEqual(c.resolve().dsp.base[0], { ...DEFAULT_TONES.wail });
});

test('key assignment accepts latchable tones only', () => {
  const { c, tapKey } = setup();
  c.assign('wail', 'primary', 'hilo2');
  c.assign('wail', 'primary', 'airhorn');
  c.assign('wail', 'bogus', 'yelp');
  tapKey('wail');
  assert.deepEqual(ids(c.resolve()), ['hilo2', null]);
  c.resetKeys();
  assert.deepEqual(ids(c.resolve()), ['wail', null]);
});

test('settings round-trip through JSON and ignore damage', () => {
  const { c } = setup();
  c.setTone('yelp', { cpm: 222 });
  c.assign('hyper', 'secondary', 'hilo2');
  c.set('dual', true);
  c.set('hornMode', 'scrollOff');
  const saved = JSON.parse(JSON.stringify(c.toJSON()));

  const fresh = setup().c;
  fresh.load(saved);
  assert.equal(fresh.tones.yelp.cpm, 222);
  assert.equal(fresh.keys.find((k) => k.id === 'hyper').secondary, 'hilo2');
  assert.equal(fresh.state.dual, true);
  assert.equal(fresh.state.hornMode, 'scrollOff');

  const damaged = setup().c;
  damaged.load({ tones: { wail: { lo: 'x', hi: null }, ghost: {} }, keys: [{ id: 'wail', primary: 'airhorn' }, null], options: { hornMode: 'nope' } });
  assert.deepEqual(damaged.tones.wail, { ...DEFAULT_TONES.wail });
  assert.equal(damaged.keys[0].primary, 'wail');
  assert.equal(damaged.state.hornMode, 'hitngo');
  damaged.load(null);
  damaged.load('junk');
});

test('onChange fires with the resolved view', () => {
  const { c, views } = setup();
  c.pressKey('wail');
  assert.equal(views.at(-1).activeKey, 'wail');
  assert.equal(views.at(-1).sounding, 'tone');
});
