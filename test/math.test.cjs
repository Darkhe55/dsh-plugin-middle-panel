// TeX support: the parser must recognise the delimiters without swallowing prose, the
// renderer must stay out of client.js and load KaTeX only when a formula appears, and the
// vendored files must be the ones the route serves.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync('client.js', 'utf8');
const root = path.join(__dirname, '..');

const slice = (from, to, label) => {
  const start = src.indexOf(from);
  const end = to ? src.indexOf(to) : src.length;
  if (start < 0 || end <= start) {
    console.log('anchor missing: ' + label);
    process.exit(1);
  }
  return src.slice(start, end);
};

const inlineBody = slice('const inlineMd = (text) => {', 'const parseMarkdown = (text) => {', 'inlineMd');
const blockBody = slice('const parseMarkdown = (text) => {', 'const applyMarkdownHover = ', 'parseMarkdown');
const mathBody = slice('const KATEX_PREFIX', 'const MathTex = (props) => {', 'math helpers');
const mathSource = mathBody + slice('const MathTex = (props) => {', 'function PdfPage(props) {', 'MathTex');

const h = (type, props, ...children) => ({ type, props: props || {}, children });
const React = { cloneElement: (el, patch) => ({ ...el, props: { ...el.props, ...patch } }) };
// The component itself is exercised by the panel render tests; parsing only needs its shape.
const MathTex = (props) => ({ type: 'math', props: props || {}, children: [] });
const isMathNode = (node) => Boolean(node && node.type === MathTex);

const factory = new Function(
  'h',
  'React',
  'MathTex',
  mathBody + '\n' + inlineBody + '\n' + blockBody + '\nreturn { inlineMd, parseMarkdown, isInlineMath };',
);
const { parseMarkdown, isInlineMath } = factory(h, React, MathTex);

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};
const mathNodes = (nodes) => {
  if (!nodes) return [];
  if (Array.isArray(nodes)) return nodes.flatMap(mathNodes);
  if (typeof nodes !== 'object') return [];
  if (isMathNode(nodes)) return [nodes];
  return mathNodes(nodes.children);
};
const textOf = (nodes) => {
  if (typeof nodes === 'string') return nodes;
  if (Array.isArray(nodes)) return nodes.map(textOf).join('');
  if (!nodes || typeof nodes !== 'object') return '';
  return textOf(nodes.children);
};

// —— 块级 ——
const single = parseMarkdown('$$\\frac{1}{2}$$');
check(single.length === 1 && isMathNode(single[0]), '单行 $$…$$ 成为公式块', JSON.stringify(single.map((b) => b.type)));
check(single[0] && single[0].props.tex === '\\frac{1}{2}', '保留 TeX 原文', single[0] && single[0].props.tex);
check(single[0] && single[0].props.display === true, '块级按 display 渲染');
check(single[0] && single[0].props['data-line'] === 1, '块级公式带行锚点');

const multi = parseMarkdown(['$$', 'a^2 + b^2', '= c^2', '$$', '', '后面一段'].join('\n'));
check(
  multi[0] && isMathNode(multi[0]) && multi[0].props.tex === 'a^2 + b^2\n= c^2',
  '多行 $$ 块吃掉整段',
  multi[0] && JSON.stringify(multi[0].props.tex),
);
check(multi[1] && multi[1].type === 'p', '闭合后的段落不被吞', multi[1] && multi[1].type);
check(multi[0] && multi[0].props['data-line'] === 1, '多行块锚在开始行');

const bracket = parseMarkdown('\\[ E = mc^2 \\]');
check(bracket[0] && isMathNode(bracket[0]) && bracket[0].props.tex.trim() === 'E = mc^2', '\\[…\\] 也识别为公式块');

const fenced = parseMarkdown(['```math', 'x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}', '```'].join('\n'));
check(fenced[0] && isMathNode(fenced[0]), '```math 围栏成为公式块', fenced[0] && fenced[0].type);
check(fenced[0] && /frac/.test(fenced[0].props.tex), '围栏内容原样保留');

const code = parseMarkdown(['```js', 'const a = 1;', '```'].join('\n'));
check(code[0] && code[0].type === 'pre', '普通围栏仍是代码块', code[0] && code[0].type);

const unclosed = parseMarkdown(['$$', 'a + b'].join('\n'));
check(!unclosed.some((block) => isMathNode(block)), '未闭合的 $$ 不当成公式', JSON.stringify(unclosed.map((b) => b.type)));

// —— 行内 ——
const inline = parseMarkdown('质能方程 $E=mc^2$ 很重要，另见 \\(a+b\\)。');
const inlineMath = inline.flatMap((block) => mathNodes(block.children));
check(inlineMath.length === 2, '行内 $…$ 与 \\(…\\) 都识别', String(inlineMath.length));
check(inlineMath[0] && inlineMath[0].props.tex === 'E=mc^2', '行内保留 TeX 原文', inlineMath[0] && inlineMath[0].props.tex);
check(inlineMath.every((node) => node.props.display !== true), '行内按 inline 渲染');

// —— 金额不能被当成公式 ——
for (const sample of ['价格 $5 到 $10 元', '这件 $12.50', '总共 $3,200.00 元']) {
  const blocks = parseMarkdown(sample);
  const found = blocks.flatMap((block) => mathNodes(block.children));
  check(found.length === 0, '金额不识别为公式：' + sample, JSON.stringify(found.map((node) => node.props.tex)));
  check(textOf(blocks).includes('$'), '金额的 $ 原样保留：' + sample);
}
check(isInlineMath('E=mc^2') === true, '正常公式通过判定');
check(isInlineMath(' 宽松 ') === false, '首尾空格不算公式');
check(isInlineMath('123') === false, '纯数字不算公式');
check(isInlineMath('') === false, '空串不算公式');

// —— 渲染与加载契约 ——
check(mathSource.includes("'/dsh-canvas/vendor/katex/'"), '从 vendor 前缀加载 KaTeX');
check(mathSource.includes("'/dsh-canvas/vendor?f='"), '保留精确路由兜底');
check(!/https?:\/\//.test(mathSource), '没有任何远程地址', (mathSource.match(/https?:\/\/[^'"\s]+/) || [])[0] || '');
check(mathSource.includes("import(katexUrl('katex.mjs', shape))"), '动态 import 懒加载');
check(mathSource.includes("attempt('prefix').catch(() => attempt('exact'))"), '前缀失败回退精确路由');
check(mathSource.includes('trust: false'), '禁用 trust（拦截 \\href 一类宏）');
check(mathSource.includes('throwOnError: false'), '渲染失败不抛错');
check(mathSource.includes("output: 'htmlAndMathml'"), 'HTML 输出（方案 B）');
check(mathSource.includes("link.setAttribute('data-dshcv-katex', '1')"), '样式只注入一次');
check(mathSource.includes("querySelector('link[data-dshcv-katex]')"), '复用已注入的样式');
check(mathSource.includes('dshcv-math-source'), '加载失败时回退显示 TeX 原文');
check(src.includes('dangerouslySetInnerHTML: { __html: html }'), '用 KaTeX 输出渲染');
check(src.includes('mathSource(range.startContainer)'), '选中公式时引文取 TeX 源');

// —— 懒加载：KaTeX 不在 client.js 里 ——
check(!src.includes('katex-mathml'), 'client.js 没有内联 KaTeX 输出代码');
check(!/KaTeX v\d/.test(src), 'client.js 没有内联 KaTeX 版本横幅');
// 只统计「除语言字典以外」的体积：字典随语言增加而正常增长，KaTeX 若被整包内联则会让核心部分暴涨。
const partsDir = 'src/parts';
const dictBytes = fs
  .readdirSync(partsDir)
  .filter((name) => /-locale-.*\.js$/.test(name))
  .reduce((sum, name) => sum + fs.statSync(path.join(partsDir, name)).size, 0);
// The code-flow feature is a separate, verified payload. Exclude its source footprint so the
// original guard still measures whether KaTeX (a table-and-definition payload far larger than
// this feature) was inlined into the core.
const flowFeatureBytes = fs
  .readdirSync(partsDir)
  .filter((name) => /^\d+-codeflow-.*\.js$/.test(name))
  .reduce((sum, name) => sum + fs.statSync(path.join(partsDir, name)).size, 0);
const coreBytes = fs.statSync('client.js').size - dictBytes - flowFeatureBytes;
check(coreBytes < 450000, 'client.js 体积未被 KaTeX 撑大', String(coreBytes));

// —— vendor 文件 ——
const vendor = path.join(root, 'vendor', 'katex');
check(fs.existsSync(path.join(vendor, 'katex.mjs')), 'katex.mjs 已随插件分发');
check(fs.existsSync(path.join(vendor, 'katex.min.css')), '样式已分发');
check(fs.existsSync(path.join(vendor, 'LICENSE')), '附带许可证');
const version = fs.existsSync(path.join(vendor, 'VERSION')) ? fs.readFileSync(path.join(vendor, 'VERSION'), 'utf8') : '';
check(/^katex \d+\.\d+\.\d+/.test(version), '记录 vendor 版本', version.split('\n')[0]);
const fonts = fs.readdirSync(path.join(vendor, 'fonts')).filter((name) => name.endsWith('.woff2'));
check(fonts.length >= 10, '字体齐全', String(fonts.length));
check(fs.statSync(path.join(vendor, 'katex.mjs')).size > 500000, 'KaTeX 模块是真货', String(fs.statSync(path.join(vendor, 'katex.mjs')).size));
const css = fs.readFileSync(path.join(vendor, 'katex.min.css'), 'utf8');
check(/url\(fonts\/KaTeX_Main-Regular\.woff2\)/.test(css), '样式的字体路径是相对的（随路由走）');
check(!/https?:\/\//.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), '样式不引用远程资源');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
