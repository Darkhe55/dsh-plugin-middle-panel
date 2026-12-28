// Block scanner for keyword-delimited languages. Ruby and Lua close a block with `end` (Lua's
// `repeat` closes with `until`); shell closes with `fi`, `done` or `esac`. Chain clauses stay
// inside their block and are recorded as branch headers of it, exactly like the clause lines of a
// brace chain.

const FLOW_KEYWORD_RULES = {
  rb: {
    open: /^(?:def|class|module|if|unless|case|while|until|for|begin)\b/,
    doBlock: /\bdo\s*(?:\|[^|]*\|)?\s*$/,
    clause: /^(?:elsif|else|when|rescue|ensure)\b/,
    closes: (text) => (text.match(/(?:^|\s)end\b/g) || []).length,
    until: null,
  },
  lua: {
    open: /^(?:local\s+function|function|if|for|while|repeat|do)\b/,
    doBlock: null,
    clause: /^(?:elseif|else)\b/,
    closes: (text) => (text.match(/(?:^|\s)end\b/g) || []).length,
    until: /^until\b/,
  },
  sh: {
    open: /^(?:if|for|while|until|case)\b/,
    doBlock: null,
    clause: /^(?:elif|else)\b/,
    closes: (text) => (/^(?:fi|done|esac)\b/.test(text) ? 1 : 0),
    until: null,
  },
};

function flowKeywordKind(lang, word) {
  if (lang === 'rb') {
    if (word === 'def' || word === 'class' || word === 'module') return 'subroutine';
    if (word === 'if' || word === 'unless') return 'if';
    if (word === 'case') return 'switch';
    if (word === 'while' || word === 'until' || word === 'for' || word === 'do') return 'loop';
    if (word === 'begin') return 'try';
    if (word === 'elsif') return 'elif';
    if (word === 'else') return 'else';
    if (word === 'when') return 'case';
    if (word === 'rescue') return 'rescue';
    if (word === 'ensure') return 'ensure';
    return '';
  }
  if (lang === 'lua') {
    if (word === 'function') return 'subroutine';
    if (word === 'if') return 'if';
    if (word === 'for' || word === 'while' || word === 'repeat') return 'loop';
    if (word === 'do') return 'block';
    if (word === 'elseif') return 'elif';
    if (word === 'else') return 'else';
    return '';
  }
  if (word === 'if') return 'if';
  if (word === 'for' || word === 'while' || word === 'until') return 'loop';
  if (word === 'case') return 'switch';
  if (word === 'elif') return 'elif';
  if (word === 'else') return 'else';
  return '';
}

// The branch label of a clause: a Ruby `when` keeps its pattern, a shell case arm keeps the
// text before the closing parenthesis.
function flowKeywordPattern(lang, rawTrimmed, word) {
  if (lang === 'rb' && word === 'when') {
    const match = /^when\s+(.+?)(?:\s+then)?\s*$/.exec(rawTrimmed);
    return match ? flowPatternText(match[1]) : '';
  }
  if (lang === 'sh') {
    const match = /^([^()]*)\)\s*(?:;;)?\s*$/.exec(rawTrimmed);
    return match ? flowPatternText(match[1]) : '';
  }
  return '';
}

function flowKeywordBlocks(lines, masked, lang, byLine) {
  const rules = FLOW_KEYWORD_RULES[lang];
  if (!rules) return [];
  const blocks = [];
  const stack = [];
  const record = (block) => {
    if (byLine && !byLine.has(block.headerLine)) return null;
    blocks.push(block);
    return block;
  };
  const closeTop = (lineNumber) => {
    const block = stack.pop();
    if (!block) return;
    block.closeLine = lineNumber;
    block.closePos = 0;
    block.afterLine = lineNumber + 1;
    let bodyEnd = lineNumber - 1;
    while (bodyEnd > block.headerLine && !String(lines[bodyEnd - 1] || '').trim()) bodyEnd -= 1;
    block.bodyEndLine = bodyEnd;
    for (const clause of block.clauses) {
      clause.closeLine = block.closeLine;
      clause.closePos = block.closePos;
      clause.afterLine = block.afterLine;
      clause.bodyEndLine = block.bodyEndLine;
    }
  };
  for (let index = 0; index < masked.length; index += 1) {
    const rawTrimmed = String(lines[index] || '').trim();
    const maskedLine = String(masked[index] || '');
    const trimmed = maskedLine.trim();
    if (!trimmed) continue;
    const lineNumber = index + 1;
    const depth = stack.length;
    const top = stack[stack.length - 1] || null;
    const openMatch = rules.open.exec(trimmed);
    const doBlock = !openMatch && Boolean(rules.doBlock && rules.doBlock.test(trimmed));
    const opens = openMatch || doBlock ? 1 : 0;
    const closes = rules.closes(trimmed);
    const untilClose = Boolean(rules.until && top && top.repeatUntil && rules.until.test(trimmed));
    const clauseMatch = !opens && !closes && !untilClose && rules.clause ? rules.clause.exec(trimmed) : null;
    const word = openMatch ? openMatch[0].trim().split(/\s+/).pop() : doBlock ? 'do' : '';
    const kind = opens ? flowKeywordKind(lang, word) : '';
    const inSwitch = Boolean(top && top.kind === 'switch');
    // A shell case arm (`a|b)`) is a branch of the case block that encloses it.
    if (!opens && !closes && !untilClose && !clauseMatch && inSwitch && lang === 'sh') {
      const pattern = flowKeywordPattern('sh', rawTrimmed, '');
      if (pattern) {
        const arm = record({
          id: 'b' + lineNumber,
          parentId: top.id,
          kind: 'case',
          headerLine: lineNumber,
          headerPos: 0,
          baseDepth: depth,
          bodyStartLine: lineNumber + 1,
          bodyEndLine: 0,
          closeLine: 0,
          closePos: 0,
          afterLine: 0,
          pattern,
          python: false,
          text: trimmed,
        });
        if (arm) top.clauses.push(arm);
        continue;
      }
    }
    if (clauseMatch && top) {
      const clauseWord = clauseMatch[0].trim().split(/\s+/)[0];
      const asArm = inSwitch && clauseWord === 'else';
      const clause = record({
        id: 'b' + lineNumber,
        parentId: top.id,
        kind: asArm ? 'case' : flowKeywordKind(lang, clauseWord),
        headerLine: lineNumber,
        headerPos: 0,
        baseDepth: depth,
        bodyStartLine: lineNumber + 1,
        bodyEndLine: 0,
        closeLine: 0,
        closePos: 0,
        afterLine: 0,
        pattern: asArm ? 'else' : flowKeywordPattern(lang, rawTrimmed, clauseWord),
        python: false,
        text: trimmed,
      });
      if (clause) top.clauses.push(clause);
      continue;
    }
    if (opens && closes) {
      // A one-line block (`if x then y end`) has no body of its own: header and body share the
      // line, so the branch is recorded without a body range.
      record({
        id: 'b' + lineNumber,
        kind,
        singleLine: true,
        headerLine: lineNumber,
        headerPos: 0,
        baseDepth: depth,
        bodyStartLine: lineNumber,
        bodyEndLine: lineNumber,
        closeLine: lineNumber,
        closePos: maskedLine.length,
        afterLine: 0,
        pattern: '',
        python: false,
        text: trimmed,
      });
      for (let extra = closes - opens; extra > 0; extra -= 1) closeTop(lineNumber);
      continue;
    }
    for (let count = closes + (untilClose ? 1 : 0); count > 0; count -= 1) closeTop(lineNumber);
    if (opens) {
      const block = {
        id: 'b' + lineNumber,
        kind,
        headerLine: lineNumber,
        headerPos: 0,
        baseDepth: depth,
        bodyStartLine: lineNumber + 1,
        bodyEndLine: 0,
        closeLine: 0,
        closePos: 0,
        afterLine: 0,
        pattern: '',
        python: false,
        text: trimmed,
        clauses: [],
        repeatUntil: lang === 'lua' && word === 'repeat',
        noFallthrough: kind === 'switch',
      };
      stack.push(block);
      record(block);
    }
  }
  // A block that is never closed still describes the rest of the file.
  while (stack.length) closeTop(masked.length + 1);
  return blocks;
}
