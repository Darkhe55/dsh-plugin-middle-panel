// Spatial index, level-of-detail tiers, edge merging and layout effort for the code-flow view.
// Pure functions only: no DOM, React or locale access, so the budget test can load this file
// directly and the analysis side can move to a worker unchanged.

// Detail tiers, finest first. The tier follows the zoom level and is also the last lever the
// display budget pulls when a viewport holds too much.
const FLOW_LOD_TIERS = ['full', 'compact', 'block', 'density'];
const FLOW_LOD_ZOOM = { full: 0.9, compact: 0.5, block: 0.2 };
const FLOW_LOD_HYSTERESIS = 0.05;

function flowLodRank(tier) {
  const rank = FLOW_LOD_TIERS.indexOf(tier);
  return rank < 0 ? 0 : rank;
}

function flowLodNatural(zoom) {
  if (zoom >= FLOW_LOD_ZOOM.full) return 'full';
  if (zoom >= FLOW_LOD_ZOOM.compact) return 'compact';
  if (zoom >= FLOW_LOD_ZOOM.block) return 'block';
  return 'density';
}

// Tier for a zoom level. A zoom that sits on a boundary keeps the tier it came from until it has
// moved past the boundary by the hysteresis margin, so a slow zoom never flickers between tiers.
function flowLodTier(zoom, previous) {
  const value = Number.isFinite(zoom) ? zoom : 1;
  const natural = flowLodNatural(value);
  if (!previous || FLOW_LOD_TIERS.indexOf(previous) < 0 || previous === natural) return natural;
  const from = flowLodRank(previous);
  const to = flowLodRank(natural);
  if (Math.abs(from - to) !== 1) return natural;
  if (to > from) {
    // Dropping to a coarser tier: stay until the zoom is clearly below the finer tier's floor.
    return value >= FLOW_LOD_ZOOM[previous] - FLOW_LOD_HYSTERESIS ? previous : natural;
  }
  // Rising to a finer tier: stay until the zoom is clearly above the finer tier's floor.
  return value < FLOW_LOD_ZOOM[natural] + FLOW_LOD_HYSTERESIS ? previous : natural;
}

// Whether a budget verdict costs rendering work. A truncation reason (too many line nodes, too
// many module files) has its own hint and never drops detail.
function flowBudgetHeavy(budget) {
  if (!budget || budget.ok) return false;
  const reasons = budget.reasons || [];
  return reasons.indexOf('nodes') >= 0 || reasons.indexOf('edges') >= 0 || reasons.indexOf('dom') >= 0;
}

// A viewport that is over budget drops one tier; nothing else about the view changes. Once the
// pre-rendered band is gone and one tier was not enough (`settled`), every node is drawn as a
// bare colour block instead.
function flowLodForBudget(lod, budget, settled) {
  if (!flowBudgetHeavy(budget)) return lod;
  const rank = flowLodRank(lod);
  if (settled) return FLOW_LOD_TIERS[Math.max(rank, flowLodRank('block'))];
  return FLOW_LOD_TIERS[Math.min(FLOW_LOD_TIERS.length - 1, rank + 1)];
}

// World-space grid used to answer "what is near this rectangle" without touching every node.
const FLOW_INDEX_CELL = 512;
const FLOW_INDEX_OFFSET = 500000;

function flowCellKey(cx, cy) {
  return (cx + FLOW_INDEX_OFFSET) * 1000001 + (cy + FLOW_INDEX_OFFSET);
}

function flowIndexInsert(buckets, box, item) {
  const x0 = Math.floor(box[0] / FLOW_INDEX_CELL);
  const x1 = Math.floor(box[2] / FLOW_INDEX_CELL);
  const y0 = Math.floor(box[1] / FLOW_INDEX_CELL);
  const y1 = Math.floor(box[3] / FLOW_INDEX_CELL);
  for (let cx = x0; cx <= x1; cx += 1) {
    for (let cy = y0; cy <= y1; cy += 1) {
      const key = flowCellKey(cx, cy);
      const bucket = buckets.get(key);
      if (bucket) bucket.push(item);
      else buckets.set(key, [item]);
    }
  }
}

function flowSpatialIndex(layout) {
  const nodes = (layout && layout.nodes) || [];
  const edges = (layout && layout.edges) || [];
  const index = {
    cell: FLOW_INDEX_CELL,
    nodeBuckets: new Map(),
    edgeBuckets: new Map(),
    nodeOrder: new Map(),
    edgeOrder: new Map(),
    nodes: 0,
    edges: 0,
  };
  for (let order = 0; order < nodes.length; order += 1) {
    const node = nodes[order];
    index.nodeOrder.set(node, order);
    flowIndexInsert(index.nodeBuckets, [node.x, node.y, node.x + node.w, node.y + node.h], node);
    index.nodes += 1;
  }
  for (let order = 0; order < edges.length; order += 1) {
    const edge = edges[order];
    if (!edge.bbox) continue;
    index.edgeOrder.set(edge, order);
    flowIndexInsert(index.edgeBuckets, edge.bbox, edge);
    index.edges += 1;
  }
  return index;
}

// Candidates of one kind inside the cells a rectangle touches, in layout order.
function flowIndexQuery(index, world) {
  const result = { nodes: [], edges: [] };
  if (!index || !world) return result;
  const x0 = Math.floor(world.x / index.cell);
  const x1 = Math.floor((world.x + world.w) / index.cell);
  const y0 = Math.floor(world.y / index.cell);
  const y1 = Math.floor((world.y + world.h) / index.cell);
  const collect = (buckets, order, into) => {
    const seen = new Set();
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cy = y0; cy <= y1; cy += 1) {
        const bucket = buckets.get(flowCellKey(cx, cy));
        if (!bucket) continue;
        for (const item of bucket) {
          if (seen.has(item)) continue;
          seen.add(item);
          into.push(item);
        }
      }
    }
    into.sort((left, right) => order.get(left) - order.get(right));
  };
  collect(index.nodeBuckets, index.nodeOrder, result.nodes);
  collect(index.edgeBuckets, index.edgeOrder, result.edges);
  return result;
}

function flowBoxHitsWorld(box, world) {
  if (!box || !world) return false;
  return box[2] >= world.x && box[0] <= world.x + world.w && box[3] >= world.y && box[1] <= world.y + world.h;
}

// How much ordering work a component is worth. Past the first threshold the crossing count is
// dropped and one sweep is enough; past the second the layered order is used as it comes. An
// explicit level overrides the size rule: the view asks for a fast pass first and for the
// precise pass again once it is idle.
const FLOW_LAYOUT_SCALE = { reduced: 400, minimal: 1500 };
const FLOW_EFFORT_LEVELS = {
  full: { sweeps: 4, crossings: true },
  reduced: { sweeps: 1, crossings: false },
  minimal: { sweeps: 0, crossings: false },
};

function flowLayoutEffort(nodeCount, override) {
  const count = Number(nodeCount) || 0;
  const level = FLOW_EFFORT_LEVELS[override]
    ? override
    : count > FLOW_LAYOUT_SCALE.minimal
      ? 'minimal'
      : count > FLOW_LAYOUT_SCALE.reduced
        ? 'reduced'
        : 'full';
  return Object.assign({ level }, FLOW_EFFORT_LEVELS[level]);
}

// One place decides how an edge is drawn, so the edge layer, the legend and the merged
// low-detail path cannot drift apart.
function flowEdgeLook(edge) {
  const kind = edge && edge.kind;
  const line =
    kind === 'false'
      ? 'is-false'
      : kind === 'loop'
        ? 'is-loop'
        : kind === 'call'
          ? 'is-call'
          : kind === 'import'
            ? 'is-import'
            : kind === 'jump'
              ? 'is-jump'
              : kind === 'early'
                ? 'is-early'
                : '';
  // A layout back edge that carries no line style of its own is drawn as a return path.
  const back = Boolean(edge && edge.back) && !line ? 'is-back' : '';
  const style = line || back;
  const soft = kind === 'false' || kind === 'import' || kind === 'jump' || kind === 'early';
  return {
    line: style,
    group: kind === 'loop' ? 'is-loop' : '',
    marker: style === 'is-back' || kind === 'loop' ? '-accent' : soft ? '-soft' : '',
  };
}

function flowNodeMap(layout) {
  const map = new Map();
  for (const node of (layout && layout.nodes) || []) map.set(node.id, node);
  return map;
}

// The coarsest drawing tier uses one straight path per style instead of one routed path per
// edge, so an overview of a large file costs a handful of elements rather than thousands.
function flowMergeEdges(edges, nodeMap) {
  const groups = new Map();
  for (const edge of edges || []) {
    if (!edge || edge.from === edge.to) continue;
    const from = nodeMap && nodeMap.get(edge.from);
    const to = nodeMap && nodeMap.get(edge.to);
    if (!from || !to) continue;
    const look = flowEdgeLook(edge);
    const key = look.line || 'plain';
    const segment =
      'M' + Math.round(from.x + from.w / 2) + ' ' + Math.round(from.y + from.h / 2) +
      'L' + Math.round(to.x + to.w / 2) + ' ' + Math.round(to.y + to.h / 2);
    const group = groups.get(key);
    if (group) {
      group.d += segment;
      group.count += 1;
    } else {
      groups.set(key, { key, line: look.line, d: segment, count: 1 });
    }
  }
  return [...groups.values()];
}

// Coarse node counts for the density tier. The grid is capped, so a huge layout raises the cell
// size instead of the bitmap.
const FLOW_DENSITY_CELL = 128;
const FLOW_DENSITY_MAX = 1024;

function flowDensityGrid(layout) {
  const nodes = (layout && layout.nodes) || [];
  if (!nodes.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + node.w);
    maxY = Math.max(maxY, node.y + node.h);
  }
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const cell = Math.max(FLOW_DENSITY_CELL, Math.ceil(Math.max(spanX, spanY) / FLOW_DENSITY_MAX));
  const cols = Math.max(1, Math.ceil(spanX / cell));
  const rows = Math.max(1, Math.ceil(spanY / cell));
  const counts = new Uint16Array(cols * rows);
  let peak = 0;
  for (const node of nodes) {
    const cx = Math.min(cols - 1, Math.max(0, Math.floor((node.x + node.w / 2 - minX) / cell)));
    const cy = Math.min(rows - 1, Math.max(0, Math.floor((node.y + node.h / 2 - minY) / cell)));
    const at = cy * cols + cx;
    counts[at] = Math.min(65535, counts[at] + 1);
    if (counts[at] > peak) peak = counts[at];
  }
  return { cell, cols, rows, x: minX, y: minY, counts, peak };
}

// Minimap geometry: the world bounds padded a little, and the scale that fits them into the box.
function flowMinimapGeometry(layout, boxW, boxH) {
  const nodes = (layout && layout.nodes) || [];
  if (!nodes.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + node.w);
    maxY = Math.max(maxY, node.y + node.h);
  }
  const pad = 24;
  const w = Math.max(1, maxX - minX + pad * 2);
  const h = Math.max(1, maxY - minY + pad * 2);
  const scale = Math.min(boxW / w, boxH / h);
  return { x: minX - pad, y: minY - pad, w, h, scale, width: w * scale, height: h * scale };
}

// Node counts per minimap pixel, so the bitmap matches the minimap box instead of the coarse
// grid the zoomed-out tier uses.
function flowMinimapGrid(layout, geometry) {
  const nodes = (layout && layout.nodes) || [];
  const cols = Math.max(1, Math.round(geometry.width));
  const rows = Math.max(1, Math.round(geometry.height));
  const counts = new Uint16Array(cols * rows);
  let peak = 0;
  for (const node of nodes) {
    const cx = Math.min(cols - 1, Math.max(0, Math.floor(((node.x + node.w / 2 - geometry.x) / geometry.w) * cols)));
    const cy = Math.min(rows - 1, Math.max(0, Math.floor(((node.y + node.h / 2 - geometry.y) / geometry.h) * rows)));
    const at = cy * cols + cx;
    counts[at] = Math.min(65535, counts[at] + 1);
    if (counts[at] > peak) peak = counts[at];
  }
  return { cols, rows, counts, peak };
}

// —— view bounds, DOM budget and grid layers ——

// World rectangle that holds every node of a layout, or null when there is nothing to show.
function flowContentRect(layout) {
  const nodes = (layout && layout.nodes) || [];
  if (!nodes.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + node.w);
    maxY = Math.max(maxY, node.y + node.h);
  }
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

// Smallest zoom the view allows: half of the zoom that fits the whole graph, never below the
// absolute floor. Below that the graph is a few pixels wide and nothing can be read.
function flowMinZoom(layout, stage) {
  if (!layout || !layout.nodes.length || !stage || !stage.w || !stage.h) return FLOW_MIN_ZOOM;
  return Math.max(FLOW_MIN_ZOOM, flowFitView(layout, stage).zoom * 0.5);
}

// Keep a view inside the zoom range and inside the soft pan border: the content box grown by one
// screen on every side. Clamping instead of bouncing keeps the coordinates bounded, so a long pan
// never reaches the range where sub-pixel jitter shows.
function flowClampView(view, bounds) {
  const limit = bounds || {};
  const minZoom = limit.minZoom > 0 ? limit.minZoom : FLOW_MIN_ZOOM;
  const maxZoom = limit.maxZoom > 0 ? limit.maxZoom : FLOW_MAX_ZOOM;
  const zoom = Math.max(minZoom, Math.min(maxZoom, Number(view.zoom) || 1));
  const stage = limit.stage;
  const rect = limit.rect;
  if (!stage || !stage.w || !stage.h || !rect) return { zoom, x: view.x, y: view.y };
  const slackX = stage.w / zoom;
  const slackY = stage.h / zoom;
  const clampAxis = (value, low, high) => (low <= high ? Math.max(low, Math.min(high, value)) : (low + high) / 2);
  return {
    zoom,
    x: clampAxis(view.x, stage.w - (rect.x + rect.w + slackX) * zoom, (slackX - rect.x) * zoom),
    y: clampAxis(view.y, stage.h - (rect.y + rect.h + slackY) * zoom, (slackY - rect.y) * zoom),
  };
}

// Element count a detail tier mounts for a rendered window, estimated from the counts alone so
// the DOM budget never has to read the DOM on the interaction path.
const FLOW_DOM_PER_NODE = { full: 5, compact: 3, block: 2, density: 0 };
const FLOW_DOM_PER_EDGE = { full: 3, compact: 2, block: 0, density: 0 };
const FLOW_DOM_PER_GROUP = 4;
const FLOW_DOM_BASE = 40;

function flowDomEstimate(stats) {
  const measured = stats || {};
  const tier = FLOW_DOM_PER_NODE[measured.lod] ? measured.lod : 'full';
  const nodes = Math.max(0, Number(measured.nodes) || 0);
  const edges = Math.max(0, Number(measured.edges) || 0);
  const groups = Math.max(0, Number(measured.groups) || 0);
  // The block tier merges the edges into one path per line style.
  const edgeElements = tier === 'block' ? Math.min(edges, 8) : edges * FLOW_DOM_PER_EDGE[tier];
  return FLOW_DOM_BASE + groups * FLOW_DOM_PER_GROUP + nodes * FLOW_DOM_PER_NODE[tier] + edgeElements;
}

// Move a detail tier towards the coarse end by a number of steps; the frame-rate guard uses it.
function flowLodStep(lod, steps) {
  const total = Number(steps) || 0;
  const rank = flowLodRank(lod) + (total > 0 ? Math.round(total) : 0);
  return FLOW_LOD_TIERS[Math.max(0, Math.min(FLOW_LOD_TIERS.length - 1, rank))];
}

// Two grid layers: the fine dots fade out below ~9 px, where they start to alias, and a four
// times coarser layer fades in, so the canvas keeps a rhythm at any zoom.
const FLOW_GRID_BASE = 26;

function flowGridLayers(zoom) {
  const value = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const fine = FLOW_GRID_BASE * value;
  const fineOpacity = Math.max(0, Math.min(1, (fine - 7) / 5));
  return {
    fine: { size: Math.max(4, fine), opacity: fineOpacity },
    coarse: { size: Math.max(16, fine * 4), opacity: 1 - fineOpacity },
  };
}
