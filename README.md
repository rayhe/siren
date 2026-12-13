# siren

An electronic siren that runs in a browser tab.

Every tone is synthesized live with the Web Audio API, and the on-screen control
head follows the same rules as a real 100/200-watt siren amplifier: tone
priority, horn-ring Hit-N-Go and Scroll, hands-free, park kill and standby,
press-and-hold manual wail, air horn override, a PA microphone with lockout,
and a second amplifier for dual tone.

No build step, no dependencies, no audio files.

> **This is a simulator**, for learning, sound design, games, training material
> and testing. It is not a warning device and is not certified to any siren
> standard. Do not play siren sounds on public roads.

## Run it

```bash
npm start
```

Then open <http://localhost:8080>. (`npm start` is a tiny static file
server; any static server pointed at the repository root works just as well.
Opening `index.html` straight from disk does not, because browsers refuse to
load ES modules and audio worklets from `file://`.)

To host it, serve `index.html`, `css/` and `src/` as static files. The included
`.github/workflows/pages.yml` publishes exactly that to GitHub Pages once Pages
is set to "GitHub Actions" in the repository settings.

## What is in it

**Tones.** Wail, Yelp, Hi-Lo 1 and 2, Hyper-Yelp 1 and 2, Hyper-Lo 1 and 2,
Low Yelp, Manual Wail, Air Horn and an Alarm Chirp.

**Control-head logic.**

| Feature | Behaviour |
| --- | --- |
| Priority | PA microphone > radio rebroadcast > air horn > alarm > manual > tone keys. The page shows who currently has the speaker and who is being overridden. |
| Manual | Hold: the pitch climbs to the top and stays. Release: it coasts down and hands back to the tone that was playing. Press again mid-coast and it climbs from where it is. |
| Horn ring | The steering-wheel horn button. It only reaches the siren while a tone is live; otherwise the vehicle horn sounds. |
| Hit-N-Go | A horn-ring press swaps the live tone for its alternate for 8 seconds. |
| Scroll | A short horn-ring press steps to the next tone key; a long press sounds the air horn. "Scroll + off" adds an OFF stop after the last key. |
| Hands-free | The horn ring scrolls even from silence; a long press turns the current key off. Hit-N-Go is unavailable. |
| Park kill | Shifting into park puts the tones in standby and the key blinks. Leaving park keeps them in standby until you press the key (hold it to cancel). Air horn and alarm ignore standby. |
| PA microphone | Push-to-talk mutes every tone and routes your microphone through the speaker model. Holding it for 30 seconds locks the microphone out until you let go. |
| Radio rebroadcast | Load any audio file to stand in for the radio; it replaces the tones while switched on. |
| Dual tone | A second amplifier plays the key's secondary tone. Mix both to mono, or split primary left and secondary right. |
| Key programming | Choose the primary, secondary and Hit-N-Go tones of every key. |

**Tone lab.** Every tone is a handful of numbers (low pitch, high pitch, rate,
rise share, curve, waveform). Edit them and hear the change immediately, see
the pitch signature, and download the result as a WAV. Repeating tones are
exported as seamless loops.

**Display.** A live pitch trace of what each speaker is playing, on a log
frequency axis.

### Keyboard

| Key | Action |
| --- | --- |
| `1` `2` `3` `4` | Tone keys: Wail, Yelp, Hi-Lo, Hyper |
| `M` (hold) | Manual |
| `H` (hold) | Air horn |
| `R` | Horn ring |
| `T` (hold) | Talk (PA microphone) |
| `Esc` | All tones off |

## How it works

```
 buttons, switches, hotkeys
            |
            v
  SirenController          src/controller.js   pure logic, injectable clock
            |  declarative state: { base, override, manual, aux, dual }
            v
  SirenEngine              src/engine.js       Web Audio wiring, mic, radio
            |
            v
  SirenCore (AudioWorklet) src/dsp/core.js     pure DSP, no Web Audio calls
     |- Channel x2         src/dsp/channel.js  phase-continuous oscillator
     |- Speaker x2         src/dsp/speaker.js  horn-driver model
     '- tones              src/dsp/tones.js    tone = data + toneFreq(tone, t)
```

- **The sound.** A siren amplifier drives its speaker with a square wave whose
  pitch is swept by a slow control signal. `Channel` is a band-limited
  (polyBLEP) pulse oscillator that never resets its phase when the tone
  changes, so switching tones cannot click. Sweeps are interpolated in pitch
  and shaped like a charging capacitor, which is how an analog siren's control
  voltage moves.
- **The speaker.** `Speaker` models a compression driver on a re-entrant horn:
  a 4th-order high-pass near 380 Hz, peaks around 1.5 kHz and 3 kHz, a steep
  roll-off above 5 kHz and gentle saturation. Switch it off to hear the raw
  amplifier output.
- **One core, four hosts.** `SirenCore` is plain JavaScript with no Web Audio
  calls. The same code runs in the AudioWorklet, in a ScriptProcessor fallback
  for browsers without worklets, in the offline WAV renderer, and in Node for
  the tests.
- **The logic.** `SirenController` has no audio and no DOM. It turns inputs into
  a declarative state and takes its clock as a parameter, so the tests run
  eight-second and thirty-second timers instantly.

### Default tones

| Tone | Pitch | Rate | Shape |
| --- | --- | --- | --- |
| Wail | 650–1500 Hz | 13 cycles/min | 42% rise, curved |
| Yelp | 650–1550 Hz | 190 cycles/min | 45% rise, curved |
| Hi-Lo 1 | 660 / 880 Hz | 60 cycles/min | two-tone |
| Hi-Lo 2 | 540 / 720 Hz | 45 cycles/min | two-tone |
| Hyper-Yelp 1 | 800–1800 Hz | 12 cycles/s | fast rise, falling sweep |
| Hyper-Yelp 2 | 700–1600 Hz | 7 cycles/s | symmetric |
| Hyper-Lo 1 | 700 / 940 Hz | 5 cycles/s | two-tone |
| Hyper-Lo 2 | 600 / 900 Hz | 7 cycles/s | two-tone |
| Low Yelp | 500–1000 Hz | 190 cycles/min | 45% rise, curved |
| Manual Wail | 600–1500 Hz | 1.6 s up, 3.2 s down | press and hold |
| Air Horn | 370 Hz + 466 Hz | | two pulse voices |
| Alarm Chirp | 1900–2500 Hz | 3 chirps, once a second | gated |

These numbers are this project's own starting points. They sit inside the
envelopes that siren rules commonly describe (for example California Title 13:
wail 10–30 cycles/min, yelp 150–250 cycles/min) and inside the 500–2000 Hz band
that siren amplifiers typically quote, but they were not measured from any
product. Tune them in the tone lab.

### Use the core without the page

```js
import { renderTone, encodeWav } from './src/dsp/render.js';
import { DEFAULT_TONES } from './src/dsp/tones.js';
import { writeFile } from 'node:fs/promises';

// A seamless yelp loop, straight from Node.
const { samples, sampleRate } = renderTone(DEFAULT_TONES.yelp);
await writeFile('yelp.wav', Buffer.from(encodeWav([samples], sampleRate)));
```

```js
import { SirenController } from './src/controller.js';

const controller = new SirenController({ onChange: (view) => console.log(view.sounding) });
controller.pressKey('wail');   // -> 'tone'
controller.press('airhorn');   // -> 'airhorn' (wail is overridden, not cancelled)
controller.release('airhorn'); // -> 'tone'
```

## Tests

```bash
npm test
```

The suite runs on Node's built-in test runner and covers the tone maths, the oscillator
(pitch accuracy, click-free switching, manual ramp behaviour), the speaker
model, loop seamlessness of the WAV renderer, and every controller rule above.

## Where the behaviour comes from

The control-head rules follow what manufacturers publish in installation and
operation manuals for current siren amplifiers. The main reference was the
public manual and data sheet for Code 3's Z3S siren, which documents the
priority order, the 8-second Hit-N-Go, Scroll and Scroll On/Off, hands-free,
park kill and standby, manual tones, and the 30-second microphone lockout.

What is deliberately **not** here:

- Lighting control, the vehicle network, auxiliary outputs and the
  configuration software of a real unit.
- Hardware protection (over-voltage, over-current, over-temperature shutdowns).
- Any manufacturer's actual tones. Proprietary tones are left out, and the
  tones that are here are original approximations of generic siren sounds, not
  recordings or reverse-engineered copies.

"Code 3", "Z3S" and "Matrix" are trademarks of their owner. This project is
independent and is not affiliated with, endorsed by, or supported by any siren
manufacturer.

## Related work

Browser siren synthesizers already exist, and are worth a look:

- [sirengenerator.com](https://sirengenerator.com/) has many presets and
  editable synthesis parameters.
- [qianyu6a/phone-siren](https://github.com/qianyu6a/phone-siren) and
  [iosyyds/phone-siren-pro](https://github.com/iosyyds/phone-siren-pro) are
  single-file Web Audio siren panels with manual wail, air horn, dual tone and
  a PA microphone.

What this project adds is the controller: the priority ladder, Hit-N-Go,
Scroll, hands-free, park kill and standby, and microphone lockout, written as
a tested, reusable state machine, plus a DSP core that runs unchanged outside
the browser.

## License

[MIT](LICENSE)
