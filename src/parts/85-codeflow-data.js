// Data access and pure view-model helpers for the code-flow view: preferences, whole-file
// loading, mark matching, viewport fitting, card placement and the visible set.

const FLOW_MIN_ZOOM = 0.02;
const FLOW_MAX_ZOOM = 2.4;

// Single source for the display budgets of the flow view. Exceeding a budget degrades what is
// rendered (fewer nodes in the DOM, coarser detail); it never refuses to open a file.
const FLOW_BUDGET = {
  maxVisibleNodes: 600,
  maxVisibleEdges: 1500,
  maxDomElements: 4000,
  overscanPx: 300,
  maxLineNodes: 1500,
  maxModuleFiles: 200,
  layoutMs: 300,
  workerMs: 2000,
};

// Compare measured stats with the budgets. Missing stats are not a reason to degrade.
function flowBudgetCheck(stats) {
  const measured = stats || {};
  const reasons = [];
  if (measured.visibleNodes > FLOW_BUDGET.maxVisibleNodes) reasons.push('nodes');
  if (measured.visibleEdges > FLOW_BUDGET.maxVisibleEdges) reasons.push('edges');
  if (measured.domElements > FLOW_BUDGET.maxDomElements) reasons.push('dom');
  if (measured.layoutMs > FLOW_BUDGET.layoutMs) reasons.push('layout-ms');
  if (measured.lineNodes > FLOW_BUDGET.maxLineNodes) reasons.push('line-nodes');
  if (measured.moduleFiles > FLOW_BUDGET.maxModuleFiles) reasons.push('module-files');
  const truncating = reasons.includes('line-nodes') || reasons.includes('module-files');
  return {
    ok: reasons.length === 0,
    level: reasons.length ? (truncating ? 'truncate' : 'degrade') : 'ok',
    reasons,
    limits: FLOW_BUDGET,
  };
}

// Every stored preference comes back, so a remembered switch survives a reload; the two
// enumerated ones fall back when the stored value is not one of their options.
function flowReadPreference(name, fallback) {
  try {
    const raw = localStorage.getItem('dsh.canvas.flow.' + name);
    if (raw === null) return fallback;
    if (name === 'granularity' && !FLOW_GRANULARITIES.includes(raw)) return fallback;
    if (name === 'style' && !FLOW_STYLES.includes(raw)) return fallback;
    return raw;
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

// Per-file language override: '' means automatic (content first, extension as fallback).
function flowLangOverrideKey(path) {
  return 'dsh.canvas.flow.lang.' + flowSlashPath(path);
}

function flowReadLangOverride(path) {
  try {
    const raw = localStorage.getItem(flowLangOverrideKey(path));
    return raw && FLOW_LANG_FAMILY[raw] ? raw : '';
  } catch {
    return '';
  }
}

function flowWriteLangOverride(path, value) {
  try {
    const key = flowLangOverrideKey(path);
    if (value && FLOW_LANG_FAMILY[value]) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* storage is best effort */
  }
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

function flowNodeLineRange(node) {
  const from = Number(node.startLine) || 1;
  return { from, to: Number(node.endLine) || from };
}

// Return the node range when `mark` is a text mark on the same file; otherwise null. Both
// annotation lookups use this so "hits this node" and "exact node mark" stay in lockstep.
function flowTextMarkRange(mark, node, currentPath) {
  if (!mark || mark.kind !== 'text' || !Array.isArray(mark.lines) || node.synthetic) return null;
  if (!sameFile(mark.path, flowNodePath(node, currentPath))) return null;
  return flowNodeLineRange(node);
}

function flowMarkHitsNode(node, mark, currentPath) {
  const range = flowTextMarkRange(mark, node, currentPath);
  if (!range) return false;
  return mark.lines[0] <= range.to && mark.lines[1] >= range.from;
}

function flowNodeExactMark(node, marks, currentPath) {
  return (marks || []).find((mark) => {
    const range = flowTextMarkRange(mark, node, currentPath);
    return range && mark.lines[0] === range.from && mark.lines[1] === range.to;
  });
}

// Layout composition lives in 84-codeflow-compose.js, which the analysis worker can load too.

function flowInitialView(layout, stage, granularity) {
  const padding = 54;
  if (!layout || !layout.nodes.length) return { zoom: 1, x: 0, y: 0 };
  // Grouped line flows are a grid of small function charts: start with an overview instead of
  // zooming into one function at random. Fit the grid width and anchor to its top edge; the
  // toolbar's Fit button still gives the whole-file overview for large files.
  if (layout.groups && layout.groups.length > 1) {
    const sidePadding = 24;
    const zoom = Math.max(FLOW_MIN_ZOOM, Math.min(1, (stage.w - sidePadding * 2) / layout.width));
    const fitsHeight = layout.height * zoom <= stage.h - sidePadding * 2;
    return { zoom, x: (stage.w - layout.width * zoom) / 2, y: fitsHeight ? (stage.h - layout.height * zoom) / 2 : sidePadding };
  }
  const fit = Math.min(stage.w / (layout.width + padding * 2), stage.h / (layout.height + padding * 2), 1);
  if (fit >= 0.55) {
    return { zoom: fit, x: (stage.w - layout.width * fit) / 2, y: (stage.h - layout.height * fit) / 2 };
  }
  const focus =
    layout.nodes.find((node) => node.active) ||
    layout.nodes.find((node) => !node.parentClass && node.kind === 'module') ||
    layout.nodes.find((node) => !node.parentClass && node.kind === 'class') ||
    layout.nodes.find((node) => !node.parentClass && (node.kind === 'function' || node.kind === 'method')) ||
    layout.nodes.find((node) => node.kind === 'class' || node.kind === 'function' || node.kind === 'method') ||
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
  const zoom = Math.max(FLOW_MIN_ZOOM, fit);
  return { zoom, x: (stage.w - layout.width * zoom) / 2, y: (stage.h - layout.height * zoom) / 2 };
}

// Zoom around a point in stage-local pixels. Shared by the toolbar buttons and Ctrl/Cmd+wheel
// so both paths clamp and anchor identically.
function flowZoomAtPoint(view, nextZoom, px, py) {
  const zoom = Math.max(FLOW_MIN_ZOOM, Math.min(FLOW_MAX_ZOOM, nextZoom));
  const worldX = (px - view.x) / view.zoom;
  const worldY = (py - view.y) / view.zoom;
  return { zoom, x: px - worldX * zoom, y: py - worldY * zoom };
}

// The line that ties a card to the node it describes: from the card edge nearest the node to the
// node's centre, in stage pixels. Pure, like the placement it builds on.
function flowCardLink(placement, node, view) {
  if (!placement || !node || !view) return null;
  const nodeX = view.x + (node.x + node.w / 2) * view.zoom;
  const nodeY = view.y + (node.y + node.h / 2) * view.zoom;
  const fromX = placement.side === 'left' ? placement.left + placement.width : placement.left;
  const fromY = Math.min(Math.max(nodeY, placement.top + 12), placement.top + 40);
  return { x1: fromX, y1: fromY, x2: nodeX, y2: nodeY };
}

function flowCardPlacement(node, stage, view) {
  if (!node || !stage.w || !stage.h) return null;
  const screenX = view.x + node.x * view.zoom;
  const screenY = view.y + node.y * view.zoom;
  const nodeW = node.w * view.zoom;
  const cardWidth = Math.round(Math.max(260, Math.min(460, stage.w - 28)));
  const gap = 18;
  const canRight = screenX + nodeW + gap + cardWidth <= stage.w - 12;
  const left = canRight ? screenX + nodeW + gap : Math.max(12, screenX - cardWidth - gap);
  const top = Math.min(Math.max(12, screenY - 8), Math.max(12, stage.h - 230));
  return {
    side: canRight ? 'right' : 'left',
    left: Math.max(8, Math.min(stage.w - cardWidth - 8, left)),
    top,
    width: cardWidth,
    maxHeight: Math.max(160, stage.h - top - 14),
    maxCodeHeight: Math.max(120, Math.min(420, stage.h - top - 150)),
  };
}

// World rectangle the viewport shows, without any margin.
function flowViewportRect(view, stage) {
  return { x: -view.x / view.zoom, y: -view.y / view.zoom, w: stage.w / view.zoom, h: stage.h / view.zoom };
}

// Viewport plus a margin measured in screen pixels, so the pre-rendered band keeps the same
// thickness at any zoom. Panning inside the band needs no new visible set.
function flowWorldRect(view, stage, overscanPx) {
  const margin = Math.max(90, (overscanPx === undefined ? FLOW_BUDGET.overscanPx : overscanPx) / view.zoom);
  const viewport = flowViewportRect(view, stage);
  return { x: viewport.x - margin, y: viewport.y - margin, w: viewport.w + margin * 2, h: viewport.h + margin * 2 };
}

function flowRectContains(outer, inner) {
  if (!outer || !inner) return false;
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

// Importance of an edge when the viewport holds more edges than the budget. A semantic edge (a
// decision, a loop, a jump, a call) carries meaning a plain sequential edge does not, and among
// edges of the same kind the longer one is the one that keeps the structure readable. Lower is
// more important.
const FLOW_EDGE_RANK = { loop: 0, true: 1, false: 1, case: 1, jump: 2, early: 2, call: 2, import: 3, flow: 4 };

function flowEdgeWeight(edge) {
  if (!edge) return Number.MAX_SAFE_INTEGER;
  const rank = FLOW_EDGE_RANK[edge.kind] === undefined ? FLOW_EDGE_RANK.flow : FLOW_EDGE_RANK[edge.kind];
  const box = edge.bbox || [0, 0, 0, 0];
  return rank * 1e6 - Math.hypot(box[2] - box[0], box[3] - box[1]);
}

// Nodes and edges that intersect a world rectangle, capped by the budgets. What is kept is the
// part closest to the rectangle centre, in the original order, so a dense area stays readable.
function flowVisibleInRect(layout, world, index) {
  if (!layout || !world) return { nodes: [], edges: [] };
  // With a spatial index only the cells the rectangle touches are read; without one every node
  // and edge is tested. Both paths end in the same rectangle test and the same order.
  const candidates = index ? flowIndexQuery(index, world) : { nodes: layout.nodes, edges: layout.edges };
  let nodes = candidates.nodes.filter((node) => flowBoxHitsWorld([node.x, node.y, node.x + node.w, node.y + node.h], world));
  let edges = candidates.edges.filter((edge) => flowBoxHitsWorld(edge.bbox, world));
  // What the rectangle really holds, before the caps: the view uses it to decide whether the
  // detail tier has to drop, since the rendered set alone can never exceed the budget.
  const totalNodes = nodes.length;
  const totalEdges = edges.length;
  if (nodes.length > FLOW_BUDGET.maxVisibleNodes) {
    const cx = world.x + world.w / 2;
    const cy = world.y + world.h / 2;
    const ranked = nodes.map((node, order) => ({
      node,
      order,
      distance: Math.hypot(node.x + node.w / 2 - cx, node.y + node.h / 2 - cy),
    }));
    ranked.sort((left, right) => left.distance - right.distance || left.order - right.order);
    nodes = ranked.slice(0, FLOW_BUDGET.maxVisibleNodes).sort((left, right) => left.order - right.order).map((entry) => entry.node);
  }
  if (edges.length > FLOW_BUDGET.maxVisibleEdges) {
    const ranked = edges.map((edge, order) => ({ edge, order, weight: flowEdgeWeight(edge) }));
    ranked.sort((left, right) => left.weight - right.weight || left.order - right.order);
    edges = ranked.slice(0, FLOW_BUDGET.maxVisibleEdges).sort((left, right) => left.order - right.order).map((entry) => entry.edge);
  }
  return { nodes, edges, totalNodes, totalEdges };
}

function flowVisibleGraph(layout, stage, view, index) {
  return flowVisibleInRect(layout, flowWorldRect(view, stage), index);
}

function flowViewTransform(view) {
  return 'translate(' + view.x + 'px, ' + view.y + 'px) scale(' + view.zoom + ')';
}

// Arrowheads are sized in world units, so they shrink with the zoom and disappear on a large
// graph. Below one screen pixel of growth they are compensated: the on-screen size never drops
// under about five pixels, and the growth is capped so a very low zoom does not turn them into
// blobs. At zoom 1 and above the size stays the designed 8.
function flowArrowSize(zoom) {
  const value = Number(zoom);
  if (!Number.isFinite(value) || value <= 0) return 40;
  return Math.round(Math.max(8, Math.min(40, 5 / value)));
}

// Size the markers of one edge layer's defs. Safe to call with nothing mounted.
function flowSizeArrowheads(defs, zoom) {
  if (!defs || typeof defs.querySelectorAll !== 'function') return;
  const size = String(flowArrowSize(zoom));
  const markers = defs.querySelectorAll('marker');
  for (let index = 0; index < markers.length; index += 1) {
    markers[index].setAttribute('markerWidth', size);
    markers[index].setAttribute('markerHeight', size);
  }
}

// Write the viewport straight to the DOM: one transform per world layer, the grid background and
// the edge layer's group. Panning and zooming therefore repaint without a React render.
function flowApplyViewDom(refs, view) {
  if (!refs || !view) return;
  const world = refs.world && refs.world.current;
  const back = refs.worldBack && refs.worldBack.current;
  const grid = refs.grid && refs.grid.current;
  const edgeGroup = refs.edgeGroup && refs.edgeGroup.current;
  const transform = flowViewTransform(view);
  if (world) world.style.transform = transform;
  if (back) back.style.transform = transform;
  if (edgeGroup) edgeGroup.setAttribute('transform', 'translate(' + view.x + ' ' + view.y + ') scale(' + view.zoom + ')');
  const shapeGroup = refs.shapeGroup && refs.shapeGroup.current;
  if (shapeGroup) shapeGroup.setAttribute('transform', 'translate(' + view.x + ' ' + view.y + ') scale(' + view.zoom + ')');
  const coarseGrid = refs.gridCoarse && refs.gridCoarse.current;
  if (grid || coarseGrid) {
    // Two layers cross-fade: the fine dots disappear below ~9 px and a four times coarser layer
    // takes over, so a low zoom shows no moire.
    const layers = flowGridLayers(view.zoom);
    for (const [layer, spec] of [[grid, layers.fine], [coarseGrid, layers.coarse]]) {
      if (!layer) continue;
      layer.style.backgroundSize = spec.size + 'px ' + spec.size + 'px';
      layer.style.backgroundPosition = view.x + 'px ' + view.y + 'px';
      layer.style.opacity = String(spec.opacity);
    }
  }
  // Screen-space text inside the world layer (group titles at the coarse tiers) cancels the zoom.
  const inverse = String(1 / view.zoom);
  for (const layer of [world, back]) {
    if (layer && layer.style && typeof layer.style.setProperty === 'function') layer.style.setProperty('--flow-inv-zoom', inverse);
  }
  flowSizeArrowheads(refs.defs && refs.defs.current, view.zoom);
  const zoomLabel = refs.zoomLabel && refs.zoomLabel.current;
  if (zoomLabel) zoomLabel.textContent = Math.round(view.zoom * 100) + '%';
  // The minimap frame is screen-space too: it follows the viewport without a React render.
  const minimap = refs.minimap && refs.minimap.current;
  const frame = minimap && minimap.frame && minimap.frame.current;
  if (frame && minimap.geometry && minimap.stage) {
    const rect = flowViewportRect(view, minimap.stage);
    const scale = minimap.geometry.scale;
    frame.style.left = (rect.x - minimap.geometry.x) * scale + 'px';
    frame.style.top = (rect.y - minimap.geometry.y) * scale + 'px';
    frame.style.width = rect.w * scale + 'px';
    frame.style.height = rect.h * scale + 'px';
  }
}

// Internal diagnostics stay silent unless dsh.canvas.debug is on; __dshCanvasReport() then
// carries the latest flow numbers so a slow or degraded view can be inspected from the console.
const flowDiagState = { last: null };

function flowDebugOn() {
  try {
    return localStorage.getItem('dsh.canvas.debug') === '1';
  } catch {
    return false;
  }
}

function flowRecordDiag(stats) {
  if (!flowDebugOn()) return;
  flowDiagState.last = stats;
  if (typeof window === 'undefined') return;
  try {
    window.__dshCanvasFlowReport = () => flowDiagState.last;
    const base = window.__dshCanvasReport;
    if (typeof base === 'function' && !base.flowPatched) {
      const wrapped = () => Object.assign({}, base(), { flow: flowDiagState.last });
      wrapped.flowPatched = true;
      window.__dshCanvasReport = wrapped;
    }
  } catch {
    /* a frozen window is fine */
  }
}
