// The panel follows DSH's locale service: eight built-in languages, a message-id dictionary where
// the Chinese string itself is the id, and a translator that re-renders the panel on switch.
const fs = require('fs');
const path = require('path');
const { readSource } = require('./_source.cjs');

const root = path.join(__dirname, '..');
const src = readSource();
const built = fs.readFileSync(path.join(root, 'client.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

// —— DSH 的八种内置语言 ——
const dshLocales = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'];
const declared = (src.match(/const CANVAS_LOCALES = \[([^\]]+)\]/) || [, ''])[1]
  .split(',')
  .map((item) => item.trim().replace(/['"]/g, ''))
  .filter(Boolean);
check(declared.length === dshLocales.length, '语言数量与 DSH 一致（8）', String(declared.length));
check(dshLocales.every((id) => declared.includes(id)), '覆盖 DSH 的全部语言', declared.join(','));

// —— 接入 locale 服务 ——
check(/inject: \[[^\]]*'locale'/.test(src), '客户端注入 locale 服务');
check(src.includes('installLocale(ctx);'), 'apply 时注册字典');
check(src.includes("locale.subscribe(() => notify())"), '语言切换时重渲染面板');
check(
  (pkg.dsh.client.inject || []).includes('@deepseek-ai/dsh-client-locale'),
  '清单里声明 locale 客户端依赖',
  JSON.stringify(pkg.dsh.client.inject),
);

// —— 字典：每个用到的 msgid 都有英文 ——
const dictText = fs.readFileSync(path.join(root, 'src', 'parts', '06-locale-en.js'), 'utf8');
const body = dictText.slice(dictText.indexOf('Object.assign(CANVAS_DICTS.en, {') + 'Object.assign(CANVAS_DICTS.en, {'.length, dictText.lastIndexOf('});'));
const dictionary = JSON.parse('{' + body.replace(/,\s*$/, '') + '}');
const used = new Set();
const re = /\bt\('((?:\\.|[^'\\])*)'/g;
let match;
while ((match = re.exec(src)) !== null) used.add(match[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\'));
const missing = [...used].filter((id) => !Object.prototype.hasOwnProperty.call(dictionary, id));
check(missing.length === 0, '所有 t() 文案都有英文条目', missing.slice(0, 6).join(' | ') + (missing.length > 6 ? ' …' : ''));
check(Object.keys(dictionary).length >= used.size, '字典没有缺项', Object.keys(dictionary).length + ' / ' + used.size);
const untranslated = Object.entries(dictionary).filter(([, value]) => typeof value !== 'string' || !value.trim());
check(untranslated.length === 0, '英文条目都非空', untranslated.slice(0, 4).map(([key]) => key).join(' | '));
const cjk = Object.entries(dictionary).filter(([, value]) => /[\u4e00-\u9fff]/.test(value));
check(cjk.length === 0, '英文条目里没有残留中文', cjk.slice(0, 4).map(([key]) => key).join(' | '));

// —— 占位符替换 ——
const sub = src.slice(src.indexOf('function substitute(template, params) {'), src.indexOf('// Translate one message id'));
const substitute = new Function(sub + '\nreturn substitute;')();
check(substitute('第 {n} 页', { n: 3 }) === '第 3 页', '占位符被替换');
check(substitute('没有占位符', { n: 1 }) === '没有占位符', '没有占位符时原样返回');
check(substitute('{missing}', {}) === '{missing}', '未知占位符保持原样');

// —— 模块作用域不能调用 t（部件按文件名顺序拼接，locale 定义在其后）——
// A module-scope assignment would be evaluated before the locale part defines t.
const moduleScopeT = src
  .split(/\r?\n/)
  .filter((line) => /^    (const|let|var) \w+ = [^=]*\bt\('/.test(line));
check(moduleScopeT.length === 0, '没有模块作用域的 t() 调用（避免初始化顺序崩溃）', moduleScopeT.slice(0, 2).join(' | '));

// —— 不能残留硬编码的中文界面文案 ——
// Diagnostics (devlog/console), data attributes and storage keys stay as they are; everything a
// reader can see goes through t(). Dictionary files are exempt by definition.
const SKIP_LINES = ['devlog(', 'console.', 'dataset', 'localStorage', 'querySelector', 'data-', 'aria-hidden'];
const isDictionary = (name) => /-locale-[a-z]{2}\.js$/.test(name);
const rawUi = [];
for (const file of fs.readdirSync(path.join(root, 'src', 'parts')).filter((name) => name.endsWith('.js'))) {
  if (isDictionary(file)) continue;
  const lines = fs.readFileSync(path.join(root, 'src', 'parts', file), 'utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    if (line.trim().startsWith('//')) return;
    if (SKIP_LINES.some((marker) => line.includes(marker))) return;
    const re = /(['"`])((?:\\.|(?!\1)[^\\\n])*[\u4e00-\u9fff](?:\\.|(?!\1)[^\\\n])*)\1/g;
    let match;
    while ((match = re.exec(line)) !== null) {
      if (/t\($/.test(line.slice(0, match.index))) continue;
      rawUi.push(file + ':' + (index + 1) + ' ' + match[2].slice(0, 30));
    }
  });
}
check(rawUi.length === 0, '没有残留的硬编码界面文案', rawUi.slice(0, 5).join(' | '));

// —— 其它语言字典与英文键集一致 ——
const readDict = (file) => {
  const text = fs.readFileSync(path.join(root, 'src', 'parts', file), 'utf8');
  const start = text.indexOf('{', text.indexOf('Object.assign'));
  const body = text.slice(start + 1, text.lastIndexOf('}'));
  return JSON.parse('{' + body.replace(/,\s*$/, '') + '}');
};
const enKeys = Object.keys(dictionary).sort();
for (const language of ['ja', 'es', 'fr', 'de', 'ru', 'pt']) {
  const file = fs
    .readdirSync(path.join(root, 'src', 'parts'))
    .find((name) => new RegExp('-locale-' + language + '\\.js$').test(name));
  if (!file) {
    console.log('注意 ' + language + ' 字典尚未提供（回退到英文）');
    continue;
  }
  const entries = readDict(file);
  const keys = Object.keys(entries).sort();
  check(keys.length === enKeys.length && keys.every((key, index) => key === enKeys[index]), language + ' 字典键集与英文一致', keys.length + ' / ' + enKeys.length);
  // Japanese legitimately uses CJK characters, so only the non-CJK languages are checked for
  // leftover Chinese; all of them must be non-empty.
  const bad = Object.values(entries).filter(
    (value) => typeof value !== 'string' || !value.trim() || (language !== 'ja' && /[\u4e00-\u9fff]/.test(value)),
  );
  check(bad.length === 0, language + ' 字典没有空值或残留中文', String(bad.length));
}

// —— 构建产物 ——
check(built.includes('Object.assign(CANVAS_DICTS.en, {'), '构建产物包含英文字典');
check(built.includes("const CANVAS_LOCALES = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt']"), '构建产物包含语言清单');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
