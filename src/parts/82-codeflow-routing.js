// Node sizing, port assignment and orthogonal connector routing for code-flow graphs. Pure
// geometry: the layout supplies final node positions, layer bands and dummy waypoints; this
// module turns them into rounded SVG paths that avoid unrelated nodes.

function flowEstimateTextWidth(text, size) {
  const value = String(text || '');
  const fontSize = size || 12;
  let width = 0;
  for (const char of value) {
    const cp = char.codePointAt(0) || 0;
    if (cp >= 0x2e80) width += fontSize;
    else if (char === ' ') width += fontSize * 0.34;
    else if (/[ilI1.,:;|!]/.test(char)) width += fontSize * 0.34;
    else if (/[MW@#%&]/.test(char)) width += fontSize * 0.9;
    else width += fontSize * 0.6;
  }
  return width;
}

// Distance between two tracks in a layer gap: far enough for two parallel lines to read as two.
const FLOW_TRACK_GAP = 7;

function flowNodeBox(node) {
  if (node.kind === 'class' && node.w && node.h) return { w: Math.round(node.w), h: Math.round(node.h) };
  const lineLevel = node.line !== undefined;
  const kind = node.kind || 'process';
  const decision = kind === 'decision';
  const labelSize = decision ? (lineLevel ? 11.5 : 13) : lineLevel ? 11 : 12;
  const label = flowEstimateTextWidth(node.label, labelSize);
  const subtitle = node.subtitle ? flowEstimateTextWidth(node.subtitle, 10) : 0;
  let width;
  let height;
  if (kind === 'start' || kind === 'end') {
    width = Math.min(240, Math.max(lineLevel ? 84 : 96, label + (lineLevel ? 38 : 48)));
    height = lineLevel ? 34 : 36;
  } else if (kind === 'connector') {
    width = Math.min(180, Math.max(46, label + 30));
    height = 30;
  } else if (decision) {
    width = lineLevel ? Math.min(480, Math.max(196, label * 1.52 + 58)) : Math.min(600, Math.max(210, label * 1.55 + 70));
    height = lineLevel ? 74 : 84;
  } else if (kind === 'terminal') {
    width = lineLevel ? Math.min(500, Math.max(132, label + 54)) : Math.min(520, Math.max(150, label + 64));
    height = lineLevel ? 40 : 44;
  } else if (kind === 'jump') {
    width = lineLevel ? Math.min(300, Math.max(104, label + 38)) : Math.min(340, Math.max(118, label + 46));
    height = lineLevel ? 32 : 34;
  } else if (kind === 'module') {
    width = Math.min(420, Math.max(168, Math.max(label, subtitle) + 58));
    height = 70;
  } else if (flowIsFunctionKind(kind)) {
    if (lineLevel) {
      width = Math.min(440, Math.max(150, label + 54));
      height = 48;
    } else {
      width = Math.min(420, Math.max(158, Math.max(label, subtitle) + 60));
      height = node.subtitle ? 68 : 54;
    }
  } else if (kind === 'io') {
    width = lineLevel ? Math.min(500, Math.max(148, label + 54)) : Math.min(520, Math.max(160, label + 64));
    height = lineLevel ? 48 : 52;
  } else if (kind === 'comment') {
    width = lineLevel ? Math.min(520, Math.max(140, label + 42)) : Math.min(560, Math.max(150, label + 44));
    height = lineLevel ? 42 : 46;
  } else if (kind === 'guard') {
    width = lineLevel ? Math.min(380, Math.max(116, label + 42)) : Math.min(400, Math.max(120, label + 44));
    height = lineLevel ? 38 : 40;
  } else {
    width = lineLevel ? Math.min(540, Math.max(148, label + 42)) : Math.min(560, Math.max(156, label + 48));
    height = lineLevel ? 44 : subtitle ? 60 : 48;
  }
  return { w: Math.round(width), h: Math.round(height) };
}

// Every node spreads its ports, so two edges never leave from or arrive at the same point: a
// shared anchor made two lines run on top of each other for as long as they stayed together.
function flowAnchorOffsets(count, span) {
  if (count <= 1) return [0];
  const usable = Math.min(span * 0.5, 150);
  const offset = [];
  for (let index = 0; index < count; index += 1) offset.push(-usable / 2 + (usable * index) / (count - 1));
  return offset;
}

function flowPortAssignments(edges, byId, layer, direction) {
  const outgoing = new Map();
  const incoming = new Map();
  for (const edge of edges) {
    if (edge.from === edge.to) continue;
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    if (!incoming.has(edge.to)) incoming.set(edge.to, []);
    outgoing.get(edge.from).push(edge);
    incoming.get(edge.to).push(edge);
  }
  const offsets = new Map();
  const slot = (edge) => {
    if (!offsets.has(edge.id)) offsets.set(edge.id, { fromOffset: 0, toOffset: 0 });
    return offsets.get(edge.id);
  };
  for (const [nodeId, list] of outgoing) {
    const node = byId.get(nodeId);
    if (!node) continue;
    const sorted = list.slice().sort((left, right) => (layer.get(left.to) || 0) - (layer.get(right.to) || 0) || left.index - right.index);
    const values = flowAnchorOffsets(sorted.length, direction === 'TB' ? node.w : node.h);
    sorted.forEach((edge, index) => {
      slot(edge).fromOffset = values[index];
    });
  }
  for (const [nodeId, list] of incoming) {
    const node = byId.get(nodeId);
    if (!node) continue;
    const sorted = list.slice().sort((left, right) => (layer.get(left.from) || 0) - (layer.get(right.from) || 0) || left.index - right.index);
    const values = flowAnchorOffsets(sorted.length, direction === 'TB' ? node.w : node.h);
    sorted.forEach((edge, index) => {
      slot(edge).toOffset = values[index];
    });
  }
  return offsets;
}

function flowRoundedPath(points, radius) {
  const rounded = [];
  for (const point of points) {
    const previous = rounded[rounded.length - 1];
    if (!previous || Math.abs(previous.x - point.x) > 0.01 || Math.abs(previous.y - point.y) > 0.01) rounded.push(point);
  }
  if (!rounded.length) return '';
  const clean = [rounded[0]];
  for (let index = 1; index < rounded.length - 1; index += 1) {
    const previous = clean[clean.length - 1];
    const current = rounded[index];
    const next = rounded[index + 1];
    const vertical = Math.abs(previous.x - current.x) <= 0.01 && Math.abs(current.x - next.x) <= 0.01;
    const horizontal = Math.abs(previous.y - current.y) <= 0.01 && Math.abs(current.y - next.y) <= 0.01;
    if (!vertical && !horizontal) clean.push(current);
  }
  if (rounded.length > 1) clean.push(rounded[rounded.length - 1]);
  if (clean.length === 1) return 'M' + clean[0].x.toFixed(2) + ' ' + clean[0].y.toFixed(2);
  const limit = radius || 10;
  let path = 'M' + clean[0].x.toFixed(2) + ' ' + clean[0].y.toFixed(2);
  for (let index = 1; index < clean.length - 1; index += 1) {
    const previous = clean[index - 1];
    const current = clean[index];
    const next = clean[index + 1];
    const d1 = Math.hypot(current.x - previous.x, current.y - previous.y);
    const d2 = Math.hypot(next.x - current.x, next.y - current.y);
    const r = Math.min(limit, d1 / 2, d2 / 2);
    if (r < 0.5) {
      path += ' L' + current.x.toFixed(2) + ' ' + current.y.toFixed(2);
      continue;
    }
    const before = { x: current.x + ((previous.x - current.x) * r) / d1, y: current.y + ((previous.y - current.y) * r) / d1 };
    const after = { x: current.x + ((next.x - current.x) * r) / d2, y: current.y + ((next.y - current.y) * r) / d2 };
    path += ' L' + before.x.toFixed(2) + ' ' + before.y.toFixed(2) + ' Q' + current.x.toFixed(2) + ' ' + current.y.toFixed(2) + ' ' + after.x.toFixed(2) + ' ' + after.y.toFixed(2);
  }
  const last = clean[clean.length - 1];
  return path + ' L' + last.x.toFixed(2) + ' ' + last.y.toFixed(2);
}

function flowRouteBounds(points, labelPoint, padding) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  if (labelPoint) {
    minX = Math.min(minX, labelPoint.x - 14);
    maxX = Math.max(maxX, labelPoint.x + 14);
    minY = Math.min(minY, labelPoint.y - 8);
    maxY = Math.max(maxY, labelPoint.y + 8);
  }
  const pad = padding === undefined ? 10 : padding;
  return [minX - pad, minY - pad, maxX + pad, maxY + pad];
}

// Every line that runs along a layer gap gets a track of its own in it: a forward edge on its
// way down, a back or self edge on its way out and back in. `keys.below(layer)` and
// `keys.above(layer)` name the two gaps a layer borders. Without this every line of a gap ran
// along its midpoint, so two of them could overlap for their whole length.
function flowGapUsage(compEdges, edgeInfo, realItems, keys, crossAt) {
  const usage = new Map();
  const add = (gapKey, id, cross, order, slot) => {
    if (gapKey === undefined || gapKey === null) return;
    if (!usage.has(gapKey)) usage.set(gapKey, []);
    usage.get(gapKey).push({ id, cross, order, slot });
  };
  for (const edge of compEdges) {
    const info = edgeInfo.get(edge.id);
    const from = realItems.get(edge.from);
    const to = realItems.get(edge.to);
    if (info.self || info.back) {
      add(keys.out(from.layer), edge.id, crossAt(edge, from, true), 0, 0);
      add(keys.in(to.layer), edge.id, crossAt(edge, to, false), 1, 1);
      continue;
    }
    const chain = [from, ...info.dummies, to];
    for (let index = 0; index + 1 < chain.length; index += 1) {
      add(chain[index].layer, edge.id, crossAt(edge, chain[index], index === 0), index, 0);
    }
  }
  return usage;
}

// Several self loops on one node would otherwise stack on the same stub, so each one gets an index.
function flowSelfIndexes(compEdges, edgeInfo) {
  const counts = new Map();
  const indexes = new Map();
  for (const edge of compEdges) {
    const info = edgeInfo.get(edge.id);
    if (!info || !info.self) continue;
    const seen = counts.get(edge.from) || 0;
    indexes.set(edge.id, seen);
    counts.set(edge.from, seen + 1);
  }
  return indexes;
}
// One track per crossing edge in every gap, ordered by where the edge enters the gap so the runs
// nest instead of crossing. Without this every edge of a gap ran along its midpoint and two of
// them could overlap for their whole length.
function flowGapTracks(usage, spanAt) {
  const tracks = new Map();
  for (const [key, list] of usage) {
    const span = spanAt(key);
    if (!span) continue;
    const size = span.to - span.from;
    const step = Math.min(FLOW_TRACK_GAP, size / (list.length + 1));
    const start = span.from + (size - step * (list.length - 1)) / 2;
    list
      .slice()
      .sort((left, right) => left.cross - right.cross || left.order - right.order || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
      .forEach((entry, position) => {
        if (!tracks.has(entry.id)) tracks.set(entry.id, new Map());
        tracks.get(entry.id).set(entry.slot ? key + '#1' : key + '#0', start + step * position);
      });
  }
  return tracks;
}

// Route one edge in component-local coordinates. `gaps` gives the midpoint between layer bands
// on each side; `dummies` are ordered waypoints in the gaps between source and target layers.
function flowRouteEdge(edge, from, to, options) {
  const direction = options.direction;
  const points = [];
  let label = null;
  if (options.self) {
    if (direction === 'TB') {
      const centerX = from.x + from.w / 2 + (options.selfIndex || 0) * 10;
      const downY = options.trackOut ? options.trackOut(options.fromLayer) : options.gaps.below(options.fromLayer);
      const upY = options.trackIn ? options.trackIn(options.toLayer) : options.gaps.above(options.toLayer);
      points.push(
        { x: centerX, y: from.y + from.h },
        { x: centerX, y: downY },
        { x: options.lane, y: downY },
        { x: options.lane, y: upY },
        { x: centerX, y: upY },
        { x: centerX, y: from.y },
      );
      if (edge.label) label = { x: options.lane - 16, y: (downY + upY) / 2 };
    } else {
      const loopX = from.x + from.w + 28 + (options.selfIndex || 0) * 12;
      const centerY = from.y + from.h / 2 + (options.selfIndex || 0) * 10;
      const drop = Math.min(18, from.h * 0.28);
      points.push({ x: from.x + from.w, y: centerY }, { x: loopX, y: centerY }, { x: loopX, y: centerY + drop }, { x: from.x + from.w, y: centerY + drop });
      if (edge.label) label = { x: loopX + 14, y: centerY + drop / 2 };
    }
  } else if (direction === 'TB') {
    const sourceX = from.x + from.w / 2 + (options.fromOffset || 0);
    const targetX = to.x + to.w / 2 + (options.toOffset || 0);
    const sourceY = from.y + from.h;
    const targetY = to.y;
    if (options.back) {
      const downY = options.trackOut ? options.trackOut(options.fromLayer) : options.gaps.below(options.fromLayer);
      const upY = options.trackIn ? options.trackIn(options.toLayer) : options.gaps.above(options.toLayer);
      const laneX = options.lane;
      points.push({ x: sourceX, y: sourceY }, { x: sourceX, y: downY }, { x: laneX, y: downY }, { x: laneX, y: upY }, { x: targetX, y: upY }, { x: targetX, y: targetY });
      if (edge.label) label = { x: laneX + (options.laneSide === 'left' ? 16 : -16), y: (downY + upY) / 2 };
    } else {
      let previousLayer = options.fromLayer;
      let currentX = sourceX;
      points.push({ x: sourceX, y: sourceY });
      for (const dummy of options.dummies) {
        const gapY = options.trackAt ? options.trackAt(previousLayer) : options.gaps.below(previousLayer);
        const dummyX = dummy.x + dummy.w / 2;
        const dummyY = dummy.y + dummy.h / 2;
        points.push({ x: currentX, y: gapY }, { x: dummyX, y: gapY }, { x: dummyX, y: dummyY });
        currentX = dummyX;
        previousLayer = dummy.layer;
      }
      const endGapY = options.trackAt ? options.trackAt(previousLayer) : options.gaps.below(previousLayer);
      points.push({ x: currentX, y: endGapY }, { x: targetX, y: endGapY }, { x: targetX, y: targetY });
      if (edge.label) {
        const side = Math.abs(targetX - sourceX) > 2 ? Math.sign(targetX - sourceX) : edge.kind === 'false' ? 1 : -1;
        const gap = points[1] ? points[1].y - sourceY : 20;
        label = { x: sourceX + side * 17, y: sourceY + Math.max(9, Math.min(20, gap * 0.6)) };
      }
    }
  } else {
    const sourceY = from.y + from.h / 2 + (options.fromOffset || 0);
    const targetY = to.y + to.h / 2 + (options.toOffset || 0);
    if (options.back) {
      const sourceGap = options.trackOut ? options.trackOut(options.fromLayer) : options.gaps.left(options.fromLayer);
      const targetGap = options.trackIn ? options.trackIn(options.toLayer) : options.gaps.left(options.toLayer);
      const laneY = options.lane;
      points.push({ x: from.x, y: sourceY }, { x: sourceGap, y: sourceY }, { x: sourceGap, y: laneY }, { x: targetGap, y: laneY }, { x: targetGap, y: targetY }, { x: to.x, y: targetY });
      if (edge.label) label = { x: sourceGap - 14, y: laneY + 14 };
    } else {
      const sourceX = from.x + from.w;
      const targetX = to.x;
      let previousLayer = options.fromLayer;
      let currentY = sourceY;
      points.push({ x: sourceX, y: sourceY });
      for (const dummy of options.dummies) {
        const gapX = options.trackAt ? options.trackAt(previousLayer) : options.gaps.right(previousLayer);
        const dummyX = dummy.x + dummy.w / 2;
        const dummyY = dummy.y + dummy.h / 2;
        points.push({ x: gapX, y: currentY }, { x: gapX, y: dummyY }, { x: dummyX, y: dummyY });
        currentY = dummyY;
        previousLayer = dummy.layer;
      }
      const endGapX = options.trackAt ? options.trackAt(previousLayer) : options.gaps.right(previousLayer);
      points.push({ x: endGapX, y: currentY }, { x: endGapX, y: targetY }, { x: targetX, y: targetY });
      if (edge.label) label = { x: sourceX + 16, y: sourceY - 10 };
    }
  }
  return { points, label, bbox: flowRouteBounds(points, label, 10) };
}

const FLOW_LABEL_OFFSETS = [[0, 0], [14, 0], [-14, 0], [0, 13], [0, -13], [14, 13], [-14, 13], [28, 0], [-28, 0], [0, 26], [0, -26]];

function flowLabelBox(point, text) {
  return { x: point.x, y: point.y, w: flowEstimateTextWidth(text, 10.5) + 10, h: 15 };
}

function flowBoxesOverlap(left, right) {
  return Math.abs(left.x - right.x) * 2 < left.w + right.w && Math.abs(left.y - right.y) * 2 < left.h + right.h;
}

// The router places each label next to the port its edge leaves from. A label that would print on
// top of an earlier label or on a node moves to the first free slot around that position; the
// first label keeps its place, and the route bounds follow the moved label.
function flowSeparateLabels(edges, routes, nodes) {
  const placed = [];
  const nodeBoxes = nodes.map((node) => ({ x: node.x + node.w / 2, y: node.y + node.h / 2, w: node.w, h: node.h }));
  for (const edge of edges) {
    const route = routes.get(edge.id);
    if (!route || !route.label || !edge.label) continue;
    const base = route.label;
    let chosen = null;
    for (const [dx, dy] of FLOW_LABEL_OFFSETS) {
      const candidate = { x: base.x + dx, y: base.y + dy };
      const box = flowLabelBox(candidate, edge.label);
      if (placed.some((other) => flowBoxesOverlap(other, box))) continue;
      if (nodeBoxes.some((nodeBox) => flowBoxesOverlap(nodeBox, box))) continue;
      chosen = candidate;
      placed.push(box);
      break;
    }
    if (!chosen) {
      placed.push(flowLabelBox(base, edge.label));
      continue;
    }
    route.label = chosen;
    route.bbox = flowRouteBounds(route.points, chosen, 10);
  }
}

function flowRouteToSvg(route, offsetX, offsetY) {
  const points = route.points.map((point) => ({ x: point.x + offsetX, y: point.y + offsetY }));
  return {
    d: flowRoundedPath(points, 10),
    points,
    labelX: route.label ? route.label.x + offsetX : 0,
    labelY: route.label ? route.label.y + offsetY : 0,
    bbox: [route.bbox[0] + offsetX, route.bbox[1] + offsetY, route.bbox[2] + offsetX, route.bbox[3] + offsetY],
  };
}
