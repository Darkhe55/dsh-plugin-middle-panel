// Syntax helpers shared by the function and line analyzers: brace scanning, block boundaries,
// container discovery and per-language header recognition. Operates on masked source lines.

function flowBraceScan(maskedLines) {
  const before = new Array(maskedLines.length).fill(0);
  const after = new Array(maskedLines.length).fill(0);
  const eventsByLine = [];
  const stack = [];
  let depth = 0;
  for (let lineIndex = 0; lineIndex < maskedLines.length; lineIndex += 1) {
    before[lineIndex] = depth;
    const line = maskedLines[lineIndex];
    const events = [];
    for (let pos = 0; pos < line.length; pos += 1) {
      const ch = line[pos];
      if (ch === '{') {
        const event = { ch: '{', line: lineIndex + 1, index: lineIndex, pos, depthBefore: depth, depthAfter: depth + 1 };
        depth += 1;
        stack.push(event);
        events.push(event);
      } else if (ch === '}') {
        depth -= 1;
        const event = { ch: '}', line: lineIndex + 1, index: lineIndex, pos, depthBefore: depth + 1, depthAfter: depth };
        const open = stack.pop();
        if (open) {
          open.close = event;
          event.open = open;
        }
        events.push(event);
      }
    }
    after[lineIndex] = depth;
    eventsByLine.push(events);
  }
  return { before, after, eventsByLine };
}

function flowDepthAt(scan, maskedLines, lineIndex, pos) {
  let depth = scan.before[lineIndex] || 0;
  const line = maskedLines[lineIndex] || '';
  for (let i = 0; i < pos; i += 1) {
    if (line[i] === '{') depth += 1;
    else if (line[i] === '}') depth -= 1;
  }
  return depth;
}

// Find the brace that opens a block after a header position, requiring only whitespace between
// the header tail and the brace. This rejects one-line control statements without blocks.
function flowFindOpenBraceForHeader(maskedLines, scan, startLine, startPos) {
  for (let lineIndex = startLine; lineIndex < maskedLines.length; lineIndex += 1) {
    const line = maskedLines[lineIndex];
    let pos = lineIndex === startLine ? startPos : 0;
    while (pos < line.length && /\s/.test(line[pos])) pos += 1;
    if (pos >= line.length) continue;
    if (line[pos] !== '{') return null;
    const events = scan.eventsByLine[lineIndex] || [];
    for (const event of events) {
      if (event.ch === '{' && event.pos === pos) return event;
    }
    return null;
  }
  return null;
}

function flowFindNextNonSpace(maskedLines, startLine, startPos) {
  for (let lineIndex = startLine; lineIndex < maskedLines.length; lineIndex += 1) {
    const line = maskedLines[lineIndex];
    let pos = lineIndex === startLine ? startPos : 0;
    while (pos < line.length && /\s/.test(line[pos])) pos += 1;
    if (pos < line.length) return { lineIndex, pos };
  }
  return null;
}

function flowFindMatchingParen(maskedLines, startLine, startPos) {
  let depth = 0;
  let started = false;
  for (let lineIndex = startLine; lineIndex < maskedLines.length; lineIndex += 1) {
    const line = maskedLines[lineIndex];
    let pos = lineIndex === startLine ? startPos : 0;
    for (; pos < line.length; pos += 1) {
      const ch = line[pos];
      if (ch === '(') {
        depth += 1;
        started = true;
      } else if (ch === ')') {
        depth -= 1;
        if (started && depth === 0) return { lineIndex, pos };
        if (depth < 0) return null;
      }
    }
    if (lineIndex - startLine > 80) return null;
  }
  return null;
}

function flowLeadingStart(lines, headerLine, lang) {
  let start = headerLine;
  let cursor = headerLine - 2;
  while (cursor >= 0) {
    const trimmed = String(lines[cursor] || '').trim();
    if (!trimmed) break;
    const comment =
      trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('#') ||
      (lang === 'lua' && trimmed.startsWith('--')) || trimmed.startsWith('@') || trimmed.startsWith('#[');
    if (!comment) break;
    start = cursor + 1;
    cursor -= 1;
  }
  return start;
}

function flowCleanHeaderText(maskedLine) {
  let text = String(maskedLine || '').trim();
  text = text.replace(/@[A-Za-z_$][\w$]*(?:\([^)]*\))?\s*/g, '');
  return text;
}

function flowHeaderNameFromCallLike(text, ignore) {
  const firstParen = text.indexOf('(');
  if (firstParen < 0) return '';
  const before = text.slice(0, firstParen);
  if (before.includes('=')) return '';
  if (/^[#]/.test(text)) return '';
  const words = before.trim().split(/\s+/);
  let last = words[words.length - 1] || '';
  last = last.replace(/<.*>$/, '');
  if (last.includes('::')) last = last.split('::').pop();
  const base = /([A-Za-z_~$][A-Za-z0-9_$~]*)$/.exec(last);
  if (!base) return '';
  const name = base[1];
  if (ignore.has(name)) return '';
  return name;
}

function flowFindFunctionHeader(maskedLine, lang, depthBefore, classContext) {
  const trimmed = maskedLine.trim();
  if (!trimmed) return null;
  const ignore = flowCallIgnore(lang);
  if (lang === 'js' || lang === 'ts') {
    if (depthBefore === 0) {
      let match = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)?\s*\(/.exec(trimmed);
      if (match) {
        if (!match[1] && !/\bdefault\b/.test(trimmed)) return null;
        return { name: match[1] || 'default', kind: 'function', arrow: false };
      }
      match = /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\(|[A-Za-z_$][\w$]*\s*=>)/.exec(trimmed);
      if (match) {
        const arrow = !/\bfunction\b/.test(trimmed) && /=>/.test(trimmed);
        return { name: match[1], kind: arrow ? 'arrow' : 'function', arrow };
      }
      return null;
    }
    if (classContext) {
      if (/^\s*class\b/.test(trimmed)) return null;
      const firstParen = trimmed.indexOf('(');
      const beforeParen = firstParen >= 0 ? trimmed.slice(0, firstParen) : '';
      if (!beforeParen.includes('=')) {
        const match = /^(?:(?:public|private|protected|static|async|get|set|override|abstract|readonly|declare|accessor|final|native)\s+)*\*?\s*#?([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/.exec(trimmed);
        if (match) {
          return { name: match[1], kind: match[1] === 'constructor' ? 'constructor' : 'method', arrow: false };
        }
      }
      const match = /^(?:(?:public|private|protected|static|readonly|override|declare|abstract)\s+)*#?([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\(|[A-Za-z_$][\w$]*\s*=>)/.exec(trimmed);
      if (match) {
        const arrow = !/\bfunction\b/.test(trimmed) && /=>/.test(trimmed);
        return { name: match[1], kind: arrow ? 'arrow' : 'function', arrow };
      }
      return null;
    }
    return null;
  }
  if (lang === 'go') {
    if (depthBefore !== 0) return null;
    const match = /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/.exec(trimmed);
    if (!match || ignore.has(match[1])) return null;
    return { name: match[1], kind: /^func\s+\(/.test(trimmed) ? 'method' : 'function', arrow: false };
  }
  if (lang === 'rs') {
    if (depthBefore !== 0 && !classContext) return null;
    const match = /^(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(/.exec(trimmed);
    if (!match || ignore.has(match[1])) return null;
    return { name: match[1], kind: classContext ? 'method' : 'function', arrow: false };
  }
  if (lang === 'php') {
    if (depthBefore !== 0 && !classContext) return null;
    const match = /^(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?\s*([A-Za-z_]\w*)\s*\(/.exec(trimmed);
    if (!match || ignore.has(match[1])) return null;
    return { name: match[1], kind: classContext ? 'method' : 'function', arrow: false };
  }
  if (lang === 'sh') {
    if (depthBefore !== 0) return null;
    let match = /^(?:function\s+)?([A-Za-z_][\w]*)\s*\(\s*\)\s*\{?/.exec(trimmed);
    if (match && !ignore.has(match[1])) return { name: match[1], kind: 'function', arrow: false };
    match = /^function\s+([A-Za-z_][\w]*)/.exec(trimmed);
    if (match && !ignore.has(match[1])) return { name: match[1], kind: 'function', arrow: false };
    return null;
  }
  if (lang === 'java' || lang === 'c') {
    if (depthBefore !== 0 && !classContext) return null;
    const keyword = /^(?:(?:public|private|protected|static|async|override|mutating|final|open|sealed|suspend|internal|virtual|extern|inline|constexpr|const|unsafe)\s+)*(?:fun|func)\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)\s*\(/.exec(trimmed);
    if (keyword && !ignore.has(keyword[1])) return { name: keyword[1], kind: classContext ? 'method' : 'function', arrow: false };
    const text = flowCleanHeaderText(trimmed);
    if (!text || text.startsWith('#') || text.startsWith('@')) return null;
    if (/^(?:class|interface|enum|record|object|struct|union|namespace|trait|impl|type|using|import|package|module|extension|export|const|let|var)\b/.test(text)) return null;
    if (/^(?:if|for|foreach|while|switch|catch|else|do|try|finally|synchronized|lock|using)\b/.test(text)) return null;
    const name = flowHeaderNameFromCallLike(text, ignore);
    if (!name) return null;
    if (lang === 'java' && depthBefore === 0) {
      if (!/^(?:fun|func)\b/.test(trimmed) && !/^[A-Za-z_$][\w$<>\[\].?\s]*\s+[A-Za-z_]\w*\s*\(/.test(text)) return null;
    }
    if (!/\(/.test(text)) return null;
    return { name, kind: classContext ? 'method' : 'function', arrow: false };
  }
  return null;
}

function flowFindContainerHeader(maskedLine, lang, path) {
  const trimmed = maskedLine.trim();
  if (!trimmed) return null;
  if (lang === 'js' || lang === 'ts') {
    const named = /(?:^|\s)class\s+(?!extends\b|implements\b)([A-Za-z_$][\w$]*)/.exec(trimmed);
    if (named) return { name: named[1], kind: 'class' };
    if (/(?:^|\s)class(?:\s+extends\b|\s*\{)/.test(trimmed)) {
      const assigned = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/.exec(trimmed);
      if (assigned) return { name: assigned[1], kind: 'class' };
      const base = flowBaseName(path || '').replace(/\.[^.]+$/, '');
      return { name: base || 'AnonymousClass', kind: 'class' };
    }
    return null;
  }
  if (lang === 'java') {
    const match = /(?:^|\s)(class|interface|enum|record|object)\s+([A-Za-z_]\w*)/.exec(trimmed);
    return match ? { name: match[2], kind: match[1] } : null;
  }
  if (lang === 'c') {
    const match = /(?:^|\s)(class|struct|union|namespace)\s+([A-Za-z_]\w*)/.exec(trimmed);
    return match ? { name: match[2], kind: match[1] } : null;
  }
  if (lang === 'php') {
    const match = /(?:^|\s)(class|interface|trait|enum)\s+([A-Za-z_]\w*)/.exec(trimmed);
    return match ? { name: match[2], kind: match[1] } : null;
  }
  if (lang === 'rs') {
    const match = /(?:^|\s)(impl(?:\s*<[^>]*>)?\s+(?:[A-Za-z_]\w*::)*([A-Za-z_]\w*)|trait\s+([A-Za-z_]\w*))/.exec(trimmed);
    return match ? { name: match[2] || match[3], kind: match[1].startsWith('impl') ? 'impl' : 'trait' } : null;
  }
  return null;
}

function flowBuildContainers(maskedLines, scan, lang, path) {
  const containers = [];
  for (let lineIndex = 0; lineIndex < maskedLines.length; lineIndex += 1) {
    const header = flowFindContainerHeader(maskedLines[lineIndex], lang, path);
    if (!header) continue;
    const baseDepth = scan.before[lineIndex] || 0;
    let open = null;
    for (const event of scan.eventsByLine[lineIndex] || []) {
      if (event.ch === '{' && event.depthBefore === baseDepth) {
        open = event;
        break;
      }
    }
    if (!open) {
      const next = flowFindNextNonSpace(maskedLines, lineIndex, 0);
      if (next) {
        const lineNext = maskedLines[next.lineIndex] || '';
        if (lineNext[next.pos] === '{') {
          for (const event of scan.eventsByLine[next.lineIndex] || []) {
            if (event.ch === '{' && event.pos === next.pos) {
              open = event;
              break;
            }
          }
        }
      }
    }
    if (!open || !open.close) continue;
    containers.push({
      name: header.name,
      kind: header.kind || 'class',
      headerLine: lineIndex + 1,
      baseDepth,
      openLine: open.line,
      closeLine: open.close.line,
      closePos: open.close.pos,
    });
  }
  return containers;
}

function flowContainerAt(containers, lineNumber, depthBefore) {
  let found = null;
  for (const item of containers) {
    if (item.kind === 'namespace') continue;
    if (lineNumber > item.headerLine && lineNumber <= item.closeLine && depthBefore === item.baseDepth + 1) {
      if (!found || item.baseDepth >= found.baseDepth) found = item;
    }
  }
  return found;
}

// Braces inside the parameter list are not the body: a default value (`a = {}`), a destructured
// parameter (`{ a, b }`) or a type annotation opens and closes at the header depth. The search
// therefore starts after the closing parenthesis of the parameter list.
function flowFindFunctionBodyOpen(maskedLines, scan, lineIndex, baseDepth, headerPos) {
  let fromLine = lineIndex;
  let fromPos = headerPos;
  const paren = flowFindNextNonSpace(maskedLines, lineIndex, headerPos);
  if (paren && (maskedLines[paren.lineIndex] || '')[paren.pos] === '(') {
    const close = flowFindMatchingParen(maskedLines, paren.lineIndex, paren.pos);
    if (close) {
      fromLine = close.lineIndex;
      fromPos = close.pos + 1;
    }
  }
  const events = scan.eventsByLine[fromLine] || [];
  for (const event of events) {
    if (event.ch === '{' && event.pos >= fromPos && event.depthBefore === baseDepth) return event;
  }
  for (let ahead = fromLine + 1; ahead < Math.min(maskedLines.length, fromLine + 12); ahead += 1) {
    const line = maskedLines[ahead];
    if (!line.trim()) continue;
    if (/;/.test(line) && scan.before[ahead] === baseDepth && !/\{/.test(line)) return null;
    for (const event of scan.eventsByLine[ahead] || []) {
      if (event.ch === '{' && event.depthBefore === baseDepth) return event;
    }
    if (scan.before[ahead] === baseDepth && /\S/.test(line) && !/^[\s,)]*$/.test(line) && !/\{/.test(line) && ahead > fromLine + 3) {
      return null;
    }
  }
  return null;
}

function flowBodyMaskedText(maskedLines, open, close) {
  if (!open || !close) return '';
  const parts = [];
  if (open.line === close.line) {
    parts.push((maskedLines[open.index] || '').slice(open.pos + 1, close.pos));
    return parts.join('\n');
  }
  parts.push((maskedLines[open.index] || '').slice(open.pos + 1));
  for (let line = open.index + 1; line < close.index; line += 1) parts.push(maskedLines[line] || '');
  parts.push((maskedLines[close.index] || '').slice(0, close.pos));
  return parts.join('\n');
}
