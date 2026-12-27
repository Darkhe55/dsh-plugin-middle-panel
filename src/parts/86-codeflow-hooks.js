// React hooks that own code-flow data loading, viewport state, hover timing and wheel
// interaction. Pure calculations live in the data module; components stay presentational.

const flowEmptyHover = () => ({ id: '', closing: false });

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

const flowIdleModuleState = () => ({ status: 'idle', key: '', files: [], revision: 0, error: '', loaded: 0, total: 0 });

function useFlowModuleFiles(options) {
  const { sessionId, docPath, reloadKey, granularity, textState } = options;
  const [moduleState, setModuleState] = React.useState(flowIdleModuleState);
  const moduleLoadKeyRef = React.useRef('');

  // A new document invalidates the previous sibling set even if the user stays in function mode.
  React.useEffect(() => {
    setModuleState(flowIdleModuleState());
    moduleLoadKeyRef.current = '';
  }, [sessionId, docPath, reloadKey]);

  React.useEffect(() => {
    if (!sessionId) return undefined;
    const key = sessionId + '|' + docPath + '|' + reloadKey;
    if (granularity !== 'module' || textState.status !== 'ready') return undefined;
    if (moduleState.status === 'ready' && moduleState.key === key) return undefined;
    if (moduleLoadKeyRef.current === key) return undefined;
    moduleLoadKeyRef.current = key;
    const controller = new AbortController();
    let cancelled = false;
    setModuleState({ status: 'loading', key, files: [], revision: 0, error: '', loaded: 0, total: 0 });
    (async () => {
      try {
        const filesApi = workspaceFiles();
        if (!filesApi) throw new Error('workspaceFiles.list unavailable');
        const root = await workspaceRoot(sessionId, controller.signal);
        const dir = flowDirOf(docPath);
        const listing = unwrap(await filesApi.list(sessionId, workspaceLocation(root, dir || '.'))) || {};
        if (cancelled) return;
        const entries = (listing.entries || [])
          .map((entry) => ({
            name: String(entry.name || entry.path || ''),
            dir: entry.type === 'directory' || entry.kind === 'directory' || entry.isDirectory === true,
          }))
          .filter((entry) => entry.name && !entry.name.startsWith('.') && !entry.dir && flowLangOf(entry.name));
        const active = normalizePath(docPath);
        const activeText = textState.lines.join('\n');
        const files = [{ path: active, text: activeText }];
        const total = entries.length + 1;
        let loaded = 1;
        setModuleState({ status: 'loading', key, files, revision: 0, error: '', loaded, total });
        for (const entry of entries) {
          const path = dir ? dir + '/' + entry.name : entry.name;
          if (sameFile(path, active)) continue;
          if (cancelled) return;
          let text = '';
          try {
            const result = await flowReadWhole(sessionId, path, controller.signal);
            text = result.lines.join('\n');
          } catch {
            /* one unreadable sibling must not hide the active module */
          }
          loaded += 1;
          if (cancelled) return;
          files.push({ path, text });
          setModuleState({ status: 'loading', key, files: files.slice(), revision: 0, error: '', loaded, total });
        }
        if (cancelled) return;
        setModuleState({ status: 'ready', key, files, revision: Date.now(), error: '', loaded, total });
      } catch (error) {
        if (cancelled) return;
        setModuleState({
          status: 'ready',
          key,
          files: [{ path: normalizePath(docPath), text: textState.lines.join('\n') }],
          revision: Date.now(),
          error: '',
          loaded: 1,
          total: 1,
        });
      } finally {
        if (moduleLoadKeyRef.current === key) moduleLoadKeyRef.current = '';
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
      if (moduleLoadKeyRef.current === key) moduleLoadKeyRef.current = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [granularity, sessionId, docPath, reloadKey, textState.status, textState.revision]);

  return moduleState;
}

function useFlowModel(options) {
  const { granularity, textState, moduleState, docPath, lang, labels, flowLocaleKey, collapsedClasses, collapsedKey } = options;
  const [model, setModel] = React.useState({ status: 'loading', layout: null, granularity: 'function', error: '' });

  React.useEffect(() => {
    if (granularity === 'module') return undefined;
    if (textState.status !== 'ready') {
      setModel({ status: 'loading', layout: null, granularity, error: '' });
      return undefined;
    }
    let cancelled = false;
    setModel({ status: 'analyzing', layout: null, granularity, error: '' });
    const timer = setTimeout(() => {
      try {
        const analysis =
          granularity === 'line'
            ? flowLineFlow(textState.lines, lang, labels, docPath)
            : flowAnalyzeFunctions(textState.lines, lang, labels, docPath);
        const fitKey = [docPath, granularity, String(textState.revision), lang, flowLocaleKey].join('|');
        const layout = flowBuildLayout(analysis, labels, granularity === 'line' ? 'TB' : 'LR', {
          collapsed: collapsedClasses,
          fitKey,
        });
        if (!cancelled) setModel({ status: 'ready', layout, granularity, error: '' });
      } catch (error) {
        if (!cancelled) setModel({ status: 'error', layout: null, granularity, error: errText(error) });
      }
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [granularity, textState.status, textState.revision, docPath, lang, flowLocaleKey, collapsedKey]);

  React.useEffect(() => {
    if (granularity !== 'module') return undefined;
    if (moduleState.status !== 'ready') {
      setModel({ status: 'loading', layout: null, granularity, error: '' });
      return undefined;
    }
    let cancelled = false;
    setModel({ status: 'analyzing', layout: null, granularity, error: '' });
    const timer = setTimeout(() => {
      try {
        const analysis = flowAnalyzeModule(moduleState.files, normalizePath(docPath), labels);
        const fitKey = [docPath, 'module', String(moduleState.revision), flowLocaleKey].join('|');
        const layout = flowBuildLayout(analysis, labels, 'LR', { fitKey });
        if (!cancelled) setModel({ status: 'ready', layout, granularity, error: '' });
      } catch (error) {
        if (!cancelled) setModel({ status: 'error', layout: null, granularity, error: errText(error) });
      }
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [granularity, moduleState.status, moduleState.revision, docPath, flowLocaleKey]);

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
  const closeTimer = React.useRef(0);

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
  const clearCloseTimer = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = 0;
    }
  };
  const hideHoverNow = () => {
    clearEnterTimer();
    clearCloseTimer();
    commitHover(flowEmptyHover());
  };
  const openHoverNode = (nodeId) => {
    if (pinnedRef.current) return;
    commitHover({ id: nodeId, closing: false });
  };
  const closeHoverAfterDelay = (nodeId) => {
    clearCloseTimer();
    commitHover({ id: nodeId, closing: true });
    closeTimer.current = setTimeout(() => {
      closeTimer.current = 0;
      if (hoverRef.current.id === nodeId && hoverRef.current.closing) commitHover(flowEmptyHover());
    }, 180);
  };
  const maybeOpenHover = (nodeId) => {
    if (pinnedRef.current) return;
    clearEnterTimer();
    clearCloseTimer();
    if (hoverRef.current.id === nodeId) {
      if (hoverRef.current.closing) openHoverNode(nodeId);
      return;
    }
    if (hoverRef.current.id) closeHoverAfterDelay(hoverRef.current.id);
    enterTimer.current = setTimeout(() => {
      enterTimer.current = 0;
      if (pinnedRef.current || hoverRef.current.id === nodeId) return;
      openHoverNode(nodeId);
    }, 800);
  };
  const leaveHoverNode = (nodeId) => {
    clearEnterTimer();
    if (hoverRef.current.id !== nodeId) return;
    closeHoverAfterDelay(nodeId);
  };
  // The hover card is interactive: once the pointer reaches it, cancel the leave animation
  // and keep it open so its scrollbar and code area can be used.
  const holdHoverOpen = (nodeId) => {
    if (pinnedRef.current) return;
    clearEnterTimer();
    clearCloseTimer();
    if (hoverRef.current.id !== nodeId) return;
    if (hoverRef.current.closing) commitHover({ id: nodeId, closing: false });
  };

  React.useEffect(
    () => () => {
      clearEnterTimer();
      clearCloseTimer();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return { hover, clearEnterTimer, clearCloseTimer, hideHoverNow, maybeOpenHover, leaveHoverNode, holdHoverOpen };
}

function useFlowViewport(stageRef) {
  const [view, setView] = React.useState({ zoom: 1, x: 0, y: 0 });
  const viewRef = React.useRef(view);
  viewRef.current = view;
  const frameRef = React.useRef(0);
  const pendingViewRef = React.useRef(null);

  const applyView = React.useCallback((next, immediate) => {
    viewRef.current = next;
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
  }, []);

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
