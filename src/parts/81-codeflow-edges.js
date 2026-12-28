// Edge passes that depend on language constructs the chain builder does not model: Go's
// `fallthrough`, Rust's `?` early return, shell's short-circuit operators and the
// keyword-delimited case blocks that never fall through. Called at the end of the group edge
// builder, before the pass that connects every remaining leaf to End.

// The last statement of a loop body at the loop's own level. A statement inside a nested block
// belongs to that block, so it cannot carry the loop's back edge: when a body ends with a nested
// block, the loop has no tail of its own and the block's continuation becomes the back edge.
function flowLoopTailLine(loop, blocks, groupNodes, byLine) {
  const bodyEnd = loop.closeLine || loop.bodyEndLine || 0;
  const span = (block) => block.closeLine || block.bodyEndLine || block.headerLine;
  const nested = blocks.filter(
    (block) => block !== loop && !block.singleLine && byLine.has(block.headerLine) && block.headerLine > loop.headerLine && span(block) <= bodyEnd,
  );
  const inside = (line) => nested.some((block) => line >= block.headerLine && line <= span(block));
  let tail = 0;
  for (const node of groupNodes) {
    if (node.line > loop.headerLine && node.line <= bodyEnd && !inside(node.line)) tail = Math.max(tail, node.line);
  }
  return tail;
}

function flowExtraEdges(ctx) {
  const { groupNodes, blocks, labels, endNode, addEdge, removeEdge, byLine, nextLineAfter, lastLineBefore, firstNodeAfter } = ctx;
  const dispatchBlocks = blocks.filter((block) => block.kind === 'switch' || block.kind === 'match');
  const ownerOf = (line, limit) =>
    dispatchBlocks
      .filter((block) => block.headerLine < line && line <= (limit || block.closeLine || 0))
      .sort((left, right) => right.headerLine - left.headerLine)[0] || null;
  const casesOf = (owner) =>
    blocks
      .filter((block) => block.kind === 'case' && block.parentId === owner.id)
      .sort((left, right) => left.headerLine - right.headerLine);

  // Go: `fallthrough` continues with the next case instead of leaving the switch.
  for (const node of groupNodes) {
    if (!node.fallthrough) continue;
    const owner = ownerOf(node.line);
    if (!owner) continue;
    const nextCase = casesOf(owner).find((block) => block.headerLine > node.line);
    const target = nextCase ? byLine.get(nextCase.headerLine) : null;
    if (!target || target.id === node.id) continue;
    const following = byLine.get(nextLineAfter(node.line));
    if (following) removeEdge(node.id, following.id);
    addEdge(node.id, target.id, 'case', labels.fallthroughLabel || 'fallthrough');
  }

  // Rust: `?` returns early with the error, so the statement also has an exit edge.
  for (const node of groupNodes) {
    if (!node.earlyReturn || node.id === endNode.id) continue;
    addEdge(node.id, endNode.id, 'early', labels.earlyLabel || 'error return');
  }

  // Shell: `a && b` and `a || b` continue on one side and skip on the other.
  for (const node of groupNodes) {
    if (!node.shortCircuit) continue;
    const next = firstNodeAfter(node.line);
    if (!next || next.id === node.id) continue;
    const trueEdge = addEdge(node.id, next.id, 'true', labels.trueLabel || 'yes');
    if (trueEdge) trueEdge.kind = 'true';
    addEdge(node.id, next.id, 'false', labels.falseLabel || 'no');
  }

  // Keyword case blocks (Ruby `case`/`when`, shell `case`) never fall through: a finished arm
  // continues after the block instead of entering the next arm.
  for (const owner of blocks.filter((block) => block.noFallthrough && byLine.has(block.headerLine))) {
    const cases = casesOf(owner);
    const exit = (owner.afterLine && byLine.get(owner.afterLine)) || firstNodeAfter(owner.closeLine || owner.headerLine) || endNode;
    for (let index = 0; index < cases.length; index += 1) {
      const boundary = cases[index + 1] ? cases[index + 1].headerLine : owner.closeLine || 0;
      const bodyLastLine = boundary ? lastLineBefore(boundary) : 0;
      const bodyLast = bodyLastLine > cases[index].headerLine ? byLine.get(bodyLastLine) : null;
      if (!bodyLast || bodyLast.terminal || bodyLast.jump) continue;
      const following = byLine.get(nextLineAfter(bodyLast.line));
      if (!following || !cases[index + 1] || following.line !== cases[index + 1].headerLine) continue;
      const carried = ctx.edgeList().filter((edge) => edge.from === bodyLast.id && edge.to === following.id);
      removeEdge(bodyLast.id, following.id);
      if (!exit || exit.id === bodyLast.id) continue;
      if (!carried.length) addEdge(bodyLast.id, exit.id, 'flow');
      for (const edge of carried) addEdge(bodyLast.id, exit.id, edge.kind, edge.label);
    }
  }

  // A continuation that leaves a loop body means the body finished, so it becomes a back edge to
  // the loop header instead of jumping past the loop. Jumps, dispatch edges and exits to End are
  // left alone: those really do leave the loop.
  const nodeLines = new Map(groupNodes.map((node) => [node.id, node.line]));
  for (const loop of blocks.filter((block) => block.kind === 'loop' && !block.singleLine && byLine.has(block.headerLine))) {
    const header = byLine.get(loop.headerLine);
    if (!header) continue;
    const bodyEnd = loop.closeLine || loop.bodyEndLine || 0;
    // A repeat-until loop decides at its closing line, so a finished body runs the condition
    // instead of looping straight away.
    const isRepeat = Boolean(loop.repeatUntil);
    const target = isRepeat ? byLine.get(loop.closeLine) : header;
    if (!target) continue;
    const pending = [];
    for (const edge of ctx.edgeList()) {
      if (edge.kind !== 'flow' && edge.kind !== 'true' && edge.kind !== 'false') continue;
      const fromLine = nodeLines.get(edge.from);
      const toLine = nodeLines.get(edge.to);
      if (!fromLine || !toLine) continue;
      if (fromLine <= loop.headerLine || fromLine > bodyEnd) continue;
      if (isRepeat && fromLine === loop.closeLine) continue;
      if (toLine <= bodyEnd) continue;
      pending.push(edge);
    }
    for (const edge of pending) {
      const label = isRepeat ? '' : edge.label || labels.loopLabel || 'loop';
      removeEdge(edge.from, edge.to);
      addEdge(edge.from, target.id, isRepeat ? 'flow' : 'loop', label);
    }
  }
}
