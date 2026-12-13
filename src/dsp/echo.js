/**
 * Street echo: a handful of slap-back reflections, as off building fronts.
 *
 * Four taps alternate left and right, each a little duller and quieter than
 * the one before, with a trace of feedback so the tail thins out instead of
 * stopping dead. It is a sketch of "outdoors", not a room simulation.
 */

const TAPS = [
  { ms: 37, gain: 0.26, side: 0 },
  { ms: 61, gain: 0.21, side: 1 },
  { ms: 113, gain: 0.15, side: 0 },
  { ms: 167, gain: 0.11, side: 1 },
];
const FEEDBACK = 0.22;

export class Echo {
  constructor(sampleRate) {
    this.size = 1;
    while (this.size < sampleRate * 0.2) this.size <<= 1;
    this.mask = this.size - 1;
    this.buffer = new Float32Array(this.size);
    this.at = 0;
    this.taps = TAPS.map((tap) => ({ ...tap, delay: Math.round((tap.ms / 1000) * sampleRate) }));
    this.damp = 1 - Math.exp((-2 * Math.PI * 2600) / sampleRate); // reflections lose their top end
    this.lpL = 0;
    this.lpR = 0;
    /** The two wet outputs of the last process() call. */
    this.left = 0;
    this.right = 0;
  }

  clear() {
    this.buffer.fill(0);
    this.lpL = 0;
    this.lpR = 0;
    this.left = 0;
    this.right = 0;
  }

  /** Feed one dry sample; read the reflections from `left` and `right`. */
  process(x) {
    const { buffer, mask, taps } = this;
    let l = 0;
    let r = 0;
    for (let i = 0; i < taps.length; i++) {
      const tap = taps[i];
      const v = buffer[(this.at - tap.delay) & mask] * tap.gain;
      if (tap.side === 0) l += v;
      else r += v;
    }
    this.lpL += (l - this.lpL) * this.damp;
    this.lpR += (r - this.lpR) * this.damp;
    this.left = this.lpL;
    this.right = this.lpR;
    buffer[this.at] = x + FEEDBACK * (this.lpL + this.lpR);
    this.at = (this.at + 1) & mask;
  }
}
