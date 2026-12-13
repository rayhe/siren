# How the tones were measured

The ten Z3 tones in `src/dsp/tones.js` are not recordings and not guesses. Each
one is a small set of numbers fitted to the pitch of the corresponding sample
clip on the manufacturer's public product page. This page says how, how well
each fit holds, and where the method runs out.

No audio from those clips is in this repository. To repeat the measurements you
download the clips yourself and run `tools/measure.mjs` on them.

## Method

1. Each clip (MP3, about nine seconds, mono) was decoded to 48 kHz PCM with
   ffmpeg.
2. A YIN pitch tracker (`tools/measure.mjs`: 12 ms window, 2 ms hop, 280 to
   2400 Hz) produced a pitch track. Quiet frames and frames with a confidence
   below 0.8 were dropped, and a short median filter removed the single-frame
   octave slips a pitch tracker makes where the pitch jumps.
3. **Two-tone patterns** were read straight off the track: the two pitches, and
   the period from a least-squares line through the high-to-low transitions.
4. **Sweeps** were fitted with the model `toneFreq()` implements: a rise for a
   share of the cycle and a fall for the rest, both interpolated in pitch (log
   frequency), each bent by its own curve parameter. Low pitch, high pitch,
   rise share, both curves and the phase were fitted by Nelder–Mead on the
   squared pitch error; the period came from the times the track falls through
   its middle pitch.
5. **The air horn** has no steady pitch, so it was read from the waveform
   instead: the lengths of its half-cycles, and its spectrum.

```bash
ffmpeg -i clip.mp3 -ac 1 -ar 48000 -f f32le clip.f32
node tools/measure.mjs clip.f32 yelp
```

## Results

RMS pitch error is the shipped default against the whole usable track, at the
best time alignment. 1% is 17 cents, about a sixth of a semitone.

| Tone | Measured | Shipped default | RMS pitch error |
| --- | --- | --- | --- |
| Wail | 591–1660 Hz, 4.68 s cycle | 590–1660 Hz, 12.8 cycles/min, 42% rise | 0.4% (steady cycles; see below) |
| Yelp | 591–1663 Hz, 0.304 s cycle | 590–1665 Hz, 197 cycles/min, 51% rise | 1.8% |
| Hyper-Yelp 1 | 558–1702 Hz, 0.152 s cycle | 560–1700 Hz, 394 cycles/min, 52.5% rise | 1.8% |
| Hyper-Yelp 2 | 580–1686 Hz, 0.228 s cycle | 580–1685 Hz, 263.5 cycles/min, 52% rise | 1.4% |
| Hi-Lo 1 | 843.4 / 1265.1 Hz, 1.215 s cycle | 843 / 1265 Hz, 49.4 cycles/min | 0.1% |
| Hi-Lo 2 | 721.4 / 1010.1 Hz, 1.470 s cycle | 721 / 1010 Hz, 40.8 cycles/min | 0.1% |
| Hyper-Lo 1 | 840.7 / 1261.4 Hz, 0.609 s cycle | 841 / 1261 Hz, 98.5 cycles/min | 0.1% |
| Hyper-Lo 2 | 722.8 / 1011.6 Hz, 0.734 s cycle | 723 / 1012 Hz, 81.8 cycles/min | 0.1% |

What the fits say about the sweeps:

- **The rise is a capacitor charge.** All four sweeps rise fast and flatten
  toward the top (curve parameter about 2). In frequency terms the pitch heads
  for a point well above the top of the range and is cut off when it gets to
  about 1.66–1.70 kHz.
- **The fall is nearly a straight line in pitch**, which is an exponential
  decay in frequency (curve parameter between −0.2 and 0).
- **Wail spends 42% of its cycle rising**, the three fast sweeps a little over
  half.
- **The square wave is square.** In the steady parts of the Hi-Lo clips the
  even harmonics sit about 30 dB below the fundamental and the odd ones fall
  off as a square wave's do, so the tones are synthesized as a 50% pulse.

The two-tone pairs are simple ratios: Hi-Lo 1 and Hyper-Lo 1 are a fifth apart
(3:2), Hi-Lo 2 and Hyper-Lo 2 are 7:5. Each "Hyper-Lo" is its "Hi-Lo" at twice
the rate. All four start on the high pitch.

### Wail's first rise

The Wail clip begins from rest: the first rise starts near 500 Hz, below the
590 Hz the later cycles turn around at. The model here does not reproduce that
start-up; a latched Wail begins at the bottom of its steady cycle. The 0.4%
above is for the steady cycles (from 2.6 s into the clip). Over the whole clip,
start-up included, the error is 3.0%.

### Manual Wail

The clip is one short press: 0.48 s of climbing from about 500 Hz to about
895 Hz, then a coast down. The climb follows the same capacitor curve as
Wail's rise, about 12% faster; the coast falls at 0.42 per second in log
frequency, a little faster than Wail's fall. The default (500–1660 Hz, 1.75 s
to climb the whole range, 2.9 s to coast all the way down) reproduces that
press, and `test/tones.test.js` checks it. The top of the range is an
assumption: the clip never gets there, so the default borrows Wail's top.

### Air horn

The air horn is not a chord of several oscillators. It is one square wave that
steps through four pitches, a fixed number of half-cycles each, and repeats
the round trip every 14.64 ms (68.3 Hz):

| Pitch | Half-cycles | Lasts |
| --- | --- | --- |
| 846 Hz | 6 | 3.55 ms |
| 632 Hz | 5 | 3.96 ms |
| 1676 Hz | 12 | 3.58 ms |
| 1266 Hz | 9 | 3.55 ms |

The steps change pitch in the middle of a half-cycle, not on an edge. Stepping
that fast is what turns four pitches into one rasping note, and it is why a
spectrum of the clip shows a comb of lines 68.3 Hz apart with the strongest at
751 Hz, a frequency none of the four pitches has.

The synthesized horn was checked against the clip's spectrum (16384-point FFT,
before the speaker model). The eighteen partials between 540 and 1720 Hz land
on the same frequencies within 1 Hz, and their levels agree within 2 dB.

## Limits

- **One clip per tone.** These are measurements of the published samples, not
  of a siren on a bench. A real unit may differ from its marketing clip, from
  unit to unit and with configuration.
- **MP3 in the way.** The clips are lossy and band-limited. That does not move
  a pitch, but it is why nothing here claims to know the exact waveform edges
  or anything above a few kilohertz.
- **Fast turnarounds are blurred.** A 12 ms analysis window cannot see exactly
  where a 150 ms sweep turns around, so the lowest and highest pitches of the
  fast sweeps are good to perhaps 20 Hz, and most of their error in the table
  is at the turnarounds.
- **Loudness, the speaker and the room are not measured at all.** The horn
  speaker model in `src/dsp/speaker.js` is a generic compression-driver
  response, not a measurement of any product.
- **Low Yelp and the Alarm Chirp are this project's own.** They are not on the
  product page and were not fitted to anything.

This is an independent project. It is not affiliated with or endorsed by the
manufacturer, and it is not a certified warning device.
