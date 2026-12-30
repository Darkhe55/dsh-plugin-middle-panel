// SVG shapes and the syntax-highlighted code preview used by flow nodes and code cards.

function flowShapeRect(key, w, height, radius) {
  return h('rect', {
    key,
    className: 'dshcv-flowshape',
    x: 0.75,
    y: 0.75,
    width: Math.max(1, w - 1.5),
    height: Math.max(1, height - 1.5),
    rx: radius,
    ry: radius,
  });
}

function flowNodeGlyph(kind) {
  if (kind === 'module') return 'M';
  if (kind === 'class') return 'C';
  if (kind === 'line') return 'L';
  return 'ƒ';
}

function flowShapeElement(node, keyPrefix) {
  const w = node.w;
  const height = node.h;
  const components = [];
  const key = (name) => String(keyPrefix || 's') + ':' + name;
  if (node.kind === 'decision') {
    components.push(
      h('polygon', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        points: w / 2 + ',0 ' + w + ',' + height / 2 + ' ' + w / 2 + ',' + height + ' 0,' + height / 2,
      }),
    );
  } else if (node.kind === 'io') {
    const skew = Math.min(20, w * 0.08);
    components.push(
      h('polygon', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        points: skew + ',0 ' + w + ',0 ' + (w - skew) + ',' + height + ' 0,' + height,
      }),
    );
  } else if (flowIsTerminalKind(node.kind)) {
    components.push(flowShapeRect(key('shape'), w, height, Math.min(height / 2, 24)));
  } else if (node.kind === 'jump') {
    // A jump statement is a small tag: pointed on the left, flat on the right.
    const notch = Math.min(14, Math.max(6, w * 0.1));
    components.push(
      h('polygon', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        points: notch + ',0 ' + w + ',0 ' + w + ',' + height + ' ' + notch + ',' + height + ' 0,' + height / 2,
      }),
    );
  } else if (node.kind === 'guard') {
    // A guard clause (try / catch / rescue / defer) is a hexagon: a body with a point at both ends.
    const tip = Math.min(16, Math.max(8, w * 0.08));
    components.push(
      h('polygon', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        points: tip + ',0 ' + (w - tip) + ',0 ' + w + ',' + height / 2 + ' ' + (w - tip) + ',' + height + ' ' + tip + ',' + height + ' 0,' + height / 2,
      }),
    );
  } else if (node.kind === 'connector') {
    // A join with no statement of its own is a small hollow diamond.
    const half = Math.min(w, height) / 2;
    const cx = w / 2;
    const cy = height / 2;
    components.push(
      h('polygon', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        points: cx + ',' + (cy - half) + ' ' + (cx + half) + ',' + cy + ' ' + cx + ',' + (cy + half) + ' ' + (cx - half) + ',' + cy,
      }),
    );
  } else {
    const radius = node.kind === 'module' ? 10 : node.kind === 'jump' ? 8 : 12;
    components.push(flowShapeRect(key('shape'), w, height, radius));
    if (flowIsFunctionKind(node.kind)) {
      components.push(
        h('line', {
          key: key('left'),
          className: 'dshcv-flowruleshape',
          x1: 11,
          y1: 9,
          x2: 11,
          y2: Math.max(9, height - 9),
        }),
      );
      components.push(
        h('line', {
          key: key('right'),
          className: 'dshcv-flowruleshape',
          x1: Math.max(11, w - 11),
          y1: 9,
          x2: Math.max(11, w - 11),
          y2: Math.max(9, height - 9),
        }),
      );
    }
    if (node.kind === 'module') {
      components.push(
        h('path', {
          key: key('tab'),
          className: 'dshcv-flowtabshape',
          d: 'M12,1 H' + Math.min(84, w - 14) + ' V9 H12 Z',
        }),
      );
    }
  }
  return h(
    'svg',
    {
      className: 'dshcv-flownodeshape',
      width: node.w,
      height: node.h,
      viewBox: '0 0 ' + node.w + ' ' + node.h,
      'aria-hidden': 'true',
      focusable: 'false',
    },
    components,
  );
}

// The same geometry as flowShapeElement, flattened into world coordinates for the shared shape
// layer: a node costs one path (the function rules ride along in it) instead of an SVG of its own,
// so the node's own DOM holds text and the hit area only.
function flowShapePathData(node) {
  const x = node.x || 0;
  const y = node.y || 0;
  const w = node.w;
  const h = node.h;
  const point = (px, py) => x + px + ',' + (y + py);
  const polygon = (points) => 'M' + points.map(([px, py]) => point(px, py)).join(' L') + ' Z';
  const roundedRect = (radius) => {
    const left = x + 0.75;
    const top = y + 0.75;
    const width = Math.max(1, w - 1.5);
    const height = Math.max(1, h - 1.5);
    const right = left + width;
    const bottom = top + height;
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    return (
      'M' + (left + r) + ',' + top +
      ' H' + (right - r) +
      ' A' + r + ',' + r + ' 0 0 1 ' + right + ',' + (top + r) +
      ' V' + (bottom - r) +
      ' A' + r + ',' + r + ' 0 0 1 ' + (right - r) + ',' + bottom +
      ' H' + (left + r) +
      ' A' + r + ',' + r + ' 0 0 1 ' + left + ',' + (bottom - r) +
      ' V' + (top + r) +
      ' A' + r + ',' + r + ' 0 0 1 ' + (left + r) + ',' + top +
      ' Z'
    );
  };
  const kind = node.kind;
  let shape;
  if (kind === 'decision') {
    shape = polygon([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]);
  } else if (kind === 'io') {
    const skew = Math.min(20, w * 0.08);
    shape = polygon([[skew, 0], [w, 0], [w - skew, h], [0, h]]);
  } else if (flowIsTerminalKind(kind)) {
    shape = roundedRect(Math.min(h / 2, 24));
  } else if (kind === 'jump') {
    const notch = Math.min(14, Math.max(6, w * 0.1));
    shape = polygon([[notch, 0], [w, 0], [w, h], [notch, h], [0, h / 2]]);
  } else if (kind === 'guard') {
    const tip = Math.min(16, Math.max(8, w * 0.08));
    shape = polygon([[tip, 0], [w - tip, 0], [w, h / 2], [w - tip, h], [tip, h], [0, h / 2]]);
  } else if (kind === 'connector') {
    const half = Math.min(w, h) / 2;
    const cx = w / 2;
    const cy = h / 2;
    shape = polygon([[cx, cy - half], [cx + half, cy], [cx, cy + half], [cx - half, cy]]);
  } else {
    shape = roundedRect(kind === 'module' ? 10 : kind === 'jump' ? 8 : 12);
    if (flowIsFunctionKind(kind)) {
      // The double rule of a function node rides along in the same path: a vertical segment has
      // no area, so the fill never shows it.
      const bottom = Math.max(9, h - 9);
      shape += ' M' + point(11, 9) + ' V' + (y + bottom) + ' M' + point(Math.max(11, w - 11), 9) + ' V' + (y + bottom);
    }
  }
  const tab = kind === 'module' ? 'M' + point(12, 1) + ' H' + (x + Math.min(84, w - 14)) + ' V' + (y + 9) + ' H' + (x + 12) + ' Z' : '';
  return { shape, tab };
}

// The path elements of one node for the shared shape layer, carrying the state classes the
// stylesheet keys on.
function flowShapePaths(node, state) {
  const flags = state || {};
  const parts = flowShapePathData(node);
  const suffix =
    ' kind-' + node.kind +
    (flags.hovered ? ' is-hovered' : '') +
    (flags.pinned ? ' is-pinned' : '') +
    (flags.markHot ? ' is-mark-hot' : '') +
    (flags.focused ? ' is-focus' : '') +
    (flags.chained ? ' is-chain' : '');
  const out = [h('path', { key: node.id + ':shape', className: 'dshcv-flowshape' + suffix, d: parts.shape })];
  if (parts.tab) out.push(h('path', { key: node.id + ':tab', className: 'dshcv-flowtabshape' + suffix, d: parts.tab }));
  return out;
}

// Overview silhouettes: the minimap and the zoomed-out tier draw the whole layout as one path per
// node kind, so they keep the real shapes and semantic colours without mounting a node per item.
function flowOverviewShapes(layout) {
  const groups = new Map();
  for (const node of (layout && layout.nodes) || []) {
    if (!node || node.kind === 'group' || !(node.w > 0) || !(node.h > 0)) continue;
    const kind = String(node.kind || 'process');
    const part = flowShapePathData(node);
    if (!part || !part.shape) continue;
    const group = groups.get(kind);
    if (group) {
      group.d += part.shape;
      group.count += 1;
    } else {
      groups.set(kind, { key: kind, kind, d: part.shape, count: 1 });
    }
  }
  return [...groups.values()];
}

// The overview only needs to show where relations run, so the straight merged segments of the
// coarsest edge layer are enough and keep thousands of edges in a handful of paths.
function flowOverviewEdges(layout) {
  return flowMergeEdges(layout && layout.edges, flowNodeMap(layout));
}

const flowOverviewChildCache = new WeakMap();

function flowOverviewChildren(layout) {
  if (layout && typeof layout === 'object') {
    const cached = flowOverviewChildCache.get(layout);
    if (cached) return cached;
  }
  const edges = flowOverviewEdges(layout);
  const nodes = flowOverviewShapes(layout);
  const children = [
    ...edges.map((group) =>
      h('path', {
        key: 'overview-edge:' + group.key,
        className: 'dshcv-flowedge dshcv-flowoverviewedge' + (group.line ? ' ' + group.line : ''),
        d: group.d,
      }),
    ),
    ...nodes.map((group) =>
      h('path', {
        key: 'overview-node:' + group.kind,
        className: 'dshcv-flowshape dshcv-flowoverviewpath kind-' + group.kind,
        d: group.d,
      }),
    ),
  ];
  if (layout && typeof layout === 'object') flowOverviewChildCache.set(layout, children);
  return children;
}

function FlowCodePreview(props) {
  const code = String(props.code || '');
  const startLine = Number(props.startLine) || 1;
  const lang = props.lang || '';
  const pickedFrom = Number(props.pickedFrom) || 0;
  const pickedTo = Number(props.pickedTo) || 0;
  const manageable = code.length <= 240000 && code.split('\n').length <= 4000;
  const rows = React.useMemo(() => {
    if (!manageable) return null;
    const lines = code.split('\n');
    const tokens = buildCodeLines(code, lang);
    return lines.map((line, index) =>
      h(
        'div',
        {
          key: 'line' + index,
          className: 'dshcv-flowline' + (pickedFrom && startLine + index >= pickedFrom && startLine + index <= pickedTo ? ' is-picked' : ''),
          'data-flow-line': startLine + index,
        },
        h('span', { className: 'dshcv-flownumcol' }, String(startLine + index)),
        h(
          'span',
          { className: 'dshcv-flowtextcol' },
          tokens && tokens[index]
            ? tokens[index].map(([text, cls], tokenIndex) =>
                h('span', { key: tokenIndex, className: cls ? 'dshcv-tok dshcv-tok-' + cls : undefined }, text),
              )
            : line || ' ',
        ),
      ),
    );
  }, [code, lang, startLine, manageable, pickedFrom, pickedTo]);
  if (!manageable) {
    return h('pre', { className: 'dshcv-flowcodeplain' }, code);
  }
  return h('div', { className: 'dshcv-flowcode' }, rows);
}

// Card placement. The card may sit on four sides of its node; every candidate is scored by how
// far it had to be pushed to stay on the stage, how much of the node it would cover and how far
// it ends up from the node, so a node near a stage edge no longer gets a card on top of it or
// a card that drifted away from it.
function flowCardPlacement(node, stage, view) {
  if (!node || !stage.w || !stage.h) return null;
  const screenX = view.x + node.x * view.zoom;
  const screenY = view.y + node.y * view.zoom;
  const nodeW = node.w * view.zoom;
  const nodeH = node.h * view.zoom;
  const edge = 8;
  const gap = 18;
  const width = Math.round(Math.max(260, Math.min(460, stage.w - 28)));
  // The real height is only known once the card renders; this is what the placement aims for.
  const height = Math.min(340, Math.max(180, Math.round(stage.h * 0.46)));
  const fitX = (left) => Math.max(edge, Math.min(stage.w - width - edge, left));
  const fitY = (top) => Math.max(edge, Math.min(stage.h - height - edge, top));
  const wanted = [
    { side: 'right', left: screenX + nodeW + gap, top: screenY - 8 },
    { side: 'left', left: screenX - width - gap, top: screenY - 8 },
    { side: 'bottom', left: screenX + nodeW / 2 - width / 2, top: screenY + nodeH + gap },
    { side: 'top', left: screenX + nodeW / 2 - width / 2, top: screenY - height - gap },
  ];
  let best = null;
  wanted.forEach((candidate, order) => {
    const left = fitX(candidate.left);
    const top = fitY(candidate.top);
    const pushed = Math.abs(left - candidate.left) + Math.abs(top - candidate.top);
    const overlapX = Math.max(0, Math.min(left + width, screenX + nodeW) - Math.max(left, screenX));
    const overlapY = Math.max(0, Math.min(top + height, screenY + nodeH) - Math.max(top, screenY));
    const covers = overlapX * overlapY;
    const offX = Math.max(left - (screenX + nodeW), screenX - (left + width), 0);
    const offY = Math.max(top - (screenY + nodeH), screenY - (top + height), 0);
    const score = (covers > 0 ? 1e6 + covers : 0) + pushed * 10 + Math.hypot(offX, offY) + order * 4;
    if (!best || score < best.score) best = { side: candidate.side, left, top, score };
  });
  return {
    side: best.side,
    left: best.left,
    top: best.top,
    width,
    height,
    maxHeight: Math.max(160, stage.h - best.top - 14),
    maxCodeHeight: Math.max(120, Math.min(420, stage.h - best.top - 150)),
  };
}
