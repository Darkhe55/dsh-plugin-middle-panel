// Two things the flow view does on the main thread when it cannot lean on the worker or on a
// plain jump: run the analysis in slices, and glide the viewport to a new view.

// Budget of one slice of main-thread work. A single step can still be longer than this (the
// layout of one component is one step); what the slicing buys is that the panel stays responsive
// between steps and a cancelled job stops at the next step.
const FLOW_SLICE_MS = 8;

async function flowRunSliced(task, options) {
  const opts = options || {};
  const job = flowComputeLayoutSteps(task);
  const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  let sliceStart = now();
  for (const step of job.steps) {
    if (opts.isCancelled && opts.isCancelled()) throw new Error('cancelled');
    step();
    if (now() - sliceStart >= FLOW_SLICE_MS) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      sliceStart = now();
    }
  }
  return job.result();
}

// A short view tween for the toolbar's fit and for a granularity switch: the viewport glides to
// its target instead of jumping. Reduced motion and a missing frame clock cut it to one step.
function useFlowViewTween(applyView, viewRef) {
  const rafRef = React.useRef(0);
  const reduceRef = React.useRef(false);

  React.useEffect(() => {
    try {
      reduceRef.current = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch {
      reduceRef.current = false;
    }
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
  }, []);

  const stop = () => {
    if (!rafRef.current) return;
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
  };

  const tweenTo = (target, ms) => {
    stop();
    const from = viewRef.current;
    if (!from || !target) return;
    const duration = ms > 0 ? ms : 260;
    if (reduceRef.current || typeof requestAnimationFrame !== 'function') {
      applyView(target, true);
      return;
    }
    const started = Date.now();
    const frame = () => {
      rafRef.current = 0;
      const progress = Math.min(1, (Date.now() - started) / duration);
      applyView(flowTweenView(from, target, progress), true);
      if (progress < 1) rafRef.current = requestAnimationFrame(frame);
    };
    rafRef.current = requestAnimationFrame(frame);
  };

  return { tweenTo, stop };
}
