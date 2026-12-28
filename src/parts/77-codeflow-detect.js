// Content-first language detection: fingerprints, shebang markers and the extension fallback.
// Pure analysis; the registry and masking helpers live in 77-codeflow-language.js.
function flowExtOf(path) {
  const match = /\.([A-Za-z0-9]+)$/.exec(flowSlashPath(path));
  return match ? match[1].toLowerCase() : '';
}

// ---------------- content-first language detection ----------------
// The extension is only a hint: Python saved as "x.c" must still be read as Python. Detection
// scores language-specific fingerprints over a bounded sample and overrides the extension only
// when the evidence is strong, clearly ahead of the runner-up and backed by a distinctive hit.

const FLOW_LANG_FAMILY = {
  js: 'brace', ts: 'brace', c: 'brace', java: 'brace', go: 'brace', rs: 'brace', php: 'brace',
  py: 'indent', rb: 'end', lua: 'end', sh: 'shell',
};
const FLOW_LANG_NAMES = {
  js: 'JavaScript', ts: 'TypeScript', py: 'Python', rs: 'Rust', go: 'Go', java: 'Java', c: 'C/C++', php: 'PHP', rb: 'Ruby', lua: 'Lua', sh: 'Shell',
};
// A language whose fingerprints are a superset of another one: an exact tie means the base.
const FLOW_LANG_BASE = { ts: 'js' };
const FLOW_LANG_VARIANTS = { js: ['ts'], ts: ['js'] };

const FLOW_SHEBANG_LANGS = [
  [/\b(?:ts-node|tsx)\b/, 'ts'],
  [/\bpython[0-9.]*\b/, 'py'],
  [/\b(?:node|nodejs|deno|bun)\b/, 'js'],
  [/\b(?:bash|zsh|dash|ksh|fish|sh)\b/, 'sh'],
  [/\blua(?:jit)?\b/, 'lua'],
  [/\bruby\b/, 'rb'],
  [/\bphp\b/, 'php'],
];

// Each feature adds w to every listed language, at most cap times per file. "strong" marks a hit
// that is distinctive enough for the language to be trusted on its own.
const FLOW_LANG_FEATURES = [
  { langs: ['py'], w: 3, strong: true, re: /^(?:async\s+)?def\s+[A-Za-z_]\w*\s*\(/ },
  { langs: ['py'], w: 3, strong: true, re: /^class\s+[A-Za-z_]\w*\s*(?:\([^)]*\))?\s*:/ },
  { langs: ['py'], w: 3, strong: true, re: /^(?:from\s+[.\w]+\s+import\b|import\s+[.\w]+)/ },
  { langs: ['py'], w: 3, strong: true, re: /^(?:elif|except|finally)\b/ },
  { langs: ['py'], w: 3, strong: true, re: /\bself\.\w/ },
  { langs: ['py'], w: 3, strong: true, re: /\b__name__\b|\b__init__\b/ },
  { langs: ['py'], w: 2, strong: true, re: /\bprint\s*\(/ },
  { langs: ['py'], w: 2, strong: false, re: /\b(?:None|True|False)\b/ },
  { langs: ['py'], w: 1, strong: false, cap: 3, re: /:\s*(?:#.*)?$/ },
  { langs: ['js', 'ts'], w: 2, strong: false, re: /\bfunction\s*\*?\s*[A-Za-z_$][\w$]*\s*\(/ },
  { langs: ['js', 'ts'], w: 2, strong: false, re: /\b(?:const|let|var)\s+[A-Za-z_$]/ },
  { langs: ['js', 'ts'], w: 2, strong: true, re: /=>\s*[{(\w]/ },
  { langs: ['js', 'ts'], w: 3, strong: true, re: /\brequire\s*\(\s*['"]/ },
  { langs: ['js', 'ts'], w: 3, strong: true, re: /^import\s+.*\bfrom\s+['"]|^import\s+['"]/ },
  { langs: ['js', 'ts'], w: 3, strong: true, re: /\bexport\s+(?:default|const|let|function|class|async|\{)/ },
  { langs: ['js', 'ts'], w: 3, strong: true, re: /\bconsole\.(?:log|error|warn|info)\s*\(/ },
  { langs: ['js', 'ts'], w: 3, strong: true, re: /[^=!<>]==[^=]|[^=!]!==[^=]/ },
  { langs: ['js', 'ts'], w: 2, strong: true, re: /\?\.\w|\?\?/ },
  { langs: ['js', 'ts'], w: 3, strong: true, re: /\x60[^\x60]*\$\{/ },
  { langs: ['js', 'ts'], w: 2, strong: true, re: /\b(?:document|window|localStorage)\./ },
  { langs: ['js', 'ts'], w: 2, strong: false, re: /\b(?:undefined|NaN)\b/ },
  { langs: ['js', 'ts'], w: 1, strong: false, re: /\b(?:async|await)\b/ },
  { langs: ['ts'], w: 3, strong: true, re: /^(?:export\s+)?(?:declare\s+)?(?:interface|type)\s+[A-Za-z_$][\w$]*/ },
  { langs: ['ts'], w: 3, strong: true, re: /^(?:export\s+)?(?:const\s+)?enum\s+[A-Z]\w*/ },
  { langs: ['ts'], w: 3, strong: true, re: /\bimplements\s+[A-Z]\w*/ },
  { langs: ['ts'], w: 3, strong: true, re: /\breadonly\s+[A-Za-z_$]/ },
  { langs: ['ts'], w: 3, strong: true, re: /:\s*(?:string|number|boolean|void|any|unknown|never|Record<|Array<|Promise<|Map<|Set<)\b/ },
  { langs: ['ts'], w: 2, strong: true, re: /\bas\s+(?:const|[A-Z]\w*)/ },
  { langs: ['ts'], w: 3, strong: true, re: /\bsatisfies\b|\bkeyof\b|\binfer\b/ },
  { langs: ['ts'], w: 2, strong: true, re: /^(?:public|private|protected)\s+(?:readonly\s+)?\w/ },
  { langs: ['ts'], w: 2, strong: true, re: /\bdeclare\s+(?:const|function|module|global|namespace)\b/ },
  { langs: ['c'], w: 3, strong: true, re: /^#include\s*[<"]/ },
  { langs: ['c'], w: 3, strong: true, re: /^#define\s+\w/ },
  { langs: ['c'], w: 3, strong: true, re: /\b(?:struct|typedef|union)\s+\w/ },
  { langs: ['c'], w: 2, strong: true, re: /\b(?:printf|scanf|puts|gets|malloc|free|memcpy|strlen)\s*\(/ },
  { langs: ['c'], w: 2, strong: false, re: /\b(?:unsigned|signed|size_t|NULL)\b/ },
  { langs: ['c'], w: 2, strong: false, re: /\bsizeof\s*\(/ },
  { langs: ['c'], w: 1, strong: false, re: /\b(?:int|char|float|double|void)\s+\*?\s*\w+\s*\(/ },
  { langs: ['java'], w: 3, strong: true, re: /\bpublic\s+(?:static\s+)?(?:final\s+)?(?:class|interface|enum|record)\s+[A-Z]\w*/ },
  { langs: ['java'], w: 3, strong: true, re: /\bpublic\s+static\s+void\s+main\s*\(/ },
  { langs: ['java'], w: 3, strong: true, re: /\bSystem\.out\.print/ },
  { langs: ['java'], w: 3, strong: true, re: /^package\s+[\w.]+\s*;/ },
  { langs: ['java'], w: 3, strong: true, re: /^import\s+(?:static\s+)?[\w.]+\s*;/ },
  { langs: ['java'], w: 2, strong: true, re: /\b(?:extends|implements)\s+[A-Z]\w*/ },
  { langs: ['java'], w: 2, strong: false, re: /^(?:public|private|protected)\s+(?:static\s+)?(?:final\s+)?[\w<>\[\]]+\s+\w+\s*[({=;]/ },
  { langs: ['java'], w: 2, strong: false, re: /\b(?:String|Integer|Boolean|Double|List<|Map<|ArrayList<)\b/ },
  { langs: ['go'], w: 3, strong: true, re: /^package\s+\w+/ },
  { langs: ['go'], w: 3, strong: true, re: /^import\s+\(/ },
  { langs: ['go'], w: 3, strong: true, re: /\bfunc\s+(?:\([^)]*\)\s*)?[A-Za-z_]\w*\s*\(/ },
  { langs: ['go'], w: 3, strong: true, re: /\w\s*:=\s*\S/ },
  { langs: ['go'], w: 3, strong: true, re: /\bfmt\.\w+\s*\(/ },
  { langs: ['go'], w: 3, strong: true, re: /\bdefer\s+/ },
  { langs: ['go'], w: 3, strong: true, re: /\berr\s*!=\s*nil\b/ },
  { langs: ['go'], w: 2, strong: true, re: /\bgo\s+[\w.]+\s*\(/ },
  { langs: ['go'], w: 2, strong: false, re: /\bchan\s+\w|\binterface\s*\{\s*\}/ },
  { langs: ['go'], w: 2, strong: false, re: /\bfor\s+.*\brange\b/ },
  { langs: ['rs'], w: 3, strong: true, re: /\bfn\s+[A-Za-z_]\w*\s*(?:<[^>]*>)?\s*\(/ },
  { langs: ['rs'], w: 3, strong: true, re: /\blet\s+mut\s+\w/ },
  { langs: ['rs'], w: 3, strong: true, re: /\bimpl(?:<[^>]*>)?\s+\w/ },
  { langs: ['rs'], w: 3, strong: true, re: /\bmatch\s+[\w(]/ },
  { langs: ['rs'], w: 3, strong: true, re: /^use\s+[\w:]+(?:::\{|\s*;)/ },
  { langs: ['rs'], w: 3, strong: true, re: /#\[(?:derive|cfg|allow|test|inline)\b/ },
  { langs: ['rs'], w: 3, strong: true, re: /\b(?:println!|format!|vec!)\s*[\(\[]/ },
  { langs: ['rs'], w: 3, strong: true, re: /&mut\s+\w/ },
  { langs: ['rs'], w: 2, strong: true, re: /\b(?:Some|None|Ok|Err)\s*\(/ },
  { langs: ['rs'], w: 2, strong: false, re: /\b(?:pub\s+)?(?:struct|enum|trait|mod)\s+\w+/ },
  { langs: ['rs'], w: 2, strong: false, re: /\.(?:unwrap|expect)\s*\(/ },
  { langs: ['rs'], w: 2, strong: false, re: /->\s*(?:Result|Option|Vec|String|Box|&)/ },
  { langs: ['php'], w: 3, strong: true, re: /<\?php/ },
  { langs: ['php'], w: 3, strong: true, re: /\b(?:require|include)(?:_once)?\s*\(?\s*['"]/ },
  { langs: ['php'], w: 3, strong: true, re: /\b(?:isset|unset|empty)\s*\(/ },
  { langs: ['php'], w: 3, strong: true, re: /\bpublic\s+function\s+\w+\s*\(/ },
  { langs: ['php'], w: 2, strong: true, re: /\$\w+\s*=[^=]/ },
  { langs: ['php'], w: 2, strong: false, re: /\becho\s+/ },
  { langs: ['php'], w: 1, strong: false, re: /->\s*\w+\s*\(|::\w+\s*\(/ },
  { langs: ['rb'], w: 3, strong: true, re: /^def\s+(?:self\.)?[A-Za-z_]\w*[!?=]?(?!\s*\()/ },
  { langs: ['rb'], w: 3, strong: true, re: /\bputs\b|\brequire_relative\b/ },
  { langs: ['rb'], w: 3, strong: true, re: /\bdo\s*\|[^|]*\|/ },
  { langs: ['rb'], w: 3, strong: true, re: /^(?:elsif|rescue|ensure)\b/ },
  { langs: ['rb'], w: 3, strong: true, re: /\battr_(?:reader|writer|accessor)\b/ },
  { langs: ['rb', 'lua'], w: 2, strong: true, re: /^end\b/ },
  { langs: ['rb'], w: 2, strong: false, re: /@@?\w+/ },
  { langs: ['rb'], w: 2, strong: false, re: /\bnil\b/ },
  { langs: ['rb'], w: 2, strong: false, re: /^module\s+[A-Z]\w*/ },
  { langs: ['rb'], w: 1, strong: false, re: /\b(?:each|map|select|reject)\s*(?:do|\{)\s*\|/ },
  { langs: ['lua'], w: 3, strong: true, re: /\blocal\s+function\s+[\w.:]+\s*\(/ },
  { langs: ['lua'], w: 3, strong: true, re: /\bthen\s*(?:--.*)?$/ },
  { langs: ['lua'], w: 3, strong: true, re: /^elseif\b/ },
  { langs: ['lua'], w: 3, strong: true, re: /~=/ },
  { langs: ['lua'], w: 2, strong: true, re: /\bfunction\s+[\w.]+[.:]\w+\s*\(/ },
  { langs: ['lua'], w: 2, strong: false, re: /^--|\bnil\b|\b(?:pairs|ipairs)\s*\(/ },
  { langs: ['lua'], w: 2, strong: false, re: /\brepeat\b|\buntil\b/ },
  { langs: ['sh'], w: 3, strong: true, re: /^(?:fi|done|esac)\s*(?:#.*)?$/ },
  { langs: ['sh'], w: 3, strong: true, re: /^set\s+-[a-zA-Z]+/ },
  { langs: ['sh'], w: 3, strong: true, re: /^\w+\s*\(\)\s*\{/ },
  { langs: ['sh'], w: 3, strong: true, re: /^function\s+\w+\s*(?:\(\))?\s*\{/ },
  { langs: ['sh'], w: 2, strong: true, re: /\bthen\s*(?:#.*)?$/ },
  { langs: ['sh'], w: 2, strong: true, re: /\$\{\w+|\$\w+/ },
  { langs: ['sh'], w: 2, strong: true, re: /\[\[.*\]\]/ },
  { langs: ['sh'], w: 2, strong: false, re: /\becho\s+/ },
  { langs: ['sh'], w: 2, strong: false, re: /^(?:export|local|readonly)\s+\w+=/ },
  { langs: ['sh'], w: 2, strong: false, re: /^(?:source|\.)\s+\S/ },
  { langs: ['sh'], w: 1, strong: false, re: /\|\s*\w+|\|\|/ },
  // Negative evidence: brace blocks and "end" keywords rule the indentation and shell families out.
  { langs: ['py', 'rb', 'lua', 'sh'], w: -1, strong: false, re: /[;{]\s*$|^\s*[{}]\s*$/ },
  { langs: ['js', 'ts', 'c', 'java', 'go', 'rs', 'php'], w: -2, strong: false, cap: 2, re: /^end\b/ },
  { langs: ['js', 'ts', 'c', 'java', 'go', 'rs', 'php', 'rb', 'lua', 'sh'], w: -1, strong: false, cap: 3, re: /:\s*(?:#.*)?$/ },
];

const FLOW_DETECT_MIN_SCORE = 12;
const FLOW_DETECT_MIN_RATIO = 2;
const FLOW_DETECT_MAX_LINES = 400;
const FLOW_DETECT_MAX_BYTES = 65536;

// Bounded sample: the first non-empty lines up to a line and byte cap, so a huge file costs the
// same as a small one.
function flowLangSample(lines) {
  const sample = [];
  let budget = FLOW_DETECT_MAX_BYTES;
  for (let index = 0; index < lines.length; index += 1) {
    const raw = String(lines[index] || '');
    if (!raw.trim()) continue;
    if (budget <= 0 || sample.length >= FLOW_DETECT_MAX_LINES) break;
    const text = raw.length > 4000 ? raw.slice(0, 4000) : raw;
    sample.push(text);
    budget -= text.length + 1;
  }
  return sample;
}

// Files that only look like code: markup, Markdown and JSON never become a flowchart.
function flowNonCodeReason(sample) {
  if (!sample.length) return 'empty';
  const first = sample[0].trim();
  if (/^(?:<!DOCTYPE\s|<html[\s>]|<svg[\s>]|<\?xml)/i.test(first)) return 'markup';
  if (/^\x60\x60\x60/.test(first)) return 'markdown';
  if (first[0] === '{' || first[0] === '[') {
    try {
      JSON.parse(sample.join('\n'));
      return 'json';
    } catch {
      /* not JSON */
    }
  }
  for (const line of sample) if (/^\x60\x60\x60/.test(line.trim())) return 'markdown';
  return '';
}

function flowLangScores(sample) {
  const raw = {};
  const strong = {};
  const hits = new Array(FLOW_LANG_FEATURES.length).fill(0);
  for (const line of sample) {
    const text = line.trim();
    if (!text) continue;
    for (let index = 0; index < FLOW_LANG_FEATURES.length; index += 1) {
      const feature = FLOW_LANG_FEATURES[index];
      if (hits[index] >= (feature.cap || 4)) continue;
      if (!feature.re.test(text)) continue;
      hits[index] += 1;
      for (const lang of feature.langs) {
        raw[lang] = (raw[lang] || 0) + feature.w;
        if (feature.strong && feature.w > 0) strong[lang] = true;
      }
    }
  }
  const scale = 100 / Math.max(40, sample.length);
  const scores = {};
  for (const lang of Object.keys(raw)) scores[lang] = Math.round(raw[lang] * scale * 10) / 10;
  return { scores, strong };
}

// Decide the language of a file from its content. An override (a language key) wins; otherwise a
// shebang or the PHP opening tag decides, then strong content evidence, then the extension.
// Returns { lang, source: 'override' | 'shebang' | 'content' | 'extension' | 'none', conflict,
// extensionLang, scores }.
function flowDetectLang(lines, path, override) {
  const extensionLang = flowLangOf(path);
  const base = { lang: extensionLang, source: extensionLang ? 'extension' : 'none', conflict: false, extensionLang, scores: {} };
  if (override && FLOW_LANG_FAMILY[override]) {
    return Object.assign(base, { lang: override, source: 'override', conflict: Boolean(extensionLang) && extensionLang !== override });
  }
  const rows = Array.isArray(lines) ? lines : [];
  const first = String(rows[0] || '').trim();
  if (/^#!/.test(first)) {
    for (const [pattern, lang] of FLOW_SHEBANG_LANGS) {
      if (pattern.test(first)) return Object.assign(base, { lang, source: 'shebang', conflict: Boolean(extensionLang) && extensionLang !== lang });
    }
  } else if (/^<\?php/.test(first)) {
    return Object.assign(base, { lang: 'php', source: 'shebang', conflict: extensionLang !== 'php' });
  }
  const sample = flowLangSample(rows);
  if (flowNonCodeReason(sample)) return base;
  const { scores, strong } = flowLangScores(sample);
  base.scores = scores;
  const ranked = Object.keys(scores).filter((lang) => scores[lang] > 0).sort((left, right) => scores[right] - scores[left]);
  if (!ranked.length) return base;
  let top = ranked[0];
  const baseOfTop = FLOW_LANG_BASE[top];
  if (baseOfTop && scores[baseOfTop] !== undefined && Math.abs(scores[baseOfTop] - scores[top]) < 0.5) top = baseOfTop;
  const variants = FLOW_LANG_VARIANTS[top] || [];
  const runnerUp = ranked.reduce((best, lang) => (lang === top || variants.includes(lang) ? best : Math.max(best, scores[lang])), 0);
  if (!strong[top] || scores[top] < FLOW_DETECT_MIN_SCORE || scores[top] < runnerUp * FLOW_DETECT_MIN_RATIO) return base;
  return Object.assign(base, { lang: top, source: 'content', conflict: Boolean(extensionLang) && extensionLang !== top });
}
