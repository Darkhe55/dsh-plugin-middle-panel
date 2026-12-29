// Which statements belong to which function card in the line-level flow, and how a statement
// line is shortened for a node label. Kept apart from the edge builder so both stay readable.

function flowLineLabel(text, max) {
  const clean = String(text || '').trim();
  const limit = max || 120;
  if (clean.length <= limit) return clean;
  return clean.slice(0, Math.max(1, limit - 1)) + '…';
}

// Nesting depth of every statement, ranked by distinct indent: a file written with two spaces and
// one written with four get the same levels.
function flowLineDepths(real) {
  const indents = [...new Set(real.map((node) => flowIndentOf(node.code)))].sort((left, right) => left - right);
  const levelOf = new Map(indents.map((value, index) => [value, index]));
  for (const node of real) node.depth = levelOf.get(flowIndentOf(node.code)) || 0;
}

// The one placeholder a collapsed group keeps, so the layout still gives it a frame of its own.
function flowCollapsedGroupNode(group, path) {
  return {
    id: 'flow:group:' + group.id,
    kind: 'group',
    label: group.title,
    path,
    group: group.id,
    synthetic: true,
    interactive: false,
    terminal: false,
    collapsed: true,
    line: group.startLine,
    startLine: group.startLine,
    endLine: group.endLine,
    depth: 0,
  };
}

// Depth rails of an indentation-family group: one thin vertical line per nesting level, drawn in
// the group's left gutter, spanning the statements that sit at that depth or deeper.
function flowDepthRails(group, nodes) {
  if (!group || !Array.isArray(nodes)) return [];
  const inside = nodes.filter((node) => node.group === group.id && !node.synthetic && node.depth > 0);
  if (!inside.length) return [];
  const firstX = inside.reduce((min, node) => Math.min(min, node.x), Infinity);
  const maxDepth = inside.reduce((max, node) => Math.max(max, node.depth), 0);
  const rails = [];
  for (let depth = 1; depth <= maxDepth; depth += 1) {
    const x = group.x + 6 + (depth - 1) * 5;
    // The gutter is only as wide as the space in front of the first statement.
    if (x > firstX - 6) break;
    const atDepth = inside.filter((node) => node.depth >= depth);
    const top = atDepth.reduce((min, node) => Math.min(min, node.y), Infinity);
    const bottom = atDepth.reduce((max, node) => Math.max(max, node.y + node.h), -Infinity);
    rails.push({ depth, x, y: top, h: Math.max(1, bottom - top) });
  }
  return rails;
}

function flowLineGroups(real, lines, lang, labels, path) {
  const units = flowAnalyzeFunctions(lines, lang, labels, path).nodes
    .filter((node) => node.kind !== 'top' && !node.synthetic)
    .map((node) => {
      const startLine = Math.max(1, Number(node.startLine) || Number(node.headerLine) || 1);
      const endLine = Math.max(startLine, Number(node.endLine) || Number(node.headerLine) || startLine);
      return { id: node.id, title: node.label || node.name || '', startLine, endLine, span: endLine - startLine };
    })
    .sort((left, right) => left.span - right.span || left.startLine - right.startLine);
  const byOwner = new Map();
  const topLevel = [];
  for (const node of real) {
    const owner = units.find((unit) => node.line >= unit.startLine && node.line <= unit.endLine);
    if (!owner) {
      topLevel.push(node);
      continue;
    }
    if (!byOwner.has(owner.id)) {
      byOwner.set(owner.id, { id: owner.id, title: owner.title, startLine: owner.startLine, endLine: owner.endLine, nodes: [] });
    }
    byOwner.get(owner.id).nodes.push(node);
  }
  const groups = [];
  if (topLevel.length) {
    groups.push({
      id: 'top',
      title: labels.top || 'Top-level code',
      startLine: topLevel[0].line,
      endLine: topLevel[topLevel.length - 1].line,
      nodes: topLevel,
    });
  }
  for (const group of byOwner.values()) groups.push(group);
  groups.sort((left, right) => left.nodes[0].line - right.nodes[0].line);
  return groups;
}
