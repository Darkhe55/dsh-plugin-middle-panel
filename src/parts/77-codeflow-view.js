// Code-flow view: incremental file loading, virtualized flow rendering, hover code cards and
// annotation entry points. The analysis and layout parts stay pure and are tested directly.

function flowReadPreference(name, fallback) {
  try {
    const raw = localStorage.getItem('dsh.canvas.flow.' + name);
    if (name === 'granularity' && (raw === 'module' || raw === 'function' || raw === 'line')) return raw;
    if (name === 'style' && (raw === 'paper' || raw === 'blueprint' || raw === 'neon')) return raw;
  } catch {
    /* storage is best effort */
  }
  return fallback;
}

function flowWritePreference(name, value) {
  try {
    localStorage.setItem('dsh.canvas.flow.' + name, String(value));
  } catch {
    /* storage is best effort */
  }
}

function flowDirOf(path) {
  const value = String(path || '').replace(/\\/g, '/');
  return value.includes('/') ? value.slice(0, value.lastIndexOf('/')) : '';
}

function flowBaseName(path) {
  const value = String(path || '').replace(/\\/g, '/');
  return value.split('/').pop() || value;
}

// Read the whole file page by page without the preview size/page cap. The loop ends only at eof
// (or when a host reports no progress), so long code is not truncated.
async function flowReadWhole(sessionId, path, signal, onPage) {
  const files = workspaceFiles();
  if (!files || typeof files.read !== 'function') throw new Error('workspaceFiles.read unavailable');
  const location = workspaceLocation(await workspaceRoot(sessionId, signal), path);
  const lines = [];
  let offset = 1;
  let version;
  let absolutePath = location.path;
  let pages = 0;
  for (;;) {
    if (signal && signal.aborted) throw new Error('aborted');
    const result = unwrap(await files.read(sessionId, location, { offset }, signal));
    if (!result) throw new Error('empty read result');
    if (result.absolutePath) absolutePath = String(result.absolutePath);
    if (result.version !== undefined) version = result.version;
    const count = Number(result.lines) || 0;
    if (count > 0) {
      const pageLines = String(result.text || '').split('\n');
      const limit = Math.min(count, pageLines.length);
      for (let i = 0; i < limit; i += 1) lines.push(pageLines[i]);
      for (let i = limit; i < count; i += 1) lines.push('');
      offset += count;
    }
    pages += 1;
    if (onPage) onPage({ lines: lines.length, pages, eof: Boolean(result.eof) });
    if (result.eof) break;
    if (!count) break;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return { lines, version, absolutePath };
}

function flowContextAround(lines, startLine, endLine) {
  try {
    const rows = lines || [];
    const startIndex = Math.max(0, Number(startLine) - 1);
    const offset = rows.slice(0, startIndex).reduce((sum, row) => sum + String(row).length + 1, 0);
    const source = rows.join('\n');
    const block = rows.slice(startIndex, Math.max(startIndex + 1, Number(endLine))).join('\n');
    return {
      before: source.slice(Math.max(0, offset - 24), offset),
      after: source.slice(offset + block.length, offset + block.length + 24),
    };
  } catch {
    return undefined;
  }
}

function flowNodePath(node, currentPath) {
  return String(node.path || currentPath || '');
}

function flowMarkHitsNode(node, mark, currentPath) {
  if (!mark || mark.kind !== 'text' || !Array.isArray(mark.lines) || node.synthetic) return false;
  if (!sameFile(mark.path, flowNodePath(node, currentPath))) return false;
  const from = Number(node.startLine) || 1;
  const to = Number(node.endLine) || from;
  return mark.lines[0] <= to && mark.lines[1] >= from;
}

function flowNodeExactMark(node, marks, currentPath) {
  const path = flowNodePath(node, currentPath);
  const from = Number(node.startLine) || 1;
  const to = Number(node.endLine) || from;
  return (marks || []).find(
    (mark) => mark && mark.kind === 'text' && Array.isArray(mark.lines) && mark.lines[0] === from && mark.lines[1] === to && sameFile(mark.path, path),
  );
}

function flowNodeCodeLabel(node, currentPath) {
  const path = flowNodePath(node, currentPath);
  const lang = flowLangOf(path);
  return lang;
}

function flowNodeSubtitle(node, labels) {
  if (node.kind === 'module') return labels.functionsCount.replace('{count}', String((node.functions || []).length));
  if (node.kind === 'start' || node.kind === 'end' || node.synthetic) return '';
  const from = node.headerLine || node.startLine || 1;
  const to = node.endLine || from;
  return labels.linesRange.replace('{from}', String(from)).replace('{to}', String(to));
}

function flowCodesForNode(node, currentPath) {
  return String(node.code || '');
}

function flowShapeElement(node, keyPrefix) {
  const w = node.w;
  const h = node.h;
  const components = [];
  const key = (name) => String(keyPrefix || 's') + ':' + name;
  if (node.kind === 'decision') {
    components.push(
      React.createElement('polygon', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        points: w / 2 + ',0 ' + w + ',' + h / 2 + ' ' + w / 2 + ',' + h + ' 0,' + h / 2,
      }),
    );
  } else if (node.kind === 'io') {
    const skew = Math.min(20, w * 0.08);
    components.push(
      React.createElement('polygon', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        points: skew + ',0 ' + w + ',0 ' + (w - skew) + ',' + h + ' 0,' + h,
      }),
    );
  } else if (node.kind === 'start' || node.kind === 'end' || node.kind === 'terminal') {
    components.push(
      React.createElement('rect', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        x: 0.75,
        y: 0.75,
        width: Math.max(1, w - 1.5),
        height: Math.max(1, h - 1.5),
        rx: Math.min(h / 2, 24),
        ry: Math.min(h / 2, 24),
      }),
    );
  } else if (node.kind === 'connector') {
    components.push(
      React.createElement('rect', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        x: 0.75,
        y: 0.75,
        width: Math.max(1, w - 1.5),
        height: Math.max(1, h - 1.5),
        rx: 8,
        ry: 8,
      }),
    );
  } else {
    const radius = node.kind === 'module' ? 10 : node.kind === 'jump' ? 8 : 12;
    components.push(
      React.createElement('rect', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        x: 0.75,
        y: 0.75,
        width: Math.max(1, w - 1.5),
        height: Math.max(1, h - 1.5),
        rx: radius,
        ry: radius,
      }),
    );
    if (node.kind === 'function' || node.kind === 'method' || node.kind === 'constructor' || node.kind === 'arrow' || node.kind === 'subroutine' || node.kind === 'top') {
      components.push(
        React.createElement('line', {
          key: key('left'),
          className: 'dshcv-flowruleshape',
          x1: 11,
          y1: 9,
          x2: 11,
          y2: Math.max(9, h - 9),
        }),
      );
      components.push(
        React.createElement('line', {
          key: key('right'),
          className: 'dshcv-flowruleshape',
          x1: Math.max(11, w - 11),
          y1: 9,
          x2: Math.max(11, w - 11),
          y2: Math.max(9, h - 9),
        }),
      );
    }
    if (node.kind === 'module') {
      components.push(
        React.createElement('path', {
          key: key('tab'),
          className: 'dshcv-flowtabshape',
          d: 'M12,1 H' + Math.min(84, w - 14) + ' V9 H12 Z',
        }),
      );
    }
  }
  return React.createElement(
    'svg',
    {
      className: 'dshcv-flownodeshape',
      width: node.w,
      height: node.h,
      viewBox: '0 0 ' + node.w + ' ' + node.h,
      'aria-hidden': 'true',
      focusable: 'false',
    },
    components,
  );
}

function FlowCodePreview(props) {
  const code = String(props.code || '');
  const startLine = Number(props.startLine) || 1;
  const lang = props.lang || '';
  const manageable = code.length <= 240000 && code.split('\n').length <= 4000;
  const rows = React.useMemo(() => {
    if (!manageable) return null;
    const lines = code.split('\n');
    const tokens = buildCodeLines(code, lang);
    return lines.map((line, index) =>
      React.createElement(
        'div',
        { key: 'line' + index, className: 'dshcv-flowline', 'data-flow-line': startLine + index },
        React.createElement('span', { className: 'dshcv-flownumcol' }, String(startLine + index)),
        React.createElement(
          'span',
          { className: 'dshcv-flowtextcol' },
          tokens && tokens[index]
            ? tokens[index].map(([text, cls], tokenIndex) =>
                React.createElement('span', { key: tokenIndex, className: cls ? 'dshcv-tok dshcv-tok-' + cls : undefined }, text),
              )
            : line || ' ',
        ),
      ),
    );
  }, [code, lang, startLine, manageable]);
  if (!manageable) {
    return React.createElement('pre', { className: 'dshcv-flowcodeplain' }, code);
  }
  return React.createElement('div', { className: 'dshcv-flowcode' }, rows);
}

function FlowCard(props) {
  const node = props.node;
  const pinned = Boolean(props.pinned);
  const currentPath = props.currentPath;
  const sourceLines = props.sourceLines || [];
  useVersion();
  const marks = store.marks;
  const nodePath = flowNodePath(node, currentPath);
  const nodeMarks = marks.filter((mark) => flowMarkHitsNode(node, mark, currentPath));
  const exactMark = flowNodeExactMark(node, marks, currentPath);
  const [note, setNote] = React.useState(exactMark ? exactMark.note || '' : '');
  const [message, setMessage] = React.useState('');
  const exactIdRef = React.useRef(exactMark ? exactMark.id : '');
  const noteRef = React.useRef(null);
  React.useEffect(() => {
    const currentId = exactMark ? exactMark.id : '';
    if (currentId !== exactIdRef.current) {
      exactIdRef.current = currentId;
      setNote(exactMark ? exactMark.note || '' : '');
    }
  }, [exactMark && exactMark.id]);
  const nodeLang = flowNodeCodeLabel(node, currentPath);
  const codeStart = node.startLine || (node.line ? node.line : 1);
  const codeHeight = Math.max(120, Math.min(420, props.maxCodeHeight || 360));
  const save = () => {
    try {
      const context = flowContextAround(
        sameFile(nodePath, currentPath) && sourceLines.length ? sourceLines : String(node.code || '').split('\n'),
        node.startLine,
        node.endLine,
      );
      if (exactMark) {
        if (typeof setMarkNote === 'function') setMarkNote(exactMark.id, note);
        setMessage(t('已更新标注'));
        return;
      }
      const number = addMark({
        kind: 'text',
        path: nodePath,
        lines: [node.startLine, node.endLine],
        quote: node.kind === 'module' ? '' : String(node.code || '').slice(0, 1200),
        note: note || '',
        flowLevel: props.granularity || 'function',
        flowLabel: node.label || '',
        context,
      });
      if (number) setMessage(t('已标注为 #{number}', { number }));
      else setMessage(t('未能添加标注'));
    } catch (error) {
      setMessage(t('未能添加标注'));
    }
  };
  const pathLine = node.kind === 'module' ? node.path : node.path && node.path !== currentPath ? node.path : '';
  const header = React.createElement(
    'div',
    { className: 'dshcv-flowcardhead' },
    React.createElement(
      'div',
      { className: 'dshcv-flowcardtitlewrap' },
      React.createElement('span', { className: 'dshcv-flowcardkind', 'data-kind': node.kind }, node.kind === 'module' ? 'M' : node.kind === 'line' ? 'L' : 'ƒ'),
      React.createElement('span', { className: 'dshcv-flowcardtitle', title: node.label }, node.label),
    ),
    pinned
      ? React.createElement(
          'button',
          {
            type: 'button',
            className: 'dshcv-btn',
            'data-kind': 'quiet',
            title: t('关闭'),
            'aria-label': t('关闭'),
            onClick: props.onClose,
          },
          '×',
        )
      : null,
  );
  const meta = React.createElement(
    'div',
    { className: 'dshcv-flowcardmeta' },
    pathLine ? React.createElement('span', { className: 'dshcv-flowcardpath', title: pathLine }, pathLine) : null,
    pathLine && node.subtitle ? ' · ' : null,
    node.subtitle ? React.createElement('span', null, node.subtitle) : null,
    nodeMarks.length
      ? React.createElement(
          'span',
          { className: 'dshcv-flowcardtags' },
          nodeMarks.slice(0, 6).map((mark) => React.createElement('span', { key: mark.id, className: 'dshcv-flowtag', title: mark.note || '' }, '#' + mark.n)),
          nodeMarks.length > 6 ? React.createElement('span', { className: 'dshcv-flowtag' }, '+' + (nodeMarks.length - 6)) : null,
        )
      : null,
  );
  const editor = pinned
    ? React.createElement(
        'div',
        { className: 'dshcv-flowannot' },
        React.createElement('textarea', {
          ref: noteRef,
          className: 'dshcv-flowcardnote',
          value: note,
          placeholder: t('写下对这段代码的修改意见'),
          spellCheck: false,
          onChange: (event) => setNote(event.target.value),
        }),
        React.createElement(
          'div',
          { className: 'dshcv-flowcardactions' },
          React.createElement(
            'button',
            { type: 'button', className: 'dshcv-btn', 'data-kind': 'primary', onClick: save },
            exactMark ? t('更新标注') : t('添加标注'),
          ),
          message ? React.createElement('span', { className: 'dshcv-msg' }, message) : null,
        ),
      )
    : React.createElement('div', { className: 'dshcv-flowcardhint' }, t('点击节点可固定并添加标注'));
  const style = {
    left: props.left + 'px',
    top: props.top + 'px',
    width: props.width + 'px',
    maxHeight: props.maxHeight + 'px',
  };
  return React.createElement(
    'div',
    {
      className:
        'dshcv-flowcard' +
        (pinned ? ' is-pinned' : '') +
        (props.leaving ? ' is-leaving' : '') +
        (props.side === 'left' ? ' is-left' : ''),
      style,
      onPointerDown: (event) => event.stopPropagation(),
      role: pinned ? 'dialog' : undefined,
      'aria-label': node.label,
    },
    header,
    meta,
    React.createElement(
      'div',
      { className: 'dshcv-flowcodewrap', style: { maxHeight: codeHeight + 'px' } },
      React.createElement(FlowCodePreview, { code: node.code || '', lang: nodeLang, startLine: codeStart }),
    ),
    editor,
  );
}

function flowInitialView(layout, stage, granularity) {
  const padding = 54;
  if (!layout || !layout.nodes.length) return { zoom: 1, x: 0, y: 0 };
  const fit = Math.min(stage.w / (layout.width + padding * 2), stage.h / (layout.height + padding * 2), 1);
  if (fit >= 0.55) {
    return { zoom: fit, x: (stage.w - layout.width * fit) / 2, y: (stage.h - layout.height * fit) / 2 };
  }
  const focus =
    layout.nodes.find((node) => node.active) ||
    layout.nodes.find((node) => node.kind === 'function' || node.kind === 'module' || node.kind === 'method') ||
    layout.nodes.find((node) => node.kind === 'start') ||
    layout.nodes[0];
  const zoom = Math.max(0.62, Math.min(0.84, fit < 0.55 ? 0.78 : fit));
  const anchorY = granularity === 'line' || (layout.direction === 'TB') ? stage.h * 0.22 : stage.h * 0.5;
  return {
    zoom,
    x: stage.w / 2 - (focus.x + focus.w / 2) * zoom,
    y: anchorY - (focus.y + focus.h / 2) * zoom,
  };
}

function flowFitView(layout, stage) {
  if (!layout || !layout.nodes.length) return { zoom: 1, x: 0, y: 0 };
  const padding = 30;
  const fit = Math.min(stage.w / (layout.width + padding * 2), stage.h / (layout.height + padding * 2), 1.2);
  const zoom = Math.max(0.04, fit);
  return { zoom, x: (stage.w - layout.width * zoom) / 2, y: (stage.h - layout.height * zoom) / 2 };
}

function CodeFlowDoc(props) {
  const doc = props.doc;
  const sessionId = props.sessionId;
  const lang = props.lang || flowLangOf(doc.path);
  const flowLocaleKey = t('流程图');
  useVersion();
  useHoverVersion();
  const [reloadKey, setReloadKey] = React.useState(0);
  const [granularity, setGranularity] = React.useState(() => flowReadPreference('granularity', 'function'));
  const [style, setStyle] = React.useState(() => flowReadPreference('style', 'paper'));
  const [styleOpen, setStyleOpen] = React.useState(false);
  const [textState, setTextState] = React.useState({ status: 'loading', lines: [], revision: 0, error: '', count: 0 });
  const [progress, setProgress] = React.useState({ lines: 0, pages: 0 });
  const [moduleState, setModuleState] = React.useState({ status: 'idle', key: '', files: [], revision: 0, error: '', loaded: 0, total: 0 });
  const [model, setModel] = React.useState({ status: 'loading', layout: null, granularity: 'function', error: '' });
  const [stage, setStage] = React.useState({ w: 0, h: 0 });
  const [view, setView] = React.useState({ zoom: 1, x: 0, y: 0 });
  const viewRef = React.useRef(view);
  viewRef.current = view;
  const [pinnedId, setPinnedId] = React.useState(null);
  const pinnedRef = React.useRef(pinnedId);
  pinnedRef.current = pinnedId;
  const [hover, setHover] = React.useState({ id: '', closing: false });
  const hoverRef = React.useRef(hover);
  hoverRef.current = hover;
  const stageRef = React.useRef(null);
  const dragRef = React.useRef(null);
  const frameRef = React.useRef(0);
  const pendingViewRef = React.useRef(null);
  const enterTimer = React.useRef(0);
  const closeTimer = React.useRef(0);
  const fitKeyRef = React.useRef(null);
  const styleButtonRef = React.useRef(null);
  const moduleLoadKeyRef = React.useRef('');
  const markerRef = React.useRef('');
  if (!markerRef.current) markerRef.current = 'dshcv-flowarrow-' + Math.random().toString(36).slice(2);

  const labels = React.useMemo(
    () => ({
      top: t('顶层代码'),
      start: t('开始'),
      end: t('结束'),
      trueLabel: t('是'),
      falseLabel: t('否'),
      loopLabel: t('循环'),
      functionsCount: t('{count} 个函数'),
      linesRange: t('第 {from}-{to} 行'),
    }),
    [flowLocaleKey],
  );
  const styleLabels = {
    paper: t('纸墨'),
    blueprint: t('蓝图'),
    neon: t('霓虹'),
  };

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
    const next = { id: '', closing: false };
    hoverRef.current = next;
    setHover(next);
  };
  const openHoverNode = (nodeId) => {
    if (pinnedRef.current) return;
    const next = { id: nodeId, closing: false };
    hoverRef.current = next;
    setHover(next);
  };
  const maybeOpenHover = (nodeId) => {
    if (pinnedRef.current) return;
    clearEnterTimer();
    clearCloseTimer();
    if (hoverRef.current.id === nodeId) {
      if (hoverRef.current.closing) openHoverNode(nodeId);
      return;
    }
    if (hoverRef.current.id) {
      const old = hoverRef.current.id;
      const closing = { id: old, closing: true };
      hoverRef.current = closing;
      setHover(closing);
      closeTimer.current = setTimeout(() => {
        closeTimer.current = 0;
        if (hoverRef.current.id === old && hoverRef.current.closing) {
          const empty = { id: '', closing: false };
          hoverRef.current = empty;
          setHover(empty);
        }
      }, 180);
    }
    enterTimer.current = setTimeout(() => {
      enterTimer.current = 0;
      if (pinnedRef.current || hoverRef.current.id === nodeId) return;
      openHoverNode(nodeId);
    }, 800);
  };
  const leaveHoverNode = (nodeId) => {
    clearEnterTimer();
    if (hoverRef.current.id !== nodeId) return;
    const closing = { id: nodeId, closing: true };
    hoverRef.current = closing;
    setHover(closing);
    clearCloseTimer();
    closeTimer.current = setTimeout(() => {
      closeTimer.current = 0;
      if (hoverRef.current.id === nodeId && hoverRef.current.closing) {
        const empty = { id: '', closing: false };
        hoverRef.current = empty;
        setHover(empty);
      }
    }, 180);
  };
  const pinNode = (nodeId) => {
    clearEnterTimer();
    clearCloseTimer();
    const node = model.layout ? model.layout.nodes.find((item) => item.id === nodeId) : null;
    if (!node || node.interactive === false || node.synthetic) return;
    if (pinnedRef.current === nodeId) {
      pinnedRef.current = null;
      setPinnedId(null);
      return;
    }
    pinnedRef.current = nodeId;
    setPinnedId(nodeId);
    hideHoverNow();
  };
  const zoomAt = (nextZoom, clientX, clientY) => {
    const element = stageRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const current = viewRef.current;
    const zoom = Math.max(0.04, Math.min(2.4, nextZoom));
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const worldX = (px - current.x) / current.zoom;
    const worldY = (py - current.y) / current.zoom;
    applyView({ zoom, x: px - worldX * zoom, y: py - worldY * zoom }, true);
  };

  React.useEffect(() => {
    setTextState({ status: 'loading', lines: [], revision: 0, error: '', count: 0 });
    setModuleState({ status: 'idle', key: '', files: [], revision: 0, error: '', loaded: 0, total: 0 });
    setModel({ status: 'loading', layout: null, granularity, error: '' });
    if (!sessionId) return undefined;
    const controller = new AbortController();
    let cancelled = false;
    (async () => {
      try {
        const info = await readFileInfo(sessionId, doc.path, controller.signal);
        if (info && info.mtimeMs) noteFileVersion(doc.path, info.mtimeMs);
        const loaded = await flowReadWhole(sessionId, doc.path, controller.signal, (page) => {
          if (!cancelled) setProgress({ lines: page.lines, pages: page.pages });
        });
        if (cancelled) return;
        if (loaded.version !== undefined) noteFileVersion(doc.path, loaded.version);
        try {
          relocateMarks(doc.path, loaded.lines.join('\n'), Number(loaded.version) || 0);
        } catch {
          /* relocation is best effort */
        }
        setProgress({ lines: loaded.lines.length, pages: progress.pages });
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
  }, [doc.path, sessionId, reloadKey]);

  React.useEffect(() => {
    if (!sessionId) return undefined;
    const key = sessionId + '|' + doc.path + '|' + reloadKey;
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
        const dir = flowDirOf(doc.path);
        const listing = unwrap(await filesApi.list(sessionId, workspaceLocation(root, dir || '.'))) || {};
        if (cancelled) return;
        const entries = (listing.entries || [])
          .map((entry) => ({
            name: String(entry.name || entry.path || ''),
            dir: entry.type === 'directory' || entry.kind === 'directory' || entry.isDirectory === true,
          }))
          .filter((entry) => entry.name && !entry.name.startsWith('.') && !entry.dir && flowLangOf(entry.name));
        const active = normalizePath(doc.path);
        const files = [{ path: active, text: textState.lines.join('\n') }];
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
          files: [{ path: normalizePath(doc.path), text: textState.lines.join('\n') }],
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
  }, [granularity, sessionId, doc.path, reloadKey, textState.status, textState.revision]);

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
        const analysis = granularity === 'line' ? flowLineFlow(textState.lines, lang, labels, doc.path) : flowAnalyzeFunctions(textState.lines, lang, labels, doc.path);
        const nodes = analysis.nodes.map((node) => {
          const copy = Object.assign({}, node, { subtitle: flowNodeSubtitle(node, labels) });
          return copy;
        });
        const layout = flowLayout(nodes, analysis.edges, { direction: granularity === 'line' ? 'TB' : 'LR' });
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
  }, [granularity, textState.status, textState.revision, doc.path, lang, flowLocaleKey]);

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
        const analysis = flowAnalyzeModule(moduleState.files, normalizePath(doc.path), labels);
        const nodes = analysis.nodes.map((node) => Object.assign({}, node, { subtitle: flowNodeSubtitle(node, labels) }));
        const layout = flowLayout(nodes, analysis.edges, { direction: 'LR' });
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
  }, [granularity, moduleState.status, moduleState.revision, doc.path, flowLocaleKey]);

  React.useEffect(() => {
    const element = stageRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const w = element.clientWidth || 0;
      const h = element.clientHeight || 0;
      setStage((current) => (Math.abs(current.w - w) < 2 && Math.abs(current.h - h) < 2 ? current : { w, h }));
    };
    measure();
    const observer = makeObserver(ResizeObserver, measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    const layout = model.layout;
    if (!layout || !layout.nodes.length || !stage.w || !stage.h) return;
    if (fitKeyRef.current === layout) return;
    fitKeyRef.current = layout;
    clearEnterTimer();
    clearCloseTimer();
    pinnedRef.current = null;
    setPinnedId(null);
    const empty = { id: '', closing: false };
    hoverRef.current = empty;
    setHover(empty);
    applyView(flowInitialView(layout, stage, model.granularity), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.layout, stage.w, stage.h]);

  React.useEffect(() => {
    if (!styleOpen) return undefined;
    const onDown = (event) => {
      const target = event.target;
      if (target && typeof target.closest === 'function' && target.closest('.dshcv-flowstyle')) return;
      setStyleOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [styleOpen]);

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
        const zoom = Math.max(0.04, Math.min(2.4, current.zoom * factor));
        const px = event.clientX - rect.left;
        const py = event.clientY - rect.top;
        const worldX = (px - current.x) / current.zoom;
        const worldY = (py - current.y) / current.zoom;
        applyView({ zoom, x: px - worldX * zoom, y: py - worldY * zoom }, true);
        return;
      }
      applyView({ zoom: current.zoom, x: current.x - event.deltaX, y: current.y - event.deltaY }, false);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [applyView]);

  React.useEffect(() => {
    return () => {
      clearEnterTimer();
      clearCloseTimer();
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hoverMark = store.hoverId ? store.marks.find((mark) => mark.id === store.hoverId) : null;
  const followRef = React.useRef('');
  React.useEffect(() => {
    const mark = hoverMark;
    const layout = model.layout;
    if (!mark || !layout) {
      followRef.current = '';
      return;
    }
    if (!followHoverOn() || followRef.current === mark.id) return;
    const target = layout.nodes.find((node) => flowMarkHitsNode(node, mark, doc.path));
    if (!target || !stageRef.current) return;
    followRef.current = mark.id;
    const rect = stageRef.current.getBoundingClientRect();
    const current = viewRef.current;
    const cx = current.x + (target.x + target.w / 2) * current.zoom;
    const cy = current.y + (target.y + target.h / 2) * current.zoom;
    if (cx < 70 || cx > rect.width - 70 || cy < 70 || cy > rect.height - 70) {
      applyView(
        {
          zoom: current.zoom,
          x: rect.width / 2 - (target.x + target.w / 2) * current.zoom,
          y: rect.height / 2 - (target.y + target.h / 2) * current.zoom,
        },
        true,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoverMark && hoverMark.id, model.layout]);

  const layout = model.layout;
  let visibleNodes = [];
  let visibleEdges = [];
  const viewWorld = { x: -view.x / view.zoom, y: -view.y / view.zoom, w: stage.w / view.zoom, h: stage.h / view.zoom };
  if (layout) {
    const pad = 90;
    for (const node of layout.nodes) {
      if (node.x + node.w < viewWorld.x - pad || node.x > viewWorld.x + viewWorld.w + pad) continue;
      if (node.y + node.h < viewWorld.y - pad || node.y > viewWorld.y + viewWorld.h + pad) continue;
      visibleNodes.push(node);
    }
    for (const edge of layout.edges) {
      const box = edge.bbox;
      if (!box) continue;
      if (box[2] < viewWorld.x - pad || box[0] > viewWorld.x + viewWorld.w + pad) continue;
      if (box[3] < viewWorld.y - pad || box[1] > viewWorld.y + viewWorld.h + pad) continue;
      visibleEdges.push(edge);
    }
  }
  const hoverNode = hover.id && layout ? layout.nodes.find((node) => node.id === hover.id) : null;
  const pinnedNode = pinnedId && layout ? layout.nodes.find((node) => node.id === pinnedId) : null;
  const cardNode = pinnedNode || hoverNode;
  const cardPinned = Boolean(pinnedNode);
  const cardLeaving = !cardPinned && Boolean(hover.closing);
  let cardProps = null;
  if (cardNode && stage.w && stage.h) {
    const screenX = view.x + cardNode.x * view.zoom;
    const screenY = view.y + cardNode.y * view.zoom;
    const nodeW = cardNode.w * view.zoom;
    const nodeH = cardNode.h * view.zoom;
    const cardWidth = Math.round(Math.max(260, Math.min(460, stage.w - 28)));
    const canRight = screenX + nodeW + 18 + cardWidth <= stage.w - 12;
    const left = canRight ? screenX + nodeW + 18 : Math.max(12, screenX - cardWidth - 18);
    let top = Math.max(12, screenY - 8);
    top = Math.min(top, Math.max(12, stage.h - 230));
    cardProps = {
      node: cardNode,
      pinned: cardPinned,
      leaving: cardLeaving,
      side: canRight ? 'right' : 'left',
      left: Math.max(8, Math.min(stage.w - cardWidth - 8, left)),
      top,
      width: cardWidth,
      maxHeight: Math.max(160, stage.h - top - 14),
      maxCodeHeight: Math.max(120, Math.min(420, stage.h - top - 150)),
      currentPath: doc.path,
      sourceLines: textState.lines,
      granularity: model.granularity,
      onClose: () => {
        pinnedRef.current = null;
        setPinnedId(null);
      },
    };
  }
  const cardElement = cardProps
    ? React.createElement(FlowCard, Object.assign({ key: cardNode.id + (cardPinned ? ':pin' : ':hover') }, cardProps))
    : null;

  const stageChildren = [
    React.createElement('div', {
      key: 'grid',
      className: 'dshcv-flowgrid',
      style: {
        backgroundSize: Math.max(8, 26 * view.zoom) + 'px ' + Math.max(8, 26 * view.zoom) + 'px',
        backgroundPosition: view.x + 'px ' + view.y + 'px',
      },
    }),
  ];
  if (layout) {
    stageChildren.push(
      React.createElement(
        'svg',
        {
          key: 'edges',
          className: 'dshcv-flowedges',
          width: Math.max(0, stage.w),
          height: Math.max(0, stage.h),
          'aria-hidden': 'true',
          focusable: 'false',
        },
        React.createElement(
          'defs',
          null,
          React.createElement(
            'marker',
            {
              id: markerRef.current,
              viewBox: '0 0 10 10',
              refX: '8.4',
              refY: '5',
              markerWidth: '8',
              markerHeight: '8',
              orient: 'auto-start-reverse',
              markerUnits: 'userSpaceOnUse',
            },
            React.createElement('path', { className: 'dshcv-flowarrow', d: 'M0,0 L10,5 L0,10 Z' }),
          ),
        ),
        React.createElement(
          'g',
          { transform: 'translate(' + view.x + ' ' + view.y + ') scale(' + view.zoom + ')' },
          visibleEdges.map((edge) => {
            const focusId = cardPinned ? pinnedId : hover.id;
            const hot = focusId && (edge.from === focusId || edge.to === focusId);
            return React.createElement(
              'g',
              { key: edge.id, className: 'dshcv-flowedgegroup' + (hot ? ' is-hot' : '') + (edge.kind === 'loop' ? ' is-loop' : '') },
              React.createElement('path', {
                className: 'dshcv-flowedge' + (edge.kind === 'false' ? ' is-false' : edge.kind === 'loop' ? ' is-loop' : edge.kind === 'call' ? ' is-call' : edge.kind === 'import' ? ' is-import' : ''),
                d: edge.d,
                markerEnd: 'url(#' + markerRef.current + ')',
              }),
              edge.label
                ? React.createElement('text', { className: 'dshcv-flowedgelabel', x: edge.labelX, y: edge.labelY, textAnchor: 'middle' }, edge.label)
                : null,
            );
          }),
        ),
      ),
    );
  }
  for (const node of visibleNodes) {
    const safe = node.interactive !== false && !node.synthetic;
    const handleEnter = safe ? () => maybeOpenHover(node.id) : undefined;
    const handleLeave = safe ? () => leaveHoverNode(node.id) : undefined;
    const handleKey = safe
      ? (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            event.stopPropagation();
            pinNode(node.id);
          }
        }
      : undefined;
    const nodeMarks = store.marks.filter((mark) => flowMarkHitsNode(node, mark, doc.path));
    const markHot = hoverMark && flowMarkHitsNode(node, hoverMark, doc.path);
    const styleForNode = {
      left: (view.x + node.x * view.zoom) + 'px',
      top: (view.y + node.y * view.zoom) + 'px',
      width: node.w + 'px',
      height: node.h + 'px',
      transform: 'scale(' + view.zoom + ')',
      transformOrigin: '0 0',
    };
    const children = [React.createElement(React.Fragment, { key: 'shape' }, flowShapeElement(node, node.id))];
    if (node.line) {
      children.push(React.createElement('span', { key: 'line', className: 'dshcv-flowlinenum' }, 'L' + node.line));
    }
    children.push(
      React.createElement('div', { key: 'labelwrap', className: 'dshcv-flowtextwrap' }, React.createElement('span', { className: 'dshcv-flowlabel', title: node.label }, node.label)),
    );
    if (node.subtitle) children.push(React.createElement('span', { key: 'subtitle', className: 'dshcv-flowsub' }, node.subtitle));
    if (nodeMarks.length) {
      const shown = nodeMarks.slice(0, 3).map((mark) => React.createElement('span', { key: mark.id, className: 'dshcv-flowbadge', title: mark.note || '' }, String(mark.n)));
      if (nodeMarks.length > 3) shown.push(React.createElement('span', { key: 'more', className: 'dshcv-flowbadge' }, '+' + (nodeMarks.length - 3)));
      children.push(React.createElement('span', { key: 'badges', className: 'dshcv-flowbadges' }, shown));
    }
    stageChildren.push(
      React.createElement(
        'div',
        {
          key: node.id,
          className:
            'dshcv-flownode' +
            ' kind-' + node.kind +
            (node.active ? ' is-active' : '') +
            (node.synthetic ? ' is-synthetic' : '') +
            (pinnedId === node.id ? ' is-pinned' : '') +
            (hover.id === node.id ? ' is-hovered' : '') +
            (markHot ? ' is-mark-hot' : '') +
            (nodeMarks.length ? ' is-annotated' : ''),
          'data-flow-node': node.id,
          'data-kind': node.kind,
          role: safe ? 'button' : undefined,
          tabIndex: safe ? 0 : undefined,
          'aria-label': safe ? t('流程图节点：{label}', { label: node.label }) : undefined,
          style: styleForNode,
          onPointerEnter: handleEnter,
          onPointerLeave: handleLeave,
          onKeyDown: handleKey,
        },
        children,
      ),
    );
  }
  if (cardElement) stageChildren.push(cardElement);

  let overlay = null;
  if (model.status === 'error' || textState.status === 'error') {
    const message = model.error || textState.error || '';
    overlay = React.createElement(
      'div',
      { key: 'state', className: 'dshcv-flowstate is-error' },
      React.createElement('div', null, t('无法生成流程图：{error}', { error: message })),
      React.createElement(
        'button',
        { type: 'button', className: 'dshcv-btn', onClick: () => setReloadKey((value) => value + 1) },
        t('重试'),
      ),
    );
  } else if (!layout || model.status !== 'ready') {
    let message = '';
    message = t('正在读取代码…');
    if (granularity === 'module' && moduleState.status === 'loading') {
      message = t('正在读取模块文件… {loaded}/{total}', { loaded: moduleState.loaded, total: moduleState.total });
    } else if (textState.status === 'ready') {
      message = granularity === 'module' && moduleState.status === 'ready' ? t('正在生成流程图…') : t('正在生成流程图…');
    } else if (progress.lines) {
      message = t('正在读取代码… {lines} 行', { lines: progress.lines });
    }
    overlay = React.createElement(
      'div',
      { key: 'state', className: 'dshcv-flowstate' },
      React.createElement('span', { className: 'dshcv-flowspinner', 'aria-hidden': 'true' }),
      React.createElement('span', null, message),
    );
  } else if (!layout.nodes.length) {
    overlay = React.createElement('div', { key: 'state', className: 'dshcv-flowstate' }, React.createElement('span', null, t('这一级没有可显示的代码行。')));
  }

  const toolbar = React.createElement(
    'div',
    { className: 'dshcv-tools dshcv-flowtools' },
    props.onBackToSource
      ? React.createElement(
          'button',
          {
            type: 'button',
            className: 'dshcv-btn',
            'aria-pressed': 'true',
            onClick: props.onBackToSource,
          },
          t('源代码'),
        )
      : null,
    React.createElement(
      'span',
      { className: 'dshcv-flowseg', role: 'group', 'aria-label': t('流程粒度') },
      [
        ['module', t('模块')],
        ['function', t('函数')],
        ['line', t('逐行')],
      ].map(([value, label]) =>
        React.createElement(
          'button',
          {
            key: value,
            type: 'button',
            className: 'dshcv-flowsegbtn',
            'aria-pressed': granularity === value ? 'true' : 'false',
            title: t('切换粒度'),
            onClick: () => {
              setGranularity(value);
              flowWritePreference('granularity', value);
            },
          },
          label,
        ),
      ),
    ),
    React.createElement(
      'span',
      { className: 'dshcv-flowstyle' },
      React.createElement(
        'button',
        {
          type: 'button',
          ref: styleButtonRef,
          className: 'dshcv-btn',
          title: t('选择流程图样式'),
          'aria-haspopup': 'menu',
          'aria-expanded': styleOpen ? 'true' : 'false',
          onClick: () => setStyleOpen((value) => !value),
        },
        t('样式') + '：' + styleLabels[style] + ' ▾',
      ),
      styleOpen
        ? React.createElement(
            'div',
            { className: 'dshcv-flowstylemenu', role: 'menu' },
            ['paper', 'blueprint', 'neon'].map((value) =>
              React.createElement(
                'button',
                {
                  key: value,
                  type: 'button',
                  role: 'menuitemradio',
                  'aria-checked': style === value ? 'true' : 'false',
                  className: 'dshcv-flowstyleitem' + (style === value ? ' is-current' : ''),
                  onClick: () => {
                    setStyle(value);
                    flowWritePreference('style', value);
                    setStyleOpen(false);
                  },
                },
                React.createElement('span', { className: 'dshcv-flowswatch', 'data-style': value }),
                styleLabels[value],
              ),
            ),
          )
        : null,
    ),
    React.createElement('span', { className: 'dshcv-spacer' }),
    React.createElement(
      'button',
      {
        type: 'button',
        className: 'dshcv-btn',
        title: t('缩小（Ctrl+滚轮）'),
        'aria-label': t('缩小'),
        onClick: () => zoomAt(view.zoom / 1.22, stage.w / 2, stage.h / 2),
      },
      '−',
    ),
    React.createElement('span', { className: 'dshcv-flowzoom' }, Math.round(view.zoom * 100) + '%'),
    React.createElement(
      'button',
      {
        type: 'button',
        className: 'dshcv-btn',
        title: t('放大（Ctrl+滚轮）'),
        'aria-label': t('放大'),
        onClick: () => zoomAt(view.zoom * 1.22, stage.w / 2, stage.h / 2),
      },
      '+',
    ),
    React.createElement(
      'button',
      {
        type: 'button',
        className: 'dshcv-btn',
        title: t('适应窗口'),
        onClick: () => {
          if (layout) applyView(flowFitView(layout, stage), true);
        },
      },
      t('适应'),
    ),
    layout && model.status === 'ready'
      ? React.createElement('span', { className: 'dshcv-msg' }, t('{nodes} 个节点 · {edges} 条连线', { nodes: layout.nodes.length, edges: layout.edges.length }))
      : null,
  );

  return React.createElement(
    'div',
    { className: 'dshcv-flow', 'data-style': style, 'data-granularity': granularity },
    toolbar,
    React.createElement(
      'div',
      {
        ref: stageRef,
        className: 'dshcv-flowstage' + (dragRef.current && dragRef.current.moved ? ' is-dragging' : ''),
        onPointerDown: (event) => {
          if (event.button !== undefined && event.button !== 0) return;
          const target = event.target;
          if (target && typeof target.closest === 'function' && target.closest('.dshcv-flowcard, .dshcv-flowstate, button, textarea, input, select, a')) return;
          const nodeElement = target && typeof target.closest === 'function' ? target.closest('[data-flow-node]') : null;
          dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            x: viewRef.current.x,
            y: viewRef.current.y,
            moved: false,
            nodeId: nodeElement ? nodeElement.getAttribute('data-flow-node') : '',
          };
          try {
            if (event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            /* ignore */
          }
          event.preventDefault();
          clearEnterTimer();
          clearCloseTimer();
        },
        onPointerMove: (event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId) return;
          const dx = event.clientX - drag.startX;
          const dy = event.clientY - drag.startY;
          if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 4) {
            drag.moved = true;
            hideHoverNow();
            if (typeof document !== 'undefined' && document.body) document.body.style.userSelect = 'none';
          }
          if (!drag.moved) return;
          applyView({ zoom: viewRef.current.zoom, x: drag.x + dx, y: drag.y + dy }, false);
        },
        onPointerUp: (event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId) return;
          dragRef.current = null;
          if (typeof document !== 'undefined' && document.body) document.body.style.userSelect = '';
          try {
            if (event.currentTarget.releasePointerCapture) event.currentTarget.releasePointerCapture(event.pointerId);
          } catch {
            /* ignore */
          }
          if (drag.moved) return;
          if (drag.nodeId) {
            pinNode(drag.nodeId);
            return;
          }
          if (pinnedRef.current) {
            pinnedRef.current = null;
            setPinnedId(null);
          }
        },
        onPointerCancel: (event) => {
          const drag = dragRef.current;
          if (drag && drag.pointerId === event.pointerId) {
            dragRef.current = null;
            if (typeof document !== 'undefined' && document.body) document.body.style.userSelect = '';
            try {
              if (event.currentTarget.releasePointerCapture) event.currentTarget.releasePointerCapture(event.pointerId);
            } catch {
              /* ignore */
            }
          }
        },
      },
      stageChildren,
      overlay,
    ),
    React.createElement(
      'div',
      { className: 'dshcv-flowfoot' },
      React.createElement('span', null, t('拖动平移 · Ctrl+滚轮缩放 · 悬停 0.8 秒显示代码 · 点击节点固定并标注')),
      progress.lines && textState.status === 'loading' ? React.createElement('span', null, t('已读取 {lines} 行', { lines: progress.lines })) : null,
    ),
  );
}
