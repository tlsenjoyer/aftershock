import type { BlockShape, GameCore, Impact } from './core/game-core';

const pitch = { cube: 1, beam: 0.72, slab: 0.58, cylinder: 1.23, prism: 0.86 };

const impactPitch: Record<BlockShape, number> = {
  cylinder: 1.04,
  cube: 1,
  prism: 0.99,
  slab: 0.96,
  beam: 0.94,
};

const IMPACT_FILES = {
  light: ['sfx/impact-light-1.wav', 'sfx/impact-light-2.wav'],
  medium: ['sfx/impact-medium-1.wav', 'sfx/impact-medium-2.wav', 'sfx/impact-medium-3.wav'],
  heavy: ['sfx/impact-heavy-1.wav', 'sfx/impact-heavy-2.wav', 'sfx/impact-heavy-3.wav'],
} as const;

type ImpactTier = keyof typeof IMPACT_FILES;

export function gameAudio(core: GameCore) {
  let ctx: AudioContext | undefined;
  let rumble: OscillatorNode | undefined;
  let lastHit = -1;
  let previous = '';
  const samples: Record<ImpactTier, AudioBuffer[]> = { light: [], medium: [], heavy: [] };
  const lastSample: Record<ImpactTier, number> = { light: -1, medium: -1, heavy: -1 };
  async function load(context: AudioContext, name: string) {
    try {
      const response = await fetch(import.meta.env.BASE_URL + name);
      if (!response.ok) return undefined;
      return await context.decodeAudioData(await response.arrayBuffer());
    } catch {
      return undefined;
    }
  }
  function unlock() {
    if (!window.AudioContext) return;
    if (!ctx) {
      ctx = new AudioContext();
      for (const tier of Object.keys(IMPACT_FILES) as ImpactTier[]) {
        for (const file of IMPACT_FILES[tier]) {
          void load(ctx, file).then((buffer) => {
            if (buffer) samples[tier].push(buffer);
          });
        }
      }
    }
    void ctx.resume();
  }
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  function pick(tier: ImpactTier): AudioBuffer | undefined {
    const list = samples[tier];
    if (list.length === 0) return undefined;
    if (list.length === 1) return list[0];
    let index = Math.floor(Math.random() * (list.length - 1));
    if (index >= lastSample[tier]) index++;
    lastSample[tier] = index;
    return list[index];
  }
  function tone(frequency: number, volume: number, duration: number, delay = 0) {
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const source = ctx.createOscillator(),
      gain = ctx.createGain();
    source.type = 'triangle';
    source.frequency.value = frequency;
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(gain).connect(ctx.destination);
    source.start(start);
    source.stop(start + duration);
  }
  function impact({ shape, strength }: Impact) {
    if (!ctx || strength < 4) return;
    const intensity = Math.min(1, Math.sqrt(strength) / 10);
    const tier: ImpactTier = intensity < 0.33 ? 'light' : intensity < 0.67 ? 'medium' : 'heavy';
    const sample = pick(tier) ?? pick('medium') ?? pick('light') ?? pick('heavy');
    if (!sample) return;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = sample;
    source.playbackRate.value = impactPitch[shape] * (0.97 + Math.random() * 0.06);
    filter.type = 'lowpass';
    filter.frequency.value = 1800 + intensity * 10000;
    gain.gain.value = 0.1 + Math.pow(intensity, 1.5) * 0.72;
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start();
  }

  function update() {
    const impacts = core.takeImpacts();
    const phase = core.phase(),
      seconds = Math.ceil(core.phaseRemaining());
    const marker = phase + seconds;
    const changed = previous !== marker;
    previous = marker;
    if (!ctx) return;
    if (rumble && phase !== 'earthquake') {
      rumble.stop();
      rumble = undefined;
    }
    if (phase === 'earthquake' && !rumble) {
      tone(94, 0.22, 0.6);
      tone(61, 0.14, 0.8, 0.1);
      rumble = ctx.createOscillator();
      rumble.type = 'triangle';
      rumble.frequency.value = 58;
      const gain = ctx.createGain();
      gain.gain.value = 0.09;
      rumble.connect(gain).connect(ctx.destination);
      rumble.start();
      rumble.stop(ctx.currentTime + core.phaseRemaining());
    }
    if (rumble) rumble.frequency.linearRampToValueAtTime(50 + Math.random() * 22, ctx.currentTime + 0.04);
    if (changed && phase === 'building' && seconds <= 5) tone(880 - seconds * 65, 0.1, 0.17);
    if (changed && phase === 'result') {
      const notes = core.newRecord() ? [523, 659, 784, 1047] : [392, 523];
      notes.forEach((hz, i) => tone(hz, 0.14, 0.42, i * 0.12));
    }
    if (impacts.length && ctx.currentTime - lastHit > 0.045) {
      lastHit = ctx.currentTime;
      const hit = impacts.reduce((a, b) => (a.strength > b.strength ? a : b));
      impact(hit);
    }
  }
  return {
    update,
    select: (shape: BlockShape) => tone(630 * pitch[shape], 0.065, 0.085),
    remove: () => tone(195, 0.09, 0.13),
    undo() {
      tone(490, 0.07, 0.1);
      tone(330, 0.07, 0.13, 0.055);
    },
  };
}
