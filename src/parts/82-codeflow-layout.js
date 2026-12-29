// Layered graph layout for code-flow diagrams. Each weak component is ordered with barycentre
// sweeps, long edges get dummy waypoints, and back edges get reserved loop lanes. Pure geometry;
// topology lives in 82-codeflow-topology.js and connector geometry in 82-codeflow-routing.js.

// Lay out one weak component in local coordinates. Returns its nodes, routed edges and raw bounds.
function flowLayoutComponent(comp, layer, validEdges, backEdges, direction, metrics, byId, effortOverride) {
  const compIds = new Set(comp.map((node) => node.id));
  const compEdges = validEdges.filter((edge) => compIds.has(edge.from) && compIds.has(edge.to));
  const layers = new Map();
  const items = [];
  const realItems = new Map();
  for (const node of comp) {
    const item = { id: node.id, real: true, node, layer: layer.get(node.id) || 0, index: node.index, w: node.w, h: node.h, cross: 0, main: 0 };
    items.push(item);
    realItems.set(node.id, item);
    if (!layers.has(item.layer)) layers.set(item.layer, []);
    layers.get(item.layer).push(item);
  }
  const edgeInfo = new Map();
  for (const edge of compEdges) {
    const fromItem = realItems.get(edge.from);
    const toItem = realItems.get(edge.to);
    const self = edge.from === edge.to;
    const back = !self && (backEdges.has(edge.id) || toItem.layer <= fromItem.layer);
    const info = { back, self, dummies: [], lane: 0 };
    // The view styles a back edge as a return path, so the layout decision travels with the edge.
    edge.back = back;
    edge.self = self;
    if (!self && !back) {
      for (let key = fromItem.layer + 1; key < toItem.layer; key += 1) {
        const dummy = {
          id: '__d:' + edge.id + ':' + key,
          real: false,
          layer: key,
          index: 1e9 + (edge.index || 0),
          order: edge.index || 0,
          w: direction === 'TB' ? metrics.dummyCross : metrics.dummyMain,
          h: direction === 'TB' ? metrics.dummyMain : metrics.dummyCross,
          cross: 0,
          main: 0,
        };
        items.push(dummy);
        info.dummies.push(dummy);
        if (!layers.has(key)) layers.set(key, []);
        layers.get(key).push(dummy);
      }
    }
    edgeInfo.set(edge.id, info);
  }
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const layerKeys = [...layers.keys()].sort((left, right) => left - right);
  const prevLinks = new Map(items.map((item) => [item.id, []]));
  const nextLinks = new Map(items.map((item) => [item.id, []]));
  const link = (from, to) => {
    nextLinks.get(from.id).push(to);
    prevLinks.get(to.id).push(from);
  };
  for (const edge of compEdges) {
    const info = edgeInfo.get(edge.id);
    if (info.back || info.self) continue;
    let previous = realItems.get(edge.from);
    for (const dummy of info.dummies) {
      link(previous, dummy);
      previous = dummy;
    }
    link(previous, realItems.get(edge.to));
  }

  // Barycentre sweeps reduce crossings; keep the best ordering seen across the sweeps.
  // An entry point reads first: it keeps the head of its layer in the initial order and through
  // every sweep.
  const entryRank = (item) => (item.real && item.node && item.node.entry ? 0 : 1);
  const positions = new Map();
  for (const key of layerKeys) layers.get(key).sort((left, right) => entryRank(left) - entryRank(right) || left.index - right.index || left.order - right.order);
  const assignPositions = () => {
    for (const key of layerKeys) layers.get(key).forEach((item, index) => positions.set(item.id, index));
  };
  assignPositions();
  const barycentre = (item, neighbours) => {
    const near = neighbours.get(item.id);
    if (!near.length) return positions.get(item.id);
    let sum = 0;
    let count = 0;
    for (const other of near) {
      const position = positions.get(other.id);
      if (position === undefined) continue;
      sum += position;
      count += 1;
    }
    return count ? sum / count : positions.get(item.id);
  };
  const sortLayer = (key, neighbours) => {
    const group = layers.get(key).slice();
    group.sort((left, right) => entryRank(left) - entryRank(right) || barycentre(left, neighbours) - barycentre(right, neighbours) || (positions.get(left.id) || 0) - (positions.get(right.id) || 0));
    layers.set(key, group);
    group.forEach((item, index) => positions.set(item.id, index));
  };
  const crossingCount = () => {
    let total = 0;
    for (let index = 1; index < layerKeys.length; index += 1) {
      const previous = layers.get(layerKeys[index - 1]);
      const currentPositions = new Map(layers.get(layerKeys[index]).map((item, position) => [item.id, position]));
      const links = [];
      previous.forEach((item, position) => {
        for (const next of nextLinks.get(item.id)) {
          const target = currentPositions.get(next.id);
          if (target !== undefined) links.push([position, target]);
        }
      });
      for (let a = 0; a < links.length; a += 1) {
        for (let b = a + 1; b < links.length; b += 1) {
          if (links[a][0] < links[b][0] && links[a][1] > links[b][1]) total += 1;
        }
      }
    }
    return total;
  };
  const snapshot = () => new Map(layerKeys.map((key) => [key, layers.get(key).map((item) => item.id)]));
  // Large components skip the crossing count and most sweeps: the ordering is a readability aid,
  // not a correctness requirement, and the quadratic count is what makes big files slow.
  const effort = flowLayoutEffort(comp.length, effortOverride);
  let best = { count: effort.crossings ? crossingCount() : 0, order: snapshot() };
  for (let iteration = 0; iteration < effort.sweeps; iteration += 1) {
    for (let index = 1; index < layerKeys.length; index += 1) sortLayer(layerKeys[index], prevLinks);
    for (let index = layerKeys.length - 2; index >= 0; index -= 1) sortLayer(layerKeys[index], nextLinks);
    // Without the crossing count the latest sweep simply wins.
    const total = effort.crossings ? crossingCount() : 0;
    if (!effort.crossings || total < best.count) best = { count: total, order: snapshot() };
  }
  for (const key of layerKeys) layers.set(key, best.order.get(key).map((id) => itemsById.get(id)));
  assignPositions();

  // Cross-axis positions follow the parents' average; a forward pass removes overlaps and a
  // uniform shift keeps each layer close to its desired position.
  const crossSize = (item) => (direction === 'TB' ? item.w : item.h);
  const mainSize = (item) => (direction === 'TB' ? item.h : item.w);
  const initialCross = new Map();
  for (const key of layerKeys) {
    const group = layers.get(key);
    const total = group.reduce((sum, item) => sum + crossSize(item), 0) + metrics.crossGap * Math.max(0, group.length - 1);
    let cursor = -total / 2;
    for (const item of group) {
      const size = crossSize(item);
      initialCross.set(item.id, cursor + size / 2);
      cursor += size + metrics.crossGap;
    }
  }
  const centers = new Map();
  for (let layerIndex = 0; layerIndex < layerKeys.length; layerIndex += 1) {
    const key = layerKeys[layerIndex];
    const group = layers.get(key);
    const desired = group.map((item) => {
      if (layerIndex === 0) return initialCross.get(item.id);
      const parents = prevLinks.get(item.id).filter((other) => other.layer === layerKeys[layerIndex - 1]);
      if (!parents.length) return initialCross.get(item.id);
      let sum = 0;
      for (const parent of parents) sum += centers.get(parent.id);
      return sum / parents.length;
    });
    const actual = [];
    let previousCenter = null;
    for (let index = 0; index < group.length; index += 1) {
      const item = group[index];
      let center = desired[index];
      if (previousCenter !== null) {
        center = Math.max(center, previousCenter + crossSize(group[index - 1]) / 2 + metrics.crossGap + crossSize(item) / 2);
      }
      actual.push(center);
      previousCenter = center;
    }
    const shift = desired.reduce((sum, value, index) => sum + value - actual[index], 0) / group.length;
    group.forEach((item, index) => centers.set(item.id, actual[index] + shift));
  }

  // Ports and the two gaps a layer borders, needed before the bands are sized: a gap grows with
  // the number of lines that run along it, forward edges and back or self edges alike.
  const ports = flowPortAssignments(compEdges, byId, layer, direction);
  const layerIndexByKey = new Map(layerKeys.map((key, index) => [key, index]));
  // A gap is named by the layer it follows; the margin before the first band has no layer of
  // its own, so it gets a key of its own.
  const FLOW_TOP_GAP = '__top';
  const gapBefore = (key) => {
    const index = layerIndexByKey.get(key);
    return index === undefined || index === 0 ? FLOW_TOP_GAP : layerKeys[index - 1];
  };
  // A back or self edge leaves through one gap and arrives through another: downwards that is
  // the gap below its source and the gap above its target, sideways the gap left of both.
  const gapKeys = { out: (key) => (direction === 'TB' ? key : gapBefore(key)), in: (key) => gapBefore(key) };
  const gapUsage = flowGapUsage(compEdges, edgeInfo, realItems, gapKeys, () => 0);

  // Main-axis positions and layer bands.
  const bands = new Map();
  let mainCursor = 0;
  for (const key of layerKeys) {
    const group = layers.get(key);
    const bandSize = Math.max(...group.map(mainSize));
    bands.set(key, direction === 'TB' ? { top: mainCursor, bottom: mainCursor + bandSize } : { left: mainCursor, right: mainCursor + bandSize });
    for (const item of group) {
      item.main = mainCursor + (bandSize - mainSize(item)) / 2;
      if (direction === 'TB') {
        item.x = centers.get(item.id) - item.w / 2;
        item.y = item.main;
      } else {
        item.x = item.main;
        item.y = centers.get(item.id) - item.h / 2;
      }
    }
    mainCursor += bandSize + Math.max(metrics.layerGap, ((gapUsage.get(key) || []).length + 1) * FLOW_TRACK_GAP + 8);
  }
  for (const item of items) {
    if (item.real) {
      item.node.x = item.x;
      item.node.y = item.y;
    }
  }

  let nodeMinX = Infinity;
  let nodeMinY = Infinity;
  let nodeMaxX = -Infinity;
  let nodeMaxY = -Infinity;
  for (const node of comp) {
    nodeMinX = Math.min(nodeMinX, node.x);
    nodeMinY = Math.min(nodeMinY, node.y);
    nodeMaxX = Math.max(nodeMaxX, node.x + node.w);
    nodeMaxY = Math.max(nodeMaxY, node.y + node.h);
  }
  const loopEdges = compEdges.filter((edge) => {
    const info = edgeInfo.get(edge.id);
    return info.back || info.self;
  });
  const compMidX = (nodeMinX + nodeMaxX) / 2;
  let leftLanes = 0;
  let rightLanes = 0;
  let bottomLanes = 0;
  for (const edge of loopEdges) {
    const info = edgeInfo.get(edge.id);
    if (direction === 'TB') {
      if (!info.self) {
        const source = byId.get(edge.from);
        const target = byId.get(edge.to);
        const average = (source.x + source.w / 2 + target.x + target.w / 2) / 2;
        info.laneSide = average < compMidX ? 'left' : 'right';
      } else {
        info.laneSide = 'right';
      }
      info.lane = info.laneSide === 'left' ? nodeMinX - 28 - leftLanes * 18 : nodeMaxX + 28 + rightLanes * 18;
      if (info.laneSide === 'left') leftLanes += 1;
      else rightLanes += 1;
    } else if (!info.self) {
      info.laneSide = 'bottom';
      info.lane = nodeMaxY + 28 + bottomLanes * 18;
      bottomLanes += 1;
    } else {
      info.laneSide = 'right';
    }
  }

  const neighbourBand = (key, delta) => {
    const index = layerIndexByKey.get(key);
    if (index === undefined) return null;
    const nextKey = layerKeys[index + delta];
    return nextKey === undefined ? null : bands.get(nextKey);
  };
  const band = (key) => bands.get(key) || { top: 0, bottom: 0, left: 0, right: 0 };
  const gaps = direction === 'TB'
    ? {
        below(key) {
          const current = band(key);
          const next = neighbourBand(key, 1);
          return next ? (current.bottom + next.top) / 2 : current.bottom + metrics.layerGap / 2;
        },
        above(key) {
          const current = band(key);
          const previous = neighbourBand(key, -1);
          return previous ? (previous.bottom + current.top) / 2 : current.top - metrics.layerGap / 2;
        },
      }
    : {
        right(key) {
          const current = band(key);
          const next = neighbourBand(key, 1);
          return next ? (current.right + next.left) / 2 : current.right + metrics.layerGap / 2;
        },
        left(key) {
          const current = band(key);
          const previous = neighbourBand(key, -1);
          return previous ? (previous.right + current.left) / 2 : current.left - metrics.layerGap / 2;
        },
      };
  // The free space a gap offers: between two layer bands, or the margin outside the first and
  // the last band, where back edges also run. A line never shares a run with another one.
  const gapSpan = (gapKey) => {
    const first = band(layerKeys[0]);
    if (gapKey === FLOW_TOP_GAP) return direction === 'TB' ? { from: first.top - metrics.layerGap, to: first.top } : { from: first.left - metrics.layerGap, to: first.left };
    const current = band(gapKey);
    const next = neighbourBand(gapKey, 1);
    if (!next) return direction === 'TB' ? { from: current.bottom, to: current.bottom + metrics.layerGap } : { from: current.right, to: current.right + metrics.layerGap };
    return direction === 'TB' ? { from: current.bottom, to: next.top } : { from: current.right, to: next.left };
  };
  // Tracks follow the port a line really leaves from or arrives at, so the stubs do not cross.
  const entryCross = (edge, item, isSource) => {
    const port = ports.get(edge.id);
    const offset = item.real && port ? (isSource ? port.fromOffset : port.toOffset) : 0;
    return direction === 'TB' ? item.x + item.w / 2 + offset : item.y + item.h / 2 + offset;
  };
  const edgeTracks = flowGapTracks(flowGapUsage(compEdges, edgeInfo, realItems, gapKeys, entryCross), gapSpan);
  const selfIndexes = flowSelfIndexes(compEdges, edgeInfo);
  const trackOf = (edgeId, gapKey, slot) => {
    const map = edgeTracks.get(edgeId);
    return map && gapKey !== undefined && gapKey !== null ? map.get(gapKey + (slot ? '#1' : '#0')) : undefined;
  };
  const routes = new Map();
  for (const edge of compEdges) {
    const info = edgeInfo.get(edge.id);
    const port = ports.get(edge.id) || { fromOffset: 0, toOffset: 0 };
    const route = flowRouteEdge(edge, byId.get(edge.from), byId.get(edge.to), {
      direction,
      fromOffset: port.fromOffset,
      toOffset: port.toOffset,
      fromLayer: realItems.get(edge.from).layer,
      toLayer: realItems.get(edge.to).layer,
      dummies: info.dummies,
      gaps,
      trackAt: (key) => trackOf(edge.id, key, 0) ?? (direction === 'TB' ? gaps.below(key) : gaps.right(key)),
      trackOut: (key) => trackOf(edge.id, gapKeys.out(key), 0) ?? (direction === 'TB' ? gaps.below(key) : gaps.left(key)),
      trackIn: (key) => trackOf(edge.id, gapKeys.in(key), 1) ?? (direction === 'TB' ? gaps.above(key) : gaps.left(key)),
      selfIndex: selfIndexes.get(edge.id),
      self: info.self,
      back: info.back,
      lane: info.lane,
      laneSide: info.laneSide,
    });
    routes.set(edge.id, route);
  }
  flowSeparateLabels(compEdges, routes, comp);
  let rawMinX = nodeMinX;
  let rawMinY = nodeMinY;
  let rawMaxX = nodeMaxX;
  let rawMaxY = nodeMaxY;
  for (const route of routes.values()) {
    rawMinX = Math.min(rawMinX, route.bbox[0]);
    rawMinY = Math.min(rawMinY, route.bbox[1]);
    rawMaxX = Math.max(rawMaxX, route.bbox[2]);
    rawMaxY = Math.max(rawMaxY, route.bbox[3]);
  }
  return { comp, compEdges, routes, rawMinX, rawMinY, rawMaxX, rawMaxY, effort: effort.level };
}

function flowLayout(nodes, edges, options) {
  const opts = options || {};
  const direction = opts.direction === 'TB' ? 'TB' : 'LR';
  const metrics = flowLayoutMetrics(direction);
  const list = (nodes || []).map((node, index) => Object.assign({}, node, { index }));
  const byId = new Map(list.map((node) => [node.id, node]));
  for (const node of list) {
    const box = flowNodeBox(node);
    node.w = box.w;
    node.h = box.h;
    node.x = 0;
    node.y = 0;
  }
  const validEdges = (edges || [])
    .filter((edge) => byId.has(edge.from) && byId.has(edge.to))
    .map((edge, index) => Object.assign({}, edge, { index: edge.index === undefined ? index : edge.index }));
  const components = flowWeakComponents(list, validEdges, byId);
  const backEdges = flowBackEdgeIds(list, validEdges);
  const layer = flowAssignLayers(list, validEdges, backEdges);
  const groupsMeta = new Map((opts.groups || []).map((group) => [group.id, group]));
  const useFrames = (opts.groups || []).length > 1 && list.some((node) => node.group);
  const layoutItems = components.map((comp) => {
    const result = flowLayoutComponent(comp, layer, validEdges, backEdges, direction, metrics, byId, opts.effort);
    const groupId = useFrames && comp.length && comp.every((node) => node.group && node.group === comp[0].group) && groupsMeta.has(comp[0].group) ? comp[0].group : '';
    const padX = groupId ? 20 : 0;
    const padTop = groupId ? 36 : 0;
    const padBottom = groupId ? 20 : 0;
    const boxW = result.rawMaxX - result.rawMinX + padX * 2;
    const boxH = result.rawMaxY - result.rawMinY + padTop + padBottom;
    const meta = groupId ? groupsMeta.get(groupId) : null;
    const frame = meta ? { id: groupId, title: meta.title || groupId, x: 0, y: 0, w: boxW, h: boxH, collapsed: Boolean(meta.collapsed), count: meta.nodeCount || 0 } : null;
    return { result, frame, shiftX: -result.rawMinX + padX, shiftY: -result.rawMinY + padTop, boxW, boxH, packX: 0, packY: 0 };
  });
  const packed = flowPackItems(layoutItems, metrics, opts, useFrames);
  const width = packed.width;
  const height = packed.height;
  const placed = [];
  const layoutEdges = [];
  const groupFrames = [];
  for (const item of layoutItems) {
    const offsetX = item.packX + item.shiftX;
    const offsetY = item.packY + item.shiftY;
    for (const node of item.result.comp) {
      node.x += offsetX;
      node.y += offsetY;
      placed.push(node);
    }
    if (item.frame) {
      item.frame.x = item.packX;
      item.frame.y = item.packY;
      groupFrames.push(item.frame);
    }
    for (const edge of item.result.compEdges) {
      const geometry = flowRouteToSvg(item.result.routes.get(edge.id), offsetX, offsetY);
      layoutEdges.push(Object.assign({}, edge, geometry));
    }
  }
  layoutEdges.sort((left, right) => (left.index || 0) - (right.index || 0));
  // The weakest effort any component needed, so the view can report how the layout was ranked.
  const effortRank = { full: 0, reduced: 1, minimal: 2 };
  const effort = layoutItems.reduce((worst, item) => (effortRank[item.result.effort] > effortRank[worst] ? item.result.effort : worst), 'full');
  return { nodes: placed, edges: layoutEdges, width: Math.ceil(width), height: Math.ceil(height), direction, groups: groupFrames, effort };
}
