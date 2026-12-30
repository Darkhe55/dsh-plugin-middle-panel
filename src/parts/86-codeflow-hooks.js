// React hooks that own code-flow data loading, viewport state, hover timing and wheel
// interaction. Pure calculations live in the data module; components stay presentational.

const flowEmptyHover = () => ({ id: '' });

function useFlowSource(sessionId, docPath, reloadKey) {
  const [textState, setTextState] = React.useState({ status: 'loading', lines: [], revision: 0, error: '', count: 0 });
  const [progress, setProgress] = React.useState({ lines: 0, pages: 0 });
  React.useEffect(() => {
    setTextState({ status: 'loading', lines: [], revision: 0, error: '', count: 0 });
    setProgress({ lines: 0, pages: 0 });
    if (!sessionId) return undefined;
    const controller = new AbortController();
    let cancelled = false;
    let pages = 0;
    (async () => {
      try {
        const info = await readFileInfo(sessionId, docPath, controller.signal);
        if (info && info.mtimeMs) noteFileVersion(docPath, info.mtimeMs);
        const loaded = await flowReadWhole(sessionId, docPath, controller.signal, (page) => {
          pages = page.pages;
          if (!cancelled) setProgress({ lines: page.lines, pages: page.pages });
        });
        if (cancelled) return;
        if (loaded.version !== undefined) noteFileVersion(docPath, loaded.version);
        try {
          relocateMarks(docPath, loaded.lines.join('\n'), Number(loaded.version) || 0);
        } catch {
          /* relocation is best effort */
        }
        setProgress({ lines: loaded.lines.length, pages });
        setTextState({ status: 'ready', lines: loaded.lines, revision: Date.now(), error: '', count: loaded.lines.length });
      } catch (error) {
        if (cancelled) return;
        setTextState({ status: 'error', lines: [], revision: Date.now(), error: errText(error), count: 0 });
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docPath, sessionId, reloadKey]);
  return { textState, progress };
}

function useFlowModel(options) {
  const { granularity, textState, moduleState, docPath, lang, labels, flowLocaleKey, collapsedClasses, collapsedKey, collapsedGroups, groupsKey, idleRef } = options;
  const [model, setModel] = React.useState({ status: 'loading', layout: null, granularity: 'function', error: '', layoutMs: 0, via: '' });
  const keptRef = React.useRef(null);
  // A fitKey whose precise layout ran past the budget: the next time it opens with a fast pass
  // and refines once the view is idle.
  const slowKeyRef = React.useRef('');
  const refineRef = React.useRef({ timer: 0, request: null });

  React.useEffect(() => {
    const isModule = granularity === 'module';
    const source = isModule ? moduleState : textState;
    if (source.status !== 'ready') {
      setModel({ status: 'loading', layout: null, granularity, error: '', layoutMs: 0, via: '' });
      return undefined;
    }
    let cancelled = false;
    let mainTimer = 0;
    setModel({ status: 'analyzing', layout: null, granularity, error: '', layoutMs: 0, via: '' });
    const task = isModule
      ? {
          kind: 'module',
          files: moduleState.files,
          docPath: normalizePath(docPath),
          labels,
          fitKey: [docPath, 'module', String(moduleState.revision), flowLocaleKey].join('|'),
          langOverrides: flowLangOverrideMap(moduleState.files),
        }
      : {
          kind: granularity === 'line' ? 'line' : 'function',
          lines: textState.lines,
          lang,
          labels,
          docPath,
          collapsed: collapsedClasses,
          collapsedGroups: Object.keys(collapsedGroups || {}).filter((id) => collapsedGroups[id]),
          fitKey: [docPath, granularity, String(textState.revision), lang, flowLocaleKey].join('|'),
        };
    // The slow-layout memory ignores the file revision, so reopening the same document in the
    // same granularity still starts with the fast pass.
    const slowKey = [docPath, granularity, lang, flowLocaleKey].join('|');
    const fastFirst = slowKeyRef.current === slowKey;
    const firstTask = fastFirst ? Object.assign({}, task, { effort: 'reduced' }) : task;
    // The fast pass is shown first; the precise pass runs again once nothing has moved the view
    // for a moment and swaps in without resetting the viewport (same fitKey).
    const runRefine = () => {
      const refine = flowWorkerRun(Object.assign({}, task, { effort: 'full' }), { timeoutMs: FLOW_BUDGET.workerMs });
      refineRef.current.request = refine;
      refine.promise.then((result) => {
        refineRef.current.request = null;
        if (cancelled || !result.ok) return;
        setModel((current) =>
          current.status === 'ready' && current.layout && current.layout.fitKey === task.fitKey
            ? Object.assign({}, current, { layout: result.layout, layoutMs: result.ms, via: result.via, refined: true })
            : current,
        );
      });
    };
    const scheduleRefine = () => {
      let tries = 0;
      const wait = () => {
        refineRef.current.timer = 0;
        if (cancelled) return;
        tries += 1;
        const last = idleRef && idleRef.current ? idleRef.current : 0;
        if (tries > 20 || Date.now() - last > 1200) {
          runRefine();
          return;
        }
        refineRef.current.timer = setTimeout(wait, 500);
      };
      refineRef.current.timer = setTimeout(wait, 1200);
    };
    const finish = (layout, layoutMs, via) => {
      if (cancelled) return;
      keptRef.current = { layout, docPath, granularity };
      if (!fastFirst && layoutMs > FLOW_BUDGET.layoutMs) slowKeyRef.current = slowKey;
      setModel({ status: 'ready', layout, granularity, error: '', layoutMs, via });
      if (fastFirst) scheduleRefine();
    };
    // Without a worker the same work runs on the main thread in slices, so the panel stays
    // responsive between steps and a cancelled job stops at the next one.
    const onMainThread = () => {
      mainTimer = setTimeout(() => {
        const started = Date.now();
        flowRunSliced(firstTask, { isCancelled: () => cancelled })
          .then((layout) => finish(layout, Date.now() - started, 'main'))
          .catch((error) => {
            if (cancelled) return;
            setModel({ status: 'error', layout: null, granularity, error: errText(error), layoutMs: Date.now() - started, via: 'main' });
          });
      }, 0);
    };
    const request = flowWorkerRun(firstTask, { timeoutMs: FLOW_BUDGET.workerMs });
    request.promise.then((result) => {
      if (cancelled) return;
      if (result.ok) {
        finish(result.layout, result.ms, result.via);
        return;
      }
      if (result.reason === 'cancelled') return;
      const kept = keptRef.current;
      // A task that ran too long keeps the previous layout of the same document instead of
      // freezing the view; anything else falls back to the main thread.
      if (result.reason === 'timeout' && kept && kept.docPath === docPath && kept.granularity === granularity) {
        finish(kept.layout, 0, 'kept');
        return;
      }
      onMainThread();
    });
    return () => {
      cancelled = true;
      request.cancel();
      if (mainTimer) clearTimeout(mainTimer);
      if (refineRef.current.timer) clearTimeout(refineRef.current.timer);
      refineRef.current.timer = 0;
      if (refineRef.current.request) refineRef.current.request.cancel();
      refineRef.current.request = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [granularity, textState.status, textState.revision, moduleState.status, moduleState.revision, docPath, lang, flowLocaleKey, collapsedKey, groupsKey]);

  return model;
}

function useFlowStageSize(stageRef) {
  const [stage, setStage] = React.useState({ w: 0, h: 0 });
  React.useEffect(() => {
    const element = stageRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const w = element.clientWidth || 0;
      const height = element.clientHeight || 0;
      setStage((current) => (Math.abs(current.w - w) < 2 && Math.abs(current.h - height) < 2 ? current : { w, h: height }));
    };
    measure();
    const observer = makeObserver(ResizeObserver, measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return stage;
}

function useFlowHover(pinnedRef) {
  const [hover, setHover] = React.useState(flowEmptyHover);
  const hoverRef = React.useRef(hover);
  hoverRef.current = hover;
  const enterTimer = React.useRef(0);
  const softRef = React.useRef(null);

  const commitHover = (next) => {
    hoverRef.current = next;
    setHover(next);
  };
  const clearEnterTimer = () => {
    if (enterTimer.current) {
      clearTimeout(enterTimer.current);
      enterTimer.current = 0;
    }
  };
  // The soft buffer: once the pointer has left the node it may still be on its way to the card,
  // so the card survives while the pointer approaches it and closes when it moves away.
  const disarmSoft = () => {
    const soft = softRef.current;
    if (!soft) return;
    softRef.current = null;
    if (soft.timer) clearTimeout(soft.timer);
    if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('pointermove', soft.onMove);
  };
  const armSoft = (nodeId) => {
    disarmSoft();
    const soft = { timer: 0, last: null, onMove: null };
    const close = () => {
      disarmSoft();
      if (hoverRef.current.id === nodeId) commitHover(flowEmptyHover());
    };
    const again = () => {
      if (soft.timer) clearTimeout(soft.timer);
      soft.timer = setTimeout(close, FLOW_SOFT_IDLE_MS);
    };
    soft.onMove = (event) => {
      const rect = flowHoverCardRect();
      if (!rect) {
        close();
        return;
      }
      const distance = flowCardRectDistance(rect, event.clientX, event.clientY);
      const verdict = flowSoftBufferVerdict(distance, soft.last);
      soft.last = distance;
      if (verdict === 'close') close();
      else again();
    };
    softRef.current = soft;
    if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pointermove', soft.onMove);
    again();
  };
  const hideHoverNow = () => {
    clearEnterTimer();
    disarmSoft();
    commitHover(flowEmptyHover());
  };
  const openHoverNode = (nodeId) => {
    if (pinnedRef.current === nodeId) return;
    disarmSoft();
    commitHover({ id: nodeId });
  };
  const maybeOpenHover = (nodeId) => {
    if (pinnedRef.current === nodeId) return;
    clearEnterTimer();
    // An open card stays: the pointer may be crossing this node on its way to that card, and
    // only a full wait on a node replaces it.
    disarmSoft();
    if (hoverRef.current.id === nodeId) return;
    enterTimer.current = setTimeout(() => {
      enterTimer.current = 0;
      if (pinnedRef.current === nodeId || hoverRef.current.id === nodeId) return;
      openHoverNode(nodeId);
    }, 800);
  };
  // Leaving the node hands the card to the soft buffer instead of closing it at once.
  const leaveHoverNode = () => {
    clearEnterTimer();
    const openId = hoverRef.current.id;
    if (openId) armSoft(openId);
  };
  // Once the pointer reaches the card the buffer is off: the card stays for as long as it is used.
  const holdHoverOpen = () => {
    clearEnterTimer();
    disarmSoft();
  };

  React.useEffect(
    () => () => {
      clearEnterTimer();
      disarmSoft();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return { hover, clearEnterTimer, hideHoverNow, maybeOpenHover, leaveHoverNode, holdHoverOpen };
}

function useFlowViewport(stageRef, domRefs, commitRef, options) {
  const settings = options || {};
  const clampRef = settings.clampRef;
  const onWriteRef = React.useRef(settings.onWrite);
  onWriteRef.current = settings.onWrite;
  const [view, setView] = React.useState({ zoom: 1, x: 0, y: 0 });
  // applyView is the only writer of this ref: panning writes it without touching React state,
  // so re-assigning the state here on every render would roll the live view back to a stale one.
  const viewRef = React.useRef(view);
  const frameRef = React.useRef(0);
  const pendingViewRef = React.useRef(null);
  const movingRef = React.useRef(0);

  // Interaction turns will-change on so the layers stay on the compositor; 220 ms after the last
  // write it goes off again, so the text is rasterised at its final scale.
  const markMoving = () => {
    const layers = [domRefs.world && domRefs.world.current, domRefs.worldBack && domRefs.worldBack.current];
    for (const layer of layers) if (layer && layer.classList) layer.classList.add('is-moving');
    if (movingRef.current) clearTimeout(movingRef.current);
    movingRef.current = setTimeout(() => {
      movingRef.current = 0;
      for (const layer of layers) if (layer && layer.classList) layer.classList.remove('is-moving');
    }, 220);
  };

  const applyView = React.useCallback((requested, immediate) => {
    // Every caller (wheel, drag, pinch, keyboard, toolbar, minimap, search) goes through here, so
    // the zoom range and the soft pan border are enforced in one place.
    const next = clampRef && typeof clampRef.current === 'function' ? clampRef.current(requested) : requested;
    viewRef.current = next;
    markMoving();
    if (typeof onWriteRef.current === 'function') onWriteRef.current();
    // The DOM follows immediately. React state only catches up when the tree depends on the view
    // (render window, detail tier, an open card) or the caller asks for it, so a plain pan inside
    // the pre-rendered band renders nothing at all.
    flowApplyViewDom(domRefs, next);
    const commit = immediate || !commitRef || typeof commitRef.current !== 'function' || commitRef.current(next);
    if (!commit) {
      if (frameRef.current) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = 0;
      }
      pendingViewRef.current = null;
      return;
    }
    if (immediate) {
      if (frameRef.current) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = 0;
      }
      pendingViewRef.current = null;
      setView(next);
      return;
    }
    pendingViewRef.current = next;
    if (!frameRef.current && typeof requestAnimationFrame === 'function') {
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = 0;
        if (pendingViewRef.current) setView(pendingViewRef.current);
      });
    }
  }, [domRefs, commitRef]);

  const zoomAt = (nextZoom, clientX, clientY) => {
    const element = stageRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    applyView(flowZoomAtPoint(viewRef.current, nextZoom, clientX - rect.left, clientY - rect.top), true);
  };

  React.useEffect(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
      if (movingRef.current) clearTimeout(movingRef.current);
      movingRef.current = 0;
    },
    [],
  );

  return { view, viewRef, applyView, zoomAt };
}

function useFlowWheel(stageRef, viewRef, applyView) {
  React.useEffect(() => {
    const element = stageRef.current;
    if (!element) return undefined;
    const onWheel = (event) => {
      const target = event.target;
      if (target && typeof target.closest === 'function' && target.closest('.dshcv-flowcard')) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const current = viewRef.current;
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * 0.0015);
        applyView(flowZoomAtPoint(current, current.zoom * factor, event.clientX - rect.left, event.clientY - rect.top), true);
        return;
      }
      applyView({ zoom: current.zoom, x: current.x - event.deltaX, y: current.y - event.deltaY }, false);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [applyView]);
}
