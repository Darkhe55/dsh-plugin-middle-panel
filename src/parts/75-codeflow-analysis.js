// Code-flow analysis core: language detection, comment/string masking, function discovery,
// cross-file module dependencies and line-level control-flow approximation. Pure functions only.

const FLOW_LANG_BY_EXT = {
  js: 'js', jsx: 'js', mjs: 'js', cjs: 'js',
  ts: 'ts', tsx: 'ts', mts: 'ts', cts: 'ts',
  py: 'py', pyw: 'py', pyi: 'py',
  rs: 'rs',
  go: 'go',
  java: 'java', kt: 'java', kts: 'java', scala: 'java', groovy: 'java', swift: 'java', dart: 'java',
  c: 'c', h: 'c', cc: 'c', cpp: 'c', cxx: 'c', hpp: 'c', hh: 'c', hxx: 'c', cs: 'c', m: 'c', mm: 'c',
  php: 'php',
  rb: 'rb',
  lua: 'lua',
  sh: 'sh', bash: 'sh', zsh: 'sh', fish: 'sh', ps1: 'sh', psm1: 'sh', bat: 'sh', cmd: 'sh',
};

function flowLangOf(path) {
  const raw = String(path || '');
  const base = raw.split('/').pop().toLowerCase();
  if (base === 'dockerfile' || base === 'makefile') return 'sh';
  const match = /\.([a-z0-9]+)$/i.exec(raw);
  if (!match) return '';
  return FLOW_LANG_BY_EXT[match[1].toLowerCase()] || '';
}

const FLOW_SYNTAX = {
  js: { line: ['//'], blocks: [['/*', '*/']], quotes: ['"', "'", '`'], multiline: ['`'] },
  ts: { line: ['//'], blocks: [['/*', '*/']], quotes: ['"', "'", '`'], multiline: ['`'] },
  py: { line: ['#'], blocks: [], quotes: ['"', "'"], multiline: ['"""', "'''"] },
  rs: { line: ['//'], blocks: [['/*', '*/']], quotes: ['"', "'"], multiline: [] },
  go: { line: ['//'], blocks: [['/*', '*/']], quotes: ['"', "'", '`'], multiline: ['`'] },
  java: { line: ['//'], blocks: [['/*', '*/']], quotes: ['"', "'"], multiline: [] },
  c: { line: ['//'], blocks: [['/*', '*/']], quotes: ['"', "'"], multiline: [] },
  php: { line: ['//', '#'], blocks: [['/*', '*/']], quotes: ['"', "'"], multiline: [] },
  rb: { line: ['#'], blocks: [], quotes: ['"', "'"], multiline: [] },
  lua: { line: ['--'], blocks: [['--[[', ']]']], quotes: ['"', "'"], multiline: [] },
  sh: { line: ['#'], blocks: [], quotes: ['"', "'"], multiline: [] },
};

function flowLexer(lang) {
  const syntax = FLOW_SYNTAX[lang] || FLOW_SYNTAX.js;
  return {
    line: syntax.line,
    blocks: syntax.blocks.slice().sort((a, b) => b[0].length - a[0].length),
    quotes: syntax.quotes,
    multiline: syntax.multiline,
    blockClose: null,
    quoteClose: null,
    quoteIsMultiline: false,
  };
}

// Mask comments and string literals while preserving line length. Positions stay valid for
// brace/header matching, and regexes cannot be fooled by code inside a string.
function flowMaskLine(rawLine, lex) {
  const line = String(rawLine || '');
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (lex.blockClose) {
      const at = line.indexOf(lex.blockClose, i);
      if (at === -1) {
        out += ' '.repeat(line.length - i);
        break;
      }
      const end = at + lex.blockClose.length;
      out += ' '.repeat(end - i);
      i = end;
      lex.blockClose = null;
      continue;
    }
    if (lex.quoteClose) {
      let j = i;
      let closed = false;
      if (lex.quoteIsMultiline) {
        while (j < line.length) {
          if (line[j] === '\\') {
            j += 2;
            continue;
          }
          if (line.startsWith(lex.quoteClose, j)) {
            j += lex.quoteClose.length;
            closed = true;
            break;
          }
          j += 1;
        }
        if (!closed) j = line.length;
        out += ' '.repeat(j - i);
        i = j;
        if (closed) lex.quoteClose = null;
        continue;
      }
      j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === lex.quoteClose) {
          j += 1;
          break;
        }
        j += 1;
      }
      out += ' '.repeat(Math.min(j, line.length) - i);
      i = Math.min(j, line.length);
      lex.quoteClose = null;
      continue;
    }
    let startedBlock = false;
    for (const pair of lex.blocks) {
      if (line.startsWith(pair[0], i)) {
        lex.blockClose = pair[1];
        out += ' '.repeat(pair[0].length);
        i += pair[0].length;
        startedBlock = true;
        break;
      }
    }
    if (startedBlock) continue;
    let comment = null;
    for (const marker of lex.line) {
      if (line.startsWith(marker, i)) {
        comment = marker;
        break;
      }
    }
    if (comment) {
      out += ' '.repeat(line.length - i);
      break;
    }
    let startedQuote = false;
    for (const delim of lex.quotes) {
      if (!line.startsWith(delim, i)) continue;
      const multiline = lex.multiline.includes(delim);
      let j = i + delim.length;
      let closed = false;
      while (j < line.length) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line.startsWith(delim, j)) {
          j += delim.length;
          closed = true;
          break;
        }
        j += 1;
      }
      if (!closed) j = line.length;
      out += ' '.repeat(Math.min(j, line.length) - i);
      i = Math.min(j, line.length);
      if (!closed && multiline) {
        lex.quoteClose = delim;
        lex.quoteIsMultiline = true;
      }
      startedQuote = true;
      break;
    }
    if (startedQuote) continue;
    out += line[i];
    i += 1;
  }
  return out;
}

function flowMaskedLines(lines, lang) {
  const lex = flowLexer(lang);
  const out = [];
  for (let i = 0; i < lines.length; i += 1) out.push(flowMaskLine(lines[i], lex));
  return out;
}

function flowIndentOf(line) {
  let width = 0;
  const text = String(line || '');
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === ' ') width += 1;
    else if (text[i] === '\t') width += 4;
    else break;
  }
  return width;
}

const FLOW_KEYWORDS = new Set(
  'if else for foreach while do switch case default catch finally try throw throws return break continue function def fn func fun class interface struct enum record impl trait use import package from require include new delete typeof instanceof in of void static public private protected internal sealed abstract virtual override async await yield typeof let const var true false null nil this self super sizeof goto lambda where with as is not and or'.split(' '),
);

function flowCallIgnore(lang) {
  const set = new Set(FLOW_KEYWORDS);
  const extra = {
    js: 'console require import export from default get set'.split(' '),
    ts: 'console require import export from default get set interface type enum declare namespace readonly public private protected abstract implements'.split(' '),
    py: 'print self len range str int float list dict tuple set super'.split(' '),
    go: 'make new append len cap copy delete panic recover print println'.split(' '),
    rs: 'println format vec vec panic matches assert Some None Ok Err'.split(' '),
    java: 'System out println print String Integer Long Double'.split(' '),
    c: 'printf scanf cout cin std vector string'.split(' '),
    php: 'echo print isset unset empty'.split(' '),
    rb: 'puts print p require_relative'.split(' '),
    lua: 'print require pairs ipairs'.split(' '),
    sh: 'echo printf read test source'.split(' '),
  };
  for (const word of extra[lang] || []) set.add(word);
  return set;
}

// Extract call-like identifiers from masked code. Dotted calls are marked so that only a
// same-class method can resolve as an edge; this avoids wiring every obj.log() to a local log().
function flowCollectCalls(maskedText, lang) {
  const ignore = flowCallIgnore(lang);
  const calls = [];
  const seen = new Set();
  const re = /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
  let match;
  while ((match = re.exec(String(maskedText || '')))) {
    const name = match[1];
    if (ignore.has(name)) continue;
    let dotted = false;
    for (let i = match.index - 1; i >= 0; i -= 1) {
      if (/\s/.test(maskedText[i])) continue;
      dotted = maskedText[i] === '.';
      break;
    }
    const key = (dotted ? '.' : '') + name;
    if (seen.has(key)) continue;
    seen.add(key);
    calls.push({ name, dotted });
  }
  return calls;
}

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
        return { name: match[1] || 'default', kind: match[1] ? 'function' : 'function', arrow: false };
      }
      match = /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\(|[A-Za-z_$][\w$]*\s*=>)/.exec(trimmed);
      if (match) {
        if (ignore.has(match[1])) return null;
        const arrow = !/\bfunction\b/.test(trimmed) && /=>/.test(trimmed);
        return { name: match[1], kind: arrow ? 'arrow' : 'function', arrow };
      }
      return null;
    }
    if (depthBefore === 1 && classContext) {
      if (/^\s*class\b/.test(trimmed)) return null;
      const firstParen = trimmed.indexOf('(');
      const beforeParen = firstParen >= 0 ? trimmed.slice(0, firstParen) : '';
      if (!beforeParen.includes('=')) {
        let match = /^(?:(?:public|private|protected|static|async|get|set|override|abstract|readonly|declare|accessor|final|native)\s+)*\*?\s*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/.exec(trimmed);
        if (match && !ignore.has(match[1])) {
          return { name: match[1], kind: match[1] === 'constructor' ? 'constructor' : 'method', arrow: false };
        }
      }
      const match = /^(?:(?:public|private|protected|static|readonly|override|declare|abstract)\s+)*([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\(|[A-Za-z_$][\w$]*\s*=>)/.exec(trimmed);
      if (match && !ignore.has(match[1])) {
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

function flowFindContainerHeader(maskedLine, lang) {
  const trimmed = maskedLine.trim();
  if (!trimmed) return null;
  if (lang === 'js' || lang === 'ts') {
    const match = /(?:^|\s)class\s+([A-Za-z_$][\w$]*)/.exec(trimmed);
    return match ? { name: match[1] } : null;
  }
  if (lang === 'java') {
    const match = /(?:^|\s)(?:class|interface|enum|record|object)\s+([A-Za-z_]\w*)/.exec(trimmed);
    return match ? { name: match[1] } : null;
  }
  if (lang === 'c') {
    const match = /(?:^|\s)(?:class|struct|union|namespace)\s+([A-Za-z_]\w*)/.exec(trimmed);
    return match ? { name: match[1] } : null;
  }
  if (lang === 'php') {
    const match = /(?:^|\s)(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/.exec(trimmed);
    return match ? { name: match[1] } : null;
  }
  if (lang === 'rs') {
    const match = /(?:^|\s)(?:impl(?:\s*<[^>]*>)?\s+(?:[A-Za-z_]\w*::)*([A-Za-z_]\w*)|trait\s+([A-Za-z_]\w*))/.exec(trimmed);
    return match ? { name: match[1] || match[2] } : null;
  }
  return null;
}

function flowBuildContainers(maskedLines, scan, lang) {
  const containers = [];
  for (let lineIndex = 0; lineIndex < maskedLines.length; lineIndex += 1) {
    const header = flowFindContainerHeader(maskedLines[lineIndex], lang);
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
    if (lineNumber > item.headerLine && lineNumber <= item.closeLine && depthBefore === item.baseDepth + 1) {
      if (!found || item.baseDepth >= found.baseDepth) found = item;
    }
  }
  return found;
}

function flowFindFunctionBodyOpen(maskedLines, scan, lineIndex, baseDepth, headerPos) {
  const events = scan.eventsByLine[lineIndex] || [];
  for (const event of events) {
    if (event.ch === '{' && event.pos >= headerPos && event.depthBefore === baseDepth) return event;
  }
  for (let ahead = lineIndex + 1; ahead < Math.min(maskedLines.length, lineIndex + 12); ahead += 1) {
    const line = maskedLines[ahead];
    if (!line.trim()) continue;
    if (/;/.test(line) && scan.before[ahead] === baseDepth && !/\{/.test(line)) return null;
    for (const event of scan.eventsByLine[ahead] || []) {
      if (event.ch === '{' && event.depthBefore === baseDepth) return event;
    }
    if (scan.before[ahead] === baseDepth && /\S/.test(line) && !/^[\s,)]*$/.test(line) && !/\{/.test(line) && ahead > lineIndex + 3) {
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

function flowLinkFunctionNodes(nodes, lang) {
  const byName = new Map();
  for (const node of nodes) {
    if (node.kind === 'top' || node.synthetic) continue;
    if (!byName.has(node.name)) byName.set(node.name, []);
    byName.get(node.name).push(node);
  }
  const edges = [];
  const seen = new Set();
  const add = (from, to) => {
    const key = from.id + '>' + to.id;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ id: 'call:' + from.id + '>' + to.id, from: from.id, to: to.id, kind: 'call' });
  };
  for (const node of nodes) {
    if (node.kind === 'top' || node.synthetic) continue;
    for (const call of node.calls || []) {
      const candidates = byName.get(call.name) || [];
      if (!candidates.length) continue;
      let targets = candidates;
      const sameClass = candidates.filter((item) => item.className && node.className && item.className === node.className);
      if (sameClass.length) targets = sameClass;
      else if (call.dotted) {
        const methods = candidates.filter((item) => item.kind === 'method' || item.kind === 'constructor');
        if (methods.length !== 1) continue;
        targets = methods;
      }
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
  const containers = flowBuildContainers(masked, scan, lang);
  const nodes = [];
  const seen = new Set();
  for (let lineIndex = 0; lineIndex < masked.length; lineIndex += 1) {
    const depthBefore = scan.before[lineIndex] || 0;
    if (depthBefore > 1) continue;
    const classContext = flowContainerAt(containers, lineIndex + 1, depthBefore);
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
  if (!nodes.length) {
    const top = flowTopNode(allLines, labels, path);
    top.calls = flowCollectCalls(masked.join('\n'), lang);
    return { nodes: [top], edges: [] };
  }
  return { nodes, edges: flowLinkFunctionNodes(nodes, lang) };
}

function flowAnalyzeFunctionsPython(lines, masked, labels, path) {
  const nodes = [];
  const defs = [];
  const classes = [];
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
      continue;
    }
    while (defs.length && defs[defs.length - 1].indent >= indent) closeDef(defs.pop());
    while (classes.length && classes[classes.length - 1].indent >= indent) classes.pop();
    const trimmed = maskedLine.trim();
    let match = /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(trimmed);
    if (match) {
      const className = classes.length ? classes[classes.length - 1].name : undefined;
      const startLine = flowLeadingStart(lines, index + 1, 'py');
      const def = { name: match[1], indent, headerLine: index + 1, startLine, lastLine: index + 1, className };
      defs.push(def);
      continue;
    }
    match = /^class\s+([A-Za-z_]\w*)/.exec(trimmed);
    if (match) {
      classes.push({ name: match[1], indent });
      continue;
    }
    for (const def of defs) if (indent > def.indent) def.lastLine = index + 1;
    lastCodeLine = index + 1;
  }
  while (defs.length) closeDef(defs.pop());
  nodes.sort((a, b) => a.headerLine - b.headerLine);
  if (!nodes.length) {
    const top = flowTopNode(lines, labels, path);
    top.calls = flowCollectCalls(masked.join('\n'), 'py');
    return { nodes: [top], edges: [] };
  }
  return { nodes, edges: flowLinkFunctionNodes(nodes, 'py') };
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
  if (!nodes.length) {
    const top = flowTopNode(lines, labels, path);
    top.calls = flowCollectCalls(masked.join('\n'), lang);
    return { nodes: [top], edges: [] };
  }
  return { nodes, edges: flowLinkFunctionNodes(nodes, lang) };
}

function flowImportSpecifiers(lines, lang) {
  const specs = [];
  const all = [];
  const add = (value) => {
    const clean = String(value || '').trim();
    if (clean && !all.includes(clean)) {
      all.push(clean);
      specs.push(clean);
    }
  };
  let inGoBlock = false;
  let inImportBlock = false;
  for (const raw of lines) {
    const line = String(raw || '');
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('#') || trimmed.startsWith('--')) {
      if (lang === 'sh' && /^\s*#/.test(line)) continue;
      if (lang === 'go' || lang === 'rust') continue;
      if (lang === 'py' && trimmed.startsWith('#')) continue;
      if (!trimmed) continue;
    }
    if (lang === 'js' || lang === 'ts') {
      let match = /^\s*import\s+['"]([^'"]+)['"]/.exec(line);
      if (match) add(match[1]);
      for (const m of line.matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]/g)) add(m[1]);
      for (const m of line.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) add(m[1]);
      continue;
    }
    if (lang === 'py') {
      let match = /^\s*from\s+([.A-Za-z_][\w.]*)\s+import\s+(.+)$/.exec(line);
      if (match) {
        const moduleName = match[1];
        if (/^\.+$/.test(moduleName)) {
          for (const part of match[2].split(',')) {
            const name = part.trim().split(/\s+as\s+/)[0].trim();
            if (/^[A-Za-z_]\w*$/.test(name)) add(moduleName + name);
          }
        } else add(moduleName);
      }
      match = /^\s*import\s+(.+)$/.exec(line);
      if (match) for (const part of match[1].split(',')) add(part.trim().split(/\s+as\s+/)[0].trim());
      continue;
    }
    if (lang === 'go') {
      if (/^\s*import\s*\(/.test(line)) {
        inGoBlock = true;
        continue;
      }
      if (inGoBlock) {
        if (/^\s*\)/.test(line)) {
          inGoBlock = false;
          continue;
        }
        const match = /"([^"]+)"/.exec(line);
        if (match) add(match[1]);
        continue;
      }
      const match = /^\s*import\s+(?:\w+\s+)?"([^"]+)"/.exec(line);
      if (match) add(match[1]);
      continue;
    }
    if (lang === 'rs') {
      let match = /^\s*use\s+([^;]+);/.exec(line);
      if (match) add(match[1]);
      match = /^\s*(?:pub\s+)?mod\s+(\w+)\s*;/.exec(line);
      if (match) add('./' + match[1]);
      continue;
    }
    if (lang === 'c') {
      const match = /^\s*#include\s*[<"]([^>"]+)[>"]/.exec(line);
      if (match) add(match[1]);
      continue;
    }
    if (lang === 'java') {
      const match = /^\s*import\s+(?:static\s+)?([^;]+);/.exec(line);
      if (match) add(match[1]);
      continue;
    }
    if (lang === 'php') {
      for (const m of line.matchAll(/(?:require|include)(?:_once)?\s*\(?\s*['"]([^'"]+)['"]/g)) add(m[1]);
      continue;
    }
    if (lang === 'rb') {
      for (const m of line.matchAll(/require(?:_relative)?\s*\(?\s*['"]([^'"]+)['"]/g)) add(m[1]);
      continue;
    }
    if (lang === 'lua') {
      for (const m of line.matchAll(/require\s*\(?\s*['"]([^'"]+)['"]/g)) add(m[1]);
      continue;
    }
    if (lang === 'sh') {
      const match = /^\s*(?:source|\.)\s+([^\s;]+)/.exec(line);
      if (match) add(match[1].replace(/^['"]|['"]$/g, ''));
    }
  }
  return specs;
}

function flowRelativeNormalize(fromPath, specifier) {
  const source = String(fromPath || '').replace(/\\/g, '/');
  const dir = source.includes('/') ? source.slice(0, source.lastIndexOf('/')) : '';
  const parts = (dir ? dir.split('/') : []).concat(String(specifier || '').replace(/\\/g, '/').split('/'));
  const out = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

function flowStripExtension(value) {
  return String(value || '').replace(/\.(?:[A-Za-z0-9]+)$/i, '');
}

function flowResolveModuleSpecifier(specifier, fromPath, files) {
  let clean = String(specifier || '').trim().replace(/\\/g, '/');
  if (!clean) return '';
  const byRelative = new Map();
  const byBase = new Map();
  for (const file of files) {
    const rel = String(file.path || '');
    const noExt = flowStripExtension(rel);
    byRelative.set(noExt, rel);
    const base = flowStripExtension(rel.split('/').pop());
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(rel);
  }
  if (clean.startsWith('.')) {
    const rel = flowRelativeNormalize(fromPath, clean);
    if (byRelative.has(rel)) return byRelative.get(rel);
    if (byRelative.has(rel + '/index')) return byRelative.get(rel + '/index');
    const stripped = flowStripExtension(rel);
    if (byRelative.has(stripped)) return byRelative.get(stripped);
    return '';
  }
  if (clean.includes('::')) {
    const parts = clean.split('::');
    const last = flowStripExtension(parts[parts.length - 1]);
    const candidates = byBase.get(last) || [];
    if (candidates.length === 1) return candidates[0];
  }
  const base = flowStripExtension(clean.split('/').pop().split('.').pop());
  const candidates = byBase.get(base) || [];
  if (candidates.length === 1) return candidates[0];
  return '';
}

function flowAnalyzeModule(files, activePath, labels) {
  const modules = files.map((file) => {
    const lang = flowLangOf(file.path);
    const lines = String(file.text || '').split('\n');
    const analysis = flowAnalyzeFunctions(lines, lang || 'js', labels, file.path);
    return { path: file.path, text: file.text, lang, lines, analysis, imports: flowImportSpecifiers(lines, lang) };
  });
  const nodes = modules.map((module) => {
    const functions = module.analysis.nodes.filter((node) => node.kind !== 'top' && !node.synthetic);
    return {
      id: 'mod:' + module.path,
      kind: 'module',
      name: module.path.split('/').pop(),
      label: module.path.split('/').pop(),
      path: module.path,
      startLine: 1,
      endLine: Math.max(1, module.lines.length),
      code: module.text,
      functions,
      imports: module.imports,
      active: module.path === activePath,
      synthetic: false,
    };
  });
  const byPath = new Map(nodes.map((node) => [node.path, node]));
  const edges = [];
  const seen = new Set();
  const add = (from, to, kind) => {
    if (!from || !to || from === to) return;
    const key = from + '>' + to;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ id: 'mod:' + key, from: 'mod:' + from, to: 'mod:' + to, kind });
  };
  for (const module of modules) {
    const source = module.path;
    for (const specifier of module.imports) {
      const target = flowResolveModuleSpecifier(specifier, source, modules);
      if (target && byPath.has(target)) add(source, target, 'import');
    }
  }
  // Cross-file call edges: a call that resolves to exactly one other module is a dependency.
  const definitions = new Map();
  for (const module of modules) {
    for (const fn of module.analysis.nodes) {
      if (fn.kind === 'top' || fn.synthetic) continue;
      if (!definitions.has(fn.name)) definitions.set(fn.name, new Map());
      const map = definitions.get(fn.name);
      map.set(module.path, true);
    }
  }
  for (const module of modules) {
    const imported = new Set();
    for (const edge of edges) {
      if (edge.from === 'mod:' + module.path) imported.add(edge.to.slice(4));
    }
    for (const fn of module.analysis.nodes) {
      if (fn.kind === 'top' || fn.synthetic) continue;
      for (const call of fn.calls || []) {
        if (call.dotted) continue;
        const owners = definitions.get(call.name);
        if (!owners) continue;
        const others = [...owners.keys()].filter((item) => item !== module.path);
        if (!others.length) continue;
        let target = '';
        if (others.length === 1) target = others[0];
        else {
          const preferred = others.filter((item) => imported.has(item));
          if (preferred.length === 1) target = preferred[0];
        }
        if (target) add(module.path, target, 'call');
      }
    }
  }
  return { nodes, edges };
}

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
  const edgeKey = (from, to, kind) => from + '>' + to + '>' + (kind || '');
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
      if (kind === 'if' || kind === 'elif' || kind === 'loop' || kind === 'switch' || kind === 'catch') {
        const nextChar = flowFindNextNonSpace(masked, lineIndex, cursor);
        if (!nextChar) continue;
        if ((masked[nextChar.lineIndex] || '')[nextChar.pos] !== '(') continue;
        const closeParen = flowFindMatchingParen(masked, nextChar.lineIndex, nextChar.pos);
        if (!closeParen) continue;
        cursor = closeParen.pos + 1;
        endPos = cursor;
        var braceLine = closeParen.lineIndex;
        var bracePos = cursor;
      } else {
        var braceLine = lineIndex;
        var bracePos = cursor;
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
