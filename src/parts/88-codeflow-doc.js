// Main code-flow document component. Data loading, analysis and viewport mechanics live in the
// hooks/data modules; this component coordinates them and renders the stage.

function CodeFlowDoc(props) {
  const { doc, sessionId } = props;
  const lang = props.lang || flowLangOf(doc.path);
  const flowLocaleKey = t('流程图');
  useVersion();
  useHoverVersion();

  const [reloadKey, setReloadKey] = React.useState(0);
  const [granularity, setGranularity] = React.useState(() => flowReadPreference('granularity', 'function'));
  const [style, setStyle] = React.useState(() => flowReadPreference('style', 'paper'));
  const [styleOpen, setStyleOpen] = React.useState(false);
  const [pinnedId, setPinnedId] = React.useState(null);
  const [collapsedClasses, setCollapsedClasses] = React.useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('dsh.canvas.flow.collapsed.' + doc.path) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch {
      return {};
    }
  });
  const pinnedRef = React.useRef(pinnedId);
  pinnedRef.current = pinnedId;
  const stageRef = React.useRef(null);
  const dragRef = React.useRef(null);
  const fitKeyRef = React.useRef(null);
  const styleButtonRef = React.useRef(null);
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

  const { textState, progress } = useFlowSource(sessionId, doc.path, reloadKey);
  const moduleState = useFlowModuleFiles({ sessionId, docPath: doc.path, reloadKey, granularity, textState });
  const collapsedKey = JSON.stringify(collapsedClasses);
  const model = useFlowModel({
    granularity,
    textState,
    moduleState,
    docPath: doc.path,
    lang,
    labels,
    flowLocaleKey,
    collapsedClasses,
    collapsedKey,
  });
  const stage = useFlowStageSize(stageRef);
  const { view, viewRef, applyView, zoomAt } = useFlowViewport(stageRef);
  const { hover, clearEnterTimer, clearCloseTimer, hideHoverNow, maybeOpenHover, leaveHoverNode, holdHoverOpen } =
    useFlowHover(pinnedRef);
  useFlowWheel(stageRef, viewRef, applyView);
  const layout = model.layout;

  React.useEffect(() => {
    let next = {};
    try {
      const raw = JSON.parse(localStorage.getItem('dsh.canvas.flow.collapsed.' + doc.path) || '{}');
      if (raw && typeof raw === 'object') next = raw;
    } catch {
      next = {};
    }
    setCollapsedClasses((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
  }, [doc.path]);

  const pinNode = (nodeId) => {
    clearEnterTimer();
    clearCloseTimer();
    const node = layout ? layout.nodes.find((item) => item.id === nodeId) : null;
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
  const toggleClass = (classId) => {
    pinnedRef.current = null;
    setPinnedId(null);
    hideHoverNow();
    setCollapsedClasses((current) => {
      const next = Object.assign({}, current);
      if (next[classId]) delete next[classId];
      else next[classId] = true;
      try {
        localStorage.setItem('dsh.canvas.flow.collapsed.' + doc.path, JSON.stringify(next));
      } catch {
        /* storage is best effort */
      }
      return next;
    });
  };

  React.useEffect(() => {
    if (!layout || !layout.nodes.length || !stage.w || !stage.h) return;
    const fitKey = layout.fitKey || layout;
    if (fitKeyRef.current === fitKey) return;
    fitKeyRef.current = fitKey;
    pinnedRef.current = null;
    setPinnedId(null);
    hideHoverNow();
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

  const hoverMark = store.hoverId ? store.marks.find((mark) => mark.id === store.hoverId) : null;
  const followRef = React.useRef('');
  React.useEffect(() => {
    const mark = hoverMark;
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

  const visible = flowVisibleGraph(layout, stage, view);
  const hoverNode = hover.id && layout ? layout.nodes.find((node) => node.id === hover.id) : null;
  const pinnedNode = pinnedId && layout ? layout.nodes.find((node) => node.id === pinnedId) : null;
  const cardNode = pinnedNode || hoverNode;
  const cardPinned = Boolean(pinnedNode);
  const cardLeaving = !cardPinned && Boolean(hover.closing);
  const placement = flowCardPlacement(cardNode, stage, view);
  const cardElement =
    cardNode && placement
      ? h(
          FlowCard,
          Object.assign(
            {
              key: cardNode.id + (cardPinned ? ':pin' : ':hover'),
              node: cardNode,
              pinned: cardPinned,
              leaving: cardLeaving,
              currentPath: doc.path,
              sourceLines: textState.lines,
              granularity: model.granularity,
              onClose: () => {
                pinnedRef.current = null;
                setPinnedId(null);
              },
              onHoverEnter: () => holdHoverOpen(cardNode.id),
              onHoverLeave: () => leaveHoverNode(cardNode.id),
              onPinFromCard: () => pinNode(cardNode.id),
            },
            placement,
          ),
        )
      : null;

  const stageChildren = [
    h('div', {
      key: 'grid',
      className: 'dshcv-flowgrid',
      style: {
        backgroundSize: Math.max(8, 26 * view.zoom) + 'px ' + Math.max(8, 26 * view.zoom) + 'px',
        backgroundPosition: view.x + 'px ' + view.y + 'px',
      },
    }),
  ];
  for (const group of (layout && layout.groups) || []) {
    stageChildren.push(
      h(
        'div',
        {
          key: 'group:' + group.id,
          className: 'dshcv-flowgroup',
          style: {
            left: view.x + group.x * view.zoom + 'px',
            top: view.y + group.y * view.zoom + 'px',
            width: group.w + 'px',
            height: group.h + 'px',
            transform: 'scale(' + view.zoom + ')',
            transformOrigin: '0 0',
          },
        },
        h(
          'div',
          { className: 'dshcv-flowgrouptitle', title: group.title },
          h('span', { className: 'dshcv-flowgroupdot' }),
          h('span', null, group.title),
        ),
      ),
    );
  }
  if (layout) {
    stageChildren.push(
      h(FlowEdgeLayer, {
        key: 'edges',
        visibleEdges: visible.edges,
        stage,
        view,
        focusId: cardPinned ? pinnedId : hover.id,
        markerId: markerRef.current,
      }),
    );
  }
  for (const node of visible.nodes) {
    if (node.kind === 'class' && node.classInfo) {
      stageChildren.push(h(FlowClassFrame, { key: node.id, node, view, onToggle: toggleClass }));
      continue;
    }
    stageChildren.push(
      h(FlowNodeView, {
        key: node.id,
        node,
        view,
        currentPath: doc.path,
        marks: store.marks,
        markHot: Boolean(hoverMark && flowMarkHitsNode(node, hoverMark, doc.path)),
        pinned: pinnedId === node.id,
        hovered: hover.id === node.id,
        onEnter: maybeOpenHover,
        onLeave: leaveHoverNode,
        onPin: pinNode,
      }),
    );
  }
  if (cardElement) stageChildren.push(cardElement);

  const overlay = h(FlowOverlay, {
    key: 'state',
    model,
    textState,
    granularity,
    moduleState,
    progress,
    onRetry: () => setReloadKey((value) => value + 1),
  });

  const toolbar = h(FlowToolbar, {
    layout,
    modelStatus: model.status,
    view,
    style,
    styleOpen,
    styleLabels,
    granularity,
    styleButtonRef,
    onBackToSource: props.onBackToSource,
    onGranularity: (value) => {
      setGranularity(value);
      flowWritePreference('granularity', value);
    },
    onToggleStyle: () => setStyleOpen((value) => !value),
    onPickStyle: (value) => {
      setStyle(value);
      flowWritePreference('style', value);
      setStyleOpen(false);
    },
    onZoom: (factor) => zoomAt(view.zoom * factor, stage.w / 2, stage.h / 2),
    onFit: () => {
      if (layout) applyView(flowFitView(layout, stage), true);
    },
  });

  return h(
    'div',
    { className: 'dshcv-flow', 'data-style': style, 'data-granularity': granularity },
    toolbar,
    h(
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
    h(
      'div',
      { className: 'dshcv-flowfoot' },
      h('span', null, t('拖动平移 · Ctrl+滚轮缩放 · 悬停 0.8 秒显示代码 · 点击节点固定并标注')),
      progress.lines && textState.status === 'loading' ? h('span', null, t('已读取 {lines} 行', { lines: progress.lines })) : null,
    ),
  );
}
