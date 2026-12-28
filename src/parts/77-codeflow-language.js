// Language registry, comment/string masking and call-site extraction.
// Every function preserves source positions or returns plain data; nothing here touches the DOM.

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
  const raw = flowSlashPath(path);
  const base = flowBaseName(raw).toLowerCase();
  if (base === 'dockerfile' || base === 'makefile') return 'sh';
  const match = /\.([a-z0-9]+)$/i.exec(raw);
  if (!match) return '';
  return FLOW_LANG_BY_EXT[match[1].toLowerCase()] || '';
}

const FLOW_JS_SYNTAX = { line: ['//'], blocks: [['/*', '*/']], quotes: ['"', "'", '`'], multiline: ['`'] };
const FLOW_C_STYLE_SYNTAX = { line: ['//'], blocks: [['/*', '*/']], quotes: ['"', "'"], multiline: [] };
const FLOW_SYNTAX = {
  js: FLOW_JS_SYNTAX,
  ts: FLOW_JS_SYNTAX,
  py: { line: ['#'], blocks: [], quotes: ['"', "'"], multiline: ['"""', "'''"] },
  rs: FLOW_C_STYLE_SYNTAX,
  go: { line: ['//'], blocks: [['/*', '*/']], quotes: ['"', "'", '`'], multiline: ['`'] },
  java: FLOW_C_STYLE_SYNTAX,
  c: FLOW_C_STYLE_SYNTAX,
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

// Comment-only view of the source: comments become spaces, string literals stay. A line that is
// blank in this view carries no code, which separates a real comment from a line that is only a
// string literal (both are blank in the fully masked view).
function flowCommentMaskedLines(lines, lang) {
  const lex = flowLexer(lang);
  lex.quotes = [];
  lex.multiline = [];
  const out = [];
  for (let i = 0; i < lines.length; i += 1) out.push(flowMaskLine(lines[i], lex));
  return out;
}

function flowMaskedLines(lines, lang) {
  const lex = flowLexer(lang);
  const out = [];
  for (let i = 0; i < lines.length; i += 1) out.push(flowMaskLine(lines[i], lex));
  return out;
}

const FLOW_KEYWORDS = new Set(
  'if else for foreach while do switch case default catch finally try throw throws return break continue function def fn func fun class interface struct enum record impl trait use import package from require include new delete typeof instanceof in of void static public private protected internal sealed abstract virtual override async await yield typeof let const var true false null nil this self super sizeof goto lambda where with as is not and or'.split(' '),
);

const FLOW_EXTRA_CALL_IGNORE = {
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
const FLOW_CALL_IGNORE_CACHE = new Map();
const FLOW_JS_CALL_IGNORE = new Set(
  'if else for while do switch case catch finally try throw return break continue function new typeof instanceof in of void delete await yield super this'.split(' '),
);

// Header recognition runs once per source line, so keep the language-specific keyword set cached
// instead of rebuilding it on every call.
function flowCallIgnore(lang) {
  const cached = FLOW_CALL_IGNORE_CACHE.get(lang);
  if (cached) return cached;
  if (lang === 'js' || lang === 'ts') {
    FLOW_CALL_IGNORE_CACHE.set(lang, FLOW_JS_CALL_IGNORE);
    return FLOW_JS_CALL_IGNORE;
  }
  const set = new Set(FLOW_KEYWORDS);
  for (const word of FLOW_EXTRA_CALL_IGNORE[lang] || []) set.add(word);
  FLOW_CALL_IGNORE_CACHE.set(lang, set);
  return set;
}

// Extract call-like identifiers from masked code. Dotted calls are marked so that only a
// same-class method can resolve as an edge; this avoids wiring every obj.log() to a local log().
function flowCollectCalls(maskedText, lang) {
  const ignore = flowCallIgnore(lang);
  const text = String(maskedText || '');
  const calls = [];
  const seen = new Set();
  const re = /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
  let match;
  while ((match = re.exec(text))) {
    const name = match[1];
    if (ignore.has(name)) continue;
    let dotted = false;
    let receiver = '';
    let cursor = match.index - 1;
    while (cursor >= 0 && /\s/.test(text[cursor])) cursor -= 1;
    if (cursor >= 0 && text[cursor] === '.') {
      dotted = true;
      cursor -= 1;
      while (cursor >= 0 && /[\s?]/.test(text[cursor])) cursor -= 1;
      const end = cursor;
      while (cursor >= 0 && /[A-Za-z0-9_$]/.test(text[cursor])) cursor -= 1;
      receiver = text.slice(cursor + 1, end + 1);
    }
    const key = (dotted ? (receiver || '?') + '.' : '') + name;
    if (seen.has(key)) continue;
    seen.add(key);
    calls.push({ name, dotted, receiver });
  }
  return calls;
}
