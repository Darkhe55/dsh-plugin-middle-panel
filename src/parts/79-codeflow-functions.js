// Function graph: top-level fallback, call-edge linking and the brace/Python/Ruby/Lua analyzers.
// Pure analysis; import and module graphs live in 80-codeflow-modules.js.

function flowTopNode(lines, labels, path) {
  let last = lines.length;
  while (last > 0 && !String(lines[last - 1] || '').trim()) last -= 1;
  if (last < 1) last = 1;
  return {
    id: 'fn:top',
    kind: 'top',
    name: '@top',
    label: labels.top || 'Top-level code',
    path,
    startLine: 1,
    endLine: last,
    headerLine: 1,
    code: lines.slice(0, last).join('\n'),
    calls: [],
    synthetic: false,
  };
}

const flowIsRealFunctionNode = (node) => node.kind !== 'top' && !node.synthetic;

function flowTopLevelResult(lines, masked, labels, path, lang) {
  const top = flowTopNode(lines, labels, path);
  top.calls = flowCollectCalls(masked.join('\n'), lang);
  return { nodes: [top], edges: [], classes: [] };
}

function flowLinkFunctionNodes(nodes, lang, labels) {
  const byName = new Map();
  for (const node of nodes) {
    if (!flowIsRealFunctionNode(node)) continue;
    if (!byName.has(node.name)) byName.set(node.name, []);
    byName.get(node.name).push(node);
  }
  const edges = [];
  const seen = new Set();
  const selfReceivers = new Set(['this', 'self', 'cls', 'super', 'base']);
  const add = (from, to) => {
    const key = from.id + '>' + to.id;
    if (seen.has(key)) return;
    seen.add(key);
    // A call from a function to itself is recursion, and says so on the edge.
    const recursive = from.id === to.id;
    edges.push({
      id: 'call:' + key,
      from: from.id,
      to: to.id,
      kind: 'call',
      recursive,
      label: recursive ? (labels && labels.recursiveLabel) || 'recursive' : '',
    });
  };
  for (const node of nodes) {
    if (!flowIsRealFunctionNode(node)) continue;
    for (const call of node.calls || []) {
      const candidates = byName.get(call.name) || [];
      if (!candidates.length) continue;
      let targets = candidates;
      const sameClass = candidates.filter((item) => item.className && node.className && item.className === node.className);
      const selfLike = !call.dotted || selfReceivers.has(call.receiver) || (node.className && call.receiver === node.className);
      // In a class, a dotted call resolves to the same class only for this/self/static-class
      // receivers. A call such as repo.find() must not become a self-loop just because the
      // class happens to define find().
      if (call.dotted && node.className && !selfLike) continue;
      if (call.dotted && sameClass.length && selfLike) targets = sameClass;
      else if (call.dotted) {
        const methods = candidates.filter((item) => item.kind === 'method' || item.kind === 'constructor');
        if (methods.length !== 1) continue;
        targets = methods;
      } else if (sameClass.length) targets = sameClass;
      else if (candidates.length > 1) targets = [candidates[0]];
      for (const target of targets) add(node, target);
    }
  }
  return edges;
}

function flowAnalyzeFunctions(lines, lang, labels, path) {
  const allLines = lines || [];
  const masked = flowMaskedLines(allLines, lang);
  if (lang === 'py') return flowAnalyzeFunctionsPython(allLines, masked, labels, path);
  if (lang === 'rb' || lang === 'lua') return flowAnalyzeFunctionsEnd(allLines, masked, lang, labels, path);
  const scan = flowBraceScan(masked);
  const containers = flowBuildContainers(masked, scan, lang, path);
  const nodes = [];
  const seen = new Set();
  for (let lineIndex = 0; lineIndex < masked.length; lineIndex += 1) {
    const depthBefore = scan.before[lineIndex] || 0;
    const classContext = flowContainerAt(containers, lineIndex + 1, depthBefore);
    if (depthBefore > 1 && !classContext) continue;
    const header = flowFindFunctionHeader(masked[lineIndex] || '', lang, depthBefore, classContext);
    if (!header) continue;
    const trimmed = (masked[lineIndex] || '').trim();
    if (!header.arrow && trimmed.endsWith(';')) continue;
    let arrowTail = '';
    if (header.arrow) {
      const arrowAt = trimmed.indexOf('=>');
      if (arrowAt >= 0) arrowTail = trimmed.slice(arrowAt + 2).trim();
    }
    let open = null;
    if (!arrowTail || arrowTail.startsWith('{')) {
      if (header.arrow && !arrowTail) {
        // An arrow whose body begins on the next line: accept only a brace on the first
        // non-blank line; otherwise the expression body spans lines and is left out rather
        // than borrowing the next class/function brace.
        const next = flowFindNextNonSpace(masked, lineIndex + 1, 0);
        if (next && (masked[next.lineIndex] || '')[next.pos] === '{') {
          for (const event of scan.eventsByLine[next.lineIndex] || []) {
            if (event.ch === '{' && event.pos === next.pos) {
              open = event;
              break;
            }
          }
        }
      } else {
        open = flowFindFunctionBodyOpen(masked, scan, lineIndex, depthBefore, trimmed.indexOf(header.name) + header.name.length);
      }
    }
    let endLine;
    let bodyText;
    let expression = false;
    if (open && open.close) {
      endLine = open.close.line;
      bodyText = flowBodyMaskedText(masked, open, open.close);
    } else if (header.arrow && arrowTail) {
      if (!arrowTail || /[,({\\[]$/.test(arrowTail)) continue;
      endLine = lineIndex + 1;
      bodyText = arrowTail;
      expression = true;
    } else {
      continue;
    }
    const headerLine = lineIndex + 1;
    if (endLine < headerLine) continue;
    const codeStart = flowLeadingStart(allLines, headerLine, lang);
    const key = headerLine + ':' + header.name;
    if (seen.has(key)) continue;
    seen.add(key);
    const node = {
      id: 'fn:' + headerLine + ':' + header.name,
      kind: header.kind,
      name: header.name,
      label: classContext ? classContext.name + '.' + header.name : header.name,
      className: classContext ? classContext.name : undefined,
      path,
      headerLine,
      startLine: codeStart,
      endLine,
      code: allLines.slice(codeStart - 1, endLine).join('\n'),
      expression,
      calls: flowCollectCalls(bodyText, lang),
      synthetic: false,
    };
    nodes.push(node);
  }
  return flowFinalizeFunctionAnalysis(allLines, masked, lang, labels, path, nodes, flowLinkFunctionNodes(nodes, lang, labels), containers);
}

function flowAnalyzeFunctionsPython(lines, masked, labels, path) {
  const nodes = [];
  const defs = [];
  const classStack = [];
  const classDefs = [];
  let lastCodeLine = 0;
  const closeDef = (def) => {
    if (!def) return;
    const endLine = Math.max(def.headerLine, def.lastLine || def.headerLine);
    const bodyStart = def.headerLine + 1;
    const body = bodyStart <= endLine ? masked.slice(def.headerLine, endLine).join('\n') : '';
    nodes.push({
      id: 'fn:' + def.headerLine + ':' + def.name,
      kind: def.className ? 'method' : 'function',
      name: def.name,
      label: def.className ? def.className + '.' + def.name : def.name,
      className: def.className,
      path,
      headerLine: def.headerLine,
      startLine: def.startLine,
      endLine,
      code: lines.slice(def.startLine - 1, endLine).join('\n'),
      calls: flowCollectCalls(body, 'py'),
      synthetic: false,
    });
  };
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index];
    const maskedLine = masked[index] || '';
    const rawTrim = String(raw || '').trim();
    const indent = flowIndentOf(raw);
    if (!rawTrim) continue;
    if (!maskedLine.trim()) {
      // Comment-only lines belong to an enclosing def when indented more than it.
      for (const def of defs) if (indent > def.indent) def.lastLine = index + 1;
      for (const cls of classStack) if (indent > cls.indent) cls.lastLine = index + 1;
      continue;
    }
    while (defs.length && defs[defs.length - 1].indent >= indent) closeDef(defs.pop());
    while (classStack.length && classStack[classStack.length - 1].indent >= indent) classStack.pop();
    for (const cls of classStack) if (indent > cls.indent) cls.lastLine = index + 1;
    const trimmed = maskedLine.trim();
    let match = /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(trimmed);
    if (match) {
      const className = classStack.length ? classStack[classStack.length - 1].name : undefined;
      const startLine = flowLeadingStart(lines, index + 1, 'py');
      const def = { name: match[1], indent, headerLine: index + 1, startLine, lastLine: index + 1, className };
      defs.push(def);
      continue;
    }
    match = /^class\s+([A-Za-z_]\w*)/.exec(trimmed);
    if (match) {
      const cls = { name: match[1], indent, headerLine: index + 1, startLine: flowLeadingStart(lines, index + 1, 'py'), lastLine: index + 1 };
      classStack.push(cls);
      classDefs.push(cls);
      continue;
    }
    for (const def of defs) if (indent > def.indent) def.lastLine = index + 1;
    lastCodeLine = index + 1;
  }
  while (defs.length) closeDef(defs.pop());
  nodes.sort((a, b) => a.headerLine - b.headerLine);
  const classContainers = classDefs.map((cls) => ({
    name: cls.name,
    kind: 'class',
    headerLine: cls.headerLine,
    startLine: cls.startLine,
    endLine: Math.max(cls.headerLine, cls.lastLine || cls.headerLine),
    baseDepth: cls.indent,
  }));
  return flowFinalizeFunctionAnalysis(lines, masked, 'py', labels, path, nodes, flowLinkFunctionNodes(nodes, 'py', labels), classContainers);
}

function flowAnalyzeFunctionsEnd(lines, masked, lang, labels, path) {
  const nodes = [];
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index];
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    let name = '';
    if (lang === 'rb') {
      const match = /^def\s+(?:self\.)?([A-Za-z_]\w*[!?=]?)/.exec(trimmed);
      if (match) name = match[1];
    } else {
      const match = /^(?:local\s+)?function\s+([A-Za-z_][\w.:]*)\s*\(/.exec(trimmed);
      if (match) name = match[1];
    }
    if (!name) continue;
    const indent = flowIndentOf(raw);
    let endIndex = lines.length - 1;
    for (let scanIndex = index + 1; scanIndex < lines.length; scanIndex += 1) {
      const candidate = String(lines[scanIndex] || '');
      if (!candidate.trim()) continue;
      if (flowIndentOf(candidate) <= indent && /^\s*end\b/.test(candidate)) {
        endIndex = scanIndex;
        break;
      }
    }
    const startLine = flowLeadingStart(lines, index + 1, lang);
    const body = masked.slice(index + 1, endIndex).join('\n');
    nodes.push({
      id: 'fn:' + (index + 1) + ':' + name,
      kind: 'function',
      name,
      label: name,
      path,
      headerLine: index + 1,
      startLine,
      endLine: endIndex + 1,
      code: lines.slice(startLine - 1, endIndex + 1).join('\n'),
      calls: flowCollectCalls(body, lang),
      synthetic: false,
    });
  }
  return flowFinalizeFunctionAnalysis(lines, masked, lang, labels, path, nodes, flowLinkFunctionNodes(nodes, lang, labels), []);
}
