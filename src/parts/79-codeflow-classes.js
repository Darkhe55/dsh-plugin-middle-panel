// Class-container metadata for the hierarchical function view. Function analysers still return
// flat callable nodes and call edges; this layer identifies class-like blocks, attaches methods
// to their outermost class and leaves layout/rendering to the hierarchy builder.

function flowClassContainerStart(lines, container, lang) {
  if (container.startLine !== undefined) return Math.max(1, Math.min(Number(container.startLine) || 1, container.headerLine));
  return Math.max(1, flowLeadingStart(lines, container.headerLine, lang));
}

function flowBuildClassNodes(lines, lang, path, rawContainers, nodes) {
  const containers = [];
  for (const raw of rawContainers || []) {
    if (!raw || !raw.name || raw.kind === 'namespace') continue;
    const headerLine = Math.max(1, Number(raw.headerLine) || 1);
    const endLine = Math.max(headerLine, Number(raw.endLine) || Number(raw.closeLine) || headerLine);
    containers.push({
      name: String(raw.name),
      kind: raw.kind || 'class',
      headerLine,
      startLine: flowClassContainerStart(lines, Object.assign({ headerLine }, raw), lang),
      endLine,
      baseDepth: Number(raw.baseDepth) || 0,
    });
  }
  const outermost = containers.filter((candidate) => !containers.some((other) => {
    if (other === candidate) return false;
    if (other.headerLine > candidate.headerLine || other.endLine < candidate.endLine) return false;
    return other.headerLine < candidate.headerLine || other.endLine > candidate.endLine || other.baseDepth < candidate.baseDepth;
  }));
  outermost.sort((left, right) => left.headerLine - right.headerLine || left.startLine - right.startLine);
  const classes = outermost.map((container, index) => ({
    id: 'class:' + container.headerLine + ':' + container.name + ':' + index,
    kind: 'class',
    containerKind: container.kind,
    name: container.name,
    label: container.name,
    path,
    headerLine: container.headerLine,
    startLine: container.startLine,
    endLine: container.endLine,
    code: lines.slice(container.startLine - 1, container.endLine).join('\n'),
    methodIds: [],
    synthetic: false,
  }));
  for (const node of nodes || []) {
    if (!flowIsRealFunctionNode(node)) continue;
    let owner = null;
    for (const cls of classes) {
      if (node.headerLine < cls.startLine || node.headerLine > cls.endLine) continue;
      if (!owner || cls.endLine - cls.startLine < owner.endLine - owner.startLine) owner = cls;
    }
    if (!owner) continue;
    node.classId = owner.id;
    if (!node.className) node.className = owner.name;
    owner.methodIds.push(node.id);
  }
  return classes;
}

// Entry points of a file: the conventional main of the language, a declaration line the profile
// calls an entry, and the top-level code of a script.
function flowMarkEntryNodes(lines, lang, nodes) {
  const profile = flowLangProfile(lang);
  for (const node of nodes) {
    if (node.kind === 'top') {
      node.entry = true;
      continue;
    }
    const header = String(lines[(node.headerLine || 1) - 1] || '').trim();
    node.entry = Boolean(
      /^(?:main|__main__|_main|Main)$/.test(String(node.name || '')) || (profile.entry && profile.entry.test(header)),
    );
  }
  return nodes;
}

function flowFinalizeFunctionAnalysis(lines, masked, lang, labels, path, nodes, edges, rawContainers) {
  const classes = flowBuildClassNodes(lines, lang, path, rawContainers, nodes);
  if (!nodes.length && !classes.length) {
    const top = flowTopLevelResult(lines, masked, labels, path, lang);
    return { nodes: flowMarkEntryNodes(lines, lang, top.nodes), edges: top.edges, classes: top.classes };
  }
  return { nodes: flowMarkEntryNodes(lines, lang, nodes), edges: edges || [], classes };
}
