// ---------------- line-level flow ----------------

function flowLineClassify(trimmedMasked, trimmedRaw, lang) {
  if (!trimmedMasked) {
    if (trimmedRaw) return 'comment';
    return 'process';
  }
  let core = trimmedMasked.replace(/^[}{)\]\s]+/, '');
  if (!core) return 'connector';
  if (/^[{}()[\];,]+$/.test(trimmedMasked.replace(/\s/g, ''))) return 'connector';
  if (/^(?:if|elif|elseif|foreach|for|while|switch|case|when|unless|until)\b/.test(core)) return 'decision';
  if (/^(?:else|catch|except|finally)\b/.test(core)) return 'merge';
  if (/^(?:return|throw|raise|exit)\b/.test(core)) return 'terminal';
  if (/^(?:break|continue|pass)\b/.test(core)) return 'jump';
  if (/^(?:import|from|require|include|use|package|using|#include|#import)\b/.test(core)) return 'io';
  if (/\b(?:print|println|console\.log|echo|printf|cout|scanf|input|prompt|readline)\b/.test(core)) return 'io';
  if (/^(?:function|def|fn|func|fun|class|interface|struct|impl|trait|enum|record|object)\b/.test(core)) return 'subroutine';
  if (/^(?:try|do|with)\b/.test(core)) return 'merge';
  return 'process';
}

function flowLineLabel(text, max) {
  const clean = String(text || '').trim();
  const limit = max || 120;
  if (clean.length <= limit) return clean;
  return clean.slice(0, Math.max(1, limit - 1)) + '…';
}

function flowLineFlow(lines, lang, labels, path) {
  const masked = flowMaskedLines(lines, lang);
  const real = [];
  for (let index = 0; index < lines.length; index += 1) {
    const raw = String(lines[index] || '');
    const trimmed = raw.trim();
    if (!trimmed) continue;
    // Pure brace/punctuation lines are syntax scaffolding, not executable lines; keeping them
    // would turn every closing brace into a disconnected connector node.
    if (/^[{}()[\];,]+$/.test(trimmed.replace(/\s/g, ''))) continue;
    const maskedLine = masked[index] || '';
    const kind = flowLineClassify(maskedLine.trim(), trimmed, lang);
    real.push({
      id: 'ln:' + (index + 1),
      kind,
      line: index + 1,
      index,
      label: flowLineLabel(trimmed, 140),
      text: trimmed,
      code: raw,
      path,
      startLine: index + 1,
      endLine: index + 1,
      terminal: kind === 'terminal',
      synthetic: false,
    });
  }
  if (!real.length) return { nodes: [], edges: [] };
  const startNode = { id: 'flow:start', kind: 'start', label: labels.start || 'Start', path, synthetic: true, interactive: false, terminal: false };
  const endNode = { id: 'flow:end', kind: 'end', label: labels.end || 'End', path, synthetic: true, interactive: false, terminal: false };
  const nodes = [startNode].concat(real, [endNode]);
  const byLine = new Map(real.map((node) => [node.line, node]));
  const linesSorted = real.map((node) => node.line);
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
  const addEdge = (from, to, kind, label) => {
    if (!from || !to || from === to) return null;
    const key = from + '>' + to;
    if (edgeMap.has(key)) {
      const existing = edgeMap.get(key);
      if (label) existing.label = label;
      if (kind === 'loop' || kind === 'false') existing.kind = kind;
      return existing;
    }
    const edge = { id: 'e:' + key, from, to, kind: kind || 'flow', label: label || '' };
    edgeMap.set(key, edge);
    return edge;
  };
  const removeEdge = (from, to) => {
    const key = from + '>' + to;
    edgeMap.delete(key);
  };
  // Sequential edges between executable lines. Terminal lines exit directly to End.
  for (let index = 0; index < real.length; index += 1) {
    const node = real[index];
    if (node.terminal) addEdge(node.id, endNode.id, 'flow');
    else if (index + 1 < real.length) addEdge(node.id, real[index + 1].id, 'flow');
  }
  addEdge(startNode.id, real[0].id, 'flow');

  const blocks = flowLineBlocks(lines, masked, lang, byLine);
  // Mark loop and branch headers using blocks. Chain grouping gives proper true/false paths
  // for if/elif/else and merges branches at the line after the last branch body.
  const branchHeaders = blocks.filter((block) => (block.kind === 'if' || block.kind === 'elif' || block.kind === 'else') && byLine.has(block.headerLine));
  const consumed = new Set();
  const loopHeaders = blocks.filter((block) => block.kind === 'loop' && byLine.has(block.headerLine));
  for (const header of branchHeaders) {
    if (header.kind === 'else' || consumed.has(header)) continue;
    const chain = [header];
    consumed.add(header);
    let current = header;
    for (let guard = 0; guard < 64; guard += 1) {
      let next = branchHeaders.find((candidate) => {
        if (candidate === current || consumed.has(candidate)) return false;
        if (candidate.kind !== 'elif' && candidate.kind !== 'else') return false;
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
    for (let chainIndex = 0; chainIndex < chain.length; chainIndex += 1) {
      const block = chain[chainIndex];
      const headerNode = byLine.get(block.headerLine);
      const bodyStart = firstNodeAfter(block.headerLine);
      const nextBranch = chain[chainIndex + 1] || null;
      const falseTarget = nextBranch
        ? (byLine.get(nextBranch.headerLine) || firstNodeAfter(nextBranch.headerLine))
        : chainEnd;
      if (block.kind !== 'else') {
        if (bodyStart.id !== headerNode.id) {
          const trueEdge = addEdge(headerNode.id, bodyStart.id, 'flow', labels.trueLabel || 'yes');
          if (trueEdge) trueEdge.kind = 'true';
        }
        if (falseTarget && falseTarget.id !== headerNode.id && falseTarget.id !== bodyStart.id) {
          addEdge(headerNode.id, falseTarget.id, 'false', labels.falseLabel || 'no');
        }
      }
      const boundaryLine = nextBranch ? nextBranch.headerLine : (chainEndLine || 0);
      const bodyLastLine = boundaryLine
        ? lastLineBefore(boundaryLine)
        : (block.afterLine ? lastLineBefore(block.afterLine) : (linesSorted.length ? linesSorted[linesSorted.length - 1] : 0));
      const bodyLast = bodyLastLine > block.headerLine ? byLine.get(bodyLastLine) : null;
      if (bodyLast && chainEnd && bodyLast.id !== chainEnd.id && bodyLast.id !== headerNode.id) {
        // A true branch falls through to the merge point, never into the next branch header.
        if (nextBranch && byLine.has(nextBranch.headerLine)) {
          const nextAfterBody = nextLineAfter(bodyLast.line);
          if (nextAfterBody === nextBranch.headerLine) removeEdge(bodyLast.id, byLine.get(nextAfterBody).id);
        }
        if (!bodyLast.terminal) addEdge(bodyLast.id, chainEnd.id, 'flow');
      }
    }
  }
  for (const block of loopHeaders) {
    const headerNode = byLine.get(block.headerLine);
    const bodyStart = firstNodeAfter(block.headerLine);
    const exitNode = block.afterLine ? (byLine.get(block.afterLine) || firstNodeAfter(block.closeLine || block.headerLine)) : endNode;
    if (bodyStart.id !== headerNode.id) {
      const trueEdge = addEdge(headerNode.id, bodyStart.id, 'flow', labels.trueLabel || 'yes');
      if (trueEdge) trueEdge.kind = 'true';
    }
    if (exitNode && exitNode.id !== headerNode.id && exitNode.id !== bodyStart.id) {
      addEdge(headerNode.id, exitNode.id, 'false', labels.falseLabel || 'no');
    }
    const bodyLastLine = block.afterLine ? lastLineBefore(block.afterLine) : 0;
    const bodyLast = bodyLastLine > block.headerLine ? byLine.get(bodyLastLine) : null;
    if (bodyLast) {
      const nextAfter = nextLineAfter(bodyLast.line);
      if (nextAfter && (!block.afterLine || nextAfter === block.afterLine)) {
        removeEdge(bodyLast.id, byLine.get(nextAfter) ? byLine.get(nextAfter).id : '');
      }
      if (bodyLast.id !== headerNode.id) addEdge(bodyLast.id, headerNode.id, 'loop', labels.loopLabel || 'loop');
    }
  }
  // All leaves reach the End terminal.
  for (const node of real) {
    let hasOut = false;
    for (const edge of edgeMap.values()) {
      if (edge.from === node.id) {
        hasOut = true;
        break;
      }
    }
    if (!hasOut) addEdge(node.id, endNode.id, 'flow');
  }
  return { nodes, edges: [...edgeMap.values()] };
}

function flowLineBlocks(lines, masked, lang, byLine) {
  const blocks = [];
  if (lang === 'py') {
    for (let index = 0; index < masked.length; index += 1) {
      const raw = lines[index];
      if (!String(raw || '').trim()) continue;
      const trimmed = (masked[index] || '').trim();
      let kind = '';
      if (/^(?:if|elif)\b/.test(trimmed)) kind = trimmed.startsWith('elif') ? 'elif' : 'if';
      else if (/^else\s*:/.test(trimmed)) kind = 'else';
      else if (/^(?:for|while)\b/.test(trimmed)) kind = 'loop';
      if (!kind) continue;
      if (!trimmed.endsWith(':')) continue;
      const indent = flowIndentOf(raw);
      let bodyStart = 0;
      let after = 0;
      let last = 0;
      for (let j = index + 1; j < lines.length; j += 1) {
        if (!String(lines[j] || '').trim()) continue;
        const indentJ = flowIndentOf(lines[j]);
        if (indentJ > indent) {
          if (!bodyStart) bodyStart = j + 1;
          last = j + 1;
        } else {
          after = j + 1;
          break;
        }
      }
      if (!bodyStart) continue;
      blocks.push({
        kind,
        python: true,
        headerLine: index + 1,
        headerPos: 0,
        baseDepth: indent,
        bodyStartLine: bodyStart,
        bodyEndLine: last,
        afterLine: after,
        closeLine: last,
        closePos: Infinity,
      });
    }
    return blocks;
  }
  const scan = flowBraceScan(masked);
  const re = /\b(else\s+if|elseif|elif|if|else|for|foreach|while|switch|case|try|catch|finally|do)\b/g;
  for (let lineIndex = 0; lineIndex < masked.length; lineIndex += 1) {
    const line = masked[lineIndex] || '';
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(line))) {
      const beforeChar = match.index > 0 ? line[match.index - 1] : '';
      if (beforeChar === '.') continue;
      const keyword = match[1].replace(/\s+/g, ' ');
      let kind = '';
      if (keyword === 'else if' || keyword === 'elseif' || keyword === 'elif') kind = 'elif';
      else if (keyword === 'if') kind = 'if';
      else if (keyword === 'else') kind = 'else';
      else if (keyword === 'for' || keyword === 'foreach' || keyword === 'while') kind = 'loop';
      else if (keyword === 'switch') kind = 'switch';
      else if (keyword === 'try' || keyword === 'catch' || keyword === 'finally') kind = keyword;
      else continue;
      const baseDepth = flowDepthAt(scan, masked, lineIndex, match.index);
      let cursor = match.index + match[0].length;
      let endPos = cursor;
      let braceLine = lineIndex;
      let bracePos = cursor;
      if (kind === 'if' || kind === 'elif' || kind === 'loop' || kind === 'switch' || kind === 'catch') {
        const nextChar = flowFindNextNonSpace(masked, lineIndex, cursor);
        if (!nextChar) continue;
        if ((masked[nextChar.lineIndex] || '')[nextChar.pos] !== '(') continue;
        const closeParen = flowFindMatchingParen(masked, nextChar.lineIndex, nextChar.pos);
        if (!closeParen) continue;
        cursor = closeParen.pos + 1;
        endPos = cursor;
        braceLine = closeParen.lineIndex;
        bracePos = cursor;
      }
      const brace = flowFindOpenBraceForHeader(masked, scan, braceLine, bracePos);
      if (!brace || !brace.close) continue;
      if (byLine && !byLine.has(lineIndex + 1)) continue;
      const afterLine = (() => {
        for (let j = brace.close.line; j < masked.length; j += 1) {
          const ln = j + 1;
          if (byLine && byLine.has(ln) && ln > brace.close.line) return ln;
        }
        return 0;
      })();
      blocks.push({
        kind,
        headerLine: lineIndex + 1,
        headerPos: match.index,
        baseDepth,
        openLine: brace.line,
        closeLine: brace.close.line,
        closePos: brace.close.pos,
        afterLine,
        python: false,
      });
    }
  }
  return blocks;
}
