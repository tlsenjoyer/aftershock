/**
 * Render loop: drives the Core with real frame time.
 * The Core accumulates time and runs fixed 1/60 s steps itself. This loop caps the frame dt, so returning from a
 * hidden tab (where requestAnimationFrame is paused) does not try to catch up seconds of physics at once.
 */
export const MAX_FRAME_DT = 0.1;

export function startLoop(onFrame: (dt: number) => void): () => void {
  let last = performance.now();
  let handle = 0;

  const frame = (now: number) => {
    const dt = Math.min((now - last) / 1000, MAX_FRAME_DT);
    last = now;
    onFrame(dt);
    handle = requestAnimationFrame(frame);
  };

  // Reset the clock when the tab becomes visible again, so the first frame after a switch has a tiny dt.
  const onVisibility = () => {
    if (!document.hidden) last = performance.now();
  };
  document.addEventListener('visibilitychange', onVisibility);
  handle = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(handle);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
