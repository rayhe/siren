import { TONES, frequencyAt } from './tones.js';

function encodeWav(buffer) {
  const channels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length * channels * 2 + 44;
  const view = new DataView(new ArrayBuffer(length));
  const writeString = (offset, value) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, length - 8, true);
  writeString(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, length - 44, true);

  const channelData = Array.from({ length: channels }, (_, i) => buffer.getChannelData(i));
  let offset = 44;
  for (let i = 0; i < buffer.length; i++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = Math.max(-1, Math.min(1, channelData[channel][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([view], { type: 'audio/wav' });
}

/** Render a procedural tone to a WAV Blob with OfflineAudioContext. */
export async function renderToneWav(toneId, {
  seconds = 8,
  sampleRate = 48000,
  dualTone = false,
  banshee = false,
  volume = 0.5
} = {}) {
  const tone = TONES[toneId];
  if (!tone) throw new RangeError(`Unknown siren tone: ${toneId}`);
  const OfflineContext = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!OfflineContext) throw new Error('OfflineAudioContext is not supported in this browser.');

  const ctx = new OfflineContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const master = ctx.createGain();
  master.gain.value = volume;
  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 420;
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 5200;
  master.connect(highpass).connect(lowpass).connect(ctx.destination);

  const harmonics = tone.kind === 'horn'
    ? [1, 0.42, 0.24, 0.13, 0.07, 0.035]
    : [1, 0.28, 0.16, 0.09, 0.045, 0.02];
  const real = new Float32Array(harmonics.length + 1);
  const imag = new Float32Array(harmonics.length + 1);
  harmonics.forEach((value, index) => { imag[index + 1] = value; });
  const wave = ctx.createPeriodicWave(real, imag);

  const voices = [{ gain: 0.58, pan: -0.08, scale: 1, offset: 0 }];
  if (dualTone) {
    voices.push({
      gain: 0.44, pan: 0.18, scale: 1,
      offset: tone.kind === 'sweep' ? 0.5 / (tone.cyclesPerMinute / 60) : 0
    });
  }
  if (banshee && tone.kind !== 'horn') voices.push({ gain: 0.34, pan: 0, scale: 0.5, offset: 0 });

  for (const voice of voices) {
    const oscillator = ctx.createOscillator();
    oscillator.setPeriodicWave(wave);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, 0);
    gain.gain.linearRampToValueAtTime(voice.gain, 0.02);
    gain.gain.setValueAtTime(voice.gain, Math.max(0.02, seconds - 0.05));
    gain.gain.linearRampToValueAtTime(0, seconds);
    const panner = ctx.createStereoPanner();
    panner.pan.value = voice.pan;

    const steps = Math.ceil(seconds * 100);
    for (let i = 0; i <= steps; i++) {
      const t = Math.min(seconds, i / 100);
      const manualAmount = tone.kind === 'manual'
        ? Math.min(1, t / 1.4) * (t > seconds - 1.2 ? Math.max(0, (seconds - t) / 1.2) : 1)
        : 0;
      oscillator.frequency.setValueAtTime(
        frequencyAt(toneId, t + voice.offset, manualAmount) * voice.scale, t);
    }
    oscillator.connect(gain).connect(panner).connect(master);
    oscillator.start(0);
    oscillator.stop(seconds);
  }

  return encodeWav(await ctx.startRendering());
}
