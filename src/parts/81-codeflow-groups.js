// Which statements belong to which function card in the line-level flow, and how a statement
// line is shortened for a node label. Kept apart from the edge builder so both stay readable.

function flowLineLabel(text, max) {
  const clean = String(text || '').trim();
  const limit = max || 120;
  if (clean.length <= limit) return clean;
  return clean.slice(0, Math.max(1, limit - 1)) + '…';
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
