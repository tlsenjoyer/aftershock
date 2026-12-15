export const MAX_FRAME_DT = 0.1;

export function startLoop(onFrame: (dt: number) => void, onHidden: (dt: number) => boolean): () => void {
  let last = performance.now();
  let handle = 0;
  let timer: number | undefined;

  const frame = (now: number) => {
    if (document.hidden) return;
    const dt = Math.max(0, Math.min((now - last) / 1000, MAX_FRAME_DT));
    last = now;
    onFrame(dt);
    handle = requestAnimationFrame(frame);
  };

  // Hidden tabs can throttle timers or freeze them entirely. Catch up before resuming rendering.
  const advance = () => {
    const now = performance.now();
    if (!onHidden((now - last) / 1000)) window.clearInterval(timer);
    last = now;
  };
  const onVisibility = () => {
    if (document.hidden) {
      cancelAnimationFrame(handle);
      timer = window.setInterval(advance, 50);
      advance();
    } else {
      window.clearInterval(timer);
      advance();
      handle = requestAnimationFrame(frame);
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  handle = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(handle);
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
