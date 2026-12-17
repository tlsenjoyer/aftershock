/**
 * Землетрясение: how the Platform moves. Each horizontal axis is a sum of sinusoids under a
 * sin(pi * t / T) envelope, so the shake builds up, fades out, and puts the Platform back at t = T.
 *
 * The waves span 0.3–6 Hz with equal acceleration, so the slow ones carry most of the displacement, as in a real
 * earthquake. Fast waves rock short towers; only slow, large swings rock a tall one, because the taller a tower, the
 * slower it sways. With fast waves alone a tall tower stays put while the Platform jiggles under it, and height becomes
 * a safety margin.
 */

/** How long every Earthquake lasts, in seconds: long enough for the slowest waves to tip a tall tower over. */
export const EARTHQUAKE_DURATION = 6;

const WAVE_COUNT = 10;
const LOWEST_FREQUENCY = 0.3;
const HIGHEST_FREQUENCY = 6;
/** Z moves a little less than X, so the Platform doesn't trace a symmetric figure. */
const Z_SCALE = 0.85;

export interface DifficultySpec {
  /** Acceleration amplitude of every wave in m/s². */
  waveAcceleration: number;
  /** Camera jitter amplitude in world units. */
  cameraShake: number;
}

/**
 * The three Difficulties. Peak Platform acceleration and displacement, and the tallest tower that survives:
 * - weak: ~2 m/s², ~13 cm. A lone cube doesn't slide; a column of cubes stands up to ~80 cm; a three-beam-wide
 *   tower stands ~2 m and often more.
 * - medium: ~4.4 m/s², ~28 cm. A column of cubes stands only ~30 cm; a three-beam-wide tower stands ~1 m.
 * - strong: ~7.4 m/s², ~49 cm. A lone cube slides; no single column stands; a three-beam-wide tower stands ~50 cm.
 */
export const DIFFICULTIES = {
  weak: { waveAcceleration: 0.3, cameraShake: 0.004 },
  medium: { waveAcceleration: 0.65, cameraShake: 0.0055 },
  strong: { waveAcceleration: 1.1, cameraShake: 0.0125 },
} as const satisfies Record<string, DifficultySpec>;

export type Difficulty = keyof typeof DIFFICULTIES;

interface Wave {
  /** Frequency in Hz. */
  frequency: number;
  /** Phase in radians. */
  phase: number;
}

/** Log-spaced frequencies; the phases step by the golden angle, so the peaks never line up. */
const waves = (seed: number): Wave[] =>
  Array.from({ length: WAVE_COUNT }, (_, i) => ({
    frequency: LOWEST_FREQUENCY * (HIGHEST_FREQUENCY / LOWEST_FREQUENCY) ** (i / (WAVE_COUNT - 1)),
    phase: (seed + i * 2.399963) % (2 * Math.PI),
  }));

const X_WAVES = waves(0.3);
const Z_WAVES = waves(1.7);

/** Displacement in metres of waves with the given acceleration amplitude (m/s²). */
function sum(list: Wave[], acceleration: number, t: number) {
  return list.reduce((acc, { frequency, phase }) => {
    const omega = 2 * Math.PI * frequency;
    return acc + (acceleration / omega ** 2) * Math.sin(omega * t + phase);
  }, 0);
}

/** Horizontal Platform offset at time `t` seconds into the Earthquake. It is zero at t <= 0 and t >= duration. */
export function earthquakeOffset(difficulty: Difficulty, t: number): { x: number; z: number } {
  if (t <= 0 || t >= EARTHQUAKE_DURATION) return { x: 0, z: 0 };
  const envelope = Math.sin((Math.PI * t) / EARTHQUAKE_DURATION);
  const { waveAcceleration } = DIFFICULTIES[difficulty];
  return {
    x: envelope * sum(X_WAVES, waveAcceleration, t),
    z: envelope * Z_SCALE * sum(Z_WAVES, waveAcceleration, t),
  };
}
