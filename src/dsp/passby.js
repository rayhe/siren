/**
 * Drive-by: what a listener at the roadside hears as the siren passes.
 *
 * Pure geometry, no audio. The source moves along a straight road at constant
 * speed; the listener stands `distance` metres from the road. Sound travel
 * time is ignored, which shifts the whole event by a fraction of a second but
 * does not change its shape.
 */

/** Speed of sound in air at 20 °C, m/s. */
export const SPEED_OF_SOUND = 343;

export const PASS_DEFAULTS = Object.freeze({ speed: 22, distance: 6, seconds: 9 });

/** Clamp a drive-by description to sane values. */
export function passOptions(options = {}) {
  const pick = (v, fallback, lo, hi) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
  };
  return {
    speed: pick(options.speed, PASS_DEFAULTS.speed, 1, 90), // m/s; 90 m/s is 324 km/h
    distance: pick(options.distance, PASS_DEFAULTS.distance, 1, 100),
    seconds: pick(options.seconds, PASS_DEFAULTS.seconds, 2, 60),
  };
}

/**
 * State of the drive-by `t` seconds in. The source is closest at the midpoint.
 *
 *   pitch  Doppler factor: heard frequency / emitted frequency
 *   gain   level relative to the closest point (inverse-distance law)
 *   pan    -1 (far left) .. +1 (far right)
 */
export function passBy(t, options = PASS_DEFAULTS) {
  const { speed, distance, seconds } = options;
  const x = speed * (t - seconds / 2); // metres along the road; 0 = closest
  const r = Math.hypot(x, distance);
  const receding = (speed * x) / r; // radial speed, positive when moving away
  return {
    pitch: SPEED_OF_SOUND / (SPEED_OF_SOUND + receding),
    gain: distance / r,
    pan: x / r,
  };
}
