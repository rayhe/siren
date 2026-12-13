# Siren — Web Z3S

An open-source web model of the **Code 3 Z3S Matrix siren**: its ten tones,
synthesized live in the browser, and a control head that follows the real
unit's rules.

**Live demo:** https://rayhe.github.io/siren/

- **Measured, not sampled.** Each tone is a handful of numbers fitted to the
  pitch of the maker's public sample clip ([how, and how well](docs/measurements.md)).
  There are no audio files in this repository; an oscillator makes every sound.
- **Real control-head logic.** Tone priority, horn-ring Hit-N-Go and Scroll,
  hands-free, park kill and standby, alert levels, press-and-hold manual wail,
  air horn override, a PA microphone with lockout, and a second amplifier for
  dual tone.
- **No build step, no dependencies.** Plain ES modules. The DSP core and the
  controller also run in Node.

> **This is a simulator**, for learning, sound design, games, film, training
> material and testing. It is not a warning device and is not certified to any
> siren standard. Do not use it to impersonate an emergency vehicle or to clear
> traffic. Sirens are painful at high volume: start quietly, especially with
> headphones.

## Run it

```bash
git clone https://github.com/rayhe/siren.git
```

```bash
cd siren
```

```bash
npm start
```

Then open <http://localhost:8080>. `npm start` is a tiny static file server;
any static server pointed at the repository root works as well. Opening
`index.html` straight from disk does not, because browsers refuse to load ES
modules and audio worklets from `file://`.

To host it, serve `index.html`, `css/` and `src/` as static files.
`.github/workflows/pages.yml` runs the tests and publishes exactly that to
GitHub Pages on every push to `main`.

## Tones

| Tone | Pitch | Rate | Shape |
| --- | --- | --- | --- |
| Wail | 590–1660 Hz | 12.8 cycles/min | rises for 42% of the cycle |
| Yelp | 590–1665 Hz | 197 cycles/min | rises for 51% |
| Hyper-Yelp 1 | 560–1700 Hz | 394 cycles/min | rises for 52.5% |
| Hyper-Yelp 2 | 580–1685 Hz | 263.5 cycles/min | rises for 52% |
| Hi-Lo 1 | 843 / 1265 Hz | 49.4 cycles/min | two-tone, high first |
| Hi-Lo 2 | 721 / 1010 Hz | 40.8 cycles/min | two-tone, high first |
| Hyper-Lo 1 | 841 / 1261 Hz | 98.5 cycles/min | two-tone, high first |
| Hyper-Lo 2 | 723 / 1012 Hz | 81.8 cycles/min | two-tone, high first |
| Manual Wail | 500–1660 Hz | 1.75 s up, 2.9 s down | press and hold |
| Air Horn | 846, 632, 1676, 1266 Hz | 68 round trips a second | one square wave stepping through four pitches |
| Low Yelp | 500–1000 Hz | 197 cycles/min | this project's own |
| Alarm Chirp | 1900–2500 Hz | 3 chirps, once a second | this project's own |

The first ten are the tone list on Code 3's Z3S product page. Their numbers
come from pitch-tracking the sample clips published there: the sweeps rise
like a charging capacitor and fall in a nearly straight line, and the fits
reproduce the measured pitch tracks to within 0.1% for the two-tone patterns,
0.4% for Wail and under 2% for the fast sweeps.
[docs/measurements.md](docs/measurements.md) has the method, the per-tone
results and the limits, and `tools/measure.mjs` repeats the measurement on any
recording.

This is an independent approximation. It is not firmware, not a bit-exact
clone, and not a measurement of a physical unit on a bench.

## What is in it

**Control head.**

| Feature | Behaviour |
| --- | --- |
| Alert levels | The slide switch: 0 off, 1 lights, 2 lights and Wail, 3 lights and Yelp. Tone keys work at any level. (On the real unit what each level switches on is configurable; this mapping is the project's choice.) |
| Priority | PA microphone > radio rebroadcast > air horn > alarm > manual > tone keys. The page shows who has the speaker and who is being overridden. |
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

**Sound.**

| Control | What it does |
| --- | --- |
| Horn speaker | A compression-driver model: no bass, a peak between 1 and 3 kHz, gentle saturation. Switch it off to hear the raw amplifier output. |
| Drive | How hard the speaker is pushed, from nearly clean to squared-off. |
| Low-frequency voice | Adds the same pattern an octave down through a separate woofer path, like the half-frequency mode of a low-frequency add-on amplifier. |
| Street echo | A few slap-back reflections, as off building fronts. |
| Drive-by | Nine seconds of the siren passing you at 30, 50 or 75 mph: Doppler shift, distance fall-off and left-to-right movement. |

**Display.** A live pitch trace of what each speaker is playing, on a log
frequency axis. During a drive-by it shows the pitch you hear, so you can
watch the Doppler drop.

**Tone lab.** Edit any tone's numbers and hear the change immediately, see its
pitch signature, and download the result as a WAV. Repeating tones export as
seamless loops.

**Lightbar.** Lights at alert level 1 and up: two flashes a second on a small
strip, with a faint wash on the page. With "reduce motion" set, the lights are
steady.

### Keyboard

| Key | Action |
| --- | --- |
| `1` `2` `3` `4` | Tone keys: Wail, Yelp, Hi-Lo, Hyper |
| `M` (hold) | Manual |
| `H` (hold) | Air horn |
| `R` | Horn ring |
| `T` (hold) | Talk (PA microphone) |
| `Esc` | Everything off |

## Use it as a library

```js
import { Siren } from './src/index.js';

const siren = new Siren();

// Browsers only start audio from a click, tap or key press.
button.addEventListener('click', async () => {
  await siren.start();
  siren.tap('wail');                      // latch the Wail key
  siren.setSound({ volume: 0.2, low: true });
  siren.hold('airhorn');                  // overrides the tone while held
  siren.release('airhorn');
  siren.driveBy({ speed: 22 });           // metres per second
});
```

The DSP core has no Web Audio calls, so tones render anywhere:

```js
import { renderTone, renderPassBy, encodeWav, DEFAULT_TONES } from './src/index.js';
import { writeFile } from 'node:fs/promises';

// A seamless yelp loop, straight from Node.
const yelp = renderTone(DEFAULT_TONES.yelp);
await writeFile('yelp.wav', Buffer.from(encodeWav([yelp.samples], yelp.sampleRate)));

// A stereo drive-by.
const pass = renderPassBy(DEFAULT_TONES.wail, { speed: 22, seconds: 9 });
await writeFile('drive-by.wav', Buffer.from(encodeWav([pass.left, pass.right], pass.sampleRate)));
```

The control-head rules alone, with no audio and no DOM:

```js
import { SirenController } from './src/index.js';

const controller = new SirenController({ onChange: (view) => console.log(view.sounding) });
controller.pressKey('wail');   // -> 'tone'
controller.press('airhorn');   // -> 'airhorn' (wail is overridden, not cancelled)
controller.release('airhorn'); // -> 'tone'
```

### Coming from 1.0

Version 2 replaced the engine, so the 1.0 calls changed:

| 1.0 | 2.0 |
| --- | --- |
| `new SirenEngine({ volume })` then `start('wail')`, `setTone('yelp')` | `new Siren()`, `start()`, then `tap('wail')` or `controller.pressKey(...)` |
| `setManualHeld(true)` | `hold('manual')` / `release('manual')` |
| `setOptions({ dualTone, banshee, doppler, drive })` | `controller.set('dual', true)`, `setSound({ low, drive })`, `driveBy()` |
| `renderToneWav('hyperYelp1', { seconds })` returning a Blob | `renderTone(DEFAULT_TONES.hyperyelp1)` returning samples, then `encodeWav()` |
| Tone ids `hyperYelp1`, `hiLo1`, `manualWail`, `airHorn` | `hyperyelp1`, `hilo1`, `manual`, `airhorn` |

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
     |- Speaker x2         src/dsp/speaker.js  horn-driver model, woofer path
     |- Echo, drive-by     src/dsp/echo.js, src/dsp/passby.js
     '- tones              src/dsp/tones.js    tone = data + toneFreq(tone, t)
```

- **The sound.** A siren amplifier drives its speaker with a square wave whose
  pitch is moved by a slow control signal. `Channel` is a band-limited
  (polyBLEP) pulse oscillator that never resets its phase when the tone
  changes, so switching tones cannot click.
- **One core, four hosts.** `SirenCore` is plain JavaScript. The same code runs
  in the AudioWorklet, in a ScriptProcessor fallback for browsers without
  worklets, in the offline WAV renderer, and in Node for the tests.
- **The logic.** `SirenController` turns inputs into a declarative state and
  takes its clock as a parameter, so the tests run eight-second and
  thirty-second timers instantly.
- **Drive-by.** Plain geometry: a source moving along a straight road past a
  listener 6 m away. The Doppler factor is `c / (c + radial speed)` and the
  level follows the inverse-distance law. Sound travel time is ignored.

## Tests

```bash
npm test
```

The suite runs on Node's built-in test runner and covers the tone maths, the
measured defaults, the oscillator (pitch accuracy, click-free switching, the
manual ramp, the stepped air horn), the speaker model, drive, low voice, echo
and drive-by, loop seamlessness of the WAV renderer, and every controller rule
above.

## Where the behaviour comes from

- Tone names and sample clips: Code 3's
  [Z3S product page](https://www.code3esg.com/us/en/products/matrix/central-nodes/z3-siren-matrix).
- Control-head rules: the public installation and operation manual and the
  data sheet for the Z3S, which document the priority order, the 8-second
  Hit-N-Go, Scroll and Scroll On/Off, hands-free, park kill and standby,
  alert levels, manual tones and the 30-second microphone lockout.
- Rate windows shown in the tone lab: California Title 13 §1028 (wail 10–30
  cycles/min, yelp 150–250 cycles/min).

What is deliberately **not** here: lighting control beyond the on-screen
lightbar, the vehicle network, auxiliary outputs, the configuration software,
and the hardware protections of a real unit.

## Prior art

Generic browser siren synthesizers already exist:

- [sirengenerator.com](https://sirengenerator.com/) has many presets and
  editable synthesis parameters.
- [qianyu6a/phone-siren](https://github.com/qianyu6a/phone-siren) and
  [iosyyds/phone-siren-pro](https://github.com/iosyyds/phone-siren-pro) are
  single-file Web Audio siren panels with manual wail, air horn, dual tone and
  a PA microphone.

[Photon 2](https://github.com/photonle/Photon-v2/wiki) for Garry's Mod includes
a Code 3 Z3 siren set inside a game.

We did not find an existing standalone open-source **web** implementation of
the Z3S tone set with its control-head logic. That is the gap this project
fills: measured tones, the controller as a tested state machine, and a DSP
core that runs unchanged outside the browser.

## Safety and trademarks

This is an unofficial simulator. It is not affiliated with, endorsed by, or
supported by Code 3. Code 3, Z3, Z3S, Matrix and Banshee are trademarks of
their respective owners.

Do not use this software to impersonate an emergency vehicle, clear traffic,
or create a hazard.

## License

MIT. See [LICENSE](LICENSE).
