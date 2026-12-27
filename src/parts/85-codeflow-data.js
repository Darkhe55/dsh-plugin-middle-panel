// Data access and pure view-model helpers for the code-flow view: preferences, whole-file
// loading, mark matching, layout composition, viewport fitting and card placement.

const FLOW_MIN_ZOOM = 0.04;
const FLOW_MAX_ZOOM = 2.4;

function flowReadPreference(name, fallback) {
  try {
    const raw = localStorage.getItem('dsh.canvas.flow.' + name);
    if (name === 'granularity' && FLOW_GRANULARITIES.includes(raw)) return raw;
    if (name === 'style' && FLOW_STYLES.includes(raw)) return raw;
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

function flowNodeSubtitle(node, labels) {
  if (node.kind === 'module') return labels.functionsCount.replace('{count}', String((node.functions || []).length));
  if (node.kind === 'start' || node.kind === 'end' || node.synthetic) return '';
  const from = node.headerLine || node.startLine || 1;
  const to = node.endLine || from;
  return labels.linesRange.replace('{from}', String(from)).replace('{to}', String(to));
}

function flowBuildLayout(analysis, labels, direction, options) {
  const opts = options || {};
  if (analysis && Array.isArray(analysis.classes) && analysis.classes.length) {
    return flowBuildClassLayout(analysis, labels, direction, opts);
  }
  const nodes = analysis.nodes.map((node) => Object.assign({}, node, { subtitle: flowNodeSubtitle(node, labels) }));
  const layout = flowLayout(nodes, analysis.edges, { direction, groups: analysis.groups || [] });
  if (opts.fitKey) layout.fitKey = opts.fitKey;
  return layout;
}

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

function flowVisibleGraph(layout, stage, view) {
  if (!layout) return { nodes: [], edges: [] };
  const padding = 90;
  const world = { x: -view.x / view.zoom, y: -view.y / view.zoom, w: stage.w / view.zoom, h: stage.h / view.zoom };
  const nodes = layout.nodes.filter((node) => {
    if (node.x + node.w < world.x - padding || node.x > world.x + world.w + padding) return false;
    return node.y + node.h >= world.y - padding && node.y <= world.y + world.h + padding;
  });
  const edges = layout.edges.filter((edge) => {
    const box = edge.bbox;
    if (!box) return false;
    if (box[2] < world.x - padding || box[0] > world.x + world.w + padding) return false;
    return box[3] >= world.y - padding && box[1] <= world.y + world.h + padding;
  });
  return { nodes, edges };
}
