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
  const [minimapOn, setMinimapOn] = React.useState(() => flowReadPreference('minimap', '1') === '1');
  const [lineOverride, setLineOverride] = React.useState(false);
  const [lodPenalty, setLodPenalty] = React.useState(0);
  const [slowFrame, setSlowFrame] = React.useState(0);
  const idleRef = React.useRef(0);
  const clampRef = React.useRef(null);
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
  const gridCoarseRef = React.useRef(null);
  const edgeGroupRef = React.useRef(null);
  const zoomLabelRef = React.useRef(null);
  const densityRef = React.useRef(null);
  const minimapStateRef = React.useRef(null);
  const domRefs = React.useMemo(
    () => ({ world: worldRef, worldBack: worldBackRef, grid: gridRef, gridCoarse: gridCoarseRef, edgeGroup: edgeGroupRef, zoomLabel: zoomLabelRef, minimap: minimapStateRef }),
    [],
  );
  const windowRef = React.useRef(null);
  const lodRef = React.useRef('full');
  const commitRef = React.useRef(null);
  const fitKeyRef = React.useRef(null);
  const styleButtonRef = React.useRef(null);
  const styleMenuRef = React.useRef(null);
  const keyPinRef = React.useRef(false);
  const markerRef = React.useRef('');
  if (!markerRef.current) markerRef.current = 'dshcv-flowarrow-' + Math.random().toString(36).slice(2);

  const labels = useFlowLabels(flowLocaleKey);
  const styleLabels = flowStyleLabels();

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
    idleRef,
  });
  const stage = useFlowStageSize(stageRef);
  // A one-second window below 40 fps during panning or zooming costs one detail tier.
  const onSlowFrame = (fps) => {
    setLodPenalty((value) => Math.min(3, value + 1));
    setSlowFrame(fps);
  };
  const frameWatch = useFlowFrameWatch(onSlowFrame);
  const { view, viewRef, applyView } = useFlowViewport(stageRef, domRefs, commitRef, {
    clampRef,
    onWrite: () => {
      idleRef.current = Date.now();
      frameWatch();
    },
  });
  const { hover, clearEnterTimer, clearCloseTimer, hideHoverNow, maybeOpenHover, leaveHoverNode, holdHoverOpen } =
    useFlowHover(pinnedRef);
  useFlowWheel(stageRef, viewRef, applyView);
  const layout = model.layout;
  // The zoom range and the soft pan border follow the current layout and stage size.
  const clampBounds = React.useMemo(
    () => ({ rect: flowContentRect(layout), stage, minZoom: flowMinZoom(layout, stage), maxZoom: FLOW_MAX_ZOOM }),
    [layout, stage.w, stage.h],
  );
  clampRef.current = (next) => flowClampView(next, clampBounds);
  const hoverIdRef = React.useRef('');
  hoverIdRef.current = hover.id;
  // The detail tier follows the zoom; the display budget may drop it one step further below.
  const zoomLod = flowLodTier(view.zoom, lodRef.current);
  lodRef.current = zoomLod;

  useFlowDocEffects({ path: doc.path, stageRef, styleOpen, setStyleOpen, keyPinRef, pinnedId, setCollapsedClasses, setLangOverride });

  // Keep the DOM in step with the viewport after anything remounts (new layout, resized stage).
  React.useLayoutEffect(() => {
    flowApplyViewDom(domRefs, viewRef.current);
  }, [domRefs, model.layout, stage.w, stage.h, view, minimapOn]);

  const actions = useFlowNodeActions({
    layout,
    docPath: doc.path,
    pinnedRef,
    setPinnedId,
    setCollapsedClasses,
    hover,
    keyPinRef,
  });
  // Zoom and fit anchor on the stage centre, so the toolbar buttons and the keyboard agree.
  const zoomBy = (factor) => applyView(flowZoomAtPoint(viewRef.current, viewRef.current.zoom * factor, stage.w / 2, stage.h / 2), true);
  const fitView = () => {
    if (layout) applyView(flowFitView(layout, stage), true);
  };
  const closeStyle = () => {
    setStyleOpen(false);
    if (styleButtonRef.current && typeof styleButtonRef.current.focus === 'function') styleButtonRef.current.focus();
  };
  const focus = useFlowNodeFocus({ stageRef, layout, stage, viewRef, applyView });
  const search = useFlowSearch(layout, focus.focusNode);
  const minimap = useFlowMinimap({ layout, stage, viewRef, applyView, enabled: minimapOn, stateRef: minimapStateRef });
  const rememberAnchor = useFlowAnchor({ layout, stage, viewRef, applyView });
  const zoomTo100 = () => applyView(flowZoomAtPoint(viewRef.current, 1, stage.w / 2, stage.h / 2), true);
  const resetView = () => {
    if (layout) applyView(flowInitialView(layout, stage, model.granularity), true);
  };
  const stageKeys = useFlowStageKeys({
    focusId: focus.focusId,
    focusNode: focus.focusNode,
    moveFocus: focus.moveFocus,
    pinnedRef,
    clearPin: actions.clearPin,
    hoverId: hover.id,
    hideHoverNow,
    styleOpen,
    closeStyle,
    zoomBy,
    fit: fitView,
  });
  const drag = useFlowStageDrag({
    viewRef,
    applyView,
    onPress: () => {
      clearEnterTimer();
      clearCloseTimer();
    },
    onDragStart: hideHoverNow,
    onTapNode: actions.pinNode,
    onTapBlank: actions.clearPin,
  });

  React.useEffect(() => {
    if (!layout || !layout.nodes.length || !stage.w || !stage.h) return;
    const fitKey = layout.fitKey || layout;
    if (fitKeyRef.current === fitKey) return;
    fitKeyRef.current = fitKey;
    pinnedRef.current = null;
    setPinnedId(null);
    setLineOverride(false);
    setLodPenalty(0);
    setSlowFrame(0);
    hideHoverNow();
    applyView(flowInitialView(layout, stage, model.granularity), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.layout, stage.w, stage.h]);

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
  // The DOM budget is estimated from the counts, never read from the DOM: reading it would
  // force a layout on the interaction path.
  const domElements = flowDomEstimate({
    nodes: visible.nodes.length,
    edges: visible.edges.length,
    groups: layout ? layout.groups.length : 0,
    lod: zoomLod,
  });
  const budget = flowBudgetCheck({
    visibleNodes: visible.totalNodes,
    visibleEdges: visible.totalEdges,
    domElements,
    layoutMs: model.layoutMs || 0,
    lineNodes: model.granularity === 'line' && layout ? layout.nodes.length : 0,
    moduleFiles: moduleState.truncated ? moduleState.truncated.total : moduleState.total || 0,
  });
  const budgetKey = budget.level + ':' + budget.reasons.join(',');
  const lod = flowLodStep(flowLodForBudget(zoomLod, budget), lodPenalty);
  // A line flow over the node budget folds its charts into the function groups; the hint offers
  // the way back.
  const lineOverBudget = budget.reasons.indexOf('line-nodes') >= 0 && !lineOverride;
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
      lodPenalty,
      frameFps: slowFrame,
      domElements,
      effort: layout ? layout.effort : 'full',
      refined: Boolean(model.refined),
      indexed: Boolean(spatialIndex),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, visible, model.layoutMs, budgetKey, lod, lodPenalty, slowFrame]);

  const hints = flowDegradeHints({
    lineOverBudget,
    layout,
    moduleTruncated: moduleState.truncated,
    onShowLines: () => setLineOverride(true),
  });

  const hoverNode = hover.id && layout ? layout.nodes.find((node) => node.id === hover.id) : null;
  const pinnedNode = pinnedId && layout ? layout.nodes.find((node) => node.id === pinnedId) : null;
  const cardNode = pinnedNode || hoverNode;
  const cardPinned = Boolean(pinnedNode);
  const cardLeaving = !cardPinned && Boolean(hover.closing);
  const placement = flowCardPlacement(cardNode, stage, view);
  const cardElement = flowCardElement({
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
    onPinFromCard: () => actions.pinNode(cardNode.id),
  });

  // The control-flow chain from the focused node: what the code can reach from here.
  const adjacency = React.useMemo(() => (layout ? flowAdjacency(layout) : null), [layout]);
  const chainFocusId = cardPinned ? pinnedId : hover.id;
  const chain = React.useMemo(
    () => (adjacency && chainFocusId ? flowChainFrom(adjacency, chainFocusId, FLOW_CHAIN_LIMIT) : null),
    [adjacency, chainFocusId],
  );

  // Groups and class frames stay behind the edge layer; nodes stay in front of it.
  const { backChildren, worldChildren } = flowWorldChildren(layout, visible, {
    currentPath: doc.path,
    marks: store.marks,
    hoverMark,
    pinnedId,
    hoverId: hover.id,
    showNotes,
    handlers: actions.handlers,
    focusId: focus.focusId,
    onFocus: focus.setFocusId,
    chainNodes: chain ? chain.nodes : null,
    lod,
    groupOnly: lineOverBudget,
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
    h('div', { key: 'grid-coarse', className: 'dshcv-flowgrid is-coarse', ref: gridCoarseRef }),
    h('div', { key: 'world-back', className: 'dshcv-flowworld is-back', ref: worldBackRef }, densityCanvas, backChildren),
  ];
  if (layout) {
    stageChildren.push(
      h(FlowEdgeLayer, {
        key: 'edges',
        visibleEdges: lineOverBudget ? [] : visible.edges,
        stage,
        focusId: chainFocusId,
        markerId: markerRef.current,
        groupRef: edgeGroupRef,
        lod,
        nodeMap,
        chainEdges: chain ? chain.edges : null,
        chainDim: Boolean(chain) && cardPinned,
      }),
    );
  }
  stageChildren.push(h('div', { key: 'world', className: 'dshcv-flowworld' + (chain && cardPinned ? ' has-chain' : ''), ref: worldRef }, worldChildren));
  stageChildren.push(h(FlowLegend, { key: 'legend', open: legendOpen }));
  if (minimap.geometry) stageChildren.push(h(FlowMinimap, { key: 'minimap', layout, geometry: minimap.geometry, frameRef: minimap.frameRef, onJump: minimap.jump }));
  if (densityOn) stageChildren.push(h('div', { key: 'lodhint', className: 'dshcv-flowlodhint' }, t('放大查看细节')));
  stageChildren.push(h(FlowHints, { key: 'hints', hints }));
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
    styleMenuRef,
    zoomLabelRef,
    legendOpen,
    showNotes,
    query: search.query,
    matchCount: search.matches.length,
    onQuery: search.setQuery,
    onPrev: () => search.jump(-1),
    onNext: () => search.jump(1),
    minimapOn,
    onToggleMinimap: () => { setMinimapOn(!minimapOn); flowWritePreference('minimap', minimapOn ? '0' : '1'); },
    onToggleLegend: () => { setLegendOpen(!legendOpen); flowWritePreference('legend', legendOpen ? '0' : '1'); },
    onToggleNotes: () => { setShowNotes(!showNotes); flowWritePreference('notes', showNotes ? '0' : '1'); },
    onBackToSource: props.onBackToSource,
    onGranularity: (value) => { rememberAnchor(pinnedNode || hoverNode); setGranularity(value); flowWritePreference('granularity', value); },
    onCloseStyle: closeStyle,
    onToggleStyle: () => setStyleOpen((value) => !value),
    onPickStyle: (value) => { setStyle(value); flowWritePreference('style', value); setStyleOpen(false); },
    onZoom: zoomBy,
    onZoom100: zoomTo100,
    onFit: fitView,
    onResetView: resetView,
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
          onKeyDown: stageKeys,
        },
        drag.handlers,
      ),
      stageChildren,
      overlay,
    ),
    h(FlowFoot, {
      culled,
      visibleNodes: visible.nodes.length,
      visibleEdges: visible.edges.length,
      loading: Boolean(progress.lines && textState.status === 'loading'),
      lines: progress.lines,
      path: doc.path,
      detected,
      override: langOverride,
      onPickLang: (value) => { flowWriteLangOverride(doc.path, value); setLangOverride(value); },
    }),
  );
}
