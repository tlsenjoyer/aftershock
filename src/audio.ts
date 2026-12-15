import type { GameCore } from './core/game-core';

export function gameAudio(core: GameCore) {
  let ctx: AudioContext | undefined;
  let rumble: OscillatorNode | undefined;
  let lastHit = -1;
  let previous = '';
  function unlock() {
    if (!window.AudioContext) return;
    ctx ??= new AudioContext();
    void ctx.resume();
  }
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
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
  return () => {
    const impacts = core.takeImpacts();
    const phase = core.phase(),
      seconds = Math.ceil(core.phaseRemaining());
    const marker = phase + seconds;
    const changed = previous !== marker;
    previous = marker;
    if (!ctx) return;
    if (rumble && (core.muted() || phase !== 'earthquake')) {
      rumble.stop();
      rumble = undefined;
    }
    if (core.muted()) return;
    if (phase === 'earthquake' && !rumble) {
      rumble = ctx.createOscillator();
      rumble.type = 'triangle';
      rumble.frequency.value = 58;
      const gain = ctx.createGain();
      gain.gain.value = 0.16;
      rumble.connect(gain).connect(ctx.destination);
      rumble.start();
    }
    if (rumble) rumble.frequency.linearRampToValueAtTime(50 + Math.random() * 22, ctx.currentTime + 0.04);
    if (changed && phase === 'building' && seconds <= 5) tone(740, 0.12, 0.17);
    if (changed && phase === 'result' && core.newRecord())
      [523, 659, 784, 1047].forEach((hz, i) => tone(hz, 0.14, 0.42, i * 0.12));
    if (impacts.length && ctx.currentTime - lastHit > 0.075) {
      lastHit = ctx.currentTime;
      const volume = Math.min(0.35, Math.sqrt(Math.max(...impacts)) / 60);
      tone(340, volume, 0.09);
      tone(910, volume * 0.5, 0.04);
    }
  };
}
