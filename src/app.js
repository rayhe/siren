import { SirenEngine } from './engine.js';
import { TONES, TONE_ORDER, describeTone } from './tones.js';
import { renderToneWav } from './render.js';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

let selectedTone = 'wail';
let activeTone = null;
let passByFrame = null;

const engine = new SirenEngine({
  volume: 0.35,
  onFrequency(frequency, toneId) {
    $('#frequencyReadout').textContent = frequency ? `${Math.round(frequency)} Hz` : '0 Hz';
    if (toneId !== activeTone) setActiveTone(toneId);
  }
});

function setStatus(toneId) {
  const tone = toneId ? TONES[toneId] : null;
  $('#statusTone').textContent = tone ? tone.label : 'Standby';
  $('#statusDetail').textContent = tone
    ? `${describeTone(tone)} · ${tone.description}`
    : 'Press a tone. Sound starts only after your click.';
  $('#statusDot').classList.toggle('live', Boolean(tone));
  document.body.classList.toggle('alerting', Boolean(tone));
}

function setActiveTone(toneId) {
  activeTone = toneId;
  if (toneId) selectedTone = toneId;
  $$('[data-tone]').forEach((button) => {
    const active = button.dataset.tone === toneId;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  $$('[data-library-tone]').forEach((button) => {
    const active = button.dataset.libraryTone === toneId;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  if (!toneId) setLevel(0, false);
  setStatus(toneId);
}

function setLevel(level, startTone = true) {
  $$('[data-level]').forEach((button) => {
    button.classList.toggle('active', Number(button.dataset.level) === level);
  });
  if (!startTone) return;
  if (level === 0) stopAll();
  if (level === 1) stopAll();
  if (level === 2) playTone('wail');
  if (level === 3) playTone('yelp');
}

async function playTone(toneId) {
  selectedTone = toneId;
  if (activeTone === toneId && !TONES[toneId].momentary) {
    stopAll();
    return;
  }
  await engine.start(toneId);
  setActiveTone(toneId);
  if (toneId === 'wail') setLevel(2, false);
  else if (toneId === 'yelp') setLevel(3, false);
  else setLevel(3, false);
}

function stopAll() {
  cancelPassBy();
  engine.stop();
  setActiveTone(null);
}

async function holdTone(toneId, held) {
  selectedTone = toneId;
  if (held) {
    await engine.start(toneId);
    engine.setManualHeld(true);
    setActiveTone(toneId);
    setLevel(3, false);
  } else if (toneId === 'manualWail') {
    engine.setManualHeld(false);
  } else if (activeTone === toneId) {
    stopAll();
  }
}

function bindHold(button, toneId) {
  let pointerHeld = false;
  const down = async (event) => {
    event.preventDefault();
    pointerHeld = true;
    button.setPointerCapture?.(event.pointerId);
    await holdTone(toneId, true);
  };
  const up = async (event) => {
    if (!pointerHeld) return;
    pointerHeld = false;
    event.preventDefault();
    await holdTone(toneId, false);
  };
  button.addEventListener('pointerdown', down);
  button.addEventListener('pointerup', up);
  button.addEventListener('pointercancel', up);
  button.addEventListener('lostpointercapture', up);
  button.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) holdTone(toneId, true);
  });
  button.addEventListener('keyup', (event) => {
    if (event.key === 'Enter' || event.key === ' ') holdTone(toneId, false);
  });
}

$$('.tone-button[data-tone]').forEach((button) => {
  const toneId = button.dataset.tone;
  if (TONES[toneId].momentary) bindHold(button, toneId);
  else button.addEventListener('click', () => playTone(toneId));
});

const library = $('#toneLibrary');
for (const toneId of TONE_ORDER) {
  const tone = TONES[toneId];
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'library-button';
  button.dataset.libraryTone = toneId;
  button.innerHTML = `<strong>${tone.label}<span>${describeTone(tone)}</span></strong><small>${tone.description}${tone.momentary ? ' Press and hold.' : ''}</small>`;
  if (tone.momentary) bindHold(button, toneId);
  else button.addEventListener('click', () => playTone(toneId));
  library.append(button);
}

$$('[data-level]').forEach((button) => {
  button.addEventListener('click', () => setLevel(Number(button.dataset.level)));
});
$$('[data-aux]').forEach((button) => {
  button.addEventListener('click', () => button.classList.toggle('active'));
});
$('#parkKill').addEventListener('click', stopAll);
$('#stopAll').addEventListener('click', stopAll);

// Horn ring: quick tap cycles Wail -> Yelp -> Hyper-Yelp 1; holding sounds Air Horn.
{
  const ring = $('#hornRing');
  let downAt = 0;
  let hornTimer = null;
  let hornSounded = false;
  ring.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    downAt = performance.now();
    hornSounded = false;
    ring.classList.add('active');
    hornTimer = setTimeout(async () => {
      hornSounded = true;
      await holdTone('airHorn', true);
    }, 260);
  });
  const release = async () => {
    ring.classList.remove('active');
    clearTimeout(hornTimer);
    if (hornSounded) {
      await holdTone('airHorn', false);
      return;
    }
    if (!downAt) return;
    downAt = 0;
    const cycle = ['wail', 'yelp', 'hyperYelp1'];
    const next = cycle[(cycle.indexOf(activeTone) + 1) % cycle.length];
    await playTone(next);
  };
  ring.addEventListener('pointerup', release);
  ring.addEventListener('pointercancel', release);
}

function bindRange(id, outputId, format, apply) {
  const input = $(id);
  const output = $(outputId);
  const update = () => {
    const value = Number(input.value);
    output.textContent = format(value);
    apply(value);
  };
  input.addEventListener('input', update);
  update();
}
bindRange('#volume', '#volumeOut', (v) => `${v}%`, (v) => engine.setOptions({ volume: v / 100 }));
bindRange('#drive', '#driveOut', (v) => `${v}%`, (v) => engine.setOptions({ drive: v / 100 }));
bindRange('#doppler', '#dopplerOut', (v) => `${(v / 100).toFixed(2)}×`, (v) => engine.setOptions({ doppler: v / 100 }));

$('#speakerSim').addEventListener('change', (event) => engine.setOptions({ speakerSimulation: event.target.checked }));
$('#dualTone').addEventListener('change', (event) => engine.setOptions({ dualTone: event.target.checked }));
$('#banshee').addEventListener('change', (event) => engine.setOptions({ banshee: event.target.checked }));

function cancelPassBy() {
  if (passByFrame) cancelAnimationFrame(passByFrame);
  passByFrame = null;
  $('#passBy').textContent = '▶ Pass-by demo';
}

$('#passBy').addEventListener('click', async () => {
  if (passByFrame) {
    stopAll();
    return;
  }
  await engine.start('wail');
  setActiveTone('wail');
  setLevel(2, false);
  $('#passBy').textContent = '■ Stop pass-by';
  const started = performance.now();
  const baseVolume = Number($('#volume').value) / 100;
  const frame = (now) => {
    const t = (now - started) / 1000;
    const duration = 9;
    if (t >= duration) {
      engine.setOptions({ doppler: 1, volume: baseVolume });
      $('#doppler').value = 100;
      $('#dopplerOut').textContent = '1.00×';
      stopAll();
      return;
    }
    const position = t / duration;
    const distance = Math.abs(position - 0.52);
    const doppler = 1.13 - 0.26 * (1 / (1 + Math.exp(-(position - 0.52) * 18)));
    const volume = Math.max(0.015, baseVolume * Math.exp(-distance * 3.4));
    engine.setOptions({ doppler, volume });
    $('#doppler').value = Math.round(doppler * 100);
    $('#dopplerOut').textContent = `${doppler.toFixed(2)}×`;
    passByFrame = requestAnimationFrame(frame);
  };
  passByFrame = requestAnimationFrame(frame);
});

$('#exportWav').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = 'Rendering…';
  try {
    const blob = await renderToneWav(selectedTone, {
      seconds: 8,
      dualTone: $('#dualTone').checked,
      banshee: $('#banshee').checked,
      volume: Math.max(0.08, Number($('#volume').value) / 100)
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `siren-${selectedTone}.wav`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } finally {
    button.disabled = false;
    button.textContent = 'Export selected tone WAV';
  }
});

const keyTones = { 1: 'wail', 2: 'yelp', 3: 'hyperYelp1', 4: 'hiLo1' };
document.addEventListener('keydown', (event) => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (keyTones[key]) playTone(keyTones[key]);
  else if (key === 'm') holdTone('manualWail', true);
  else if (key === 'h') holdTone('airHorn', true);
  else if (key === 'escape' || key === '0') stopAll();
});
document.addEventListener('keyup', (event) => {
  const key = event.key.toLowerCase();
  if (key === 'm') holdTone('manualWail', false);
  if (key === 'h') holdTone('airHorn', false);
});

// Oscilloscope. Draws a flat standby line until the analyser exists.
{
  const canvas = $('#scope');
  const ctx = canvas.getContext('2d');
  const data = new Uint8Array(2048);
  const draw = () => {
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(255,255,255,.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= width; x += 80) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(0, height / 2); ctx.lineTo(width, height / 2); ctx.stroke();

    const analyser = engine.getAnalyser();
    if (analyser && activeTone) analyser.getByteTimeDomainData(data);
    else data.fill(128);

    const gradient = ctx.createLinearGradient(0, 0, width, 0);
    gradient.addColorStop(0, '#ff2d2d');
    gradient.addColorStop(0.52, '#ffb000');
    gradient.addColorStop(1, '#2787ff');
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 4;
    ctx.shadowColor = activeTone ? 'rgba(255,176,0,.55)' : 'transparent';
    ctx.shadowBlur = activeTone ? 14 : 0;
    ctx.beginPath();
    for (let i = 0; i < data.length; i++) {
      const x = (i / (data.length - 1)) * width;
      const y = (data[i] / 255) * height;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    requestAnimationFrame(draw);
  };
  draw();
}

setActiveTone(null);
