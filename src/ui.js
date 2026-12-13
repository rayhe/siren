/**
 * The page: binds the DOM to a Siren (control-head logic plus sound).
 */

import { Siren } from './siren.js';
import { PitchPlot } from './plot.js';
import {
  DEFAULT_TONES, TONE_ORDER, LATCHABLE, MEASURED,
  toneFreq, manualFreq, cyclePeriod, hornPeriod, describeTone, sanitizeTone,
} from './dsp/tones.js';
import { renderTone, encodeWav } from './dsp/render.js';

const STORE_KEY = 'siren.settings.v2';
const MPH = 0.44704; // metres per second
const PASS_SPEEDS = [30, 50, 75]; // mph
const TRACE_SECONDS = 6;
const RING = 4096;
const TAP_MS = 80;
const BLIP_MS = 500;

const HOTKEYS = { m: 'manual', h: 'airhorn', r: 'horn', t: 'ptt' };
const HORN_SUB = {
  hitngo: 'Hit-N-Go, 8 s',
  scroll: 'tap: next · hold: horn',
  scrollOff: 'tap: next or off',
};
const SLOT_NAMES = {
  primary: 'primary tone',
  hit: 'Hit-N-Go tone',
  secondary: 'secondary tone',
  secondaryHit: 'secondary Hit-N-Go tone',
};
const RATE_WINDOWS = {
  wail: { min: 10, max: 30, label: 'wail' },
  yelp: { min: 150, max: 250, label: 'yelp' },
};

const P = {
  lo: { key: 'lo', label: 'Low pitch', unit: 'Hz', min: 200, max: 2980, step: 5 },
  hi: { key: 'hi', label: 'High pitch', unit: 'Hz', min: 220, max: 3000, step: 5 },
  cpm: { key: 'cpm', label: 'Rate', unit: 'cycles/min', min: 4, max: 1200, log: true },
};
const PARAMS = {
  sweep: [P.lo, P.hi, P.cpm,
    { key: 'rise', label: 'Rising share of cycle', unit: '%', min: 2, max: 98, step: 1, scale: 100 },
    { key: 'curve', label: 'Rise curve (0 = straight)', unit: '', min: -4, max: 6, step: 0.1 },
    { key: 'fall', label: 'Fall curve (0 = straight)', unit: '', min: -4, max: 6, step: 0.1 }],
  twotone: [P.lo, P.hi, P.cpm,
    { key: 'split', label: 'High-tone share of cycle', unit: '%', min: 10, max: 90, step: 1, scale: 100 }],
  manual: [P.lo, P.hi,
    { key: 'riseS', label: 'Climb time', unit: 's', min: 0.2, max: 10, step: 0.1 },
    { key: 'fallS', label: 'Coast time', unit: 's', min: 0.2, max: 15, step: 0.1 }],
  horn: [0, 1, 2, 3].map((index) => (
    { key: 'steps', index, label: `Pitch ${index + 1}`, unit: 'Hz', min: 200, max: 3000, step: 2 })),
  chirp: [P.lo, P.hi,
    { key: 'chirpMs', label: 'Chirp length', unit: 'ms', min: 10, max: 500, step: 5 },
    { key: 'gapMs', label: 'Gap', unit: 'ms', min: 5, max: 500, step: 5 },
    { key: 'count', label: 'Chirps per burst', unit: '', min: 1, max: 8, step: 1 },
    { key: 'periodMs', label: 'Repeat every', unit: 'ms', min: 200, max: 5000, step: 50 }],
};

// A parameter is a field of the tone, or one entry of an array field.
const readParam = (tone, p) => (p.index === undefined ? tone[p.key] : tone[p.key][p.index]);
const patchParam = (tone, p, value) => (p.index === undefined
  ? { [p.key]: value }
  : { [p.key]: tone[p.key].map((v, i) => (i === p.index ? value : v)) });

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

function anchorDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Bind a button as a physical key: pointer presses hold it for as long as the
 * pointer is down; a keyboard or assistive-technology activation taps it.
 */
function bindKey(button, onDown, onUp, tapMs) {
  let down = false;
  const press = () => {
    if (down) return;
    down = true;
    button.classList.add('is-down');
    onDown();
  };
  const release = () => {
    if (!down) return;
    down = false;
    button.classList.remove('is-down');
    onUp();
  };
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    try { button.setPointerCapture(event.pointerId); } catch { /* not capturable */ }
    press();
  });
  button.addEventListener('pointerup', release);
  button.addEventListener('pointercancel', release);
  button.addEventListener('lostpointercapture', release);
  button.addEventListener('contextmenu', (event) => event.preventDefault());
  button.addEventListener('click', (event) => {
    if (event.detail !== 0) return; // pointer clicks were handled above
    press();
    setTimeout(release, tapMs);
  });
  return { press, release };
}

/**
 * Start the app.
 * @param {object} [host] hooks for pages that embed the siren
 * @param {((blob: Blob, filename: string) => Promise<void>) | false} [host.save]
 *        replaces the default "download a file" behaviour; pass `false` where
 *        files cannot be saved at all, and the WAV button is removed
 */
export function start(host = {}) {
  const ui = {
    volume: 35, drive: 25, speaker: true, low: false, echo: false, split: false,
    passSpeed: 50, labTone: 'wail', lastKey: 'wail',
  };
  let view = null;
  let status = { source: [null, null], tone: [null, null], aux: 'none', pass: -1 };
  let passKey = null; // the tone key a drive-by switched on, to switch off afterwards
  let micError = '';
  let audioError = '';
  let radioName = '';
  let saveTimer = 0;

  // ---- sound --------------------------------------------------------------

  const ring = [new Float32Array(RING), new Float32Array(RING)];
  let ringAt = 0;
  const siren = new Siren({
    onChange,
    onTelemetry(report) {
      // The trace shows the pitch a listener hears, so a drive-by bends it.
      const heard = report.pitch || 1;
      for (let i = 0; i < report.f0.length; i++) {
        ring[0][ringAt] = report.f0[i] * heard;
        ring[1][ringAt] = report.f1[i] * heard;
        ringAt = (ringAt + 1) % RING;
      }
      const changed = report.source[0] !== status.source[0] || report.aux !== status.aux;
      const wasPassing = status.pass >= 0;
      const pass = typeof report.pass === 'number' ? report.pass : -1;
      status = { source: report.source, tone: report.tone, aux: report.aux, pass };
      if (changed && view) renderReadout();
      if (wasPassing !== pass >= 0) onPassChange();
      if (pass >= 0) $('road-dot').style.left = `${(pass * 100).toFixed(1)}%`;
    },
  });
  const { controller, engine } = siren;

  const wake = () => {
    const first = !engine.ctx;
    let starting;
    try {
      starting = engine.start();
    } catch (error) {
      starting = Promise.reject(error);
    }
    if (!first || !starting) return;
    starting.then(
      () => { if (view) renderChips(true); },
      (error) => {
        audioError = (error && error.message) || 'Audio could not start.';
        if (view) renderChips(true);
      },
    );
  };

  function onChange(next) {
    view = next;
    engine.setRadioPlaying(controller.state.rrb);
    if (next.activeKey) ui.lastKey = next.activeKey;
    renderKeys();
    renderLevel();
    renderReadout();
    renderChips(true);
    renderLadder();
    $('legend').hidden = !controller.state.dual;
    $('horn-sub').textContent = controller.state.handsFree ? 'tap: next · hold: off' : HORN_SUB[controller.state.hornMode];
    scheduleSave();
  }

  // ---- persistence --------------------------------------------------------

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        const { volume, drive, speaker, low, echo, split, passSpeed, labTone } = ui;
        localStorage.setItem(STORE_KEY, JSON.stringify({
          controller: controller.toJSON(),
          ui: { volume, drive, speaker, low, echo, split, passSpeed, labTone },
        }));
      } catch { /* storage unavailable: settings last for this visit only */ }
    }, 300);
  }

  function restore() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (!saved || typeof saved !== 'object') return;
      controller.load(saved.controller);
      const s = saved.ui || {};
      if (Number.isFinite(s.volume)) ui.volume = Math.min(100, Math.max(0, s.volume));
      if (Number.isFinite(s.drive)) ui.drive = Math.min(100, Math.max(0, s.drive));
      for (const flag of ['speaker', 'low', 'echo', 'split']) {
        if (typeof s[flag] === 'boolean') ui[flag] = s[flag];
      }
      if (PASS_SPEEDS.includes(s.passSpeed)) ui.passSpeed = s.passSpeed;
      if (TONE_ORDER.includes(s.labTone)) ui.labTone = s.labTone;
    } catch { /* damaged or unavailable storage: start from defaults */ }
  }

  // ---- control head -------------------------------------------------------

  const toneButtons = [...document.querySelectorAll('[data-key]')];
  const holdButtons = [...document.querySelectorAll('[data-hold]')];
  const keyBindings = new Map();
  const holdBindings = new Map();

  for (const button of toneButtons) {
    const id = button.dataset.key;
    keyBindings.set(id, bindKey(button, () => { wake(); controller.pressKey(id); }, () => controller.releaseKey(id), TAP_MS));
  }

  for (const button of holdButtons) {
    const input = button.dataset.hold;
    holdBindings.set(input, bindKey(button, () => {
      wake();
      if (input === 'ptt' && !engine.micReady) {
        engine.enableMic().then(
          () => { micError = ''; renderReadout(); renderChips(true); },
          (error) => {
            micError = error && error.name === 'NotAllowedError'
              ? 'Microphone blocked. Talk still mutes the tones.'
              : 'No microphone here. Talk still mutes the tones.';
            renderReadout();
            renderChips(true);
          },
        );
      }
      controller.press(input);
    }, () => controller.release(input), BLIP_MS));
  }

  const releaseEverything = () => {
    for (const binding of keyBindings.values()) binding.release();
    for (const binding of holdBindings.values()) binding.release();
    labHear.release();
  };
  window.addEventListener('blur', releaseEverything);

  const typingTarget = (target) => {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA') return true;
    return target.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button', 'file'].includes(target.type);
  };
  const hotkeyBinding = (event, releasing = false) => {
    // A release always goes through, so a key can never stick down.
    if (!releasing && (event.ctrlKey || event.metaKey || event.altKey || typingTarget(event.target))) return null;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key >= '1' && key <= '9') {
      const toneKey = controller.keys[Number(key) - 1];
      return toneKey ? keyBindings.get(toneKey.id) : null;
    }
    return HOTKEYS[key] ? holdBindings.get(HOTKEYS[key]) : null;
  };
  const allOff = () => {
    passKey = null;
    engine.apply({ pass: null });
    controller.allOff();
  };
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      allOff();
      return;
    }
    if (event.repeat) return;
    const binding = hotkeyBinding(event);
    if (binding) binding.press();
  });
  window.addEventListener('keyup', (event) => {
    const binding = hotkeyBinding(event, true);
    if (binding) binding.release();
  });

  for (const option of ['park', 'handsFree', 'dual', 'alarm', 'rrb']) {
    $(`opt-${option}`).addEventListener('change', (event) => {
      wake();
      controller.set(option, event.target.checked);
    });
  }
  for (const radio of document.querySelectorAll('input[name="hornMode"]')) {
    radio.addEventListener('change', () => {
      if (radio.checked) controller.set('hornMode', radio.value);
    });
  }
  $('all-off').addEventListener('click', allOff);

  const levelRadios = [...document.querySelectorAll('input[name="level"]')];
  for (const radio of levelRadios) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      wake();
      controller.setLevel(Number(radio.value));
    });
  }
  function renderLevel() {
    for (const radio of levelRadios) radio.checked = Number(radio.value) === view.level;
    $('slide').style.setProperty('--level', String(view.level));
    $('lightbar').dataset.on = String(view.lights);
    document.body.dataset.lights = view.lights ? 'on' : 'off';
  }

  $('radio-file').addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    try {
      await engine.loadRadio(file);
      radioName = file.name;
      $('radio-name').textContent = file.name;
      $('opt-rrb').disabled = false;
      engine.setRadioPlaying(controller.state.rrb);
    } catch (error) {
      $('radio-name').textContent = error.message || 'That file could not be used.';
    }
  });

  const applyOutput = () => {
    siren.setSound({
      volume: (ui.volume / 100) ** 2, // a squared taper feels even to the ear
      drive: ui.drive / 100,
      speaker: ui.speaker,
      low: ui.low,
      echo: ui.echo,
      split: ui.split,
    });
    $('volume-out').textContent = `${Math.round(ui.volume)}%`;
    $('drive-out').textContent = `${Math.round(ui.drive)}%`;
  };
  for (const name of ['volume', 'drive']) {
    $(name).addEventListener('input', (event) => {
      ui[name] = Number(event.target.value);
      applyOutput();
      scheduleSave();
    });
  }
  for (const flag of ['speaker', 'low', 'echo', 'split']) {
    $(`opt-${flag}`).addEventListener('change', (event) => {
      ui[flag] = event.target.checked;
      applyOutput();
      scheduleSave();
    });
  }

  // ---- drive-by -----------------------------------------------------------

  for (const radio of document.querySelectorAll('input[name="passSpeed"]')) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      ui.passSpeed = Number(radio.value);
      scheduleSave();
    });
  }
  $('pass-go').addEventListener('click', () => {
    if (status.pass >= 0) {
      siren.cancelDriveBy();
      return;
    }
    wake();
    if (view.sounding === 'idle' && !view.standby) {
      // Nothing is sounding: run Wail for the pass and switch it off after.
      passKey = controller.keys[0].id;
      siren.tap(passKey);
    }
    siren.driveBy({ speed: ui.passSpeed * MPH });
  });
  function onPassChange() {
    const passing = status.pass >= 0;
    $('pass-go').textContent = passing ? 'Stop drive-by' : 'Start drive-by';
    $('pass-go').classList.toggle('is-down', passing);
    $('road').hidden = !passing;
    if (!passing && passKey) {
      if (controller.state.active === passKey && !controller.state.standby) siren.tap(passKey);
      passKey = null;
    }
    if (view) renderChips(true);
  }

  function renderKeys() {
    for (const button of toneButtons) {
      const lamp = view.keys[button.dataset.key];
      button.setAttribute('aria-pressed', String(lamp !== 'off'));
      button.dataset.state = lamp;
    }
    const s = controller.state;
    for (const button of holdButtons) {
      button.setAttribute('aria-pressed', String(s.held[button.dataset.hold]));
    }
  }

  const toneName = (id) => (controller.tones[id] ? controller.tones[id].name : '');
  const previewTone = () => {
    const key = controller.keys.find((k) => k.id === ui.lastKey) || controller.keys[0];
    return controller.tones[key.primary];
  };

  function renderReadout() {
    const s = controller.state;
    let eyebrow = 'Now sounding';
    let name = '';
    let spec = '';
    const coasting = status.source[0] === 'manual' && !view.requests.manual;

    switch (view.sounding) {
      case 'pa':
        eyebrow = 'Live';
        name = 'Microphone';
        spec = micError || 'Tones are muted while you hold Talk.';
        break;
      case 'rrb':
        eyebrow = 'Rebroadcast';
        name = 'Radio';
        spec = radioName ? `Playing ${radioName}. Tones are muted.` : 'Tones are muted.';
        break;
      case 'airhorn':
        if (s.audition && !s.held.airhorn && !s.hornLong) {
          eyebrow = 'Tone lab';
          name = toneName(s.audition);
          spec = describeTone(controller.tones[s.audition]);
        } else {
          name = 'Air horn';
          spec = describeTone(controller.tones.airhorn);
        }
        break;
      case 'alarm':
        name = 'Alarm';
        spec = describeTone(controller.tones.alarm);
        break;
      case 'manual':
        name = 'Manual';
        spec = 'Climbing. Release to coast down.';
        break;
      case 'tone':
        if (coasting) {
          name = 'Manual';
          spec = `Coasting down, then back to ${toneName(view.primaryTone)}.`;
        } else {
          if (view.hit) eyebrow = 'Hit-N-Go';
          name = view.secondaryTone
            ? `${toneName(view.primaryTone)} + ${toneName(view.secondaryTone)}`
            : toneName(view.primaryTone);
          spec = describeTone(controller.tones[view.primaryTone]);
        }
        break;
      default:
        if (coasting) {
          name = 'Manual';
          spec = 'Coasting down.';
        } else if (view.standby) {
          eyebrow = 'Standby';
          name = previewTone().name;
          spec = s.park
            ? 'Park is holding this tone silent.'
            : 'Out of park. Press the blinking key to resume, or hold it to cancel.';
        } else {
          eyebrow = 'Ready';
          name = previewTone().name;
          spec = engine.ctx ? describeTone(previewTone()) : 'Press a tone key to start the sound.';
        }
    }
    $('readout-eyebrow').textContent = eyebrow;
    $('readout-name').textContent = name;
    $('readout-spec').textContent = spec;
    $('display').dataset.sounding = view.sounding;
  }

  let chipKey = '';
  function renderChips(force = false) {
    const s = controller.state;
    const chips = [];
    if (view.hit) chips.push(['accent', `Hit-N-Go ${(view.hitRemainingMs / 1000).toFixed(1)} s`]);
    if (status.pass >= 0) chips.push(['accent', `Drive-by ${ui.passSpeed} mph`]);
    if (view.level) chips.push(['', `Alert ${view.level}`]);
    if (view.standby) chips.push(['blink', 'Standby']);
    if (s.park) chips.push(['', 'Park']);
    if (s.handsFree) chips.push(['', 'Hands-free']);
    if (s.dual) chips.push(['', 'Dual tone']);
    if (view.vehicleHorn) chips.push(['', 'Vehicle horn: no tone is live']);
    if (view.pttLocked) chips.push(['live', 'Mic lockout: release Talk']);
    if (audioError) chips.push(['live', audioError]);
    if (engine.mode === 'main-thread') chips.push(['', 'Compatibility audio']);
    const key = JSON.stringify(chips);
    if (!force && key === chipKey) return;
    chipKey = key;
    $('chips').replaceChildren(...chips.map(([kind, text]) => el('li', { className: `chip ${kind}`, textContent: text })));
  }

  function renderLadder() {
    const coasting = status.source[0] === 'manual' && !view.requests.manual;
    for (const item of $('ladder').children) {
      const rung = item.dataset.rung;
      let state = 'idle';
      let text = '';
      if (view.sounding === rung) {
        state = 'sounding';
        text = 'Has the speaker';
      } else if (view.requests[rung]) {
        state = 'waiting';
        text = 'Overridden';
      } else if (rung === 'tone' && view.standby) {
        state = 'waiting';
        text = 'Standby';
      }
      if (rung === 'manual' && coasting && state === 'idle') {
        state = 'sounding';
        text = 'Coasting down';
      }
      item.dataset.state = state;
      item.querySelector('.rung-state').textContent = text;
    }
  }

  function renderGlyphs() {
    for (const button of toneButtons) {
      const key = controller.keys.find((k) => k.id === button.dataset.key);
      const tone = controller.tones[key.primary];
      const columns = 192;
      let d = '';
      for (let i = 0; i <= columns; i++) {
        const f = toneFreq(tone, (i / columns) * 2.4);
        const u = Math.log(Math.min(1900, Math.max(480, f)) / 480) / Math.log(1900 / 480);
        d += `${i ? 'L' : 'M'}${((i / columns) * 96).toFixed(1)} ${(24 - u * 22).toFixed(1)}`;
      }
      button.querySelector('.glyph path').setAttribute('d', d);
      button.title = `${tone.name}: ${describeTone(tone)}`;
    }
  }

  // ---- live trace ---------------------------------------------------------

  const css = getComputedStyle(document.documentElement);
  const color1 = css.getPropertyValue('--trace-1').trim() || '#d6890f';
  const color2 = css.getPropertyValue('--trace-2').trim() || '#3b93ee';
  const trace = new PitchPlot($('trace'), { tip: $('trace-tip') });
  let scratch = [new Float32Array(0), new Float32Array(0)];

  const agoLabel = (t) => {
    const ago = TRACE_SECONDS - t;
    return ago < 0.05 ? 'now' : `−${Number(ago.toFixed(1))} s`;
  };

  function drawTrace() {
    const n = Math.min(RING, Math.round(TRACE_SECONDS * engine.telemetryRate));
    if (scratch[0].length !== n) scratch = [new Float32Array(n), new Float32Array(n)];
    let any0 = false;
    let any1 = false;
    for (let i = 0; i < n; i++) {
      const at = (ringAt - n + i + RING * 2) % RING;
      const a = ring[0][at];
      const b = ring[1][at];
      scratch[0][i] = a;
      scratch[1][i] = b;
      if (a > 0) any0 = true;
      if (b > 0) any1 = true;
    }

    if (any0 || any1) {
      const series = [{ values: scratch[0], color: color1, name: 'Primary', endLabel: true }];
      if (any1 || controller.state.dual) {
        series.push({ values: scratch[1], color: color2, name: 'Secondary', endLabel: true });
      }
      trace.draw({ span: TRACE_SECONDS, series, tick: agoLabel });
      return;
    }

    // Nothing has sounded lately: show what the selected tone will look like.
    const tone = previewTone();
    const columns = 900;
    const values = new Float32Array(columns);
    for (let i = 0; i < columns; i++) values[i] = toneFreq(tone, (i / (columns - 1)) * TRACE_SECONDS);
    trace.draw({
      span: TRACE_SECONDS,
      series: [{ values, color: color1, name: tone.name, dim: true }],
      tick: (t) => `${Number(t.toFixed(1))} s`,
      note: `preview: ${tone.name}`,
    });
  }

  function loop() {
    drawTrace();
    if (view && view.hit) {
      view.hitRemainingMs = Math.max(0, controller.state.hitUntil - Date.now());
      renderChips();
    }
    requestAnimationFrame(loop);
  }

  // ---- tone lab -----------------------------------------------------------

  const lab = new PitchPlot($('lab-plot'), { tip: $('lab-tip') });
  const labTone = () => controller.tones[ui.labTone];

  const secondsLabel = (span) => (t) => (span < 1.5 ? `${Math.round(t * 1000)} ms` : `${Number(t.toFixed(2))} s`);

  function drawLab() {
    const tone = labTone();
    const columns = 900;
    const values = new Float32Array(columns);
    let span;
    let note = '';
    if (tone.kind === 'manual') {
      const hold = tone.riseS + 1;
      span = hold + tone.fallS + 0.3;
      for (let i = 0; i < columns; i++) values[i] = manualFreq(tone, hold, (i / (columns - 1)) * span);
      note = `held for ${Number(hold.toFixed(1))} s, then released`;
    } else if (tone.kind === 'horn') {
      span = hornPeriod(tone) * 3;
      for (let i = 0; i < columns; i++) values[i] = toneFreq(tone, (i / (columns - 1)) * span);
      note = 'three round trips';
    } else {
      const period = cyclePeriod(tone);
      span = period ? period * 2 : 0.4;
      for (let i = 0; i < columns; i++) values[i] = toneFreq(tone, (i / (columns - 1)) * span);
      note = period ? 'two cycles' : 'first 400 ms';
    }
    lab.draw({
      span,
      series: [{ values, color: color1, name: tone.name }],
      tick: secondsLabel(span),
      note,
    });

    const spec = $('lab-spec');
    spec.replaceChildren(el('span', { textContent: describeTone(tone) }));
    if (!MEASURED.includes(tone.id)) {
      spec.append(el('span', { className: 'pill', textContent: 'This project\u2019s own tone' }));
    } else if (JSON.stringify(sanitizeTone(tone)) === JSON.stringify(sanitizeTone(DEFAULT_TONES[tone.id]))) {
      spec.append(el('span', { className: 'pill ok', textContent: 'Fitted to the measured sample' }));
    } else {
      spec.append(el('span', { className: 'pill warn', textContent: 'Edited: no longer the measured fit' }));
    }
    const rateWindow = RATE_WINDOWS[tone.id];
    if (rateWindow) {
      const inside = tone.cpm >= rateWindow.min && tone.cpm <= rateWindow.max;
      spec.append(el('span', {
        className: `pill ${inside ? 'ok' : 'warn'}`,
        textContent: `${inside ? 'Inside' : 'Outside'} the usual ${rateWindow.label} rate, ${rateWindow.min}–${rateWindow.max} cycles/min`,
      }));
    }
  }

  const toSlider = (p, value) => (p.log
    ? Math.round((1000 * Math.log(value / p.min)) / Math.log(p.max / p.min))
    : value * (p.scale || 1));
  const fromSlider = (p, raw) => {
    if (!p.log) return raw / (p.scale || 1);
    const v = p.min * Math.pow(p.max / p.min, raw / 1000);
    return v >= 20 ? Math.round(v) : Math.round(v * 2) / 2;
  };
  const showValue = (p, value) => {
    const shown = value * (p.log ? 1 : p.scale || 1);
    const digits = p.step && p.step < 0.1 ? 2 : p.step && p.step < 1 ? 1 : shown < 20 && p.log ? 1 : 0;
    const text = Number(shown.toFixed(digits)).toLocaleString('en-US');
    return p.unit ? `${text} ${p.unit}` : text;
  };

  function buildLab() {
    const tone = labTone();
    const rows = PARAMS[tone.kind].map((p) => {
      const id = p.index === undefined ? `param-${p.key}` : `param-${p.key}-${p.index}`;
      const input = el('input', {
        type: 'range', id,
        min: String(p.log ? 0 : p.min), max: String(p.log ? 1000 : p.max), step: String(p.log ? 1 : p.step),
        value: String(toSlider(p, readParam(tone, p))),
      });
      const output = el('output', { htmlFor: id, textContent: showValue(p, readParam(tone, p)) });
      input.addEventListener('input', () => {
        controller.setTone(tone.id, patchParam(labTone(), p, fromSlider(p, Number(input.value))));
        const now = labTone();
        // Linked limits (high must stay above low) can move a neighbour.
        for (const row of rows) {
          if (row.p !== p) row.input.value = String(toSlider(row.p, readParam(now, row.p)));
          row.output.textContent = showValue(row.p, readParam(now, row.p));
        }
        afterToneEdit();
      });
      return { p, input, output, node: el('div', { className: 'param' }, el('label', { htmlFor: id, textContent: p.label }), input, output) };
    });

    const wave = el('select', { id: 'param-wave' },
      el('option', { value: 'square', textContent: 'Square (as a siren amplifier)' }),
      el('option', { value: 'sine', textContent: 'Sine (soft)' }));
    wave.value = tone.wave;
    wave.addEventListener('change', () => {
      controller.setTone(tone.id, { wave: wave.value });
      afterToneEdit();
    });
    const waveRow = el('div', { className: 'param' },
      el('label', { htmlFor: 'param-wave', textContent: 'Waveform' }), wave, el('span'));

    $('lab-params').replaceChildren(...rows.map((r) => r.node), waveRow);
    $('lab-note').textContent = '';
    for (const input of $('tone-picker').querySelectorAll('input')) input.checked = input.value === ui.labTone;
    drawLab();
  }

  function afterToneEdit() {
    drawLab();
    renderGlyphs();
    if (view) renderReadout();
  }

  $('tone-picker').replaceChildren(...TONE_ORDER.map((id) => {
    const input = el('input', { type: 'radio', name: 'labTone', id: `lab-${id}`, value: id });
    input.addEventListener('change', () => {
      ui.labTone = id;
      buildLab();
      scheduleSave();
    });
    return el('label', {}, input, el('span', { textContent: controller.tones[id].name }));
  }));

  const labHear = bindKey($('lab-hear'), () => { wake(); controller.audition(ui.labTone); }, () => controller.audition(null), 900);

  $('lab-reset').addEventListener('click', () => {
    controller.resetTone(ui.labTone);
    buildLab();
    afterToneEdit();
  });

  if (host.save === false) $('lab-wav').hidden = true;
  $('lab-wav').addEventListener('click', async () => {
    const tone = labTone();
    const note = $('lab-note');
    try {
      const rendered = renderTone(tone, {
        cycles: 1, minSeconds: 3, speaker: ui.speaker, low: ui.low, drive: ui.drive / 100,
      });
      const blob = new Blob([encodeWav([rendered.samples], rendered.sampleRate)], { type: 'audio/wav' });
      const filename = `siren-${tone.id}.wav`;
      if (host.save) await host.save(blob, filename);
      else anchorDownload(blob, filename);
      note.textContent = `${filename}: ${rendered.seconds.toFixed(2)} s, 48 kHz mono${rendered.loop ? ', loops seamlessly' : ''}.`;
    } catch (error) {
      note.textContent = `The file was not saved. ${error && error.message ? error.message : ''}`.trim();
    }
  });

  // ---- key programming ----------------------------------------------------

  function buildAssign() {
    const cell = (key, slot) => {
      const select = el('select', { id: `assign-${key.id}-${slot}` },
        ...LATCHABLE.map((id) => el('option', { value: id, textContent: controller.tones[id].name })));
      select.setAttribute('aria-label', `${key.label} key: ${SLOT_NAMES[slot]}`);
      select.value = key[slot];
      select.addEventListener('change', () => {
        controller.assign(key.id, slot, select.value);
        renderGlyphs();
      });
      return el('td', {}, select);
    };
    $('assign').tBodies[0].replaceChildren(...controller.keys.flatMap((key) => {
      const head = el('th', { scope: 'rowgroup', rowSpan: 2, textContent: key.label });
      return [
        el('tr', { className: 'group-start' }, head, el('td', { className: 'speaker', textContent: 'Primary' }), cell(key, 'primary'), cell(key, 'hit')),
        el('tr', {}, el('td', { className: 'speaker', textContent: 'Secondary' }), cell(key, 'secondary'), cell(key, 'secondaryHit')),
      ];
    }));
  }
  $('keys-reset').addEventListener('click', () => {
    controller.resetKeys();
    buildAssign();
    renderGlyphs();
  });

  // ---- go -----------------------------------------------------------------

  restore();
  const s = controller.state;
  $('opt-handsFree').checked = s.handsFree;
  $('opt-dual').checked = s.dual;
  $(`horn-${s.hornMode}`).checked = true;
  $('volume').value = String(ui.volume);
  $('drive').value = String(ui.drive);
  for (const flag of ['speaker', 'low', 'echo', 'split']) $(`opt-${flag}`).checked = ui[flag];
  $(`pass-${ui.passSpeed}`).checked = true;
  applyOutput();
  buildAssign();
  buildLab();
  renderGlyphs();
  onChange(controller.resolve());
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { drawLab(); });
  requestAnimationFrame(loop);

  return { controller, engine };
}
