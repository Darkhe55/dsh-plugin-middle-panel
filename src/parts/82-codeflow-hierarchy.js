// Hierarchical layout for the function level: class-like containers become compound nodes with
// their own method subgraphs, and classes can be collapsed into compact nodes. Root functions
// live beside the class containers; calls to methods are folded onto their class boundary.

const FLOW_CLASS_PAD_X = 16;
const FLOW_CLASS_PAD_TOP = 46;
const FLOW_CLASS_PAD_BOTTOM = 18;
const FLOW_CLASS_COLLAPSED_HEIGHT = 58;

function flowClassMethodLabel(node, cls) {
  const full = String(node.label || node.name || '');
  const prefix = cls.name + '.';
  if (node.className === cls.name && full.startsWith(prefix)) return full.slice(prefix.length) || node.name || full;
  return full;
}

function flowShiftInnerEdge(edge, dx, dy) {
  const points = (edge.points || []).map((point) => ({ x: point.x + dx, y: point.y + dy }));
  return Object.assign({}, edge, {
    points,
    d: flowRoundedPath(points, 10),
    labelX: (edge.labelX || 0) + dx,
    labelY: (edge.labelY || 0) + dy,
    bbox: [edge.bbox[0] + dx, edge.bbox[1] + dy, edge.bbox[2] + dx, edge.bbox[3] + dy],
  });
}

function flowBuildClassLayout(analysis, labels, direction, options) {
  const opts = options || {};
  const collapsed = opts.collapsed || {};
  const prepared = (analysis.nodes || []).map((node) => Object.assign({}, node, { subtitle: flowNodeSubtitle(node, labels) }));
  const byId = new Map(prepared.map((node) => [node.id, node]));
  const classes = (analysis.classes || []).slice().sort((left, right) => left.headerLine - right.headerLine || String(left.id).localeCompare(String(right.id)));
  const classEntries = [];
  const frameNodes = [];
  for (const cls of classes) {
    const isCollapsed = Boolean(collapsed[cls.id]);
    const methods = prepared
      .filter((node) => node.classId === cls.id)
      .map((node) => Object.assign({}, node, { label: flowClassMethodLabel(node, cls) }));
    const methodIds = new Set(methods.map((node) => node.id));
    const internalEdges = (analysis.edges || [])
      .filter((edge) => methodIds.has(edge.from) && methodIds.has(edge.to))
      .map((edge) => Object.assign({}, edge));
    let innerLayout = null;
    if (!isCollapsed && methods.length) {
      innerLayout = flowLayout(methods, internalEdges, { direction: 'TB', maxRowWidth: 920, effort: opts.effort });
    }
    const count = methods.length;
    const headerWidth = flowEstimateTextWidth(cls.label, 13) + 170;
    let width;
    let height;
    let offsetX = 0;
    if (isCollapsed) {
      width = Math.min(300, Math.max(190, headerWidth - 40));
      height = FLOW_CLASS_COLLAPSED_HEIGHT;
    } else if (innerLayout && innerLayout.nodes.length) {
      width = Math.max(220, headerWidth, innerLayout.width + FLOW_CLASS_PAD_X * 2);
      height = FLOW_CLASS_PAD_TOP + innerLayout.height + FLOW_CLASS_PAD_BOTTOM;
      offsetX = (width - innerLayout.width) / 2;
    } else {
      width = Math.max(220, headerWidth);
      height = FLOW_CLASS_PAD_TOP + FLOW_CLASS_PAD_BOTTOM;
    }
    const frameNode = {
      id: cls.id,
      kind: 'class',
      containerKind: cls.containerKind || 'class',
      name: cls.name,
      label: cls.label,
      className: cls.name,
      path: cls.path,
      headerLine: cls.headerLine,
      startLine: cls.startLine,
      endLine: cls.endLine,
      code: cls.code,
      w: Math.ceil(width),
      h: Math.ceil(height),
      classInfo: { memberCount: count, collapsed: isCollapsed },
      synthetic: false,
    };
    frameNodes.push(frameNode);
    classEntries.push({ cls, frameNode, methods, innerLayout, innerOffsetX: offsetX });
  }

  const rootNodes = frameNodes.concat(prepared.filter((node) => !node.classId).map((node) => Object.assign({}, node)));
  rootNodes.sort((left, right) => (left.headerLine || 0) - (right.headerLine || 0) || String(left.id).localeCompare(String(right.id)));
  const rootIds = new Set(rootNodes.map((node) => node.id));
  const outerEdges = new Map();
  const addOuter = (from, to, kind) => {
    if (!rootIds.has(from) || !rootIds.has(to)) return;
    const key = from + '>' + to;
    if (outerEdges.has(key)) return;
    outerEdges.set(key, { id: 'hier:' + key, from, to, kind: kind || 'call' });
  };
  for (const edge of analysis.edges || []) {
    const fromNode = byId.get(edge.from);
    const toNode = byId.get(edge.to);
    if (!fromNode || !toNode) continue;
    if (fromNode.classId && fromNode.classId === toNode.classId) continue;
    addOuter(fromNode.classId || edge.from, toNode.classId || edge.to, edge.kind || 'call');
  }
  // `new ClassName()` is not a function call in the flat graph; add the class boundary edge.
  const classByName = new Map(classes.map((cls) => [cls.name, cls]));
  for (const node of prepared) {
    const owner = node.classId || node.id;
    for (const call of node.calls || []) {
      if (call.dotted) continue;
      const cls = classByName.get(call.name);
      if (cls && owner !== cls.id) addOuter(owner, cls.id, 'call');
    }
  }
  const outerLayout = flowLayout(rootNodes, [...outerEdges.values()], { direction: direction === 'TB' ? 'TB' : 'LR', effort: opts.effort });
  const placedById = new Map(outerLayout.nodes.map((node) => [node.id, node]));
  const nodes = outerLayout.nodes.slice();
  const edges = outerLayout.edges.slice();
  const classMeta = [];
  for (const entry of classEntries) {
    const frame = placedById.get(entry.frameNode.id);
    if (!frame) continue;
    const baseX = frame.x + entry.innerOffsetX;
    const baseY = frame.y + FLOW_CLASS_PAD_TOP;
    if (entry.innerLayout) {
      for (const method of entry.innerLayout.nodes) {
        nodes.push(Object.assign({}, method, { x: method.x + baseX, y: method.y + baseY, classId: entry.cls.id, parentClass: entry.cls.id }));
      }
      for (const edge of entry.innerLayout.edges) edges.push(flowShiftInnerEdge(edge, baseX, baseY));
    }
    classMeta.push({
      id: entry.cls.id,
      name: entry.cls.name,
      kind: entry.cls.containerKind || 'class',
      x: frame.x,
      y: frame.y,
      w: frame.w,
      h: frame.h,
      collapsed: Boolean(entry.frameNode.classInfo && entry.frameNode.classInfo.collapsed),
      memberCount: entry.methods.length,
    });
  }
  return {
    nodes,
    edges,
    width: outerLayout.width,
    height: outerLayout.height,
    direction: outerLayout.direction,
    groups: [],
    classes: classMeta,
    effort: outerLayout.effort,
    fitKey: opts.fitKey || null,
  };
}
