import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as lib from '../src/index.js';
import { FakeClock } from './helpers.js';

test('the entry point exports the public pieces', () => {
  for (const name of [
    'Siren', 'SirenController', 'SirenEngine', 'SirenCore',
    'DEFAULT_TONES', 'TONE_ORDER', 'MEASURED', 'toneFreq', 'manualFreq', 'describeTone',
    'renderTone', 'renderPassBy', 'encodeWav', 'passBy',
  ]) {
    assert.ok(lib[name] !== undefined, `${name} is exported`);
  }
});

test('Siren: key presses reach the engine state before audio has started', () => {
  const views = [];
  const siren = new lib.Siren({ clock: new FakeClock(), onChange: (v) => views.push(v) });
  assert.equal(siren.engine.state.base[0], null);

  siren.tap('wail');
  assert.equal(siren.engine.state.base[0].id, 'wail');
  assert.equal(siren.view.sounding, 'tone');
  assert.equal(views.length > 0, true);

  siren.hold('airhorn');
  assert.equal(siren.engine.state.override.id, 'airhorn');
  siren.release('airhorn');
  assert.equal(siren.engine.state.override, null);

  siren.setLevel(3);
  assert.equal(siren.engine.state.base[0].id, 'yelp');
  siren.allOff();
  assert.equal(siren.engine.state.base[0], null);
});

test('Siren: sound settings and drive-by are passed through, unknown keys are not', () => {
  const siren = new lib.Siren({ clock: new FakeClock() });
  siren.setSound({ volume: 0.2, low: true, drive: 0.6, nonsense: 1 });
  assert.equal(siren.engine.state.volume, 0.2);
  assert.equal(siren.engine.state.low, true);
  assert.equal(siren.engine.state.drive, 0.6);
  assert.equal('nonsense' in siren.engine.state, false);

  siren.driveBy({ speed: 30 });
  assert.deepEqual(siren.engine.state.pass, { speed: 30 });
  siren.cancelDriveBy();
  assert.equal(siren.engine.state.pass, null);
});

test('a tone rendered through the entry point is a playable WAV', () => {
  const { samples, sampleRate } = lib.renderTone(lib.DEFAULT_TONES.hilo1, { cycles: 1, minSeconds: 0 });
  const wav = new Uint8Array(lib.encodeWav([samples], sampleRate));
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), 'RIFF');
  assert.equal(wav.length, 44 + samples.length * 2);
});
