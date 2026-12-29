// The rendered window of the flow view: the pre-rendered band around the viewport, the visible set
// inside it and the detail tier the display budget allows. The budget degrades in a fixed order —
// drop the band, then one detail tier, then colour blocks only — so a viewport that holds too
// much gives up the cheapest thing first and never refuses to render.

// Record the flow numbers for the diagnostics read-out: silent unless the debug switch is on, and
// then readable through __dshCanvasReport().flow.
function useFlowDiag(stats) {
  const { layout, visible, model, budget, budgetKey, lod, lodPenalty, slowFrame, domElements, spatialIndex } = stats;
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
}

function useFlowWindow(options) {
  const { layout, stage, view, zoomLod, lodPenalty, layoutMs, granularity, moduleFiles } = options;
  const windowRef = React.useRef(null);
  const spatialIndex = React.useMemo(() => (layout ? flowSpatialIndex(layout) : null), [layout]);
  const nodeMap = React.useMemo(() => (layout ? flowNodeMap(layout) : new Map()), [layout]);
  const groups = layout && layout.groups ? layout.groups.length : 0;
  const domOf = (visibleSet, lod) =>
    flowDomEstimate({ nodes: visibleSet.nodes.length, edges: visibleSet.edges.length, groups, lod });
  const measure = (visibleSet, lod) =>
    flowBudgetCheck({
      visibleNodes: visibleSet.totalNodes,
      visibleEdges: visibleSet.totalEdges,
      domElements: domOf(visibleSet, lod),
      layoutMs: layoutMs || 0,
      lineNodes: granularity === 'line' && layout ? layout.nodes.length : 0,
      moduleFiles: moduleFiles || 0,
    });

  let windowRect = windowRef.current;
  if (!windowRect || !flowRectContains(windowRect, flowViewportRect(view, stage))) windowRect = flowWorldRect(view, stage);
  windowRef.current = windowRect;
  const wide = React.useMemo(() => flowVisibleInRect(layout, windowRect, spatialIndex), [layout, windowRect, spatialIndex]);
  const wideBudget = measure(wide, zoomLod);
  // First rung: no pre-rendered band, only what the viewport itself holds.
  const tight = flowBudgetHeavy(wideBudget);
  const viewport = flowViewportRect(view, stage);
  const visible = tight ? flowVisibleInRect(layout, viewport, spatialIndex) : wide;
  if (tight) windowRef.current = viewport;
  // Second rung: one detail tier. Third: colour blocks only.
  const dropped = flowLodForBudget(zoomLod, tight ? measure(visible, zoomLod) : wideBudget, false);
  const settled = measure(visible, dropped);
  const lod = flowLodStep(flowLodForBudget(dropped, settled, true), lodPenalty);
  return {
    windowRef,
    spatialIndex,
    nodeMap,
    visible,
    budget: settled,
    lod,
    domElements: domOf(visible, lod),
    culled: Boolean(layout) && layout.nodes.length > FLOW_BUDGET.maxVisibleNodes,
  };
}
