// Block scanner for the line-level flow: which lines open a branch, a loop, a switch, a dispatch
// case or a guard clause, and where each block ends. Kept apart from the flow builder so both
// stay readable.

// A case label is shown as the pattern itself, so the quotes a source writes around a
// literal are dropped; an empty result falls back to the raw text.
function flowPatternText(text) {
  const value = String(text || '').trim();
  const unquoted = value.replace(/^(['"`])([\s\S]*)\1$/, '$2').trim();
  return (unquoted || value).slice(0, 24);
}

// The keyword a clause header is written with, in the source's own wording. Indentation blocks
// carry no text, so their kind is the fallback.
function flowClauseWord(block) {
  if (!block) return '';
  const match = /^[A-Za-z_][\w]*(?:\s+[A-Za-z_][\w]*)?/.exec(String(block.text || '').trim());
  if (match) {
    const words = match[0].split(/\s+/);
    if (words[0] === 'else' && words[1] === 'if') return 'else if';
    return words[0];
  }
  return block.kind === 'elif' ? 'elif' : '';
}

// Every block has an id; a clause or a dispatch arm remembers the block it belongs to, so a
// chain can be recognised from ownership instead of line adjacency alone.
function flowBlockRoot(block) {
  return block.parentId || block.id;
}

// Indentation blocks (Python): a header ends with a colon and its body is the deeper run below.
function flowIndentBlocks(lines, masked) {
  const blocks = [];
  for (let index = 0; index < masked.length; index += 1) {
    const raw = lines[index];
    if (!String(raw || '').trim()) continue;
    const trimmed = (masked[index] || '').trim();
    let kind = '';
    if (/^(?:if|elif)\b/.test(trimmed)) kind = trimmed.startsWith('elif') ? 'elif' : 'if';
    else if (/^else\s*:/.test(trimmed)) kind = 'else';
    else if (/^(?:for|while)\b/.test(trimmed)) kind = 'loop';
    else if (/^try\s*:/.test(trimmed)) kind = 'try';
    else if (/^except\b/.test(trimmed)) kind = 'except';
    else if (/^finally\s*:/.test(trimmed)) kind = 'finally';
    else if (/^match\b/.test(trimmed)) kind = 'match';
    else if (/^case\b/.test(trimmed)) kind = 'case';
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
      id: 'b' + (index + 1),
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
      pattern: kind === 'case' ? flowPatternText(String(raw).trim().slice(4, -1)) : '',
    });
  }
  return blocks;
}

function flowLineBlocks(lines, masked, lang, byLine) {
  if (lang === 'py') return flowIndentBlocks(lines, masked);
  if (lang === 'rb' || lang === 'lua' || lang === 'sh') return flowKeywordBlocks(lines, masked, lang, byLine);
  const blocks = [];
  const scan = flowBraceScan(masked);
  const re = /\b(else\s+if|elseif|elif|if|else|for|foreach|while|switch|select|match|case|default|try|catch|finally|do)\b/g;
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
      else if (keyword === 'select' && lang === 'go') kind = 'switch';
      else if (keyword === 'match' && lang === 'rs') kind = 'match';
      else if (keyword === 'try' || keyword === 'catch' || keyword === 'finally') kind = keyword;
      else if (keyword === 'case' || keyword === 'default') kind = 'case';
      else continue;
      const baseDepth = flowDepthAt(scan, masked, lineIndex, match.index);
      let cursor = match.index + match[0].length;
      let endPos = cursor;
      let braceLine = lineIndex;
      let bracePos = cursor;
      if (kind === 'case') {
        // A case belongs to the switch that encloses it; its body runs to the switch's closing
        // brace, and a following case simply starts a new branch.
        const rest = line.slice(cursor);
        const colon = rest.indexOf(':');
        if (colon === -1) continue;
        const owner = blocks.filter((block) => block.kind === 'switch' && block.headerLine <= lineIndex + 1 && block.closeLine >= lineIndex + 1).pop();
        if (!owner) continue;
        if (byLine && !byLine.has(lineIndex + 1)) continue;
        // The mask blanks string literals but keeps every position, so the pattern is read from
        // the raw line at the same offsets.
        const rawRest = String(lines[lineIndex] || '').slice(cursor);
        blocks.push({
          id: 'b' + (lineIndex + 1),
          parentId: owner.id,
          kind: 'case',
          headerLine: lineIndex + 1,
          headerPos: match.index,
          baseDepth,
          openLine: lineIndex,
          closeLine: owner.closeLine,
          closePos: owner.closePos,
          afterLine: owner.afterLine,
          pattern: keyword === 'default' ? 'default' : flowPatternText(rawRest.slice(0, colon)),
          python: false,
          text: line,
        });
        continue;
      }
      // Go writes headers without parentheses (`switch mode {`, `for i := range xs {`) and
      // Rust's `match value {` has none either, so those headers take the first brace at their
      // own depth instead of requiring one right after the keyword.
      const loose = lang === 'go' || kind === 'match';
      if (kind === 'if' || kind === 'elif' || kind === 'loop' || kind === 'switch' || kind === 'catch') {
        const nextChar = flowFindNextNonSpace(masked, lineIndex, cursor);
        if (!nextChar) continue;
        if ((masked[nextChar.lineIndex] || '')[nextChar.pos] === '(') {
          const closeParen = flowFindMatchingParen(masked, nextChar.lineIndex, nextChar.pos);
          if (!closeParen) continue;
          cursor = closeParen.pos + 1;
          endPos = cursor;
          braceLine = closeParen.lineIndex;
          bracePos = cursor;
        } else if (!loose) {
          continue;
        }
      }
      let brace = null;
      if (loose) {
        for (let ahead = lineIndex; ahead < Math.min(masked.length, lineIndex + 3); ahead += 1) {
          for (const event of scan.eventsByLine[ahead] || []) {
            if (event.ch === '{' && event.pos >= (ahead === lineIndex ? cursor : 0) && event.depthBefore === baseDepth) {
              brace = event;
              break;
            }
          }
          if (brace) break;
        }
      } else {
        brace = flowFindOpenBraceForHeader(masked, scan, braceLine, bracePos);
      }
      if (!brace || !brace.close) {
        // A one-line statement (`if (x) return 1;`) has no block of its own: header and body
        // share the line, so the branch is recorded without a body range.
        if (kind !== 'if' && kind !== 'elif' && kind !== 'loop') continue;
        const rest = (masked[lineIndex] || '').slice(endPos).trim();
        if (!rest || rest.startsWith('{') || /^[;)}\]]*$/.test(rest)) continue;
        if (byLine && !byLine.has(lineIndex + 1)) continue;
        blocks.push({
          id: 'b' + (lineIndex + 1),
          kind,
          singleLine: true,
          headerLine: lineIndex + 1,
          headerPos: match.index,
          baseDepth,
          openLine: lineIndex,
          closeLine: lineIndex,
          closePos: (masked[lineIndex] || '').length,
          afterLine: 0,
          python: false,
          text: line,
        });
        continue;
      }
      if (byLine && !byLine.has(lineIndex + 1)) continue;
      const afterLine = (() => {
        for (let j = brace.close.line; j < masked.length; j += 1) {
          const ln = j + 1;
          if (byLine && byLine.has(ln) && ln > brace.close.line) return ln;
        }
        return 0;
      })();
      blocks.push({
        id: 'b' + (lineIndex + 1),
        kind,
        headerLine: lineIndex + 1,
        headerPos: match.index,
        baseDepth,
        openLine: brace.line,
        closeLine: brace.close.line,
        closePos: brace.close.pos,
        afterLine,
        python: false,
        text: line,
      });
    }
  }
  // Rust match arms: every arm at the match's own depth is a branch labelled with its pattern.
  for (const owner of blocks.filter((block) => block.kind === 'match')) {
    for (let lineIndex = owner.headerLine; lineIndex < owner.closeLine - 1; lineIndex += 1) {
      const line = masked[lineIndex] || '';
      const arrow = line.indexOf('=>');
      if (arrow < 0) continue;
      if (flowDepthAt(scan, masked, lineIndex, 0) !== owner.baseDepth + 1) continue;
      const headerLine = lineIndex + 1;
      if (byLine && !byLine.has(headerLine)) continue;
      blocks.push({
        id: 'b' + headerLine,
        parentId: owner.id,
        kind: 'case',
        headerLine,
        headerPos: 0,
        baseDepth: owner.baseDepth + 1,
        openLine: lineIndex,
        closeLine: owner.closeLine,
        closePos: owner.closePos,
        afterLine: owner.afterLine,
        pattern: flowPatternText(String(lines[lineIndex] || '').slice(0, arrow)),
        python: false,
        text: line,
      });
    }
  }
  return blocks;
}
