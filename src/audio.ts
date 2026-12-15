import type { BlockShape, GameCore, Impact } from './core/game-core';

const pitch = { cube: 1, beam: 0.72, slab: 0.58, cylinder: 1.23, prism: 0.86 };

export function gameAudio(core: GameCore) {
  let ctx: AudioContext | undefined;
  let rumble: OscillatorNode | undefined;
  let lastHit = -1;
  let previous = '';
  let tap: AudioBuffer | undefined;
  let knock: AudioBuffer | undefined;
  async function load(context: AudioContext, name: string) {
    try {
      const response = await fetch(import.meta.env.BASE_URL + name);
      return await context.decodeAudioData(await response.arrayBuffer());
    } catch {
      return undefined; // Keep the synthesized resonance if a sample cannot load.
    }
  }
  function unlock() {
    if (!window.AudioContext) return;
    if (!ctx) {
      ctx = new AudioContext();
      void load(ctx, 'tap.wav').then((buffer) => (tap = buffer));
      void load(ctx, 'knock.wav').then((buffer) => (knock = buffer));
    }
    void ctx.resume();
  }
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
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
    if (!ctx) return;
    const intensity = Math.min(1, Math.sqrt(strength) / 5);
    const rate = pitch[shape] * (1.07 - Math.random() * 0.14) * (1 - 0.36 * intensity);
    const sample = intensity > 0.5 ? knock : tap;
    if (sample) {
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = sample;
      source.playbackRate.value = rate;
      gain.gain.value = 0.16 + intensity * 0.32;
      source.connect(gain).connect(ctx.destination);
      source.start();
    }
    tone(270 * rate, 0.035 + intensity * 0.09, 0.1 + intensity * 0.16);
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
