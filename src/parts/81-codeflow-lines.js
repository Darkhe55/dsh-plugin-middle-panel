// ---------------- line-level flow ----------------

// Classify one statement line from the language profile. Comment-only lines never reach here: the
// caller filters them with flowCommentMaskedLines, so a line that is blank in the masked view is
// a statement made only of string literals.
function flowLineClassify(trimmedMasked, lang) {
  if (!trimmedMasked) return 'process';
  const profile = flowLangProfile(lang);
  // Scaffolding is checked first: a line that is only closing punctuation has no core left.
  if (profile.scaffold && profile.scaffold.test(trimmedMasked.replace(/\s/g, ''))) return 'scaffold';
  const core = trimmedMasked.replace(/^[}{)\]\s]+/, '');
  if (!core) return 'connector';
  const hit = (pattern) => Boolean(pattern && pattern.test(core));
  if (hit(profile.branch) || hit(profile.loop)) return 'decision';
  if (hit(profile.guard)) return 'guard';
  if (hit(profile.exit)) return 'terminal';
  if (hit(profile.jumpBreak) || hit(profile.jumpContinue)) return 'jump';
  if (hit(profile.declare)) return 'declare';
  if (hit(profile.io)) return 'io';
  if (hit(profile.subroutine)) return 'subroutine';
  return 'process';
}

function flowLineGroupEdges(groupNodes, blocks, labels, startNode, endNode) {
  const byLine = new Map(groupNodes.map((node) => [node.line, node]));
  const linesSorted = groupNodes.map((node) => node.line);
  const nextLineAfter = (line) => {
    for (const candidate of linesSorted) if (candidate > line) return candidate;
    return 0;
  };
  const lastLineBefore = (line) => {
    let found = 0;
    for (const candidate of linesSorted) if (candidate < line) found = candidate;
    return found;
  };
  const firstNodeAfter = (line) => byLine.get(nextLineAfter(line)) || endNode;
  const edgeMap = new Map();
  const pairFirst = new Map();
  const pairCount = new Map();
  // The first edge between a pair is stored under its plain key; a second, different edge between
  // the same pair gets its own id and an order, so neither label nor line style overwrites the
  // other. A plain sequential edge is refined in place by the first semantic edge that needs it.
  const addEdge = (from, to, kind, label) => {
    if (!from || !to || from === to) return null;
    const pair = from + '>' + to;
    const wanted = kind || 'flow';
    const existing = pairFirst.get(pair);
    const plain = existing && existing.kind === 'flow' && !existing.label;
    const same = existing && existing.kind === wanted && (existing.label || '') === (label || '');
    if (existing && (plain || same)) {
      if (label) existing.label = label;
      if (kind === 'loop' || kind === 'false' || kind === 'jump' || kind === 'case') existing.kind = kind;
      return existing;
    }
    const order = pairCount.get(pair) || 0;
    pairCount.set(pair, order + 1);
    const edge = { id: order ? 'e:' + pair + '#' + order : 'e:' + pair, from, to, kind: wanted, label: label || '', order };
    edgeMap.set(edge.id, edge);
    if (!pairFirst.has(pair)) pairFirst.set(pair, edge);
    return edge;
  };
  const removeEdge = (from, to) => {
    const pair = from + '>' + to;
    let droppedFirst = false;
    for (const [id, edge] of [...edgeMap.entries()]) {
      if (edge.from !== from || edge.to !== to) continue;
      edgeMap.delete(id);
      if (pairFirst.get(pair) === edge) droppedFirst = true;
    }
    if (!droppedFirst) return;
    const next = [...edgeMap.values()].find((edge) => edge.from === from && edge.to === to);
    if (next) pairFirst.set(pair, next);
    else pairFirst.delete(pair);
  };
  // Sequential edges stay inside one function (or the top-level block). Terminal lines exit
  // directly, and a break/continue leaves through its own jump edge instead of falling through.
  for (let index = 0; index < groupNodes.length; index += 1) {
    const node = groupNodes[index];
    if (node.terminal) addEdge(node.id, endNode.id, 'flow');
    else if (node.jump) continue;
    else if (index + 1 < groupNodes.length) addEdge(node.id, groupNodes[index + 1].id, 'flow');
  }
  addEdge(startNode.id, groupNodes[0].id, 'flow');

  // One-line branches: the condition and its body share a line, so both the taken and the
  // skipped path continue with the next statement.
  for (const block of blocks) {
    if (!block.singleLine || !byLine.has(block.headerLine)) continue;
    const headerNode = byLine.get(block.headerLine);
    const next = firstNodeAfter(block.headerLine);
    if (!headerNode || !next || next.id === headerNode.id) continue;
    const trueEdge = addEdge(headerNode.id, next.id, 'true', labels.trueLabel || 'yes');
    if (trueEdge) trueEdge.kind = 'true';
    addEdge(headerNode.id, next.id, 'false', labels.falseLabel || 'no');
  }

  // switch / match: every case is a branch of the header, labelled with its pattern. A body
  // without a break falls through, which the sequential edges already model.
  const dispatchHeaders = blocks.filter((block) => (block.kind === 'switch' || block.kind === 'match') && byLine.has(block.headerLine));
  for (const block of dispatchHeaders) {
    const headerNode = byLine.get(block.headerLine);
    if (!headerNode) continue;
    const candidates = blocks
      .filter((candidate) => candidate.kind === 'case' && candidate.headerLine > block.headerLine)
      .sort((left, right) => left.headerLine - right.headerLine);
    const cases = [];
    if (block.python) {
      // Python cases sit inside the match body, one level deeper than the match itself.
      for (const candidate of candidates) {
        if (candidate.parentId && candidate.parentId !== block.id) continue;
        if (candidate.headerLine > (block.bodyEndLine || block.closeLine || 0)) break;
        if (candidate.baseDepth <= block.baseDepth) break;
        cases.push(candidate);
      }
    } else {
      for (const candidate of candidates) {
        if (candidate.parentId && candidate.parentId !== block.id) continue;
        if (candidate.headerLine > (block.closeLine || 0)) break;
        cases.push(candidate);
      }
    }
    for (const caseBlock of cases) {
      const caseNode = byLine.get(caseBlock.headerLine);
      if (caseNode && caseNode.id !== headerNode.id) addEdge(headerNode.id, caseNode.id, 'case', caseBlock.pattern || '');
    }
  }

  // Chain grouping gives proper true/false paths for if/elif/else and try/catch/finally, and
  // merges branches at the line after the last branch body. Blocks are filtered to headers
  // present in this group.
  const chainHeaders = blocks.filter(
    (block) =>
      !block.singleLine &&
      (block.kind === 'if' || block.kind === 'elif' || block.kind === 'try' || FLOW_CHAIN_TAIL_KINDS.has(block.kind)) &&
      byLine.has(block.headerLine),
  );
  const consumed = new Set();
  const loopHeaders = blocks.filter((block) => block.kind === 'loop' && !block.singleLine && byLine.has(block.headerLine));
  for (const header of chainHeaders) {
    if (FLOW_CHAIN_TAIL_KINDS.has(header.kind) || consumed.has(header)) continue;
    const chain = [header];
    consumed.add(header);
    let current = header;
    for (let guard = 0; guard < 64; guard += 1) {
      const next = chainHeaders.find((candidate) => {
        if (candidate === current || consumed.has(candidate)) return false;
        if (!flowChainFollows(current, candidate)) return false;
        // A clause that belongs to the same block (Ruby, Lua, shell) is part of this chain.
        if (candidate.parentId || current.parentId) return flowBlockRoot(candidate) === flowBlockRoot(current);
        if (candidate.python) return candidate.headerLine === current.afterLine;
        if (candidate.headerLine === current.closeLine && candidate.headerPos > current.closePos) return true;
        return candidate.headerLine === current.afterLine;
      });
      if (!next) break;
      chain.push(next);
      consumed.add(next);
      current = next;
    }
    const chainEndLine = current.afterLine;
    const chainEnd = chainEndLine ? (byLine.get(chainEndLine) || firstNodeAfter(current.closeLine || current.afterLine - 1)) : endNode;
    // Every body before a finally clause runs it on the way out; the finally body merges at the end.
    const finallyBlock = chain.find((item) => item.kind === 'finally' || item.kind === 'ensure') || null;
    const finallyNode = finallyBlock ? byLine.get(finallyBlock.headerLine) || null : null;
    for (let chainIndex = 0; chainIndex < chain.length; chainIndex += 1) {
      const block = chain[chainIndex];
      const headerNode = byLine.get(block.headerLine);
      const bodyStart = firstNodeAfter(block.headerLine);
      const nextBranch = chain[chainIndex + 1] || null;
      const falseTarget = nextBranch ? (byLine.get(nextBranch.headerLine) || firstNodeAfter(nextBranch.headerLine)) : chainEnd;
      if (!FLOW_CHAIN_TAIL_KINDS.has(block.kind)) {
        // A guard clause reads differently from a decision: the body is the normal path and the
        // handler is the exceptional one.
        const isGuard = block.kind === 'try';
        if (bodyStart.id !== headerNode.id) {
          const trueEdge = addEdge(headerNode.id, bodyStart.id, 'flow', isGuard ? '' : labels.trueLabel || 'yes');
          if (trueEdge) trueEdge.kind = 'true';
        }
        if (falseTarget && falseTarget.id !== headerNode.id && falseTarget.id !== bodyStart.id) {
          // An elif chain says where the "no" path leads: the next clause, in the source's own
          // wording (`elif`, `elsif`, `elseif`, `else if`).
          const clause = nextBranch && nextBranch.kind === 'elif' ? flowClauseWord(nextBranch) : '';
          const base = isGuard ? labels.errorLabel || 'error' : labels.falseLabel || 'no';
          addEdge(headerNode.id, falseTarget.id, 'false', clause ? base + ' → ' + clause : base);
        }
      }
      const boundaryLine = nextBranch ? nextBranch.headerLine : (chainEndLine || 0);
      const bodyLastLine = boundaryLine
        ? lastLineBefore(boundaryLine)
        : (block.afterLine ? lastLineBefore(block.afterLine) : (linesSorted.length ? linesSorted[linesSorted.length - 1] : 0));
      const bodyLast = bodyLastLine > block.headerLine ? byLine.get(bodyLastLine) : null;
      const fallTarget = finallyNode && block.headerLine < finallyBlock.headerLine ? finallyNode : chainEnd;
      if (bodyLast && fallTarget && bodyLast.id !== fallTarget.id && bodyLast.id !== headerNode.id) {
        // A true branch falls through to the merge point, never into the next branch header.
        if (nextBranch && byLine.has(nextBranch.headerLine)) {
          const nextAfterBody = nextLineAfter(bodyLast.line);
          const nextNode = byLine.get(nextAfterBody);
          if (nextNode && nextAfterBody === nextBranch.headerLine && nextNode.id !== fallTarget.id) removeEdge(bodyLast.id, nextNode.id);
        }
        if (!bodyLast.terminal && !bodyLast.jump) addEdge(bodyLast.id, fallTarget.id, 'flow');
      }
    }
  }
  for (const block of loopHeaders) {
    const headerNode = byLine.get(block.headerLine);
    const bodyStart = firstNodeAfter(block.headerLine);
    if (block.repeatUntil) {
      // Lua's repeat runs its body first: the until line decides between leaving and going round.
      const untilNode = byLine.get(block.closeLine);
      const exitNode = block.afterLine ? byLine.get(block.afterLine) || firstNodeAfter(block.closeLine || block.headerLine) : endNode;
      if (bodyStart.id !== headerNode.id) addEdge(headerNode.id, bodyStart.id, 'flow');
      if (untilNode && untilNode.id !== headerNode.id) {
        if (exitNode && exitNode.id !== untilNode.id) {
          const trueEdge = addEdge(untilNode.id, exitNode.id, 'true', labels.trueLabel || 'yes');
          if (trueEdge) trueEdge.kind = 'true';
        }
        addEdge(untilNode.id, headerNode.id, 'loop', labels.falseLabel || 'no');
      }
      continue;
    }
    // Python's for-else / while-else: the else clause is the "loop finished normally" path.
    const loopElse = block.python
      ? blocks.find((candidate) => candidate.kind === 'else' && candidate.headerLine === block.afterLine && candidate.baseDepth === block.baseDepth && byLine.has(candidate.headerLine))
      : null;
    const exitNode = block.afterLine ? (byLine.get(block.afterLine) || firstNodeAfter(block.closeLine || block.headerLine)) : endNode;
    if (bodyStart.id !== headerNode.id) {
      const trueEdge = addEdge(headerNode.id, bodyStart.id, 'flow', labels.trueLabel || 'yes');
      if (trueEdge) trueEdge.kind = 'true';
    }
    if (exitNode && exitNode.id !== headerNode.id && exitNode.id !== bodyStart.id) {
      addEdge(headerNode.id, exitNode.id, 'false', loopElse ? labels.loopElseLabel || 'loop else' : labels.falseLabel || 'no');
    }
    const bodyLastLine = flowLoopTailLine(block, blocks, groupNodes, byLine);
    const bodyLast = bodyLastLine > block.headerLine ? byLine.get(bodyLastLine) : null;
    if (bodyLast) {
      const nextAfter = nextLineAfter(bodyLast.line);
      if (nextAfter && (!block.afterLine || nextAfter === block.afterLine)) {
        removeEdge(bodyLast.id, byLine.get(nextAfter) ? byLine.get(nextAfter).id : '');
      }
      if (bodyLast.id !== headerNode.id && !bodyLast.jump) addEdge(bodyLast.id, headerNode.id, 'loop', labels.loopLabel || 'loop');
    }
  }
  // break leaves through the nearest enclosing loop or switch; continue returns to the nearest
  // loop header. Both replace the fall-through edge of the line.
  for (const node of groupNodes) {
    if (!node.jump) continue;
    let enclosing = blocks
      .filter((block) => (block.kind === 'loop' || block.kind === 'switch') && block.headerLine < node.line && node.line <= (block.closeLine || block.bodyEndLine || 0))
      .sort((left, right) => right.headerLine - left.headerLine);
    if (node.jumpLabel) {
      // A labelled jump leaves through the block that carries the label, not the nearest one.
      const marked = enclosing.filter((block) => new RegExp('(?:^|\\s)' + node.jumpLabel + '\\s*:').test(block.text || ''));
      if (marked.length) enclosing = marked;
    }
    const nearestLoop = enclosing.find((block) => block.kind === 'loop');
    let target = null;
    if (node.jump === 'continue') target = nearestLoop ? byLine.get(nearestLoop.headerLine) || null : null;
    else if (enclosing.length) {
      const block = enclosing[0];
      target = (block.afterLine && byLine.get(block.afterLine)) || firstNodeAfter(block.closeLine || block.headerLine);
    }
    if (!target) target = endNode;
    if (target.id !== node.id) {
      addEdge(node.id, target.id, 'jump', node.jump === 'continue' ? labels.continueLabel || 'continue' : labels.breakLabel || 'break');
    }
    // A modifier form (`next if cond`) only jumps when the condition holds; otherwise the
    // statement is skipped and control continues with the next line.
    if (node.jumpModifier) {
      const following = byLine.get(nextLineAfter(node.line));
      if (following && following.id !== node.id) addEdge(node.id, following.id, 'false', labels.falseLabel || 'no');
    }
  }
  flowExtraEdges({
    groupNodes,
    blocks,
    labels,
    endNode,
    addEdge,
    removeEdge,
    byLine,
    nextLineAfter,
    lastLineBefore,
    firstNodeAfter,
    edgeList: () => [...edgeMap.values()],
  });

  // All leaves reach this group's End terminal.
  for (const node of groupNodes) {
    let hasOut = false;
    for (const edge of edgeMap.values()) {
      if (edge.from === node.id) {
        hasOut = true;
        break;
      }
    }
    if (!hasOut) addEdge(node.id, endNode.id, 'flow');
  }
  return [...edgeMap.values()];
}

function flowLineFlowParts(lines, lang, labels, path, options) {
  const opts = options || {};
  const collapsedGroups = new Set(opts.collapsedGroups || []);
  const masked = flowMaskedLines(lines, lang);
  const codeOnly = flowCommentMaskedLines(lines, lang);
  const profile = flowLangProfile(lang);
  const real = [];
  const notes = [];
  for (let index = 0; index < lines.length; index += 1) {
    const raw = String(lines[index] || '');
    const trimmed = raw.trim();
    if (!trimmed) continue;
    // A line that carries no code once comments are blanked is a comment: it stays out of the
    // chain and becomes the note of the next statement.
    if (!String(codeOnly[index] || '').trim()) {
      notes.push(trimmed);
      continue;
    }
    const maskedLine = String(masked[index] || '');
    const kind = flowLineClassify(maskedLine.trim(), lang);
    if (kind === 'scaffold') continue;
    const core = maskedLine.trim().replace(/^[}{)\]\s]+/, '');
    real.push({
      id: 'ln:' + (index + 1),
      kind,
      line: index + 1,
      index,
      label: flowLineLabel(trimmed, 200),
      text: trimmed,
      code: raw,
      note: notes.join('\n'),
      entry: Boolean(profile.entry && profile.entry.test(core)),
      jump: kind === 'jump' ? (profile.jumpContinue && profile.jumpContinue.test(core) ? 'continue' : 'break') : '',
      jumpLabel: kind === 'jump' ? ((/^(?:break|continue)\s+([A-Za-z_$][\w$]*)/.exec(core) || [])[1] || '') : '',
      jumpModifier: kind === 'jump' && /^(?:break|continue|next|redo|retry)\b[\s\S]*\b(?:if|unless)\b/.test(core),
      fallthrough: Boolean(profile.fallthrough && profile.fallthrough.test(core)),
      earlyReturn: Boolean(profile.earlyReturn && profile.earlyReturn.test(core)),
      shortCircuit: Boolean(profile.shortCircuit && profile.shortCircuit.test(core)),
      path,
      startLine: index + 1,
      endLine: index + 1,
      terminal: kind === 'terminal',
      synthetic: false,
    });
    notes.length = 0;
  }
  if (!real.length) return { steps: [], result: () => ({ nodes: [], edges: [], groups: [] }) };
  flowLineDepths(real);
  const allByLine = new Map(real.map((node) => [node.line, node]));
  const blocks = flowLineBlocks(lines, masked, lang, allByLine);
  const groups = flowLineGroups(real, lines, lang, labels, path);
  const multi = groups.length > 1;
  const nodes = [];
  const edges = [];
  // One step per function group: the main-thread fallback runs them in slices instead of in one
  // blocking pass.
  const steps = groups.map((group, groupIndex) => () => {
    // A collapsed group keeps one placeholder, so the layout still gives it a frame of its own.
    if (collapsedGroups.has(group.id)) {
      nodes.push(flowCollapsedGroupNode(group, path));
      return;
    }
    const startNode = {
      id: multi ? 'flow:start:' + (groupIndex + 1) : 'flow:start',
      kind: 'start',
      label: labels.start || 'Start',
      path,
      synthetic: true,
      interactive: false,
      terminal: false,
      group: group.id,
    };
    const endNode = {
      id: multi ? 'flow:end:' + (groupIndex + 1) : 'flow:end',
      kind: 'end',
      label: labels.end || 'End',
      path,
      synthetic: true,
      interactive: false,
      terminal: false,
      group: group.id,
    };
    const groupNodes = group.nodes.map((node) => Object.assign({}, node, { group: group.id }));
    nodes.push(startNode, ...groupNodes, endNode);
    edges.push(...flowLineGroupEdges(groupNodes, blocks, labels, startNode, endNode));
  });
  return {
    steps,
    result: () => ({
      nodes,
      edges,
      groups: groups.map((group) => ({
        id: group.id,
        title: group.title,
        startLine: group.startLine,
        endLine: group.endLine,
        nodeCount: group.nodes.length,
        collapsed: collapsedGroups.has(group.id),
      })),
      // Only the indentation family shows depth rails; a brace language has no depth to show.
      depthRails: lang === 'py',
    }),
  };
}

// The whole line flow in one call: what the worker and the tests use.
function flowLineFlow(lines, lang, labels, path, options) {
  const job = flowLineFlowParts(lines, lang, labels, path, options);
  for (const step of job.steps) step();
  return job.result();
}
