/**
 * Землетрясение: how the Platform moves. Each horizontal axis is a sum of sinusoids under a
 * sin(pi * t / T) envelope, so the shake builds up, fades out, and puts the Platform back at t = T.
 */

/** How long every Earthquake lasts, in seconds. */
export const EARTHQUAKE_DURATION = 5;

interface Wave {
  /** Amplitude in world units. */
  amplitude: number;
  /** Frequency in Hz. */
  frequency: number;
  /** Phase in radians. */
  phase: number;
}

export interface DifficultySpec {
  /** Peak displacement of the main wave in world units. Also scales camera shake. */
  amplitude: number;
  /** Frequency of the main wave in Hz. */
  frequency: number;
}

/**
 * The three Difficulties. Peak acceleration in m/s² is 10 * amplitude * (2 pi f)^2:
 * weak ~1.3 m/s^2 (a lone cube doesn't slide), medium ~5.4 m/s^2, strong ~24 m/s^2.
 */
export const DIFFICULTIES = {
  weak: { amplitude: 0.015, frequency: 0.47 },
  medium: { amplitude: 0.022, frequency: 0.79 },
  strong: { amplitude: 0.05, frequency: 1.11 },
} as const satisfies Record<string, DifficultySpec>;

export type Difficulty = keyof typeof DIFFICULTIES;

/** A main wave plus a faster, weaker overtone. X and Z use different phases and ratios so the motion isn't a straight line. */
function wavesFor({ amplitude, frequency }: DifficultySpec): { x: Wave[]; z: Wave[] } {
  return {
    x: [
      { amplitude, frequency, phase: 0 },
      { amplitude: amplitude * 0.4, frequency: frequency * 1.73, phase: 1.1 },
    ],
    z: [
      { amplitude: amplitude * 0.85, frequency: frequency * 0.91, phase: 2.0 },
      { amplitude: amplitude * 0.35, frequency: frequency * 2.11, phase: 0.4 },
    ],
  };
}

const sum = (waves: Wave[], t: number) =>
  waves.reduce((acc, w) => acc + w.amplitude * Math.sin(2 * Math.PI * w.frequency * t + w.phase), 0);

/** Horizontal Platform offset at time `t` seconds into the Earthquake. It is zero at t <= 0 and t >= duration. */
export function earthquakeOffset(difficulty: Difficulty, t: number): { x: number; z: number } {
  if (t <= 0 || t >= EARTHQUAKE_DURATION) return { x: 0, z: 0 };
  const envelope = Math.sin((Math.PI * t) / EARTHQUAKE_DURATION);
  const waves = wavesFor(DIFFICULTIES[difficulty]);
  return { x: envelope * sum(waves.x, t), z: envelope * sum(waves.z, t) };
}
