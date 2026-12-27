// Layout and edge geometry for the code-flow view. Pure beyond reading document.createElement
// for text measurement; nodes are positioned in a virtual plane and rendered per viewport.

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

function flowNodeBox(node) {
  const label = flowEstimateTextWidth(node.label, node.kind === 'decision' ? 13 : 12);
  const subtitle = node.subtitle ? flowEstimateTextWidth(node.subtitle, 10) : 0;
  const kind = node.kind || 'process';
  let width;
  let height;
  if (kind === 'start' || kind === 'end') {
    width = Math.min(210, Math.max(96, label + 48));
    height = 36;
  } else if (kind === 'connector') {
    width = Math.min(180, Math.max(46, label + 30));
    height = 30;
  } else if (kind === 'decision') {
    width = Math.min(540, Math.max(210, label * 1.55 + 70));
    height = 84;
  } else if (kind === 'terminal') {
    width = Math.min(470, Math.max(150, label + 64));
    height = 44;
  } else if (kind === 'jump') {
    width = Math.min(300, Math.max(118, label + 46));
    height = 34;
  } else if (kind === 'module') {
    width = Math.min(380, Math.max(168, Math.max(label, subtitle) + 58));
    height = 70;
  } else if (kind === 'function' || kind === 'method' || kind === 'constructor' || kind === 'arrow' || kind === 'subroutine' || kind === 'top') {
    width = Math.min(380, Math.max(158, Math.max(label, subtitle) + 60));
    height = node.subtitle ? 68 : 54;
  } else if (kind === 'io') {
    width = Math.min(470, Math.max(160, label + 64));
    height = 52;
  } else if (kind === 'comment') {
    width = Math.min(500, Math.max(150, label + 44));
    height = 46;
  } else if (kind === 'merge') {
    width = Math.min(360, Math.max(120, label + 44));
    height = 40;
  } else {
    width = Math.min(500, Math.max(156, label + 48));
    height = subtitle ? 60 : 48;
  }
  return { w: Math.round(width), h: Math.round(height) };
}

function flowEdgePoint(c1x, c1y, c2x, c2y, ex, ey, sx, sy, t) {
  const u = 1 - t;
  const x = u * u * u * sx + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * ex;
  const y = u * u * u * sy + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ey;
  return { x, y };
}

function flowEdgeGeometry(edge, from, to, direction) {
  let sx; let sy; let c1x; let c1y; let c2x; let c2y; let ex; let ey; let labelT = 0.5;
  if (direction === 'TB') {
    if (edge.from === edge.to) {
      sx = from.x + from.w * 0.68;
      sy = from.y + 2;
      ex = from.x + from.w * 0.32;
      ey = from.y + 2;
      c1x = from.x + from.w * 0.86;
      c1y = from.y - 46;
      c2x = from.x + from.w * 0.14;
      c2y = from.y - 46;
    } else if (to.y >= from.y + from.h - 2) {
      sx = from.x + from.w / 2;
      sy = from.y + from.h;
      ex = to.x + to.w / 2;
      ey = to.y;
      const lead = Math.max(26, Math.min(140, (ey - sy) * 0.45));
      c1x = sx;
      c1y = sy + lead;
      c2x = ex;
      c2y = ey - lead;
    } else {
      sx = from.x + from.w;
      sy = from.y + from.h * 0.5;
      ex = to.x + to.w;
      ey = to.y + to.h * 0.5;
      const side = Math.max(58, Math.min(180, Math.abs(ey - sy) * 0.35 + 52));
      c1x = sx + side;
      c1y = sy;
      c2x = ex + side;
      c2y = ey;
      labelT = 0.5;
    }
  } else if (edge.from === edge.to) {
    sx = from.x + from.w * 0.68;
    sy = from.y + 2;
    ex = from.x + from.w * 0.32;
    ey = from.y + 2;
    c1x = from.x + from.w * 0.88;
    c1y = from.y - 42;
    c2x = from.x + from.w * 0.12;
    c2y = from.y - 42;
  } else if (to.x >= from.x + from.w - 2) {
    sx = from.x + from.w;
    sy = from.y + from.h / 2;
    ex = to.x;
    ey = to.y + to.h / 2;
    const lead = Math.max(30, Math.min(170, (ex - sx) * 0.5));
    c1x = sx + lead;
    c1y = sy;
    c2x = ex - lead;
    c2y = ey;
  } else {
    sx = from.x + from.w * 0.5;
    sy = from.y + from.h;
    ex = to.x + to.w * 0.5;
    ey = to.y + to.h;
    const drop = Math.max(42, Math.min(160, Math.abs(ex - sx) * 0.22 + 42));
    c1x = sx;
    c1y = sy + drop;
    c2x = ex;
    c2y = ey + drop;
    labelT = 0.5;
  }
  const labelPoint = flowEdgePoint(c1x, c1y, c2x, c2y, ex, ey, sx, sy, edge.label ? Math.min(labelT, 0.38) : labelT);
  const minX = Math.min(sx, c1x, c2x, ex) - 8;
  const maxX = Math.max(sx, c1x, c2x, ex) + 8;
  const minY = Math.min(sy, c1y, c2y, ey) - 8;
  const maxY = Math.max(sy, c1y, c2y, ey) + 8;
  return {
    d: 'M' + sx.toFixed(2) + ',' + sy.toFixed(2) + ' C' + c1x.toFixed(2) + ',' + c1y.toFixed(2) + ' ' + c2x.toFixed(2) + ',' + c2y.toFixed(2) + ' ' + ex.toFixed(2) + ',' + ey.toFixed(2),
    labelX: labelPoint.x,
    labelY: labelPoint.y,
    bbox: [minX, minY, maxX, maxY],
  };
}

function flowLayout(nodes, edges, options) {
  const opts = options || {};
  const direction = opts.direction === 'TB' ? 'TB' : 'LR';
  const list = (nodes || []).map((node, index) => Object.assign({}, node, { index }));
  const byId = new Map(list.map((node) => [node.id, node]));
  for (const node of list) {
    const box = flowNodeBox(node);
    node.w = box.w;
    node.h = box.h;
    node.x = 0;
    node.y = 0;
  }
  const validEdges = (edges || []).filter((edge) => byId.has(edge.from) && byId.has(edge.to));
  // Weak components for packing independent clusters together.
  const undirected = new Map(list.map((node) => [node.id, new Set()]));
  for (const edge of validEdges) {
    if (edge.from === edge.to) {
      undirected.get(edge.from).add(edge.to);
      continue;
    }
    undirected.get(edge.from).add(edge.to);
    undirected.get(edge.to).add(edge.from);
  }
  const components = [];
  const seenNode = new Set();
  for (const node of list) {
    if (seenNode.has(node.id)) continue;
    const comp = [];
    const queue = [node.id];
    seenNode.add(node.id);
    for (let head = 0; head < queue.length; head += 1) {
      const id = queue[head];
      comp.push(byId.get(id));
      for (const next of undirected.get(id)) {
        if (seenNode.has(next)) continue;
        seenNode.add(next);
        queue.push(next);
      }
    }
    comp.sort((a, b) => a.index - b.index);
    components.push(comp);
  }
  // Directed DFS (iterative) marks back edges so that layering works on cyclic call graphs and
  // loop-heavy line flows without a recursion-depth limit.
  const outgoing = new Map(list.map((node) => [node.id, []]));
  for (const edge of validEdges) {
    if (edge.from === edge.to) continue;
    outgoing.get(edge.from).push(edge);
  }
  const color = new Map();
  const backEdges = new Set();
  for (const node of list) {
    if (color.get(node.id)) continue;
    color.set(node.id, 1);
    const stack = [{ id: node.id, index: 0, edges: outgoing.get(node.id) }];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (frame.index >= frame.edges.length) {
        color.set(frame.id, 2);
        stack.pop();
        continue;
      }
      const edge = frame.edges[frame.index];
      frame.index += 1;
      const state = color.get(edge.to) || 0;
      if (state === 0) {
        color.set(edge.to, 1);
        stack.push({ id: edge.to, index: 0, edges: outgoing.get(edge.to) });
      } else if (state === 1) {
        backEdges.add(edge.id);
      }
    }
  }
  const dagOutgoing = new Map(list.map((node) => [node.id, []]));
  const indegree = new Map(list.map((node) => [node.id, 0]));
  for (const edge of validEdges) {
    if (backEdges.has(edge.id) || edge.from === edge.to) continue;
    dagOutgoing.get(edge.from).push(edge.to);
    indegree.set(edge.to, indegree.get(edge.to) + 1);
  }
  const layer = new Map(list.map((node) => [node.id, 0]));
  const queue = list.filter((node) => indegree.get(node.id) === 0).map((node) => node.id);
  for (let head = 0; head < queue.length; head += 1) {
    const id = queue[head];
    const base = layer.get(id);
    for (const next of dagOutgoing.get(id)) {
      if (layer.get(next) < base + 1) layer.set(next, base + 1);
      indegree.set(next, indegree.get(next) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  const placed = [];
  let componentX = 0;
  let componentY = 0;
  let rowHeight = 0;
  const maxRowWidth = opts.maxRowWidth || 1640;
  const compGap = 54;
  const layerGap = direction === 'TB' ? 54 : 92;
  const crossGap = direction === 'TB' ? 30 : 26;
  for (const comp of components) {
    const ids = new Set(comp.map((node) => node.id));
    const layers = new Map();
    for (const node of comp) {
      const key = layer.get(node.id) || 0;
      if (!layers.has(key)) layers.set(key, []);
      layers.get(key).push(node);
    }
    const layerKeys = [...layers.keys()].sort((a, b) => a - b);
    // Order layers by the barycentre of their parents in earlier layers. This is a cheap
    // crossing reduction that keeps branch order stable and deterministic.
    const parentEdges = new Map(comp.map((node) => [node.id, []]));
    for (const edge of validEdges) {
      if (!ids.has(edge.from) || !ids.has(edge.to) || edge.from === edge.to) continue;
      if (layer.get(edge.from) < layer.get(edge.to)) parentEdges.get(edge.to).push(edge.from);
    }
    for (const key of layerKeys) {
      const group = layers.get(key);
      if (key === layerKeys[0]) {
        group.sort((a, b) => a.index - b.index);
        continue;
      }
      const anchors = new Map();
      for (const node of group) {
        let sum = 0;
        let count = 0;
        for (const parentId of parentEdges.get(node.id) || []) {
          const parent = byId.get(parentId);
          if (parent && anchors.has(parentId)) {
            sum += anchors.get(parentId);
            count += 1;
          }
        }
        node.__bary = count ? sum / count : Number.MAX_SAFE_INTEGER;
      }
      group.sort((a, b) => (a.__bary === b.__bary ? a.index - b.index : a.__bary - b.__bary));
      group.forEach((node, index) => anchors.set(node.id, index));
      for (const node of group) delete node.__bary;
      for (const node of group) layers.set(key, group);
    }
    // Parent anchors were only stored per layer; rebuild them so later layers can use previous
    // layer positions by running the pass once more with persistent anchors.
    const anchors = new Map();
    for (const key of layerKeys) {
      const group = layers.get(key);
      if (key > layerKeys[0]) {
        for (const node of group) {
          let sum = 0;
          let count = 0;
          for (const parentId of parentEdges.get(node.id) || []) {
            if (anchors.has(parentId)) {
              sum += anchors.get(parentId);
              count += 1;
            }
          }
          node.__bary = count ? sum / count : Number.MAX_SAFE_INTEGER;
        }
        group.sort((a, b) => (a.__bary === b.__bary ? a.index - b.index : a.__bary - b.__bary));
      }
      group.forEach((node, index) => anchors.set(node.id, index));
      for (const node of group) delete node.__bary;
    }
    const layerSizes = new Map();
    let maxCross = 0;
    for (const key of layerKeys) {
      const group = layers.get(key);
      const mainSize = direction === 'TB' ? Math.max(...group.map((node) => node.h)) : Math.max(...group.map((node) => node.w));
      const crossSize = group.reduce((sum, node) => sum + (direction === 'TB' ? node.w : node.h), 0) + crossGap * Math.max(0, group.length - 1);
      layerSizes.set(key, { main: mainSize, cross: crossSize, group });
      maxCross = Math.max(maxCross, crossSize);
    }
    let mainCursor = 0;
    for (const key of layerKeys) {
      const info = layerSizes.get(key);
      let crossCursor = (maxCross - info.cross) / 2;
      for (const node of info.group) {
        if (direction === 'TB') {
          node.x = crossCursor;
          node.y = mainCursor + (info.main - node.h) / 2;
          crossCursor += node.w + crossGap;
        } else {
          node.y = crossCursor;
          node.x = mainCursor + (info.main - node.w) / 2;
          crossCursor += node.h + crossGap;
        }
      }
      mainCursor += info.main + layerGap;
    }
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const node of comp) {
      minX = Math.min(minX, node.x);
      minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x + node.w);
      maxY = Math.max(maxY, node.y + node.h);
    }
    const width = maxX - minX;
    const height = maxY - minY;
    if (componentX > 0 && componentX + width > maxRowWidth) {
      componentX = 0;
      componentY += rowHeight + compGap;
      rowHeight = 0;
    }
    for (const node of comp) {
      node.x = node.x - minX + componentX;
      node.y = node.y - minY + componentY;
    }
    placed.push(...comp);
    componentX += width + compGap;
    rowHeight = Math.max(rowHeight, height);
  }
  let width = 0;
  let height = 0;
  for (const node of placed) {
    width = Math.max(width, node.x + node.w);
    height = Math.max(height, node.y + node.h);
  }
  const layoutEdges = validEdges.map((edge) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    const geo = flowEdgeGeometry(edge, from, to, direction);
    return Object.assign({}, edge, geo, { index: edge.index });
  });
  layoutEdges.sort((a, b) => (a.index || 0) - (b.index || 0));
  return { nodes: placed, edges: layoutEdges, width: Math.ceil(width), height: Math.ceil(height), direction };
}
