const FLOW_GRANULARITIES = ['module', 'function', 'line'];
const FLOW_STYLES = ['paper', 'blueprint', 'neon'];
const FLOW_FUNCTION_KINDS = new Set(['function', 'method', 'constructor', 'arrow', 'subroutine', 'top']);
const FLOW_TERMINAL_KINDS = new Set(['start', 'end', 'terminal']);
const flowIsFunctionKind = (kind) => FLOW_FUNCTION_KINDS.has(kind);
const flowIsTerminalKind = (kind) => FLOW_TERMINAL_KINDS.has(kind);
function flowSlashPath(path) {
return String(path || '').replace(/\\/g, '/');
}
function flowBaseName(path) {
const value = flowSlashPath(path);
return value.split('/').pop() || value;
}
function flowDirOf(path) {
const value = flowSlashPath(path);
return value.includes('/') ? value.slice(0, value.lastIndexOf('/')) : '';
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
function flowExtOf(path) {
const match = /\.([A-Za-z0-9]+)$/.exec(flowSlashPath(path));
return match ? match[1].toLowerCase() : '';
}
const FLOW_LANG_FAMILY = {
js: 'brace', ts: 'brace', c: 'brace', java: 'brace', go: 'brace', rs: 'brace', php: 'brace',
py: 'indent', rb: 'end', lua: 'end', sh: 'shell',
};
const FLOW_LANG_NAMES = {
js: 'JavaScript', ts: 'TypeScript', py: 'Python', rs: 'Rust', go: 'Go', java: 'Java', c: 'C/C++', php: 'PHP', rb: 'Ruby', lua: 'Lua', sh: 'Shell',
};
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
{ langs: ['py', 'rb', 'lua', 'sh'], w: -1, strong: false, re: /[;{]\s*$|^\s*[{}]\s*$/ },
{ langs: ['js', 'ts', 'c', 'java', 'go', 'rs', 'php'], w: -2, strong: false, cap: 2, re: /^end\b/ },
{ langs: ['js', 'ts', 'c', 'java', 'go', 'rs', 'php', 'rb', 'lua', 'sh'], w: -1, strong: false, cap: 3, re: /:\s*(?:#.*)?$/ },
];
const FLOW_DETECT_MIN_SCORE = 12;
const FLOW_DETECT_MIN_RATIO = 2;
const FLOW_DETECT_MAX_LINES = 400;
const FLOW_DETECT_MAX_BYTES = 65536;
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
const FLOW_PROFILE_BRACE = {
scaffold: /^[{}()[\];,]+$/,
branch: /^(?:if|else\s+if|elseif|elif|else|switch|case|default)\b/,
loop: /^(?:for|foreach|while|do)\b/,
guard: /^(?:try|catch|finally)\b/,
exit: /^(?:return|throw|raise|panic|exit)\b/,
jumpBreak: /^break\b/,
jumpContinue: /^continue\b/,
declare: /^(?:import|from|require|include|#include|#import)\b/,
io: /\b(?:print|println|printf|console\.\w+|cout|cin|scanf|input|prompt|readline)\b/,
entry: /^(?:function\s+main|int\s+main|void\s+main|func\s+main|fn\s+main|def\s+main|main\s*\()/,
subroutine: /^(?:function|def|fn|func|fun|class|interface|struct|impl|trait|enum|record|object)\b/,
};
const FLOW_LANG_PROFILE = {
js: FLOW_PROFILE_BRACE,
ts: FLOW_PROFILE_BRACE,
c: Object.assign({}, FLOW_PROFILE_BRACE, {
declare: /^(?:import|from|require|include|#include|#import|using)\b/,
io: /\b(?:printf|puts|fprintf|cout|cin|scanf|gets|perror)\b/,
entry: /^(?:int|void)\s+main\s*\(/,
}),
java: Object.assign({}, FLOW_PROFILE_BRACE, {
declare: /^(?:import|from|require|include|#include|#import|package)\b/,
io: /\b(?:System\.(?:out|err)\.print\w*|print|println|printf|Scanner|BufferedReader)\b/,
entry: /^(?:public\s+static\s+void|static\s+void|public\s+void)\s+main\s*\(/,
}),
php: Object.assign({}, FLOW_PROFILE_BRACE, {
declare: /^(?:import|from|require|include|#include|#import|use|namespace)\b/,
io: /\b(?:echo|print|printf|var_dump|fwrite|file_get_contents)\b/,
}),
go: Object.assign({}, FLOW_PROFILE_BRACE, {
declare: /^(?:import|from|require|include|#include|#import|package)\b/,
branch: /^(?:if|else|switch|case|default|select)\b/,
loop: /^for\b/,
guard: /^(?:defer|go)\b/,
fallthrough: /^fallthrough\b/,
io: /\b(?:fmt\.(?:Print|Println|Printf|Fprint\w*)|println|print|log\.\w+)\b/,
entry: /^func\s+main\s*\(/,
}),
rs: Object.assign({}, FLOW_PROFILE_BRACE, {
declare: /^(?:import|from|require|include|#include|#import|use|mod|extern)\b/,
branch: /^(?:if|else\s+if|else|match)\b/,
loop: /^(?:for|while|loop)\b/,
guard: null,
earlyReturn: /\?\s*[;,]?\s*$/,
exit: /^(?:return|panic!|unreachable!|std::process::exit)\b/,
io: /\b(?:println!|print!|eprintln!|eprint!|write!|writeln!|read_line)\b/,
entry: /^fn\s+main\s*\(/,
}),
py: {
scaffold: null,
branch: /^(?:if|elif|else|match|case)\b/,
loop: /^(?:for|while)\b/,
guard: /^(?:try|except|finally|with)\b/,
exit: /^(?:return|raise|exit|sys\.exit)\b/,
jumpBreak: /^break\b/,
jumpContinue: /^continue\b/,
declare: /^(?:import|from)\b/,
io: /\b(?:print|input|open|read|write|readlines?)\b/,
entry: /^if\s+__name__\b/,
subroutine: /^(?:def|class|async\s+def)\b/,
},
rb: {
scaffold: /^end\b/,
branch: /^(?:if|elsif|else|unless|case|when)\b/,
loop: /^(?:while|until|for|each|loop)\b/,
guard: /^(?:begin|rescue|ensure)\b/,
exit: /^(?:return|raise|exit|abort)\b/,
jumpBreak: /^break\b/,
jumpContinue: /^(?:next|redo|retry)\b/,
declare: /^(?:require|require_relative|include|load|autoload)\b/,
io: /\b(?:puts|print|p|gets|read|write)\b/,
entry: /^def\s+(?:self\.)?main\b/,
subroutine: /^(?:def|class|module)\b/,
},
lua: {
scaffold: /^end\b/,
branch: /^(?:if|elseif|else)\b/,
loop: /^(?:for|while|repeat|until)\b/,
guard: null,
exit: /^(?:return|error|os\.exit)\b/,
jumpBreak: /^break\b/,
jumpContinue: null,
declare: /^(?:require|local\s+[\w.,\s]+\s*=\s*require)\b/,
io: /\b(?:print|io\.(?:write|read|open))\b/,
entry: /^(?:local\s+)?function\s+main\b/,
subroutine: /^(?:function|local\s+function)\b/,
},
sh: {
scaffold: /^(?:(?:fi|done|esac|then|do)\b|[;&]+$)/,
branch: /^(?:if|elif|else|case)\b/,
loop: /^(?:for|while|until)\b/,
guard: /^trap\b/,
shortCircuit: /&&|\|\|/,
exit: /^(?:exit|return)\b/,
jumpBreak: /^break\b/,
jumpContinue: /^continue\b/,
declare: /^(?:source|\.)\s+\S/,
io: /\b(?:echo|printf|read)\b/,
entry: /^main\s*\(\)/,
subroutine: /^(?:function\s+\w+|[\w.]+\s*\(\)\s*\{)/,
},
};
function flowLangProfile(lang) {
return FLOW_LANG_PROFILE[lang] || FLOW_PROFILE_BRACE;
}
function flowChainFollows(current, candidate) {
const kind = current.kind;
const next = candidate.kind;
if (kind === 'if' || kind === 'elif') return next === 'elif' || next === 'else';
if (kind === 'try') return next === 'catch' || next === 'except' || next === 'rescue' || next === 'finally' || next === 'ensure' || next === 'else';
if (kind === 'catch' || kind === 'except' || kind === 'rescue') return next === 'finally' || next === 'ensure' || next === 'else';
return false;
}
const FLOW_CHAIN_TAIL_KINDS = new Set(['else', 'catch', 'except', 'rescue', 'finally', 'ensure']);
const FLOW_CHIP_FAMILY = {
js: 'brace',
ts: 'brace',
c: 'brace',
java: 'brace',
php: 'brace',
go: 'brace',
rs: 'brace',
py: 'py',
rb: 'rb',
lua: 'lua',
sh: 'sh',
};
const FLOW_CHIP_WORDS = {
brace: [
'else if', 'elseif', 'elif', 'if', 'else', 'switch', 'case', 'default', 'match', 'select',
'for', 'foreach', 'while', 'do', 'try', 'catch', 'finally', 'defer', 'go',
'return', 'throw', 'raise', 'panic', 'break', 'continue', 'goto',
'import', 'from', 'require', 'include', 'using', 'namespace', 'package',
'function', 'func', 'fn', 'class', 'interface', 'struct', 'impl', 'trait', 'enum', 'record',
],
py: [
'async def', 'if', 'elif', 'else', 'match', 'case', 'for', 'while', 'try', 'except',
'finally', 'with', 'raise', 'return', 'break', 'continue', 'pass', 'yield', 'assert',
'import', 'from', 'def', 'class', 'lambda', 'global', 'nonlocal', 'del',
],
rb: [
'if', 'elsif', 'else', 'unless', 'case', 'when', 'while', 'until', 'for', 'each', 'begin',
'rescue', 'ensure', 'raise', 'return', 'break', 'next', 'redo', 'retry', 'yield',
'require', 'require_relative', 'include', 'def', 'class', 'module',
],
lua: [
'local function', 'if', 'elseif', 'else', 'for', 'while', 'repeat', 'until', 'do', 'function',
'local', 'return', 'break', 'require', 'error',
],
sh: [
'if', 'elif', 'else', 'case', 'for', 'while', 'until', 'function', 'return', 'exit', 'break',
'continue', 'trap', 'source', 'export', 'local', 'set', 'echo',
],
};
const flowChipRegexCache = new Map();
function flowChipRegex(family) {
if (flowChipRegexCache.has(family)) return flowChipRegexCache.get(family);
const words = (FLOW_CHIP_WORDS[family] || []).slice().sort((left, right) => right.length - left.length);
const regex = words.length ? new RegExp('^(' + words.join('|') + ')(?=\\s|[(:{]|$)') : null;
flowChipRegexCache.set(family, regex);
return regex;
}
function flowChipTone(word, lang) {
const profile = flowLangProfile(lang);
const probe = word + ' ';
if (profile.branch && profile.branch.test(probe)) return 'branch';
if (profile.loop && profile.loop.test(probe)) return 'loop';
if (profile.guard && profile.guard.test(probe)) return 'guard';
if (profile.exit && profile.exit.test(probe)) return 'exit';
if ((profile.jumpBreak && profile.jumpBreak.test(probe)) || (profile.jumpContinue && profile.jumpContinue.test(probe))) return 'jump';
if (profile.declare && profile.declare.test(probe)) return 'declare';
if (profile.io && profile.io.test(probe)) return 'io';
if (profile.subroutine && profile.subroutine.test(probe)) return 'subroutine';
return 'plain';
}
function flowLabelChip(label, lang) {
const text = String(label || '');
if (!text) return null;
const regex = flowChipRegex(FLOW_CHIP_FAMILY[lang] || 'brace');
if (!regex) return null;
const core = text.replace(/^[}{)\]\s]+/, '');
const match = regex.exec(core);
if (!match) return null;
return { word: match[1], rest: core.slice(match[1].length), tone: flowChipTone(match[1], lang) };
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
function flowClassContainerStart(lines, container, lang) {
if (container.startLine !== undefined) return Math.max(1, Math.min(Number(container.startLine) || 1, container.headerLine));
return Math.max(1, flowLeadingStart(lines, container.headerLine, lang));
}
function flowBuildClassNodes(lines, lang, path, rawContainers, nodes) {
const containers = [];
for (const raw of rawContainers || []) {
if (!raw || !raw.name || raw.kind === 'namespace') continue;
const headerLine = Math.max(1, Number(raw.headerLine) || 1);
const endLine = Math.max(headerLine, Number(raw.endLine) || Number(raw.closeLine) || headerLine);
containers.push({
name: String(raw.name),
kind: raw.kind || 'class',
headerLine,
startLine: flowClassContainerStart(lines, Object.assign({ headerLine }, raw), lang),
endLine,
baseDepth: Number(raw.baseDepth) || 0,
});
}
const outermost = containers.filter((candidate) => !containers.some((other) => {
if (other === candidate) return false;
if (other.headerLine > candidate.headerLine || other.endLine < candidate.endLine) return false;
return other.headerLine < candidate.headerLine || other.endLine > candidate.endLine || other.baseDepth < candidate.baseDepth;
}));
outermost.sort((left, right) => left.headerLine - right.headerLine || left.startLine - right.startLine);
const classes = outermost.map((container, index) => ({
id: 'class:' + container.headerLine + ':' + container.name + ':' + index,
kind: 'class',
containerKind: container.kind,
name: container.name,
label: container.name,
path,
headerLine: container.headerLine,
startLine: container.startLine,
endLine: container.endLine,
code: lines.slice(container.startLine - 1, container.endLine).join('\n'),
methodIds: [],
synthetic: false,
}));
for (const node of nodes || []) {
if (!flowIsRealFunctionNode(node)) continue;
let owner = null;
for (const cls of classes) {
if (node.headerLine < cls.startLine || node.headerLine > cls.endLine) continue;
if (!owner || cls.endLine - cls.startLine < owner.endLine - owner.startLine) owner = cls;
}
if (!owner) continue;
node.classId = owner.id;
if (!node.className) node.className = owner.name;
owner.methodIds.push(node.id);
}
return classes;
}
function flowMarkEntryNodes(lines, lang, nodes) {
const profile = flowLangProfile(lang);
for (const node of nodes) {
if (node.kind === 'top') {
node.entry = true;
continue;
}
const header = String(lines[(node.headerLine || 1) - 1] || '').trim();
node.entry = Boolean(
/^(?:main|__main__|_main|Main)$/.test(String(node.name || '')) || (profile.entry && profile.entry.test(header)),
);
}
return nodes;
}
function flowFinalizeFunctionAnalysis(lines, masked, lang, labels, path, nodes, edges, rawContainers) {
const classes = flowBuildClassNodes(lines, lang, path, rawContainers, nodes);
if (!nodes.length && !classes.length) {
const top = flowTopLevelResult(lines, masked, labels, path, lang);
return { nodes: flowMarkEntryNodes(lines, lang, top.nodes), edges: top.edges, classes: top.classes };
}
return { nodes: flowMarkEntryNodes(lines, lang, nodes), edges: edges || [], classes };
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
for (const raw of lines) {
const line = String(raw || '');
const trimmed = line.trim();
if (!trimmed) continue;
if (/^(?:\/\/|\/\*|\*\/|\*|--)/.test(trimmed)) continue;
if (trimmed.startsWith('#') && lang !== 'c') continue;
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
const source = flowSlashPath(fromPath);
const dir = source.includes('/') ? source.slice(0, source.lastIndexOf('/')) : '';
const parts = (dir ? dir.split('/') : []).concat(flowSlashPath(specifier).split('/'));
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
function flowModuleSubset(paths, specifiers, fromPath, limit) {
const all = (paths || []).map((path) => String(path || '')).filter(Boolean);
const total = all.length;
if (total <= (Number(limit) || 0)) return { paths: all, truncated: false, total, kept: total };
const candidates = all.map((path) => ({ path }));
const keep = new Set();
for (const specifier of specifiers || []) {
const hit = flowResolveModuleSpecifier(specifier, fromPath, candidates);
if (hit) keep.add(hit);
}
const kept = all.filter((path) => keep.has(path));
return { paths: kept, truncated: true, total, kept: kept.length };
}
function flowAnalyzeModule(files, activePath, labels) {
const modules = files.map((file) => {
const lines = String(file.text || '').split('\n');
const lang = flowDetectLang(lines, file.path, flowReadLangOverride(file.path)).lang;
const analysis = flowAnalyzeFunctions(lines, lang || 'js', labels, file.path);
return { path: file.path, text: file.text, lang, lines, analysis, imports: flowImportSpecifiers(lines, lang) };
});
const nodes = modules.map((module) => {
const functions = module.analysis.nodes.filter(flowIsRealFunctionNode);
const name = flowBaseName(module.path);
return {
id: 'mod:' + module.path,
kind: 'module',
name,
label: name,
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
const key = from + '>' + to + '>' + kind;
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
const definitions = new Map();
for (const module of modules) {
for (const fn of module.analysis.nodes) {
if (!flowIsRealFunctionNode(fn)) continue;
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
if (!flowIsRealFunctionNode(fn)) continue;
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
function flowLineClassify(trimmedMasked, lang) {
if (!trimmedMasked) return 'process';
const profile = flowLangProfile(lang);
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
for (let index = 0; index < groupNodes.length; index += 1) {
const node = groupNodes[index];
if (node.terminal) addEdge(node.id, endNode.id, 'flow');
else if (node.jump) continue;
else if (index + 1 < groupNodes.length) addEdge(node.id, groupNodes[index + 1].id, 'flow');
}
addEdge(startNode.id, groupNodes[0].id, 'flow');
for (const block of blocks) {
if (!block.singleLine || !byLine.has(block.headerLine)) continue;
const headerNode = byLine.get(block.headerLine);
const next = firstNodeAfter(block.headerLine);
if (!headerNode || !next || next.id === headerNode.id) continue;
const trueEdge = addEdge(headerNode.id, next.id, 'true', labels.trueLabel || 'yes');
if (trueEdge) trueEdge.kind = 'true';
addEdge(headerNode.id, next.id, 'false', labels.falseLabel || 'no');
}
const dispatchHeaders = blocks.filter((block) => (block.kind === 'switch' || block.kind === 'match') && byLine.has(block.headerLine));
for (const block of dispatchHeaders) {
const headerNode = byLine.get(block.headerLine);
if (!headerNode) continue;
const candidates = blocks
.filter((candidate) => candidate.kind === 'case' && candidate.headerLine > block.headerLine)
.sort((left, right) => left.headerLine - right.headerLine);
const cases = [];
if (block.python) {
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
const finallyBlock = chain.find((item) => item.kind === 'finally' || item.kind === 'ensure') || null;
const finallyNode = finallyBlock ? byLine.get(finallyBlock.headerLine) || null : null;
for (let chainIndex = 0; chainIndex < chain.length; chainIndex += 1) {
const block = chain[chainIndex];
const headerNode = byLine.get(block.headerLine);
const bodyStart = firstNodeAfter(block.headerLine);
const nextBranch = chain[chainIndex + 1] || null;
const falseTarget = nextBranch ? (byLine.get(nextBranch.headerLine) || firstNodeAfter(nextBranch.headerLine)) : chainEnd;
if (!FLOW_CHAIN_TAIL_KINDS.has(block.kind)) {
const isGuard = block.kind === 'try';
if (bodyStart.id !== headerNode.id) {
const trueEdge = addEdge(headerNode.id, bodyStart.id, 'flow', isGuard ? '' : labels.trueLabel || 'yes');
if (trueEdge) trueEdge.kind = 'true';
}
if (falseTarget && falseTarget.id !== headerNode.id && falseTarget.id !== bodyStart.id) {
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
for (const node of groupNodes) {
if (!node.jump) continue;
let enclosing = blocks
.filter((block) => (block.kind === 'loop' || block.kind === 'switch') && block.headerLine < node.line && node.line <= (block.closeLine || block.bodyEndLine || 0))
.sort((left, right) => right.headerLine - left.headerLine);
if (node.jumpLabel) {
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
const steps = groups.map((group, groupIndex) => () => {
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
depthRails: lang === 'py',
}),
};
}
function flowLineFlow(lines, lang, labels, path, options) {
const job = flowLineFlowParts(lines, lang, labels, path, options);
for (const step of job.steps) step();
return job.result();
}
function flowLineLabel(text, max) {
const clean = String(text || '').trim();
const limit = max || 120;
if (clean.length <= limit) return clean;
return clean.slice(0, Math.max(1, limit - 1)) + '…';
}
function flowLineDepths(real) {
const indents = [...new Set(real.map((node) => flowIndentOf(node.code)))].sort((left, right) => left - right);
const levelOf = new Map(indents.map((value, index) => [value, index]));
for (const node of real) node.depth = levelOf.get(flowIndentOf(node.code)) || 0;
}
function flowCollapsedGroupNode(group, path) {
return {
id: 'flow:group:' + group.id,
kind: 'group',
label: group.title,
path,
group: group.id,
synthetic: true,
interactive: false,
terminal: false,
collapsed: true,
line: group.startLine,
startLine: group.startLine,
endLine: group.endLine,
depth: 0,
};
}
function flowDepthRails(group, nodes) {
if (!group || !Array.isArray(nodes)) return [];
const inside = nodes.filter((node) => node.group === group.id && !node.synthetic && node.depth > 0);
if (!inside.length) return [];
const firstX = inside.reduce((min, node) => Math.min(min, node.x), Infinity);
const maxDepth = inside.reduce((max, node) => Math.max(max, node.depth), 0);
const rails = [];
for (let depth = 1; depth <= maxDepth; depth += 1) {
const x = group.x + 6 + (depth - 1) * 5;
if (x > firstX - 6) break;
const atDepth = inside.filter((node) => node.depth >= depth);
const top = atDepth.reduce((min, node) => Math.min(min, node.y), Infinity);
const bottom = atDepth.reduce((max, node) => Math.max(max, node.y + node.h), -Infinity);
rails.push({ depth, x, y: top, h: Math.max(1, bottom - top) });
}
return rails;
}
function flowLineGroups(real, lines, lang, labels, path) {
const units = flowAnalyzeFunctions(lines, lang, labels, path).nodes
.filter((node) => node.kind !== 'top' && !node.synthetic)
.map((node) => {
const startLine = Math.max(1, Number(node.startLine) || Number(node.headerLine) || 1);
const endLine = Math.max(startLine, Number(node.endLine) || Number(node.headerLine) || startLine);
return { id: node.id, title: node.label || node.name || '', startLine, endLine, span: endLine - startLine };
})
.sort((left, right) => left.span - right.span || left.startLine - right.startLine);
const byOwner = new Map();
const topLevel = [];
for (const node of real) {
const owner = units.find((unit) => node.line >= unit.startLine && node.line <= unit.endLine);
if (!owner) {
topLevel.push(node);
continue;
}
if (!byOwner.has(owner.id)) {
byOwner.set(owner.id, { id: owner.id, title: owner.title, startLine: owner.startLine, endLine: owner.endLine, nodes: [] });
}
byOwner.get(owner.id).nodes.push(node);
}
const groups = [];
if (topLevel.length) {
groups.push({
id: 'top',
title: labels.top || 'Top-level code',
startLine: topLevel[0].line,
endLine: topLevel[topLevel.length - 1].line,
nodes: topLevel,
});
}
for (const group of byOwner.values()) groups.push(group);
groups.sort((left, right) => left.nodes[0].line - right.nodes[0].line);
return groups;
}
function flowPatternText(text) {
const value = String(text || '').trim();
const unquoted = value.replace(/^(['"`])([\s\S]*)\1$/, '$2').trim();
return (unquoted || value).slice(0, 24);
}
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
function flowBlockRoot(block) {
return block.parentId || block.id;
}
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
const rest = line.slice(cursor);
const colon = rest.indexOf(':');
if (colon === -1) continue;
const owner = blocks.filter((block) => block.kind === 'switch' && block.headerLine <= lineIndex + 1 && block.closeLine >= lineIndex + 1).pop();
if (!owner) continue;
if (byLine && !byLine.has(lineIndex + 1)) continue;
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
while (stack.length) closeTop(masked.length + 1);
return blocks;
}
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
for (const node of groupNodes) {
if (!node.earlyReturn || node.id === endNode.id) continue;
addEdge(node.id, endNode.id, 'early', labels.earlyLabel || 'error return');
}
for (const node of groupNodes) {
if (!node.shortCircuit) continue;
const next = firstNodeAfter(node.line);
if (!next || next.id === node.id) continue;
const trueEdge = addEdge(node.id, next.id, 'true', labels.trueLabel || 'yes');
if (trueEdge) trueEdge.kind = 'true';
addEdge(node.id, next.id, 'false', labels.falseLabel || 'no');
}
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
const nodeLines = new Map(groupNodes.map((node) => [node.id, node.line]));
for (const loop of blocks.filter((block) => block.kind === 'loop' && !block.singleLine && byLine.has(block.headerLine))) {
const header = byLine.get(loop.headerLine);
if (!header) continue;
const bodyEnd = loop.closeLine || loop.bodyEndLine || 0;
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
function flowLayoutMetrics(direction) {
return direction === 'TB'
? { layerGap: 42, crossGap: 22, compGap: 44, groupGap: 24, dummyCross: 12, dummyMain: 12 }
: { layerGap: 68, crossGap: 22, compGap: 44, groupGap: 24, dummyCross: 12, dummyMain: 12 };
}
function flowWeakComponents(list, validEdges, byId) {
const neighbours = new Map(list.map((node) => [node.id, new Set()]));
for (const edge of validEdges) {
neighbours.get(edge.from).add(edge.to);
neighbours.get(edge.to).add(edge.from);
}
const components = [];
const seen = new Set();
for (const node of list) {
if (seen.has(node.id)) continue;
const comp = [];
const queue = [node.id];
seen.add(node.id);
for (let head = 0; head < queue.length; head += 1) {
const id = queue[head];
comp.push(byId.get(id));
for (const next of neighbours.get(id)) {
if (seen.has(next)) continue;
seen.add(next);
queue.push(next);
}
}
comp.sort((left, right) => left.index - right.index);
components.push(comp);
}
return components;
}
function flowBackEdgeIds(list, validEdges) {
const outgoing = new Map(list.map((node) => [node.id, []]));
for (const edge of validEdges) {
if (edge.from !== edge.to) outgoing.get(edge.from).push(edge);
}
const colour = new Map();
const backEdges = new Set();
for (const node of list) {
if (colour.get(node.id)) continue;
colour.set(node.id, 1);
const stack = [{ id: node.id, index: 0, edges: outgoing.get(node.id) }];
while (stack.length) {
const frame = stack[stack.length - 1];
if (frame.index >= frame.edges.length) {
colour.set(frame.id, 2);
stack.pop();
continue;
}
const edge = frame.edges[frame.index];
frame.index += 1;
const state = colour.get(edge.to) || 0;
if (state === 0) {
colour.set(edge.to, 1);
stack.push({ id: edge.to, index: 0, edges: outgoing.get(edge.to) });
} else if (state === 1) {
backEdges.add(edge.id);
}
}
}
return backEdges;
}
function flowAssignLayers(list, validEdges, backEdges) {
const outgoing = new Map(list.map((node) => [node.id, []]));
const indegree = new Map(list.map((node) => [node.id, 0]));
for (const edge of validEdges) {
if (backEdges.has(edge.id) || edge.from === edge.to) continue;
outgoing.get(edge.from).push(edge.to);
indegree.set(edge.to, indegree.get(edge.to) + 1);
}
const layer = new Map(list.map((node) => [node.id, 0]));
const queue = list.filter((node) => indegree.get(node.id) === 0).map((node) => node.id);
for (let head = 0; head < queue.length; head += 1) {
const id = queue[head];
const base = layer.get(id);
for (const next of outgoing.get(id)) {
if (layer.get(next) < base + 1) layer.set(next, base + 1);
indegree.set(next, indegree.get(next) - 1);
if (indegree.get(next) === 0) queue.push(next);
}
}
return layer;
}
function flowEstimateTextWidth(text, size) {
const value = String(text || '');
const fontSize = size || 12;
let width = 0;
for (const char of value) {
const cp = char.codePointAt(0) || 0;
if (cp >= 0x2e80) width += fontSize;
else if (char === ' ') width += fontSize * 0.34;
else if (/[ilI1.,:;|!]/.test(char)) width += fontSize * 0.34;
else if (/[MW@#%&]/.test(char)) width += fontSize * 0.9;
else width += fontSize * 0.6;
}
return width;
}
const FLOW_TRACK_GAP = 7;
function flowNodeBox(node) {
if (node.kind === 'class' && node.w && node.h) return { w: Math.round(node.w), h: Math.round(node.h) };
const lineLevel = node.line !== undefined;
const kind = node.kind || 'process';
const decision = kind === 'decision';
const labelSize = decision ? (lineLevel ? 11.5 : 13) : lineLevel ? 11 : 12;
const label = flowEstimateTextWidth(node.label, labelSize);
const subtitle = node.subtitle ? flowEstimateTextWidth(node.subtitle, 10) : 0;
let width;
let height;
if (kind === 'start' || kind === 'end') {
width = Math.min(240, Math.max(lineLevel ? 84 : 96, label + (lineLevel ? 38 : 48)));
height = lineLevel ? 34 : 36;
} else if (kind === 'connector') {
width = Math.min(180, Math.max(46, label + 30));
height = 30;
} else if (decision) {
width = lineLevel ? Math.min(480, Math.max(196, label * 1.52 + 58)) : Math.min(600, Math.max(210, label * 1.55 + 70));
height = lineLevel ? 74 : 84;
} else if (kind === 'terminal') {
width = lineLevel ? Math.min(500, Math.max(132, label + 54)) : Math.min(520, Math.max(150, label + 64));
height = lineLevel ? 40 : 44;
} else if (kind === 'jump') {
width = lineLevel ? Math.min(300, Math.max(104, label + 38)) : Math.min(340, Math.max(118, label + 46));
height = lineLevel ? 32 : 34;
} else if (kind === 'module') {
width = Math.min(420, Math.max(168, Math.max(label, subtitle) + 58));
height = 70;
} else if (flowIsFunctionKind(kind)) {
if (lineLevel) {
width = Math.min(440, Math.max(150, label + 54));
height = 48;
} else {
width = Math.min(420, Math.max(158, Math.max(label, subtitle) + 60));
height = node.subtitle ? 68 : 54;
}
} else if (kind === 'io') {
width = lineLevel ? Math.min(500, Math.max(148, label + 54)) : Math.min(520, Math.max(160, label + 64));
height = lineLevel ? 48 : 52;
} else if (kind === 'comment') {
width = lineLevel ? Math.min(520, Math.max(140, label + 42)) : Math.min(560, Math.max(150, label + 44));
height = lineLevel ? 42 : 46;
} else if (kind === 'guard') {
width = lineLevel ? Math.min(380, Math.max(116, label + 42)) : Math.min(400, Math.max(120, label + 44));
height = lineLevel ? 38 : 40;
} else {
width = lineLevel ? Math.min(540, Math.max(148, label + 42)) : Math.min(560, Math.max(156, label + 48));
height = lineLevel ? 44 : subtitle ? 60 : 48;
}
return { w: Math.round(width), h: Math.round(height) };
}
function flowAnchorOffsets(count, span) {
if (count <= 1) return [0];
const usable = Math.min(span * 0.5, 150);
const offset = [];
for (let index = 0; index < count; index += 1) offset.push(-usable / 2 + (usable * index) / (count - 1));
return offset;
}
function flowPortAssignments(edges, byId, layer, direction) {
const outgoing = new Map();
const incoming = new Map();
for (const edge of edges) {
if (edge.from === edge.to) continue;
if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
if (!incoming.has(edge.to)) incoming.set(edge.to, []);
outgoing.get(edge.from).push(edge);
incoming.get(edge.to).push(edge);
}
const offsets = new Map();
const slot = (edge) => {
if (!offsets.has(edge.id)) offsets.set(edge.id, { fromOffset: 0, toOffset: 0 });
return offsets.get(edge.id);
};
for (const [nodeId, list] of outgoing) {
const node = byId.get(nodeId);
if (!node) continue;
const sorted = list.slice().sort((left, right) => (layer.get(left.to) || 0) - (layer.get(right.to) || 0) || left.index - right.index);
const values = flowAnchorOffsets(sorted.length, direction === 'TB' ? node.w : node.h);
sorted.forEach((edge, index) => {
slot(edge).fromOffset = values[index];
});
}
for (const [nodeId, list] of incoming) {
const node = byId.get(nodeId);
if (!node) continue;
const sorted = list.slice().sort((left, right) => (layer.get(left.from) || 0) - (layer.get(right.from) || 0) || left.index - right.index);
const values = flowAnchorOffsets(sorted.length, direction === 'TB' ? node.w : node.h);
sorted.forEach((edge, index) => {
slot(edge).toOffset = values[index];
});
}
return offsets;
}
function flowRoundedPath(points, radius) {
const rounded = [];
for (const point of points) {
const previous = rounded[rounded.length - 1];
if (!previous || Math.abs(previous.x - point.x) > 0.01 || Math.abs(previous.y - point.y) > 0.01) rounded.push(point);
}
if (!rounded.length) return '';
const clean = [rounded[0]];
for (let index = 1; index < rounded.length - 1; index += 1) {
const previous = clean[clean.length - 1];
const current = rounded[index];
const next = rounded[index + 1];
const vertical = Math.abs(previous.x - current.x) <= 0.01 && Math.abs(current.x - next.x) <= 0.01;
const horizontal = Math.abs(previous.y - current.y) <= 0.01 && Math.abs(current.y - next.y) <= 0.01;
if (!vertical && !horizontal) clean.push(current);
}
if (rounded.length > 1) clean.push(rounded[rounded.length - 1]);
if (clean.length === 1) return 'M' + clean[0].x.toFixed(2) + ' ' + clean[0].y.toFixed(2);
const limit = radius || 10;
let path = 'M' + clean[0].x.toFixed(2) + ' ' + clean[0].y.toFixed(2);
for (let index = 1; index < clean.length - 1; index += 1) {
const previous = clean[index - 1];
const current = clean[index];
const next = clean[index + 1];
const d1 = Math.hypot(current.x - previous.x, current.y - previous.y);
const d2 = Math.hypot(next.x - current.x, next.y - current.y);
const r = Math.min(limit, d1 / 2, d2 / 2);
if (r < 0.5) {
path += ' L' + current.x.toFixed(2) + ' ' + current.y.toFixed(2);
continue;
}
const before = { x: current.x + ((previous.x - current.x) * r) / d1, y: current.y + ((previous.y - current.y) * r) / d1 };
const after = { x: current.x + ((next.x - current.x) * r) / d2, y: current.y + ((next.y - current.y) * r) / d2 };
path += ' L' + before.x.toFixed(2) + ' ' + before.y.toFixed(2) + ' Q' + current.x.toFixed(2) + ' ' + current.y.toFixed(2) + ' ' + after.x.toFixed(2) + ' ' + after.y.toFixed(2);
}
const last = clean[clean.length - 1];
return path + ' L' + last.x.toFixed(2) + ' ' + last.y.toFixed(2);
}
function flowRouteBounds(points, labelPoint, padding) {
let minX = Infinity;
let minY = Infinity;
let maxX = -Infinity;
let maxY = -Infinity;
for (const point of points) {
minX = Math.min(minX, point.x);
minY = Math.min(minY, point.y);
maxX = Math.max(maxX, point.x);
maxY = Math.max(maxY, point.y);
}
if (labelPoint) {
minX = Math.min(minX, labelPoint.x - 14);
maxX = Math.max(maxX, labelPoint.x + 14);
minY = Math.min(minY, labelPoint.y - 8);
maxY = Math.max(maxY, labelPoint.y + 8);
}
const pad = padding === undefined ? 10 : padding;
return [minX - pad, minY - pad, maxX + pad, maxY + pad];
}
function flowGapUsage(compEdges, edgeInfo, realItems, keys, crossAt) {
const usage = new Map();
const add = (gapKey, id, cross, order, slot) => {
if (gapKey === undefined || gapKey === null) return;
if (!usage.has(gapKey)) usage.set(gapKey, []);
usage.get(gapKey).push({ id, cross, order, slot });
};
for (const edge of compEdges) {
const info = edgeInfo.get(edge.id);
const from = realItems.get(edge.from);
const to = realItems.get(edge.to);
if (info.self || info.back) {
add(keys.out(from.layer), edge.id, crossAt(edge, from, true), 0, 0);
add(keys.in(to.layer), edge.id, crossAt(edge, to, false), 1, 1);
continue;
}
const chain = [from, ...info.dummies, to];
for (let index = 0; index + 1 < chain.length; index += 1) {
add(chain[index].layer, edge.id, crossAt(edge, chain[index], index === 0), index, 0);
}
}
return usage;
}
function flowSelfIndexes(compEdges, edgeInfo) {
const counts = new Map();
const indexes = new Map();
for (const edge of compEdges) {
const info = edgeInfo.get(edge.id);
if (!info || !info.self) continue;
const seen = counts.get(edge.from) || 0;
indexes.set(edge.id, seen);
counts.set(edge.from, seen + 1);
}
return indexes;
}
function flowGapTracks(usage, spanAt) {
const tracks = new Map();
for (const [key, list] of usage) {
const span = spanAt(key);
if (!span) continue;
const size = span.to - span.from;
const step = Math.min(FLOW_TRACK_GAP, size / (list.length + 1));
const start = span.from + (size - step * (list.length - 1)) / 2;
list
.slice()
.sort((left, right) => left.cross - right.cross || left.order - right.order || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
.forEach((entry, position) => {
if (!tracks.has(entry.id)) tracks.set(entry.id, new Map());
tracks.get(entry.id).set(entry.slot ? key + '#1' : key + '#0', start + step * position);
});
}
return tracks;
}
function flowRouteEdge(edge, from, to, options) {
const direction = options.direction;
const points = [];
let label = null;
if (options.self) {
if (direction === 'TB') {
const centerX = from.x + from.w / 2 + (options.selfIndex || 0) * 10;
const downY = options.trackOut ? options.trackOut(options.fromLayer) : options.gaps.below(options.fromLayer);
const upY = options.trackIn ? options.trackIn(options.toLayer) : options.gaps.above(options.toLayer);
points.push(
{ x: centerX, y: from.y + from.h },
{ x: centerX, y: downY },
{ x: options.lane, y: downY },
{ x: options.lane, y: upY },
{ x: centerX, y: upY },
{ x: centerX, y: from.y },
);
if (edge.label) label = { x: options.lane - 16, y: (downY + upY) / 2 };
} else {
const loopX = from.x + from.w + 28 + (options.selfIndex || 0) * 12;
const centerY = from.y + from.h / 2 + (options.selfIndex || 0) * 10;
const drop = Math.min(18, from.h * 0.28);
points.push({ x: from.x + from.w, y: centerY }, { x: loopX, y: centerY }, { x: loopX, y: centerY + drop }, { x: from.x + from.w, y: centerY + drop });
if (edge.label) label = { x: loopX + 14, y: centerY + drop / 2 };
}
} else if (direction === 'TB') {
const sourceX = from.x + from.w / 2 + (options.fromOffset || 0);
const targetX = to.x + to.w / 2 + (options.toOffset || 0);
const sourceY = from.y + from.h;
const targetY = to.y;
if (options.back) {
const downY = options.trackOut ? options.trackOut(options.fromLayer) : options.gaps.below(options.fromLayer);
const upY = options.trackIn ? options.trackIn(options.toLayer) : options.gaps.above(options.toLayer);
const laneX = options.lane;
points.push({ x: sourceX, y: sourceY }, { x: sourceX, y: downY }, { x: laneX, y: downY }, { x: laneX, y: upY }, { x: targetX, y: upY }, { x: targetX, y: targetY });
if (edge.label) label = { x: laneX + (options.laneSide === 'left' ? 16 : -16), y: (downY + upY) / 2 };
} else {
let previousLayer = options.fromLayer;
let currentX = sourceX;
points.push({ x: sourceX, y: sourceY });
for (const dummy of options.dummies) {
const gapY = options.trackAt ? options.trackAt(previousLayer) : options.gaps.below(previousLayer);
const dummyX = dummy.x + dummy.w / 2;
const dummyY = dummy.y + dummy.h / 2;
points.push({ x: currentX, y: gapY }, { x: dummyX, y: gapY }, { x: dummyX, y: dummyY });
currentX = dummyX;
previousLayer = dummy.layer;
}
const endGapY = options.trackAt ? options.trackAt(previousLayer) : options.gaps.below(previousLayer);
points.push({ x: currentX, y: endGapY }, { x: targetX, y: endGapY }, { x: targetX, y: targetY });
if (edge.label) {
const side = Math.abs(targetX - sourceX) > 2 ? Math.sign(targetX - sourceX) : edge.kind === 'false' ? 1 : -1;
const gap = points[1] ? points[1].y - sourceY : 20;
label = { x: sourceX + side * 17, y: sourceY + Math.max(9, Math.min(20, gap * 0.6)) };
}
}
} else {
const sourceY = from.y + from.h / 2 + (options.fromOffset || 0);
const targetY = to.y + to.h / 2 + (options.toOffset || 0);
if (options.back) {
const sourceGap = options.trackOut ? options.trackOut(options.fromLayer) : options.gaps.left(options.fromLayer);
const targetGap = options.trackIn ? options.trackIn(options.toLayer) : options.gaps.left(options.toLayer);
const laneY = options.lane;
points.push({ x: from.x, y: sourceY }, { x: sourceGap, y: sourceY }, { x: sourceGap, y: laneY }, { x: targetGap, y: laneY }, { x: targetGap, y: targetY }, { x: to.x, y: targetY });
if (edge.label) label = { x: sourceGap - 14, y: laneY + 14 };
} else {
const sourceX = from.x + from.w;
const targetX = to.x;
let previousLayer = options.fromLayer;
let currentY = sourceY;
points.push({ x: sourceX, y: sourceY });
for (const dummy of options.dummies) {
const gapX = options.trackAt ? options.trackAt(previousLayer) : options.gaps.right(previousLayer);
const dummyX = dummy.x + dummy.w / 2;
const dummyY = dummy.y + dummy.h / 2;
points.push({ x: gapX, y: currentY }, { x: gapX, y: dummyY }, { x: dummyX, y: dummyY });
currentY = dummyY;
previousLayer = dummy.layer;
}
const endGapX = options.trackAt ? options.trackAt(previousLayer) : options.gaps.right(previousLayer);
points.push({ x: endGapX, y: currentY }, { x: endGapX, y: targetY }, { x: targetX, y: targetY });
if (edge.label) label = { x: sourceX + 16, y: sourceY - 10 };
}
}
return { points, label, bbox: flowRouteBounds(points, label, 10) };
}
const FLOW_LABEL_OFFSETS = [[0, 0], [14, 0], [-14, 0], [0, 13], [0, -13], [14, 13], [-14, 13], [28, 0], [-28, 0], [0, 26], [0, -26]];
function flowLabelBox(point, text) {
return { x: point.x, y: point.y, w: flowEstimateTextWidth(text, 10.5) + 10, h: 15 };
}
function flowBoxesOverlap(left, right) {
return Math.abs(left.x - right.x) * 2 < left.w + right.w && Math.abs(left.y - right.y) * 2 < left.h + right.h;
}
function flowSeparateLabels(edges, routes, nodes) {
const placed = [];
const nodeBoxes = nodes.map((node) => ({ x: node.x + node.w / 2, y: node.y + node.h / 2, w: node.w, h: node.h }));
for (const edge of edges) {
const route = routes.get(edge.id);
if (!route || !route.label || !edge.label) continue;
const base = route.label;
let chosen = null;
for (const [dx, dy] of FLOW_LABEL_OFFSETS) {
const candidate = { x: base.x + dx, y: base.y + dy };
const box = flowLabelBox(candidate, edge.label);
if (placed.some((other) => flowBoxesOverlap(other, box))) continue;
if (nodeBoxes.some((nodeBox) => flowBoxesOverlap(nodeBox, box))) continue;
chosen = candidate;
placed.push(box);
break;
}
if (!chosen) {
placed.push(flowLabelBox(base, edge.label));
continue;
}
route.label = chosen;
route.bbox = flowRouteBounds(route.points, chosen, 10);
}
}
function flowRouteToSvg(route, offsetX, offsetY) {
const points = route.points.map((point) => ({ x: point.x + offsetX, y: point.y + offsetY }));
return {
d: flowRoundedPath(points, 10),
points,
labelX: route.label ? route.label.x + offsetX : 0,
labelY: route.label ? route.label.y + offsetY : 0,
bbox: [route.bbox[0] + offsetX, route.bbox[1] + offsetY, route.bbox[2] + offsetX, route.bbox[3] + offsetY],
};
}
function flowLayoutComponent(comp, layer, validEdges, backEdges, direction, metrics, byId, effortOverride) {
const compIds = new Set(comp.map((node) => node.id));
const compEdges = validEdges.filter((edge) => compIds.has(edge.from) && compIds.has(edge.to));
const layers = new Map();
const items = [];
const realItems = new Map();
for (const node of comp) {
const item = { id: node.id, real: true, node, layer: layer.get(node.id) || 0, index: node.index, w: node.w, h: node.h, cross: 0, main: 0 };
items.push(item);
realItems.set(node.id, item);
if (!layers.has(item.layer)) layers.set(item.layer, []);
layers.get(item.layer).push(item);
}
const edgeInfo = new Map();
for (const edge of compEdges) {
const fromItem = realItems.get(edge.from);
const toItem = realItems.get(edge.to);
const self = edge.from === edge.to;
const back = !self && (backEdges.has(edge.id) || toItem.layer <= fromItem.layer);
const info = { back, self, dummies: [], lane: 0 };
edge.back = back;
edge.self = self;
if (!self && !back) {
for (let key = fromItem.layer + 1; key < toItem.layer; key += 1) {
const dummy = {
id: '__d:' + edge.id + ':' + key,
real: false,
layer: key,
index: 1e9 + (edge.index || 0),
order: edge.index || 0,
w: direction === 'TB' ? metrics.dummyCross : metrics.dummyMain,
h: direction === 'TB' ? metrics.dummyMain : metrics.dummyCross,
cross: 0,
main: 0,
};
items.push(dummy);
info.dummies.push(dummy);
if (!layers.has(key)) layers.set(key, []);
layers.get(key).push(dummy);
}
}
edgeInfo.set(edge.id, info);
}
const itemsById = new Map(items.map((item) => [item.id, item]));
const layerKeys = [...layers.keys()].sort((left, right) => left - right);
const prevLinks = new Map(items.map((item) => [item.id, []]));
const nextLinks = new Map(items.map((item) => [item.id, []]));
const link = (from, to) => {
nextLinks.get(from.id).push(to);
prevLinks.get(to.id).push(from);
};
for (const edge of compEdges) {
const info = edgeInfo.get(edge.id);
if (info.back || info.self) continue;
let previous = realItems.get(edge.from);
for (const dummy of info.dummies) {
link(previous, dummy);
previous = dummy;
}
link(previous, realItems.get(edge.to));
}
const entryRank = (item) => (item.real && item.node && item.node.entry ? 0 : 1);
const positions = new Map();
for (const key of layerKeys) layers.get(key).sort((left, right) => entryRank(left) - entryRank(right) || left.index - right.index || left.order - right.order);
const assignPositions = () => {
for (const key of layerKeys) layers.get(key).forEach((item, index) => positions.set(item.id, index));
};
assignPositions();
const barycentre = (item, neighbours) => {
const near = neighbours.get(item.id);
if (!near.length) return positions.get(item.id);
let sum = 0;
let count = 0;
for (const other of near) {
const position = positions.get(other.id);
if (position === undefined) continue;
sum += position;
count += 1;
}
return count ? sum / count : positions.get(item.id);
};
const sortLayer = (key, neighbours) => {
const group = layers.get(key).slice();
group.sort((left, right) => entryRank(left) - entryRank(right) || barycentre(left, neighbours) - barycentre(right, neighbours) || (positions.get(left.id) || 0) - (positions.get(right.id) || 0));
layers.set(key, group);
group.forEach((item, index) => positions.set(item.id, index));
};
const crossingCount = () => {
let total = 0;
for (let index = 1; index < layerKeys.length; index += 1) {
const previous = layers.get(layerKeys[index - 1]);
const currentPositions = new Map(layers.get(layerKeys[index]).map((item, position) => [item.id, position]));
const links = [];
previous.forEach((item, position) => {
for (const next of nextLinks.get(item.id)) {
const target = currentPositions.get(next.id);
if (target !== undefined) links.push([position, target]);
}
});
for (let a = 0; a < links.length; a += 1) {
for (let b = a + 1; b < links.length; b += 1) {
if (links[a][0] < links[b][0] && links[a][1] > links[b][1]) total += 1;
}
}
}
return total;
};
const snapshot = () => new Map(layerKeys.map((key) => [key, layers.get(key).map((item) => item.id)]));
const effort = flowLayoutEffort(comp.length, effortOverride);
let best = { count: effort.crossings ? crossingCount() : 0, order: snapshot() };
for (let iteration = 0; iteration < effort.sweeps; iteration += 1) {
for (let index = 1; index < layerKeys.length; index += 1) sortLayer(layerKeys[index], prevLinks);
for (let index = layerKeys.length - 2; index >= 0; index -= 1) sortLayer(layerKeys[index], nextLinks);
const total = effort.crossings ? crossingCount() : 0;
if (!effort.crossings || total < best.count) best = { count: total, order: snapshot() };
}
for (const key of layerKeys) layers.set(key, best.order.get(key).map((id) => itemsById.get(id)));
assignPositions();
const crossSize = (item) => (direction === 'TB' ? item.w : item.h);
const mainSize = (item) => (direction === 'TB' ? item.h : item.w);
const initialCross = new Map();
for (const key of layerKeys) {
const group = layers.get(key);
const total = group.reduce((sum, item) => sum + crossSize(item), 0) + metrics.crossGap * Math.max(0, group.length - 1);
let cursor = -total / 2;
for (const item of group) {
const size = crossSize(item);
initialCross.set(item.id, cursor + size / 2);
cursor += size + metrics.crossGap;
}
}
const centers = new Map();
for (let layerIndex = 0; layerIndex < layerKeys.length; layerIndex += 1) {
const key = layerKeys[layerIndex];
const group = layers.get(key);
const desired = group.map((item) => {
if (layerIndex === 0) return initialCross.get(item.id);
const parents = prevLinks.get(item.id).filter((other) => other.layer === layerKeys[layerIndex - 1]);
if (!parents.length) return initialCross.get(item.id);
let sum = 0;
for (const parent of parents) sum += centers.get(parent.id);
return sum / parents.length;
});
const actual = [];
let previousCenter = null;
for (let index = 0; index < group.length; index += 1) {
const item = group[index];
let center = desired[index];
if (previousCenter !== null) {
center = Math.max(center, previousCenter + crossSize(group[index - 1]) / 2 + metrics.crossGap + crossSize(item) / 2);
}
actual.push(center);
previousCenter = center;
}
const shift = desired.reduce((sum, value, index) => sum + value - actual[index], 0) / group.length;
group.forEach((item, index) => centers.set(item.id, actual[index] + shift));
}
const ports = flowPortAssignments(compEdges, byId, layer, direction);
const layerIndexByKey = new Map(layerKeys.map((key, index) => [key, index]));
const FLOW_TOP_GAP = '__top';
const gapBefore = (key) => {
const index = layerIndexByKey.get(key);
return index === undefined || index === 0 ? FLOW_TOP_GAP : layerKeys[index - 1];
};
const gapKeys = { out: (key) => (direction === 'TB' ? key : gapBefore(key)), in: (key) => gapBefore(key) };
const gapUsage = flowGapUsage(compEdges, edgeInfo, realItems, gapKeys, () => 0);
const bands = new Map();
let mainCursor = 0;
for (const key of layerKeys) {
const group = layers.get(key);
const bandSize = Math.max(...group.map(mainSize));
bands.set(key, direction === 'TB' ? { top: mainCursor, bottom: mainCursor + bandSize } : { left: mainCursor, right: mainCursor + bandSize });
for (const item of group) {
item.main = mainCursor + (bandSize - mainSize(item)) / 2;
if (direction === 'TB') {
item.x = centers.get(item.id) - item.w / 2;
item.y = item.main;
} else {
item.x = item.main;
item.y = centers.get(item.id) - item.h / 2;
}
}
mainCursor += bandSize + Math.max(metrics.layerGap, ((gapUsage.get(key) || []).length + 1) * FLOW_TRACK_GAP + 8);
}
for (const item of items) {
if (item.real) {
item.node.x = item.x;
item.node.y = item.y;
}
}
let nodeMinX = Infinity;
let nodeMinY = Infinity;
let nodeMaxX = -Infinity;
let nodeMaxY = -Infinity;
for (const node of comp) {
nodeMinX = Math.min(nodeMinX, node.x);
nodeMinY = Math.min(nodeMinY, node.y);
nodeMaxX = Math.max(nodeMaxX, node.x + node.w);
nodeMaxY = Math.max(nodeMaxY, node.y + node.h);
}
const loopEdges = compEdges.filter((edge) => {
const info = edgeInfo.get(edge.id);
return info.back || info.self;
});
const compMidX = (nodeMinX + nodeMaxX) / 2;
let leftLanes = 0;
let rightLanes = 0;
let bottomLanes = 0;
for (const edge of loopEdges) {
const info = edgeInfo.get(edge.id);
if (direction === 'TB') {
if (!info.self) {
const source = byId.get(edge.from);
const target = byId.get(edge.to);
const average = (source.x + source.w / 2 + target.x + target.w / 2) / 2;
info.laneSide = average < compMidX ? 'left' : 'right';
} else {
info.laneSide = 'right';
}
info.lane = info.laneSide === 'left' ? nodeMinX - 28 - leftLanes * 18 : nodeMaxX + 28 + rightLanes * 18;
if (info.laneSide === 'left') leftLanes += 1;
else rightLanes += 1;
} else if (!info.self) {
info.laneSide = 'bottom';
info.lane = nodeMaxY + 28 + bottomLanes * 18;
bottomLanes += 1;
} else {
info.laneSide = 'right';
}
}
const neighbourBand = (key, delta) => {
const index = layerIndexByKey.get(key);
if (index === undefined) return null;
const nextKey = layerKeys[index + delta];
return nextKey === undefined ? null : bands.get(nextKey);
};
const band = (key) => bands.get(key) || { top: 0, bottom: 0, left: 0, right: 0 };
const gaps = direction === 'TB'
? {
below(key) {
const current = band(key);
const next = neighbourBand(key, 1);
return next ? (current.bottom + next.top) / 2 : current.bottom + metrics.layerGap / 2;
},
above(key) {
const current = band(key);
const previous = neighbourBand(key, -1);
return previous ? (previous.bottom + current.top) / 2 : current.top - metrics.layerGap / 2;
},
}
: {
right(key) {
const current = band(key);
const next = neighbourBand(key, 1);
return next ? (current.right + next.left) / 2 : current.right + metrics.layerGap / 2;
},
left(key) {
const current = band(key);
const previous = neighbourBand(key, -1);
return previous ? (previous.right + current.left) / 2 : current.left - metrics.layerGap / 2;
},
};
const gapSpan = (gapKey) => {
const first = band(layerKeys[0]);
if (gapKey === FLOW_TOP_GAP) return direction === 'TB' ? { from: first.top - metrics.layerGap, to: first.top } : { from: first.left - metrics.layerGap, to: first.left };
const current = band(gapKey);
const next = neighbourBand(gapKey, 1);
if (!next) return direction === 'TB' ? { from: current.bottom, to: current.bottom + metrics.layerGap } : { from: current.right, to: current.right + metrics.layerGap };
return direction === 'TB' ? { from: current.bottom, to: next.top } : { from: current.right, to: next.left };
};
const entryCross = (edge, item, isSource) => {
const port = ports.get(edge.id);
const offset = item.real && port ? (isSource ? port.fromOffset : port.toOffset) : 0;
return direction === 'TB' ? item.x + item.w / 2 + offset : item.y + item.h / 2 + offset;
};
const edgeTracks = flowGapTracks(flowGapUsage(compEdges, edgeInfo, realItems, gapKeys, entryCross), gapSpan);
const selfIndexes = flowSelfIndexes(compEdges, edgeInfo);
const trackOf = (edgeId, gapKey, slot) => {
const map = edgeTracks.get(edgeId);
return map && gapKey !== undefined && gapKey !== null ? map.get(gapKey + (slot ? '#1' : '#0')) : undefined;
};
const routes = new Map();
for (const edge of compEdges) {
const info = edgeInfo.get(edge.id);
const port = ports.get(edge.id) || { fromOffset: 0, toOffset: 0 };
const route = flowRouteEdge(edge, byId.get(edge.from), byId.get(edge.to), {
direction,
fromOffset: port.fromOffset,
toOffset: port.toOffset,
fromLayer: realItems.get(edge.from).layer,
toLayer: realItems.get(edge.to).layer,
dummies: info.dummies,
gaps,
trackAt: (key) => trackOf(edge.id, key, 0) ?? (direction === 'TB' ? gaps.below(key) : gaps.right(key)),
trackOut: (key) => trackOf(edge.id, gapKeys.out(key), 0) ?? (direction === 'TB' ? gaps.below(key) : gaps.left(key)),
trackIn: (key) => trackOf(edge.id, gapKeys.in(key), 1) ?? (direction === 'TB' ? gaps.above(key) : gaps.left(key)),
selfIndex: selfIndexes.get(edge.id),
self: info.self,
back: info.back,
lane: info.lane,
laneSide: info.laneSide,
});
routes.set(edge.id, route);
}
flowSeparateLabels(compEdges, routes, comp);
let rawMinX = nodeMinX;
let rawMinY = nodeMinY;
let rawMaxX = nodeMaxX;
let rawMaxY = nodeMaxY;
for (const route of routes.values()) {
rawMinX = Math.min(rawMinX, route.bbox[0]);
rawMinY = Math.min(rawMinY, route.bbox[1]);
rawMaxX = Math.max(rawMaxX, route.bbox[2]);
rawMaxY = Math.max(rawMaxY, route.bbox[3]);
}
return { comp, compEdges, routes, rawMinX, rawMinY, rawMaxX, rawMaxY, effort: effort.level };
}
function flowLayout(nodes, edges, options) {
const opts = options || {};
const direction = opts.direction === 'TB' ? 'TB' : 'LR';
const metrics = flowLayoutMetrics(direction);
const list = (nodes || []).map((node, index) => Object.assign({}, node, { index }));
const byId = new Map(list.map((node) => [node.id, node]));
for (const node of list) {
const box = flowNodeBox(node);
node.w = box.w;
node.h = box.h;
node.x = 0;
node.y = 0;
}
const validEdges = (edges || [])
.filter((edge) => byId.has(edge.from) && byId.has(edge.to))
.map((edge, index) => Object.assign({}, edge, { index: edge.index === undefined ? index : edge.index }));
const components = flowWeakComponents(list, validEdges, byId);
const backEdges = flowBackEdgeIds(list, validEdges);
const layer = flowAssignLayers(list, validEdges, backEdges);
const groupsMeta = new Map((opts.groups || []).map((group) => [group.id, group]));
const useFrames = (opts.groups || []).length > 1 && list.some((node) => node.group);
const layoutItems = components.map((comp) => {
const result = flowLayoutComponent(comp, layer, validEdges, backEdges, direction, metrics, byId, opts.effort);
const groupId = useFrames && comp.length && comp.every((node) => node.group && node.group === comp[0].group) && groupsMeta.has(comp[0].group) ? comp[0].group : '';
const padX = groupId ? 20 : 0;
const padTop = groupId ? 36 : 0;
const padBottom = groupId ? 20 : 0;
const boxW = result.rawMaxX - result.rawMinX + padX * 2;
const boxH = result.rawMaxY - result.rawMinY + padTop + padBottom;
const meta = groupId ? groupsMeta.get(groupId) : null;
const frame = meta ? { id: groupId, title: meta.title || groupId, x: 0, y: 0, w: boxW, h: boxH, collapsed: Boolean(meta.collapsed), count: meta.nodeCount || 0 } : null;
return { result, frame, shiftX: -result.rawMinX + padX, shiftY: -result.rawMinY + padTop, boxW, boxH, packX: 0, packY: 0 };
});
const packed = flowPackItems(layoutItems, metrics, opts, useFrames);
const width = packed.width;
const height = packed.height;
const placed = [];
const layoutEdges = [];
const groupFrames = [];
for (const item of layoutItems) {
const offsetX = item.packX + item.shiftX;
const offsetY = item.packY + item.shiftY;
for (const node of item.result.comp) {
node.x += offsetX;
node.y += offsetY;
placed.push(node);
}
if (item.frame) {
item.frame.x = item.packX;
item.frame.y = item.packY;
groupFrames.push(item.frame);
}
for (const edge of item.result.compEdges) {
const geometry = flowRouteToSvg(item.result.routes.get(edge.id), offsetX, offsetY);
layoutEdges.push(Object.assign({}, edge, geometry));
}
}
layoutEdges.sort((left, right) => (left.index || 0) - (right.index || 0));
const effortRank = { full: 0, reduced: 1, minimal: 2 };
const effort = layoutItems.reduce((worst, item) => (effortRank[item.result.effort] > effortRank[worst] ? item.result.effort : worst), 'full');
return { nodes: placed, edges: layoutEdges, width: Math.ceil(width), height: Math.ceil(height), direction, groups: groupFrames, effort };
}
function flowPackItems(layoutItems, metrics, opts, useFrames) {
let width = 0;
let height = 0;
if (useFrames && layoutItems.length) {
const gap = metrics.groupGap;
const maxRowWidth = opts.maxRowWidth || 1640;
const cellWidth = Math.max(...layoutItems.map((item) => item.boxW));
const columnsByWidth = Math.max(1, Math.floor((maxRowWidth + gap) / (cellWidth + gap)));
const maxColumns = Math.min(columnsByWidth, cellWidth <= 420 ? 3 : 2);
const rowCount = Math.ceil(layoutItems.length / maxColumns);
const base = Math.floor(layoutItems.length / rowCount);
const extra = layoutItems.length % rowCount;
const widestRow = base + (extra > 0 ? 1 : 0);
const gridWidth = widestRow * cellWidth + (widestRow - 1) * gap;
let cursorY = 0;
let itemIndex = 0;
for (let row = 0; row < rowCount; row += 1) {
const count = base + (row < extra ? 1 : 0);
const rowWidth = count * cellWidth + (count - 1) * gap;
const startX = (gridWidth - rowWidth) / 2;
let rowHeight = 0;
for (let column = 0; column < count; column += 1) {
const item = layoutItems[itemIndex];
itemIndex += 1;
item.packX = startX + column * (cellWidth + gap) + (cellWidth - item.boxW) / 2;
item.packY = cursorY;
rowHeight = Math.max(rowHeight, item.boxH);
}
cursorY += rowHeight + gap;
height = cursorY - gap;
}
width = gridWidth;
} else {
const gap = metrics.compGap;
const maxRowWidth = opts.maxRowWidth || 1640;
const isOrphan = (item) => !item.result.compEdges.length && item.result.comp.length <= 1;
const connected = layoutItems.filter((item) => !isOrphan(item));
const orphans = layoutItems.filter(isOrphan);
for (const item of orphans) for (const node of item.result.comp) node.isolated = true;
let componentX = 0;
let componentY = 0;
let rowHeight = 0;
const place = (item) => {
if (componentX > 0 && componentX + item.boxW > maxRowWidth) {
componentX = 0;
componentY += rowHeight + gap;
rowHeight = 0;
}
item.packX = componentX;
item.packY = componentY;
componentX += item.boxW + gap;
rowHeight = Math.max(rowHeight, item.boxH);
width = Math.max(width, item.packX + item.boxW);
height = Math.max(height, item.packY + item.boxH);
};
for (const item of connected) place(item);
if (orphans.length && connected.length) {
componentX = 0;
componentY += rowHeight + gap * 2;
rowHeight = 0;
}
for (const item of orphans) place(item);
}
return { width, height };
}
const FLOW_CLASS_PAD_X = 16;
const FLOW_CLASS_PAD_TOP = 46;
const FLOW_CLASS_PAD_BOTTOM = 18;
const FLOW_CLASS_COLLAPSED_HEIGHT = 58;
function flowClassMethodLabel(node, cls) {
const full = String(node.label || node.name || '');
const prefix = cls.name + '.';
if (node.className === cls.name && full.startsWith(prefix)) return full.slice(prefix.length) || node.name || full;
return full;
}
function flowShiftInnerEdge(edge, dx, dy) {
const points = (edge.points || []).map((point) => ({ x: point.x + dx, y: point.y + dy }));
return Object.assign({}, edge, {
points,
d: flowRoundedPath(points, 10),
labelX: (edge.labelX || 0) + dx,
labelY: (edge.labelY || 0) + dy,
bbox: [edge.bbox[0] + dx, edge.bbox[1] + dy, edge.bbox[2] + dx, edge.bbox[3] + dy],
});
}
function flowBuildClassLayout(analysis, labels, direction, options) {
const opts = options || {};
const collapsed = opts.collapsed || {};
const prepared = (analysis.nodes || []).map((node) => Object.assign({}, node, { subtitle: flowNodeSubtitle(node, labels) }));
const byId = new Map(prepared.map((node) => [node.id, node]));
const classes = (analysis.classes || []).slice().sort((left, right) => left.headerLine - right.headerLine || String(left.id).localeCompare(String(right.id)));
const classEntries = [];
const frameNodes = [];
for (const cls of classes) {
const isCollapsed = Boolean(collapsed[cls.id]);
const methods = prepared
.filter((node) => node.classId === cls.id)
.map((node) => Object.assign({}, node, { label: flowClassMethodLabel(node, cls) }));
const methodIds = new Set(methods.map((node) => node.id));
const internalEdges = (analysis.edges || [])
.filter((edge) => methodIds.has(edge.from) && methodIds.has(edge.to))
.map((edge) => Object.assign({}, edge));
let innerLayout = null;
if (!isCollapsed && methods.length) {
innerLayout = flowLayout(methods, internalEdges, { direction: 'TB', maxRowWidth: 920, effort: opts.effort });
}
const count = methods.length;
const headerWidth = flowEstimateTextWidth(cls.label, 13) + 170;
let width;
let height;
let offsetX = 0;
if (isCollapsed) {
width = Math.min(300, Math.max(190, headerWidth - 40));
height = FLOW_CLASS_COLLAPSED_HEIGHT;
} else if (innerLayout && innerLayout.nodes.length) {
width = Math.max(220, headerWidth, innerLayout.width + FLOW_CLASS_PAD_X * 2);
height = FLOW_CLASS_PAD_TOP + innerLayout.height + FLOW_CLASS_PAD_BOTTOM;
offsetX = (width - innerLayout.width) / 2;
} else {
width = Math.max(220, headerWidth);
height = FLOW_CLASS_PAD_TOP + FLOW_CLASS_PAD_BOTTOM;
}
const frameNode = {
id: cls.id,
kind: 'class',
containerKind: cls.containerKind || 'class',
name: cls.name,
label: cls.label,
className: cls.name,
path: cls.path,
headerLine: cls.headerLine,
startLine: cls.startLine,
endLine: cls.endLine,
code: cls.code,
w: Math.ceil(width),
h: Math.ceil(height),
classInfo: { memberCount: count, collapsed: isCollapsed },
synthetic: false,
};
frameNodes.push(frameNode);
classEntries.push({ cls, frameNode, methods, innerLayout, innerOffsetX: offsetX });
}
const rootNodes = frameNodes.concat(prepared.filter((node) => !node.classId).map((node) => Object.assign({}, node)));
rootNodes.sort((left, right) => (left.headerLine || 0) - (right.headerLine || 0) || String(left.id).localeCompare(String(right.id)));
const rootIds = new Set(rootNodes.map((node) => node.id));
const outerEdges = new Map();
const addOuter = (from, to, kind) => {
if (!rootIds.has(from) || !rootIds.has(to)) return;
const key = from + '>' + to;
if (outerEdges.has(key)) return;
outerEdges.set(key, { id: 'hier:' + key, from, to, kind: kind || 'call' });
};
for (const edge of analysis.edges || []) {
const fromNode = byId.get(edge.from);
const toNode = byId.get(edge.to);
if (!fromNode || !toNode) continue;
if (fromNode.classId && fromNode.classId === toNode.classId) continue;
addOuter(fromNode.classId || edge.from, toNode.classId || edge.to, edge.kind || 'call');
}
const classByName = new Map(classes.map((cls) => [cls.name, cls]));
for (const node of prepared) {
const owner = node.classId || node.id;
for (const call of node.calls || []) {
if (call.dotted) continue;
const cls = classByName.get(call.name);
if (cls && owner !== cls.id) addOuter(owner, cls.id, 'call');
}
}
const outerLayout = flowLayout(rootNodes, [...outerEdges.values()], { direction: direction === 'TB' ? 'TB' : 'LR', effort: opts.effort });
const placedById = new Map(outerLayout.nodes.map((node) => [node.id, node]));
const nodes = outerLayout.nodes.slice();
const edges = outerLayout.edges.slice();
const classMeta = [];
for (const entry of classEntries) {
const frame = placedById.get(entry.frameNode.id);
if (!frame) continue;
const baseX = frame.x + entry.innerOffsetX;
const baseY = frame.y + FLOW_CLASS_PAD_TOP;
if (entry.innerLayout) {
for (const method of entry.innerLayout.nodes) {
nodes.push(Object.assign({}, method, { x: method.x + baseX, y: method.y + baseY, classId: entry.cls.id, parentClass: entry.cls.id }));
}
for (const edge of entry.innerLayout.edges) edges.push(flowShiftInnerEdge(edge, baseX, baseY));
}
classMeta.push({
id: entry.cls.id,
name: entry.cls.name,
kind: entry.cls.containerKind || 'class',
x: frame.x,
y: frame.y,
w: frame.w,
h: frame.h,
collapsed: Boolean(entry.frameNode.classInfo && entry.frameNode.classInfo.collapsed),
memberCount: entry.methods.length,
});
}
return {
nodes,
edges,
width: outerLayout.width,
height: outerLayout.height,
direction: outerLayout.direction,
groups: [],
classes: classMeta,
effort: outerLayout.effort,
fitKey: opts.fitKey || null,
};
}
function flowNodeSubtitle(node, labels) {
if (node.kind === 'module') return labels.functionsCount.replace('{count}', String((node.functions || []).length));
if (node.kind === 'start' || node.kind === 'end' || node.synthetic) return '';
const from = node.headerLine || node.startLine || 1;
const to = node.endLine || from;
return labels.linesRange.replace('{from}', String(from)).replace('{to}', String(to));
}
function flowBuildLayout(analysis, labels, direction, options) {
const opts = options || {};
if (analysis && Array.isArray(analysis.classes) && analysis.classes.length) {
return flowBuildClassLayout(analysis, labels, direction, opts);
}
const nodes = analysis.nodes.map((node) => Object.assign({}, node, { subtitle: flowNodeSubtitle(node, labels) }));
const layout = flowLayout(nodes, analysis.edges, { direction, groups: analysis.groups || [], effort: opts.effort });
if (analysis.depthRails) layout.depthRails = true;
if (opts.fitKey) layout.fitKey = opts.fitKey;
return layout;
}
function flowComputeLayout(task) {
const job = flowComputeLayoutSteps(task);
for (const step of job.steps) step();
return job.result();
}
function flowComputeLayoutSteps(task) {
const labels = task.labels || {};
let layout = null;
if (task.kind === 'module') {
return {
steps: [
() => {
layout = flowBuildLayout(flowAnalyzeModule(task.files || [], task.docPath || '', labels), labels, 'LR', { fitKey: task.fitKey, effort: task.effort });
},
],
result: () => layout,
};
}
if (task.kind === 'line') {
const job = flowLineFlowParts(task.lines || [], task.lang, labels, task.docPath, { collapsedGroups: task.collapsedGroups });
return {
steps: job.steps.concat([
() => {
layout = flowBuildLayout(job.result(), labels, 'TB', { collapsed: task.collapsed || {}, fitKey: task.fitKey, effort: task.effort });
},
]),
result: () => layout,
};
}
return {
steps: [
() => {
const analysis = flowAnalyzeFunctions(task.lines || [], task.lang, labels, task.docPath);
layout = flowBuildLayout(analysis, labels, 'LR', { collapsed: task.collapsed || {}, fitKey: task.fitKey, effort: task.effort });
},
],
result: () => layout,
};
}
const FLOW_LOD_TIERS = ['full', 'compact', 'block', 'density'];
const FLOW_LOD_ZOOM = { full: 0.9, compact: 0.5, block: 0.3 };
const FLOW_LOD_HYSTERESIS = 0.05;
function flowLodRank(tier) {
const rank = FLOW_LOD_TIERS.indexOf(tier);
return rank < 0 ? 0 : rank;
}
function flowLodNatural(zoom) {
if (zoom >= FLOW_LOD_ZOOM.full) return 'full';
if (zoom >= FLOW_LOD_ZOOM.compact) return 'compact';
if (zoom >= FLOW_LOD_ZOOM.block) return 'block';
return 'density';
}
function flowLodTier(zoom, previous) {
const value = Number.isFinite(zoom) ? zoom : 1;
const natural = flowLodNatural(value);
if (!previous || FLOW_LOD_TIERS.indexOf(previous) < 0 || previous === natural) return natural;
const from = flowLodRank(previous);
const to = flowLodRank(natural);
if (Math.abs(from - to) !== 1) return natural;
if (to > from) {
return value >= FLOW_LOD_ZOOM[previous] - FLOW_LOD_HYSTERESIS ? previous : natural;
}
return value < FLOW_LOD_ZOOM[natural] + FLOW_LOD_HYSTERESIS ? previous : natural;
}
function flowBudgetHeavy(budget) {
if (!budget || budget.ok) return false;
const reasons = budget.reasons || [];
return reasons.indexOf('nodes') >= 0 || reasons.indexOf('edges') >= 0 || reasons.indexOf('dom') >= 0;
}
function flowLodForBudget(lod, budget, settled) {
if (!flowBudgetHeavy(budget)) return lod;
const rank = flowLodRank(lod);
if (settled) return FLOW_LOD_TIERS[Math.max(rank, flowLodRank('block'))];
return FLOW_LOD_TIERS[Math.min(FLOW_LOD_TIERS.length - 1, rank + 1)];
}
const FLOW_INDEX_CELL = 512;
const FLOW_INDEX_OFFSET = 500000;
function flowCellKey(cx, cy) {
return (cx + FLOW_INDEX_OFFSET) * 1000001 + (cy + FLOW_INDEX_OFFSET);
}
function flowIndexInsert(buckets, box, item) {
const x0 = Math.floor(box[0] / FLOW_INDEX_CELL);
const x1 = Math.floor(box[2] / FLOW_INDEX_CELL);
const y0 = Math.floor(box[1] / FLOW_INDEX_CELL);
const y1 = Math.floor(box[3] / FLOW_INDEX_CELL);
for (let cx = x0; cx <= x1; cx += 1) {
for (let cy = y0; cy <= y1; cy += 1) {
const key = flowCellKey(cx, cy);
const bucket = buckets.get(key);
if (bucket) bucket.push(item);
else buckets.set(key, [item]);
}
}
}
function flowSpatialIndex(layout) {
const nodes = (layout && layout.nodes) || [];
const edges = (layout && layout.edges) || [];
const index = {
cell: FLOW_INDEX_CELL,
nodeBuckets: new Map(),
edgeBuckets: new Map(),
nodeOrder: new Map(),
edgeOrder: new Map(),
nodes: 0,
edges: 0,
};
for (let order = 0; order < nodes.length; order += 1) {
const node = nodes[order];
index.nodeOrder.set(node, order);
flowIndexInsert(index.nodeBuckets, [node.x, node.y, node.x + node.w, node.y + node.h], node);
index.nodes += 1;
}
for (let order = 0; order < edges.length; order += 1) {
const edge = edges[order];
if (!edge.bbox) continue;
index.edgeOrder.set(edge, order);
flowIndexInsert(index.edgeBuckets, edge.bbox, edge);
index.edges += 1;
}
return index;
}
function flowIndexQuery(index, world) {
const result = { nodes: [], edges: [] };
if (!index || !world) return result;
const x0 = Math.floor(world.x / index.cell);
const x1 = Math.floor((world.x + world.w) / index.cell);
const y0 = Math.floor(world.y / index.cell);
const y1 = Math.floor((world.y + world.h) / index.cell);
const collect = (buckets, order, into) => {
const seen = new Set();
for (let cx = x0; cx <= x1; cx += 1) {
for (let cy = y0; cy <= y1; cy += 1) {
const bucket = buckets.get(flowCellKey(cx, cy));
if (!bucket) continue;
for (const item of bucket) {
if (seen.has(item)) continue;
seen.add(item);
into.push(item);
}
}
}
into.sort((left, right) => order.get(left) - order.get(right));
};
collect(index.nodeBuckets, index.nodeOrder, result.nodes);
collect(index.edgeBuckets, index.edgeOrder, result.edges);
return result;
}
function flowBoxHitsWorld(box, world) {
if (!box || !world) return false;
return box[2] >= world.x && box[0] <= world.x + world.w && box[3] >= world.y && box[1] <= world.y + world.h;
}
const FLOW_LAYOUT_SCALE = { reduced: 400, minimal: 1500 };
const FLOW_EFFORT_LEVELS = {
full: { sweeps: 4, crossings: true },
reduced: { sweeps: 1, crossings: false },
minimal: { sweeps: 0, crossings: false },
};
function flowLayoutEffort(nodeCount, override) {
const count = Number(nodeCount) || 0;
const level = FLOW_EFFORT_LEVELS[override]
? override
: count > FLOW_LAYOUT_SCALE.minimal
? 'minimal'
: count > FLOW_LAYOUT_SCALE.reduced
? 'reduced'
: 'full';
return Object.assign({ level }, FLOW_EFFORT_LEVELS[level]);
}
function flowEdgeLook(edge) {
const kind = edge && edge.kind;
const line =
kind === 'false'
? 'is-false'
: kind === 'loop'
? 'is-loop'
: kind === 'call'
? 'is-call'
: kind === 'import'
? 'is-import'
: kind === 'jump'
? 'is-jump'
: kind === 'early'
? 'is-early'
: '';
const back = Boolean(edge && edge.back) && !line ? 'is-back' : '';
const style = line || back;
const soft = kind === 'false' || kind === 'import' || kind === 'jump' || kind === 'early';
return {
line: style,
group: kind === 'loop' ? 'is-loop' : '',
marker: style === 'is-back' || kind === 'loop' ? '-accent' : soft ? '-soft' : '',
};
}
function flowNodeMap(layout) {
const map = new Map();
for (const node of (layout && layout.nodes) || []) map.set(node.id, node);
return map;
}
function flowMergeEdges(edges, nodeMap) {
const groups = new Map();
for (const edge of edges || []) {
if (!edge || edge.from === edge.to) continue;
const from = nodeMap && nodeMap.get(edge.from);
const to = nodeMap && nodeMap.get(edge.to);
if (!from || !to) continue;
const look = flowEdgeLook(edge);
const key = look.line || 'plain';
const segment =
'M' + Math.round(from.x + from.w / 2) + ' ' + Math.round(from.y + from.h / 2) +
'L' + Math.round(to.x + to.w / 2) + ' ' + Math.round(to.y + to.h / 2);
const group = groups.get(key);
if (group) {
group.d += segment;
group.count += 1;
} else {
groups.set(key, { key, line: look.line, d: segment, count: 1 });
}
}
return [...groups.values()];
}
function flowMinimapGeometry(layout, boxW, boxH) {
const nodes = (layout && layout.nodes) || [];
if (!nodes.length) return null;
let minX = Infinity;
let minY = Infinity;
let maxX = -Infinity;
let maxY = -Infinity;
for (const node of nodes) {
minX = Math.min(minX, node.x);
minY = Math.min(minY, node.y);
maxX = Math.max(maxX, node.x + node.w);
maxY = Math.max(maxY, node.y + node.h);
}
const pad = 24;
const w = Math.max(1, maxX - minX + pad * 2);
const h = Math.max(1, maxY - minY + pad * 2);
const scale = Math.min(boxW / w, boxH / h);
return { x: minX - pad, y: minY - pad, w, h, scale, width: w * scale, height: h * scale };
}
function flowContentRect(layout) {
const nodes = (layout && layout.nodes) || [];
if (!nodes.length) return null;
let minX = Infinity;
let minY = Infinity;
let maxX = -Infinity;
let maxY = -Infinity;
for (const node of nodes) {
minX = Math.min(minX, node.x);
minY = Math.min(minY, node.y);
maxX = Math.max(maxX, node.x + node.w);
maxY = Math.max(maxY, node.y + node.h);
}
return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}
function flowMinZoom(layout, stage) {
if (!layout || !layout.nodes.length || !stage || !stage.w || !stage.h) return FLOW_MIN_ZOOM;
return Math.max(FLOW_MIN_ZOOM, flowFitView(layout, stage).zoom * 0.5);
}
function flowClampView(view, bounds) {
const limit = bounds || {};
const minZoom = limit.minZoom > 0 ? limit.minZoom : FLOW_MIN_ZOOM;
const maxZoom = limit.maxZoom > 0 ? limit.maxZoom : FLOW_MAX_ZOOM;
const zoom = Math.max(minZoom, Math.min(maxZoom, Number(view.zoom) || 1));
const stage = limit.stage;
const rect = limit.rect;
if (!stage || !stage.w || !stage.h || !rect) return { zoom, x: view.x, y: view.y };
const slackX = stage.w / zoom;
const slackY = stage.h / zoom;
const clampAxis = (value, low, high) => (low <= high ? Math.max(low, Math.min(high, value)) : (low + high) / 2);
return {
zoom,
x: clampAxis(view.x, stage.w - (rect.x + rect.w + slackX) * zoom, (slackX - rect.x) * zoom),
y: clampAxis(view.y, stage.h - (rect.y + rect.h + slackY) * zoom, (slackY - rect.y) * zoom),
};
}
const FLOW_DOM_PER_NODE = { full: 5, compact: 3, block: 3, density: 0 };
const FLOW_DOM_PER_EDGE = { full: 3, compact: 2, block: 0, density: 0 };
const FLOW_DOM_PER_GROUP = 4;
const FLOW_DOM_BASE = 40;
function flowDomEstimate(stats) {
const measured = stats || {};
const tier = FLOW_DOM_PER_NODE[measured.lod] ? measured.lod : 'full';
const nodes = Math.max(0, Number(measured.nodes) || 0);
const edges = Math.max(0, Number(measured.edges) || 0);
const groups = Math.max(0, Number(measured.groups) || 0);
const edgeElements = tier === 'block' ? Math.min(edges, 8) : edges * FLOW_DOM_PER_EDGE[tier];
return FLOW_DOM_BASE + groups * FLOW_DOM_PER_GROUP + nodes * FLOW_DOM_PER_NODE[tier] + edgeElements;
}
function flowLodStep(lod, steps) {
const total = Number(steps) || 0;
const rank = flowLodRank(lod) + (total > 0 ? Math.round(total) : 0);
return FLOW_LOD_TIERS[Math.max(0, Math.min(FLOW_LOD_TIERS.length - 1, rank))];
}
const FLOW_LOD_FRAME_PENALTY = 1;
function flowFramePenalty(previous) {
const value = Number(previous) || 0;
return Math.min(FLOW_LOD_FRAME_PENALTY, Math.max(0, value + 1));
}
const FLOW_GRID_BASE = 26;
function flowGridLayers(zoom) {
const value = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
const fine = FLOW_GRID_BASE * value;
const fineOpacity = Math.max(0, Math.min(1, (fine - 7) / 5));
return {
fine: { size: Math.max(4, fine), opacity: fineOpacity },
coarse: { size: Math.max(16, fine * 4), opacity: 1 - fineOpacity },
};
}
var flowLangOverrides = {};
function flowReadLangOverride(path) {
var raw = flowLangOverrides[flowSlashPath(path)] || '';
return raw && FLOW_LANG_FAMILY[raw] ? raw : "";
}
self.onmessage = function (event) {
var data = event.data || {};
var task = data.task || {};
flowLangOverrides = task.langOverrides || {};
var started = Date.now();
try {
var layout = flowComputeLayout(task);
self.postMessage({ id: data.id, ok: true, layout: JSON.stringify(layout), ms: Date.now() - started });
} catch (error) {
self.postMessage({ id: data.id, ok: false, error: String((error && error.message) || error) });
}
};
