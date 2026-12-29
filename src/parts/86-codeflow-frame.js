// Frame-rate guard for panning and zooming. It only runs while the view is being written, counts
// the frames of each one-second window and reports a window that stayed below 40 fps, so the
// caller can drop one detail tier instead of letting the interaction stutter.

const FLOW_FRAME_WINDOW_MS = 1000;
const FLOW_FRAME_MIN_FPS = 40;
const FLOW_FRAME_IDLE_MS = 600;

function useFlowFrameWatch(onSlow, onIdle) {
  const stateRef = React.useRef({ raf: 0, lastWrite: 0, windowStart: 0, frames: 0 });
  const onSlowRef = React.useRef(onSlow);
  onSlowRef.current = onSlow;
  const onIdleRef = React.useRef(onIdle);
  onIdleRef.current = onIdle;

  const tick = (now) => {
    const state = stateRef.current;
    if (now - state.lastWrite > FLOW_FRAME_IDLE_MS) {
      state.raf = 0;
      state.windowStart = 0;
      state.frames = 0;
      // The interaction is over: give back the tier the guard borrowed.
      if (typeof onIdleRef.current === 'function') onIdleRef.current();
      return;
    }
    if (!state.windowStart) state.windowStart = now;
    state.frames += 1;
    if (now - state.windowStart >= FLOW_FRAME_WINDOW_MS) {
      const fps = Math.round((state.frames * 1000) / (now - state.windowStart));
      if (fps < FLOW_FRAME_MIN_FPS && typeof onSlowRef.current === 'function') onSlowRef.current(fps);
      state.windowStart = now;
      state.frames = 0;
    }
    state.raf = requestAnimationFrame(tick);
  };

  const mark = React.useCallback(() => {
    const state = stateRef.current;
    state.lastWrite = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    if (state.raf || typeof requestAnimationFrame !== 'function') return;
    state.raf = requestAnimationFrame(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(
    () => () => {
      if (stateRef.current.raf) cancelAnimationFrame(stateRef.current.raf);
      stateRef.current.raf = 0;
    },
    [],
  );

  return mark;
}
