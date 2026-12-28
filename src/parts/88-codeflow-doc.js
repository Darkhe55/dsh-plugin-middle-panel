// Main code-flow document component. Data loading, analysis and viewport mechanics live in the
// hooks/data modules; this component coordinates them and renders the stage.

function CodeFlowDoc(props) {
  const { doc, sessionId } = props;
  const flowLocaleKey = t('流程图');
  useVersion();
  useHoverVersion();

  const [reloadKey, setReloadKey] = React.useState(0);
  const [granularity, setGranularity] = React.useState(() => flowReadPreference('granularity', 'function'));
  const [style, setStyle] = React.useState(() => flowReadPreference('style', 'paper'));
  const [styleOpen, setStyleOpen] = React.useState(false);
  const [legendOpen, setLegendOpen] = React.useState(() => flowReadPreference('legend', '0') === '1');
  const [showNotes, setShowNotes] = React.useState(() => flowReadPreference('notes', '0') === '1');
  const [pinnedId, setPinnedId] = React.useState(null);
  const [langOverride, setLangOverride] = React.useState(() => flowReadLangOverride(doc.path));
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
  const worldRef = React.useRef(null);
  const worldBackRef = React.useRef(null);
  const gridRef = React.useRef(null);
  const edgeGroupRef = React.useRef(null);
  const zoomLabelRef = React.useRef(null);
  const densityRef = React.useRef(null);
  const domRefs = React.useMemo(
    () => ({ world: worldRef, worldBack: worldBackRef, grid: gridRef, edgeGroup: edgeGroupRef, zoomLabel: zoomLabelRef }),
    [],
  );
  const windowRef = React.useRef(null);
  const lodRef = React.useRef('full');
  const commitRef = React.useRef(null);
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
      errorLabel: t('异常'),
      breakLabel: t('跳出'),
      continueLabel: t('继续'),
      loopElseLabel: t('循环正常结束'),
      fallthroughLabel: t('贯穿'),
      earlyLabel: t('错误返回'),
      recursiveLabel: t('递归'),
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
  // Content first, extension as fallback; a manual override wins over both.
  const detected = React.useMemo(
    () => flowDetectLang(textState.lines, doc.path, langOverride),
    [textState.lines, textState.revision, doc.path, langOverride],
  );
  const lang = detected.lang || props.lang || 'js';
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
  const { view, viewRef, applyView, zoomAt } = useFlowViewport(stageRef, domRefs, commitRef);
  const { hover, clearEnterTimer, clearCloseTimer, hideHoverNow, maybeOpenHover, leaveHoverNode, holdHoverOpen } =
    useFlowHover(pinnedRef);
  useFlowWheel(stageRef, viewRef, applyView);
  const layout = model.layout;
  const hoverIdRef = React.useRef('');
  hoverIdRef.current = hover.id;
  // The detail tier follows the zoom; the display budget may drop it one step further below.
  const zoomLod = flowLodTier(view.zoom, lodRef.current);
  lodRef.current = zoomLod;

  React.useEffect(() => {
    let next = {};
    try {
      const raw = JSON.parse(localStorage.getItem('dsh.canvas.flow.collapsed.' + doc.path) || '{}');
      if (raw && typeof raw === 'object') next = raw;
    } catch {
      next = {};
    }
    setCollapsedClasses((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    setLangOverride(flowReadLangOverride(doc.path));
  }, [doc.path]);

  // Keep the DOM in step with the viewport after anything remounts (new layout, resized stage).
  React.useLayoutEffect(() => {
    flowApplyViewDom(domRefs, viewRef.current);
  }, [domRefs, model.layout, stage.w, stage.h, view]);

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
  const clearPin = () => {
    if (!pinnedRef.current) return;
    pinnedRef.current = null;
    setPinnedId(null);
  };
  // Node callbacks keep one identity for the whole document, so memoized nodes only re-render
  // when their own state changes.
  const apiRef = React.useRef(null);
  apiRef.current = { pinNode, toggleClass, maybeOpenHover, leaveHoverNode };
  const handlers = React.useMemo(
    () => ({
      onEnter: (nodeId) => apiRef.current.maybeOpenHover(nodeId),
      onLeave: (nodeId) => apiRef.current.leaveHoverNode(nodeId),
      onPin: (nodeId) => apiRef.current.pinNode(nodeId),
      onToggleClass: (classId) => apiRef.current.toggleClass(classId),
    }),
    [],
  );
  const drag = useFlowStageDrag({
    viewRef,
    applyView,
    onPress: () => {
      clearEnterTimer();
      clearCloseTimer();
    },
    onDragStart: hideHoverNow,
    onTapNode: pinNode,
    onTapBlank: clearPin,
  });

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
  useFlowFollowMark({ mark: hoverMark, layout, path: doc.path, stageRef, viewRef, applyView });

  // The rendered window is the viewport plus the overscan band. It only changes once the
  // viewport leaves it, so panning inside the band renders nothing new.
  let windowRect = windowRef.current;
  if (!windowRect || !flowRectContains(windowRect, flowViewportRect(view, stage))) windowRect = flowWorldRect(view, stage);
  windowRef.current = windowRect;
  const spatialIndex = React.useMemo(() => (layout ? flowSpatialIndex(layout) : null), [layout]);
  const nodeMap = React.useMemo(() => (layout ? flowNodeMap(layout) : new Map()), [layout]);
  const visible = React.useMemo(() => flowVisibleInRect(layout, windowRect, spatialIndex), [layout, windowRect, spatialIndex]);
  const culled = Boolean(layout) && layout.nodes.length > FLOW_BUDGET.maxVisibleNodes;
  const budget = flowBudgetCheck({
    visibleNodes: visible.totalNodes,
    visibleEdges: visible.totalEdges,
    layoutMs: model.layoutMs || 0,
  });
  const budgetKey = budget.level + ':' + budget.reasons.join(',');
  const lod = flowLodForBudget(zoomLod, budget);
  const densityOn = lod === 'density';
  const densityGrid = React.useMemo(() => (densityOn ? flowDensityGrid(layout) : null), [layout, densityOn]);
  useFlowDensity(densityRef, densityGrid, densityOn);
  // Panning writes the DOM only. React hears about a new view when the render window, the detail
  // tier or an open card depends on it.
  commitRef.current = (next) => {
    if (pinnedRef.current || hoverIdRef.current) return true;
    if (flowLodTier(next.zoom, lodRef.current) !== lodRef.current) return true;
    if (!windowRef.current) return true;
    return !flowRectContains(windowRef.current, flowViewportRect(next, stage));
  };
  React.useEffect(() => {
    flowRecordDiag({
      nodes: layout ? layout.nodes.length : 0,
      edges: layout ? layout.edges.length : 0,
      visibleNodes: visible.nodes.length,
      visibleEdges: visible.edges.length,
      layoutMs: model.layoutMs || 0,
      level: budget.level,
      reasons: budget.reasons,
      lod,
      effort: layout ? layout.effort : 'full',
      indexed: Boolean(spatialIndex),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, visible, model.layoutMs, budgetKey, lod]);

  const hoverNode = hover.id && layout ? layout.nodes.find((node) => node.id === hover.id) : null;
  const pinnedNode = pinnedId && layout ? layout.nodes.find((node) => node.id === pinnedId) : null;
  const cardNode = pinnedNode || hoverNode;
  const cardPinned = Boolean(pinnedNode);
  const cardLeaving = !cardPinned && Boolean(hover.closing);
  const placement = flowCardPlacement(cardNode, stage, view);
  const cardElement = h(FlowDocCard, {
    key: 'card',
    node: cardNode,
    placement,
    pinned: cardPinned,
    leaving: cardLeaving,
    currentPath: doc.path,
    sourceLines: textState.lines,
    lang,
    granularity: model.granularity,
    onClose: () => {
      pinnedRef.current = null;
      setPinnedId(null);
    },
    onHoverEnter: () => holdHoverOpen(cardNode.id),
    onHoverLeave: () => leaveHoverNode(cardNode.id),
    onPinFromCard: () => pinNode(cardNode.id),
  });

  // Groups and class frames stay behind the edge layer; nodes stay in front of it.
  const { backChildren, worldChildren } = flowWorldChildren(layout, visible, {
    currentPath: doc.path,
    marks: store.marks,
    hoverMark,
    pinnedId,
    hoverId: hover.id,
    showNotes,
    handlers,
    lod,
  });

  // The density bitmap is drawn once per layout in world coordinates, so the viewport transform
  // moves it like everything else in the world layer.
  const densityCanvas = densityGrid
    ? h('canvas', {
        key: 'density',
        className: 'dshcv-flowdensity',
        ref: densityRef,
        'aria-hidden': 'true',
        style: {
          left: densityGrid.x + 'px',
          top: densityGrid.y + 'px',
          width: densityGrid.cols * densityGrid.cell + 'px',
          height: densityGrid.rows * densityGrid.cell + 'px',
        },
      })
    : null;
  const stageChildren = [
    h('div', { key: 'grid', className: 'dshcv-flowgrid', ref: gridRef }),
    h('div', { key: 'world-back', className: 'dshcv-flowworld is-back', ref: worldBackRef }, densityCanvas, backChildren),
  ];
  if (layout) {
    stageChildren.push(
      h(FlowEdgeLayer, {
        key: 'edges',
        visibleEdges: visible.edges,
        stage,
        focusId: cardPinned ? pinnedId : hover.id,
        markerId: markerRef.current,
        groupRef: edgeGroupRef,
        lod,
        nodeMap,
      }),
    );
  }
  stageChildren.push(h('div', { key: 'world', className: 'dshcv-flowworld', ref: worldRef }, worldChildren));
  stageChildren.push(h(FlowLegend, { key: 'legend', open: legendOpen }));
  if (densityOn) stageChildren.push(h('div', { key: 'lodhint', className: 'dshcv-flowlodhint' }, t('放大查看细节')));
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
    zoomLabelRef,
    legendOpen,
    showNotes,
    onToggleLegend: () => {
      const next = !legendOpen;
      setLegendOpen(next);
      flowWritePreference('legend', next ? '1' : '0');
    },
    onToggleNotes: () => {
      const next = !showNotes;
      setShowNotes(next);
      flowWritePreference('notes', next ? '1' : '0');
    },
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
    { className: 'dshcv-flow', 'data-style': style, 'data-granularity': granularity, 'data-lod': lod },
    toolbar,
    h(
      'div',
      Object.assign(
        {
          ref: stageRef,
          className: 'dshcv-flowstage' + (drag.dragRef.current && drag.dragRef.current.moved ? ' is-dragging' : ''),
        },
        drag.handlers,
      ),
      stageChildren,
      overlay,
    ),
    h(
      'div',
      { className: 'dshcv-flowfoot' },
      h('span', null, t('拖动平移 · Ctrl+滚轮缩放 · 悬停 0.8 秒显示代码 · 点击节点固定并标注')),
      h(
        'span',
        { className: 'dshcv-flowfootright' },
        culled
          ? h('span', { className: 'dshcv-flowfootwarn' }, t('内容较多，仅渲染视口附近的 {nodes} 个节点与 {edges} 条连线', { nodes: visible.nodes.length, edges: visible.edges.length }))
          : null,
        progress.lines && textState.status === 'loading' ? h('span', null, t('已读取 {lines} 行', { lines: progress.lines })) : null,
        h(FlowLangPicker, {
          path: doc.path,
          detected,
          override: langOverride,
          onPick: (value) => {
            flowWriteLangOverride(doc.path, value);
            setLangOverride(value);
          },
        }),
      ),
    ),
  );
}
