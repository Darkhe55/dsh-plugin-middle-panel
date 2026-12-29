// Keyboard and touch navigation maths for the code-flow view: which node lies in a given
// direction, and what view a two-finger pinch produces. Pure functions only, so the tests can
// load this file directly.

const FLOW_NAV_SIDE_PENALTY = 2.5;

// Geometric neighbour of a node in one direction: the closest node whose centre lies on that
// side, with the sideways offset as a penalty. It works on the model, so the roving focus can
// reach a node that is not rendered yet.
function flowNearestNodeInDirection(layout, fromId, direction) {
  if (!layout || !fromId || !Array.isArray(layout.nodes)) return '';
  const from = layout.nodes.find((node) => node.id === fromId);
  if (!from) return '';
  const fx = from.x + from.w / 2;
  const fy = from.y + from.h / 2;
  let best = '';
  let bestScore = Infinity;
  for (const node of layout.nodes) {
    if (node.id === fromId || node.interactive === false || node.synthetic || node.classInfo) continue;
    const dx = node.x + node.w / 2 - fx;
    const dy = node.y + node.h / 2 - fy;
    let primary = 0;
    let side = 0;
    if (direction === 'left') {
      primary = -dx;
      side = Math.abs(dy);
    } else if (direction === 'right') {
      primary = dx;
      side = Math.abs(dy);
    } else if (direction === 'up') {
      primary = -dy;
      side = Math.abs(dx);
    } else if (direction === 'down') {
      primary = dy;
      side = Math.abs(dx);
    } else {
      return '';
    }
    if (primary <= 0) continue;
    const score = primary + side * FLOW_NAV_SIDE_PENALTY;
    if (score < bestScore) {
      bestScore = score;
      best = node.id;
    }
  }
  return best;
}

function flowPinchDistance(a, b) {
  if (!a || !b) return 0;
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// The view a pinch produces: the fingers scale the zoom, and the world point under the starting
// midpoint stays under the moving midpoint.
function flowPinchView(start, startDistance, startCenter, distance, center) {
  if (!start || !startCenter || !center) return start || { zoom: 1, x: 0, y: 0 };
  const base = Math.max(1, startDistance || 1);
  const zoom = Math.max(FLOW_MIN_ZOOM, Math.min(FLOW_MAX_ZOOM, start.zoom * (Math.max(1, distance) / base)));
  const worldX = (startCenter.x - start.x) / start.zoom;
  const worldY = (startCenter.y - start.y) / start.zoom;
  return { zoom, x: center.x - worldX * zoom, y: center.y - worldY * zoom };
}

// Nodes a query points at: a number (optionally prefixed with L) matches the line range of a
// node, anything else is a case-insensitive substring of its label, subtitle or path.
function flowSearchNodes(layout, query) {
  const text = String(query || '').trim();
  if (!layout || !Array.isArray(layout.nodes) || !text) return [];
  const lineMatch = /^l?(\d+)$/i.exec(text);
  const line = lineMatch ? Number(lineMatch[1]) : 0;
  const needle = text.toLowerCase();
  const matches = [];
  for (const node of layout.nodes) {
    if (node.interactive === false || node.synthetic || node.classInfo) continue;
    if (line > 0) {
      const from = node.startLine || node.line || 0;
      const to = node.endLine || from;
      if (from > 0 && line >= from && line <= to) matches.push(node.id);
      continue;
    }
    const haystack = [node.label, node.subtitle, node.path].map((value) => String(value || '').toLowerCase()).join('\u0000');
    if (haystack.indexOf(needle) >= 0) matches.push(node.id);
  }
  return matches;
}

// The node a granularity switch should keep in view: the remembered one by name first, then the
// node that covers the remembered line.
function flowAnchorNode(layout, anchor) {
  if (!layout || !anchor || !Array.isArray(layout.nodes)) return null;
  const nodes = layout.nodes.filter((node) => node.interactive !== false && !node.synthetic);
  const name = String(anchor.name || '');
  if (name) {
    const byName = nodes.find((node) => node.label === name || node.name === name);
    if (byName) return byName;
  }
  const line = Number(anchor.line) || 0;
  if (line > 0) {
    const byLine = nodes.find((node) => {
      const from = node.startLine || node.line || 0;
      const to = node.endLine || from;
      return from > 0 && line >= from && line <= to;
    });
    if (byLine) return byLine;
  }
  return null;
}

// A view part-way between two views: the zoom moves geometrically, so a zoom step looks even, and
// the offset moves linearly. The ease in and out keeps the motion from starting or stopping
// abruptly; at 0 and 1 it is exactly the start and the target view.
function flowTweenView(from, to, progress) {
  if (!from || !to) return to || from || { zoom: 1, x: 0, y: 0 };
  const value = Math.max(0, Math.min(1, Number(progress) || 0));
  const eased = value < 0.5 ? 2 * value * value : 1 - Math.pow(-2 * value + 2, 2) / 2;
  const fromZoom = from.zoom > 0 ? from.zoom : 1;
  const toZoom = to.zoom > 0 ? to.zoom : fromZoom;
  return {
    zoom: fromZoom * Math.pow(toZoom / fromZoom, eased),
    x: from.x + (to.x - from.x) * eased,
    y: from.y + (to.y - from.y) * eased,
  };
}

const FLOW_CHAIN_LIMIT = 60;

// Outgoing edges by node id, so a chain can be walked without scanning the edge list again.
function flowAdjacency(layout) {
  const map = new Map();
  if (!layout || !Array.isArray(layout.edges)) return map;
  for (const edge of layout.edges) {
    if (!edge || !edge.from || !edge.to) continue;
    if (!map.has(edge.from)) map.set(edge.from, []);
    map.get(edge.from).push(edge);
  }
  return map;
}

// The control-flow chain from a node: every node and edge the code can reach from here, capped
// so a large graph cannot light up everything.
function flowChainFrom(adjacency, nodeId, limit) {
  const nodes = new Set();
  const edges = new Set();
  if (!adjacency || !nodeId) return { nodes, edges };
  const cap = limit > 0 ? limit : FLOW_CHAIN_LIMIT;
  const queue = [nodeId];
  nodes.add(nodeId);
  while (queue.length && nodes.size < cap) {
    const list = adjacency.get(queue.shift()) || [];
    for (const edge of list) {
      edges.add(edge.id);
      if (nodes.has(edge.to) || nodes.size >= cap) continue;
      nodes.add(edge.to);
      queue.push(edge.to);
    }
  }
  return { nodes, edges };
}
