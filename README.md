# Siren — Web Z3S

An open-source, procedural **web variant of the Code 3 Z3S Matrix siren's tone generation**. It recreates the control-head experience and the complete published tone set in the browser with the Web Audio API.

**Live demo:** https://rayhe.github.io/siren/

No audio samples are included. Every sound is synthesized in code.

## Tones

| Tone | Model |
|---|---|
| Wail | 650–1600 Hz, 12 cycles/min |
| Yelp | 650–1600 Hz, 194 cycles/min |
| Hyper-Yelp 1 | 650–1600 Hz, 390 cycles/min |
| Hyper-Yelp 2 | 650–1600 Hz, 260 cycles/min |
| Hi-Lo 1 | 843 / 1265 Hz, 48 cycles/min |
| Hi-Lo 2 | 720 / 1010 Hz, 45 cycles/min |
| Hyper-Lo 1 | 843 / 1260 Hz, 96 cycles/min |
| Hyper-Lo 2 | 720 / 1010 Hz, 83 cycles/min |
| Manual Wail | 500–900 Hz, hold to wind up and release to decay |
| Air Horn 1 | 750 Hz, momentary |

The tone names and public samples come from Code 3's Z3S product page. Cycle rates and two-tone pitches were modeled from the manufacturer's public samples and Z3/Banshee documentation. This is an independent approximation, not a bit-exact firmware clone and not a measurement of a physical unit on a bench.

## Features

- Matrix-style web control head with alert levels, primary tones, aux outputs, horn ring, and Park Kill
- Complete ten-tone library
- Procedural harmonic oscillator, speaker drive, horn-speaker band shaping, compression, and generated room impulse
- Optional dual-tone second amplifier with opposing sweep phase
- Optional Banshee-style half-frequency companion
- Doppler/pitch control and a nine-second pass-by demo
- Live waveform and fundamental-frequency readout
- Keyboard controls: `1` Wail, `2` Yelp, `3` Hyper-Yelp 1, `4` Hi-Lo 1, hold `M` Manual, hold `H` Air Horn, `Esc` stop
- Eight-second WAV export rendered locally with `OfflineAudioContext`
- Small dependency-free JavaScript library for agents, games, film tools, and other web apps

## Run locally

```bash
git clone https://github.com/rayhe/siren.git
cd siren
python3 -m http.server 8000
```

Open http://localhost:8000.

## Use as a library

```js
import { SirenEngine, renderToneWav } from './src/index.js';

const siren = new SirenEngine({ volume: 0.3 });
await siren.start('wail');
await siren.setTone('yelp');
siren.setOptions({ dualTone: true, banshee: true });
siren.stop();

const wav = await renderToneWav('hyperYelp1', { seconds: 8 });
```

Browsers require a user gesture before audio can start. Call `start()` from a click, tap, or key handler.

## Test

```bash
npm test
```

## Prior art

Generic procedural police sirens already exist, and Photon 2 for Garry's Mod includes a Code 3 Z3 siren set in a game environment. I did not find an existing standalone open-source **web** implementation of the Z3S tone set with a control-head UI and reusable Web Audio engine, which is the gap this project fills.

- Code 3 Z3S product page: https://www.code3esg.com/us/en/products/matrix/central-nodes/z3-siren-matrix
- Photon 2 siren documentation: https://github.com/photonle/Photon-v2/wiki

## Safety and trademarks

This is an unofficial simulator for education, games, film, and bench testing. It is not affiliated with or endorsed by Code 3. Code 3, Z3, Z3S, Matrix, and Banshee are trademarks of their respective owners.

Do not use this software to impersonate an emergency vehicle, clear traffic, or create a hazard. Sirens can be painful at high volume; start quietly, especially with headphones.

## License

MIT. See [LICENSE](LICENSE).
