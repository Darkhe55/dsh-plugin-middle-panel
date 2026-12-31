// Code-flow feature: pure analysis/layout checks plus integration contracts the view depends on.
const fs = require('fs');
const path = require('path');
const { readSource } = require('./_source.cjs');

const root = path.join(__dirname, '..');
const partsDir = path.join(root, 'src', 'parts');
const flowParts = fs.readdirSync(partsDir).filter((name) => /^\d+-codeflow-.*\.js$/.test(name)).sort();
const flowSource = (pattern) =>
  flowParts
    .filter((name) => pattern.test(name))
    .map((name) => fs.readFileSync(path.join(partsDir, name), 'utf8'))
    .join('\n');
const coreSource = flowSource(/codeflow-(shared|language|detect|profile|syntax|classes|functions|modules|lines|groups|blocks|keywords|edges)\.js$/);
const layoutSource = flowSource(/codeflow-(topology|layout|routing|pack|hierarchy)\.js$/);
const dataSource = flowSource(/codeflow-(data|index|compose|nav|shapes)\.js$/);
const viewSource = flowSource(/codeflow-(style|shapes|card|data|index|nav|hooks|density|follow|search|anchor|minimap|parts|chrome|labels|hints|keys|actions|drag|module|frame|effects|doc)\.js$/);
const src = readSource();
const built = fs.readFileSync(path.join(root, 'client.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const labels = { top: 'TOP', start: 'START', end: 'END', trueLabel: 'YES', falseLabel: 'NO', loopLabel: 'LOOP', functionsCount: '{count} functions', linesRange: 'Lines {from}-{to}' };

const api = new Function(
  coreSource +
    '\n' +
    layoutSource +
    '\n' +
    dataSource +
    '\nreturn { flowDetectLang, flowLangOf, flowAnalyzeFunctions, flowLineFlow, flowAnalyzeModule, flowLayout, flowImportSpecifiers, flowNodeBox, flowBuildLayout, flowCardPlacement, flowVisibleGraph, flowZoomAtPoint, flowNearestNodeInDirection, flowPinchView, flowPinchDistance, flowAdjacency, flowChainFrom, flowSearchNodes, flowMinimapGeometry, flowAnchorNode, flowFitView, flowContentRect, flowMinZoom, flowClampView, flowDomEstimate, flowLodStep, flowFramePenalty, flowGridLayers, flowLayoutEffort, flowModuleSubset, flowLabelChip, flowClauseWord, flowDepthRails, flowComputeLayoutSteps, flowShapePathData, flowOverviewShapes, flowOverviewEdges };',
)();

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

// —— language detection and file gating ——
for (const [name, expected] of [
  ['app.js', 'js'], ['a.tsx', 'ts'], ['main.py', 'py'], ['lib.rs', 'rs'], ['main.go', 'go'], ['A.java', 'java'], ['X.kt', 'java'], ['a.cs', 'c'], ['b.php', 'php'], ['c.rb', 'rb'], ['d.lua', 'lua'], ['run.sh', 'sh'], ['Dockerfile', 'sh'],
]) {
  check(api.flowLangOf(name) === expected, '识别语言 ' + name, api.flowLangOf(name));
}
for (const name of ['README.md', 'data.json', 'page.html', 'style.css', 'config.yaml']) {
  check(api.flowLangOf(name) === '', '不对非流程文件启用 ' + name, api.flowLangOf(name));
}

// —— functions, methods, arrows and call edges ——
const jsSample = [
  '// add numbers',
  'export function add(a, b) {',
  '  return sub(a, -b);',
  '}',
  '',
  'function sub(a, b) {',
  '  if (a > b) {',
  '    return add(a, -b);',
  '  }',
  '  return a - b;',
  '}',
  '',
  'const mul = (a, b) => a * b;',
  'class Calc {',
  '  constructor(base) { this.base = base; }',
  '  run(x) {',
  '    return add(this.base, x);',
  '  }',
  '}',
].join('\n');
const jsResult = api.flowAnalyzeFunctions(jsSample.split('\n'), 'js', labels, 'demo.js');
const jsNodes = jsResult.nodes;
const jsNames = jsNodes.map((node) => node.name);
check(jsNames.includes('add') && jsNames.includes('sub') && jsNames.includes('mul'), '识别函数与箭头函数', jsNames.join(','));
check(jsNames.includes('constructor') && jsNames.includes('run'), '识别类构造器与方法', jsNames.join(','));
check(jsNodes.find((node) => node.name === 'add').startLine === 1, '函数节点包含上方注释', String(jsNodes.find((node) => node.name === 'add').startLine));
check(jsNodes.find((node) => node.name === 'mul').endLine === 13, '表达式箭头函数不吞掉后面的类', String(jsNodes.find((node) => node.name === 'mul').endLine));
check(jsNodes.find((node) => node.name === 'mul').expression === true, '表达式箭头函数被识别为单行节点');
const jsEdgeText = jsResult.edges.map((edge) => edge.from + '>' + edge.to).join(' | ');
check(jsEdgeText.includes('fn:2:add>fn:6:sub'), '函数调用边 add → sub', jsEdgeText);
check(jsEdgeText.includes('fn:6:sub>fn:2:add'), '递归/互相调用边保留', jsEdgeText);
check(jsEdgeText.includes('fn:16:run>fn:2:add'), '方法调用边解析到函数', jsEdgeText);

// Default values, destructured parameters and type annotations put braces at the header depth;
// the body must still be the brace after the parameter list.
const paramSample = [
  'function withDefaults(a = {}, { b, c } = {}) {',
  '  return a;',
  '}',
  'function typed(a: { x: number } = { x: 1 }) {',
  '  return a.x;',
  '}',
  'function plain(x) {',
  '  return x;',
  '}',
].join('\n');
const paramResult = api.flowAnalyzeFunctions(paramSample.split('\n'), 'ts', labels, 'params.ts');
check(
  paramResult.nodes.length === 3 && paramResult.nodes[0].endLine === 3 && paramResult.nodes[1].endLine === 6 && paramResult.nodes[2].endLine === 9,
  '默认参数、解构参数与类型注解不打断函数体识别',
  JSON.stringify(paramResult.nodes.map((node) => [node.name, node.headerLine, node.endLine])),
);

// Python: class methods, async functions, nested calls, decorator/comment lines.
const pySample = [
  'class Box:',
  '    def __init__(self, x):',
  '        self.x = x',
  '',
  '    def get(self):',
  '        return self.x',
  '',
  'def helper(v):',
  '    return v + 1',
  '',
  '@trace',
  'async def run():',
  '    b = Box(helper(1))',
  '    return b.get()',
].join('\n');
const pyResult = api.flowAnalyzeFunctions(pySample.split('\n'), 'py', labels, 'demo.py');
const pyNames = pyResult.nodes.map((node) => node.label);
check(pyNames.includes('Box.__init__') && pyNames.includes('Box.get') && pyNames.includes('run'), '识别 Python 方法与异步函数', pyNames.join(','));
check(pyResult.nodes.find((node) => node.name === 'run').startLine === 11, 'Python 函数节点包含装饰器/注释起点', String(pyResult.nodes.find((node) => node.name === 'run').startLine));
check(pyResult.edges.some((edge) => edge.from === 'fn:12:run' && edge.to === 'fn:8:helper'), 'Python 嵌套调用 helper 被解析', pyResult.edges.map((e) => e.from + '>' + e.to).join(','));
check(pyResult.edges.some((edge) => edge.from === 'fn:12:run' && edge.to === 'fn:5:get'), 'Python self/成员方法调用被解析', pyResult.edges.map((e) => e.from + '>' + e.to).join(','));

// Other common structures: a few smoke checks so a parser regression is visible.
for (const [lang, text, expected] of [
  ['rs', 'fn alpha() {\n  beta();\n}\nfn beta() {}\n', 'alpha'],
  ['go', 'func alpha() {\n  beta()\n}\nfunc beta() {}\n', 'alpha'],
  ['java', 'class A {\n  void alpha() {\n    beta();\n  }\n  void beta() {}\n}\n', 'alpha'],
  ['c', 'int alpha(void) {\n  beta();\n}\nint beta(void) { return 1; }\n', 'alpha'],
  ['php', '<?php\nfunction alpha() { beta(); }\nfunction beta() {}\n', 'alpha'],
  ['sh', 'alpha() {\n  beta\n}\n', 'alpha'],
  ['rb', 'def alpha\n  beta\nend\n', 'alpha'],
  ['lua', 'function alpha()\n  beta()\nend\n', 'alpha'],
]) {
  const result = api.flowAnalyzeFunctions(text.split('\n'), lang, labels, 'sample.' + lang);
  check(result.nodes.some((node) => node.name === expected), lang + ' 解析到函数 ' + expected, result.nodes.map((node) => node.name).join(','));
}

// —— module view: cross-file imports and call dependencies ——
const files = [
  { path: 'src/app.js', text: "import { add } from './util';\nimport { unused } from './empty';\nexport function main() {\n  return add(1, 2);\n}\n" },
  { path: 'src/util.js', text: 'export function add(a, b) { return a + b; }\n' },
  { path: 'src/empty.js', text: 'export const value = 1;\n' },
  { path: 'src/loose.js', text: 'function addAgain(a, b) { return a + b; }\nexport function run() { return addAgain(1, 2); }\n' },
];
const moduleResult = api.flowAnalyzeModule(files, 'src/app.js', labels);
check(moduleResult.nodes.length === 4, '模块视图包含同目录全部代码文件', String(moduleResult.nodes.length));
check(moduleResult.nodes.find((node) => node.path === 'src/app.js').active === true, '模块视图标记当前文件');
const moduleEdges = moduleResult.edges.map((edge) => edge.from + '>' + edge.to + '[' + edge.kind + ']').join(' | ');
check(moduleEdges.includes('mod:src/app.js>mod:src/util.js[import]'), '模块视图包含跨文件导入边', moduleEdges);
check(moduleEdges.includes('mod:src/util.js>mod:src/util.js') === false, '模块视图没有自环依赖', moduleEdges);
check(moduleResult.nodes.find((node) => node.path === 'src/app.js').code.includes('export function main'), '模块节点携带完整文件代码');
const commentedImports = api.flowImportSpecifiers(
  ["// import fake from './commented.js';", "import { real } from './real.js';", "/* require('./block-comment.js') */"],
  'js',
);
check(
  commentedImports.includes('./real.js') && !commentedImports.includes('./commented.js') && !commentedImports.includes('./block-comment.js'),
  '导入解析忽略注释里的伪 import',
  commentedImports.join(','),
);
const cImports = api.flowImportSpecifiers(['#include "util.h"', '// #include "commented.h"'], 'c');
check(cImports.includes('util.h') && !cImports.includes('commented.h'), 'C 预处理 include 仍被识别', cImports.join(','));

// —— line-level flow: each non-brace line is a node; branches and loops are real edges ——
const lineSample = [
  'function sum(xs) {',
  '  let total = 0;',
  '  for (const x of xs) {',
  '    total += x;',
  '  }',
  '  if (total > 10) {',
  '    return total;',
  '  } else {',
  '    return 0;',
  '  }',
  '}',
].join('\n');
const lineResult = api.flowLineFlow(lineSample.split('\n'), 'js', labels, 'demo.js');
const lineNodes = lineResult.nodes.filter((node) => !node.synthetic);
check(lineNodes.length === 8, '逐行粒度跳过纯括号行且保留 8 条语句行', String(lineNodes.length));
check(lineNodes.some((node) => node.kind === 'decision') && lineNodes.some((node) => node.kind === 'terminal'), '逐行节点区分判断/返回等标准形状');
check(lineResult.nodes.some((node) => node.kind === 'start') && lineResult.nodes.some((node) => node.kind === 'end'), '逐行流程图有起止终端');
const lineEdgeText = lineResult.edges.map((edge) => edge.from + '>' + edge.to + '[' + (edge.label || edge.kind) + ']').join(' | ');
check(lineEdgeText.includes('ln:3>ln:4[YES]'), '循环入口边带 YES 标签', lineEdgeText);
check(lineEdgeText.includes('ln:3>ln:6[NO]'), '循环退出边带 NO 标签', lineEdgeText);
check(lineEdgeText.includes('ln:4>ln:3[LOOP]'), '循环回边存在', lineEdgeText);
check(lineEdgeText.includes('ln:6>ln:7[YES]') && lineEdgeText.includes('ln:6>ln:8[NO]'), 'if/else 双分支边存在', lineEdgeText);
check(lineEdgeText.includes('ln:7>flow:end') && lineEdgeText.includes('ln:9>flow:end'), 'return 分支结束于 End', lineEdgeText);
check(!lineEdgeText.includes('ln:7>ln:8'), 'return 后不会误连到 else 分支', lineEdgeText);

// Python line flow (indentation blocks).
const pyLines = ['if ok:', '    go()', 'else:', '    stop()', 'done()'].join('\n');
const pyLineResult = api.flowLineFlow(pyLines.split('\n'), 'py', labels, 'demo.py');
const pyLineEdges = pyLineResult.edges.map((edge) => edge.from + '>' + edge.to + '[' + (edge.label || edge.kind) + ']').join(' | ');
check(pyLineEdges.includes('ln:1>ln:2[YES]') && pyLineEdges.includes('ln:1>ln:3[NO]'), 'Python 缩进块产生 if 双分支边', pyLineEdges);
check(pyLineEdges.includes('ln:2>ln:5') && pyLineEdges.includes('ln:4>ln:5'), 'Python 分支汇合到后续语句', pyLineEdges);

// —— language profile: scaffolding, declarations, comments, jumps and guard clauses ——
const commentSample = [
  'function f(x) {',
  '  // normalize the input',
  '  const y = x + 1;',
  '  return y;',
  '}',
].join('\n');
const commentFlow = api.flowLineFlow(commentSample.split('\n'), 'js', labels, 'c.js');
const commentNodes = commentFlow.nodes.filter((node) => !node.synthetic);
check(commentNodes.length === 3 && !commentNodes.some((node) => node.kind === 'comment'), '注释行不进入流程链', String(commentNodes.length));
check(commentNodes[1].note === '// normalize the input', '注释挂到下一条语句的注解', String(commentNodes[1].note));

const rbFlow = api.flowLineFlow(['def run(x)', '  if x', '    puts x', '  end', 'end'].join('\n').split('\n'), 'rb', labels, 'a.rb');
check(rbFlow.nodes.filter((node) => !node.synthetic).length === 3, 'Ruby 的 end 行不生成节点', String(rbFlow.nodes.filter((node) => !node.synthetic).length));
const shFlow = api.flowLineFlow(['if [ -f x ]; then', '  echo x', 'fi'].join('\n').split('\n'), 'sh', labels, 'a.sh');
check(shFlow.nodes.filter((node) => !node.synthetic).length === 2, 'Shell 的 fi 行不生成节点', String(shFlow.nodes.filter((node) => !node.synthetic).length));

const jsUseKinds = api
  .flowLineFlow(['use(item);'].join('\n').split('\n'), 'js', labels, 'u.js')
  .nodes.filter((node) => !node.synthetic)
  .map((node) => node.kind);
check(jsUseKinds[0] === 'process', 'JS 里的 use(...) 调用不是声明', jsUseKinds.join(','));
const rsUseKinds = api
  .flowLineFlow(['use std::io;'].join('\n').split('\n'), 'rs', labels, 'u.rs')
  .nodes.filter((node) => !node.synthetic)
  .map((node) => node.kind);
check(rsUseKinds[0] === 'declare', 'Rust 的 use 语句是声明', rsUseKinds.join(','));

const declKinds = api
  .flowLineFlow(['import x from "y";', 'console.log(x);'].join('\n').split('\n'), 'js', labels, 'd.js')
  .nodes.filter((node) => !node.synthetic)
  .map((node) => node.kind);
check(declKinds[0] === 'declare' && declKinds[1] === 'io', '声明与 I/O 分属不同形状', declKinds.join(','));

const jumpSample = [
  'function scan(items) {',
  '  for (const item of items) {',
  '    if (item.skip) {',
  '      continue;',
  '    }',
  '    if (item.stop) {',
  '      break;',
  '    }',
  '    use(item);',
  '  }',
  '  done();',
  '}',
].join('\n');
const jumpEdges = api
  .flowLineFlow(jumpSample.split('\n'), 'js', labels, 'j.js')
  .edges.map((edge) => edge.from + '>' + edge.to + '[' + (edge.label || edge.kind) + ']')
  .join(' | ');
check(jumpEdges.includes('ln:4>ln:2[continue]'), 'continue 回到最近的循环头', jumpEdges);
check(jumpEdges.includes('ln:7>ln:11[break]'), 'break 跳到最近的循环出口', jumpEdges);
check(!jumpEdges.includes('ln:4>ln:6') && !jumpEdges.includes('ln:7>ln:9'), '跳转语句不再顺序落到下一行', jumpEdges);

const guardSample = [
  'function load(path) {',
  '  try {',
  '    return read(path);',
  '  } catch (error) {',
  '    return null;',
  '  }',
  '}',
].join('\n');
const guardEdges = api
  .flowLineFlow(guardSample.split('\n'), 'js', labels, 'g.js')
  .edges.map((edge) => edge.from + '>' + edge.to + '[' + (edge.label || edge.kind) + ']')
  .join(' | ');
check(guardEdges.includes('ln:2>ln:4[error]') && guardEdges.includes('ln:2>ln:3'), 'try 的正常路径与异常分支分别连出', guardEdges);
const pyGuardEdges = api
  .flowLineFlow(['try:', '    risky()', 'except ValueError:', '    recover()', 'done()'].join('\n').split('\n'), 'py', labels, 'g.py')
  .edges.map((edge) => edge.from + '>' + edge.to + '[' + (edge.label || edge.kind) + ']')
  .join(' | ');
check(pyGuardEdges.includes('ln:1>ln:3[error]'), 'Python try/except 产生异常分支', pyGuardEdges);

const switchSample = [
  'function pick(mode) {',
  '  switch (mode) {',
  "    case 'fast':",
  '      return 1;',
  "    case 'safe':",
  '      return 2;',
  '    default:',
  '      return 3;',
  '  }',
  '}',
].join('\n');
const switchFlow = api.flowLineFlow(switchSample.split('\n'), 'js', labels, 's.js');
const switchEdges = switchFlow.edges.map((edge) => edge.from + '>' + edge.to + '[' + (edge.label || edge.kind) + ']').join(' | ');
check(
  switchEdges.includes('ln:2>ln:3[fast]') && switchEdges.includes('ln:2>ln:5[safe]') && switchEdges.includes('ln:2>ln:7[default]'),
  'switch 的每个 case 都是带模式标签的分支',
  switchEdges,
);
const switchLayout = api.flowBuildLayout(switchFlow, labels, 'TB');
const switchLabels = switchLayout.edges.filter((edge) => edge.label).map((edge) => ({ x: edge.labelX, y: edge.labelY }));
let labelClashes = 0;
for (let a = 0; a < switchLabels.length; a += 1) {
  for (let b = a + 1; b < switchLabels.length; b += 1) {
    if (Math.abs(switchLabels[a].x - switchLabels[b].x) < 12 && Math.abs(switchLabels[a].y - switchLabels[b].y) < 10) labelClashes += 1;
  }
}
check(labelClashes === 0, '同一节点出发的多个标签互不重叠', String(labelClashes));

const oneLineFlow = api.flowLineFlow(['function f(x) {', '  if (x) return 1;', '  return 2;', '}'].join('\n').split('\n'), 'js', labels, 'o.js');
const oneLinePair = oneLineFlow.edges.filter((edge) => edge.from === 'ln:2' && edge.to === 'ln:3');
check(
  oneLinePair.length === 2 && oneLinePair.some((edge) => edge.label === 'YES') && oneLinePair.some((edge) => edge.label === 'NO'),
  '单行 if 的真伪两条边并存',
  JSON.stringify(oneLinePair.map((edge) => edge.id + ':' + edge.label)),
);

const pyMatchEdges = api
  .flowLineFlow(['match value:', '    case 1:', '        one()', '    case _:', '        other()', 'done()'].join('\n').split('\n'), 'py', labels, 'mt.py')
  .edges.map((edge) => edge.from + '>' + edge.to + '[' + (edge.label || edge.kind) + ']')
  .join(' | ');
check(pyMatchEdges.includes('ln:1>ln:2[1]') && pyMatchEdges.includes('ln:1>ln:4[_]'), 'Python match 的每个 case 都是分支', pyMatchEdges);

const pyElseEdges = api
  .flowLineFlow(['for item in items:', '    if item:', '        continue', '    use(item)', 'else:', '    done()'].join('\n').split('\n'), 'py', labels, 'e.py')
  .edges.map((edge) => edge.from + '>' + edge.to + '[' + (edge.label || edge.kind) + ']')
  .join(' | ');
check(pyElseEdges.includes('ln:1>ln:5[loop else]'), 'Python for-else 标为循环正常结束', pyElseEdges);

const entryFlow = api.flowLineFlow(['if __name__ == "__main__":', '    main()'].join('\n').split('\n'), 'py', labels, 'm.py');
check(entryFlow.nodes.some((node) => node.entry), 'Python 主入口被标记', JSON.stringify(entryFlow.nodes.map((node) => [node.id, Boolean(node.entry)])));

// —— keyword-delimited languages, Rust match arms, Go fallthrough and labelled jumps ——
const edgeTextOf = (text, lang, name) =>
  api
    .flowLineFlow(text.split('\n'), lang, labels, name)
    .edges.map((edge) => edge.from + '>' + edge.to + '[' + (edge.label || edge.kind) + ']')
    .join(' | ');

const rbGuardEdges = edgeTextOf(
  ['def run(x)', '  begin', '    risky', '  rescue StandardError => e', '    recover', '  ensure', '    cleanup', '  end', '  done', 'end'].join('\n'),
  'rb',
  'a.rb',
);
check(
  rbGuardEdges.includes('ln:2>ln:3[true]') && rbGuardEdges.includes('ln:2>ln:4[error]') && rbGuardEdges.includes('ln:4>ln:5') && rbGuardEdges.includes('ln:7>ln:9'),
  'Ruby begin/rescue/ensure 形成守卫链',
  rbGuardEdges,
);

const luaRepeatEdges = edgeTextOf(['local function run()', '  repeat', '    step()', '  until done', '  finish()', 'end'].join('\n'), 'lua', 'b.lua');
check(
  luaRepeatEdges.includes('ln:4>ln:5[YES]') && luaRepeatEdges.includes('ln:4>ln:2[NO]'),
  'Lua repeat-until 由 until 行决定去留',
  luaRepeatEdges,
);

const shCaseEdges = edgeTextOf(
  ['case "$1" in', '  start)', '    begin', '    ;;', '  stop)', '    halt', '    ;;', '  *)', '    usage', '    ;;', 'esac', 'after'].join('\n'),
  'sh',
  'c.sh',
);
check(
  shCaseEdges.includes('ln:1>ln:2[start]') &&
    shCaseEdges.includes('ln:1>ln:5[stop]') &&
    shCaseEdges.includes('ln:1>ln:8[*]') &&
    shCaseEdges.includes('ln:3>ln:12') &&
    !shCaseEdges.includes('ln:3>ln:5'),
  'Shell case 的每个模式都是分支且分支体不贯穿',
  shCaseEdges,
);

const shShortEdges = edgeTextOf(['prepare', 'build && deploy', 'finish'].join('\n'), 'sh', 'd.sh');
check(
  shShortEdges.includes('ln:2>ln:3[YES]') && shShortEdges.includes('ln:2>ln:3[NO]'),
  'Shell 短路运算符产生真伪两条边',
  shShortEdges,
);

const goFallEdges = edgeTextOf(
  ['func pick(mode int) int {', '\tswitch mode {', '\tcase 1:', '\t\tone()', '\t\tfallthrough', '\tcase 2:', '\t\ttwo()', '\tdefault:', '\t\tother()', '\t}', '\treturn 0', '}'].join('\n'),
  'go',
  'e.go',
);
check(
  goFallEdges.includes('ln:2>ln:3[1]') && goFallEdges.includes('ln:2>ln:6[2]') && goFallEdges.includes('ln:2>ln:8[default]') && goFallEdges.includes('ln:5>ln:6[fallthrough]'),
  'Go switch 的 case 是分支且 fallthrough 贯穿到下一个 case',
  goFallEdges,
);

const rsMatchEdges = edgeTextOf(
  ['fn run(value: Option<i32>) -> i32 {', '    let first = parse()?;', '    match first {', '        1 => one(),', '        _ => other(),', '    }', '}'].join('\n'),
  'rs',
  'f.rs',
);
check(
  rsMatchEdges.includes('ln:3>ln:4[1]') && rsMatchEdges.includes('ln:3>ln:5[_]') && rsMatchEdges.includes('ln:2>flow:end[error return]'),
  'Rust match 臂是分支且 ? 产生错误返回边',
  rsMatchEdges,
);

const labelJumpEdges = edgeTextOf(
  [
    'function scan(items) {',
    '  outer: for (const a of items) {',
    '    for (const b of a) {',
    '      if (b.stop) {',
    '        break outer;',
    '      }',
    '      if (b.skip) {',
    '        continue outer;',
    '      }',
    '      use(b);',
    '    }',
    '  }',
    '  done();',
    '}',
  ].join('\n'),
  'js',
  'g.js',
);
check(
  labelJumpEdges.includes('ln:5>ln:13[break]') && labelJumpEdges.includes('ln:8>ln:2[continue]') && !labelJumpEdges.includes('ln:10>ln:2'),
  '带标签的 break/continue 跳到标签所在的循环，内层回边不越级',
  labelJumpEdges,
);

const tailEdges = edgeTextOf(
  ['function tail(items) {', '  for (const item of items) {', '    if (item.ok) {', '      use(item);', '    }', '  }', '  done();', '}'].join('\n'),
  'js',
  'h.js',
);
check(
  tailEdges.includes('ln:4>ln:2[LOOP]') && tailEdges.includes('ln:3>ln:2[NO]') && !tailEdges.includes('ln:4>ln:7'),
  '循环体以嵌套块结尾时，回边回到循环头而不是跳出循环',
  tailEdges,
);

// —— line mode is split into one small flowchart per function (plus a top-level group) ——
const multiLineSample = [
  "import { seed } from './seed.js';",
  '',
  'export function visit(node) {',
  '  if (!node) {',
  '    return 0;',
  '  }',
  '  for (const child of node.children) {',
  '    visit(child);',
  '  }',
  '  return node.value + seed;',
  '}',
  '',
  'export function count(node) {',
  '  return visit(node) + 1;',
  '}',
].join('\n');
const multiLineFlow = api.flowLineFlow(multiLineSample.split('\n'), 'js', labels, 'multi.js');
const groupOfNode = new Map(multiLineFlow.nodes.map((node) => [node.id, node.group]));
const crossGroupEdges = multiLineFlow.edges.filter((edge) => groupOfNode.get(edge.from) !== groupOfNode.get(edge.to));
check(multiLineFlow.groups.length === 3, '逐行模式按函数与顶层代码分组', JSON.stringify(multiLineFlow.groups.map((group) => group.title)));
check(multiLineFlow.nodes.filter((node) => node.synthetic).length === 6, '每个逐行分组都有自己的开始/结束终端');
check(crossGroupEdges.length === 0, '逐行模式不把不同函数串成同一条控制流', crossGroupEdges.map((edge) => edge.from + '>' + edge.to).join(','));
const multiLineLayout = api.flowBuildLayout(multiLineFlow, labels, 'TB');
check(
  multiLineLayout.groups.length === 3 &&
    multiLineLayout.groups.every((group) => group.x >= 0 && group.y >= 0 && group.x + group.w <= multiLineLayout.width + 0.01 && group.y + group.h <= multiLineLayout.height + 0.01),
  '逐行函数卡片位于布局内',
  JSON.stringify(multiLineLayout.groups.map((group) => [group.title, Math.round(group.w), Math.round(group.h)])),
);
check(multiLineLayout.edges.some((edge) => edge.d.includes(' Q')), '逐行连线使用圆角正交走线');
const pyMulti = ['def first(x):', '    if x:', '        return 1', '    return 0', '', 'def second(y):', '    return first(y)'].join('\n');
const pyMultiFlow = api.flowLineFlow(pyMulti.split('\n'), 'py', labels, 'multi.py');
check(
  pyMultiFlow.groups.length === 2 && pyMultiFlow.nodes.filter((node) => node.synthetic).length === 4,
  'Python 逐行同样按函数分组',
  JSON.stringify(pyMultiFlow.groups.map((group) => group.title)),
);

// —— class containers: classes are compound nodes with method subgraphs and collapse state ——
check(jsResult.classes && jsResult.classes.length === 1 && jsResult.classes[0].name === 'Calc' && jsResult.classes[0].methodIds.length === 2, 'JS 类被识别为独立容器并绑定方法', JSON.stringify(jsResult.classes));
check(pyResult.classes && pyResult.classes.length === 1 && pyResult.classes[0].name === 'Box' && pyResult.classes[0].methodIds.length === 2, 'Python 类被识别为独立容器并绑定方法', JSON.stringify(pyResult.classes));
const defaultClass = api.flowAnalyzeFunctions(
  ['export default class extends Base {', '  start() {', '    return this.helper();', '  }', '  helper() {', '    return 1;', '  }', '}'].join('\n').split('\n'),
  'js',
  labels,
  'App.js',
);
check(defaultClass.classes.length === 1 && defaultClass.classes[0].name === 'App' && defaultClass.nodes.length === 2, 'JS 匿名默认导出类从文件名推断类名并识别方法', JSON.stringify(defaultClass.classes));
const iifeClass = api.flowAnalyzeFunctions(
  ['(function () {', '  class Store {', '    load(id) {', '      return this.cache[id];', '    }', '    clear() {', '      this.cache = {};', '    }', '  }', '  window.Store = Store;', '})();'].join('\n').split('\n'),
  'js',
  labels,
  'demo.js',
);
check(iifeClass.classes.length === 1 && iifeClass.classes[0].methodIds.length === 2, 'IIFE 内部的 JS 类与方法不会被忽略', JSON.stringify(iifeClass.classes));
const jsKeywordNames = api.flowAnalyzeFunctions(
  ['class Log {', '  record(message) {', '    return this.format(message);', '  }', '  format(message) {', '    return message;', '  }', '}', 'function get(key) {', '  return set(key);', '}', 'function set(value) {', '  return value;', '}'].join('\n').split('\n'),
  'js',
  labels,
  'log.js',
);
check(
  jsKeywordNames.classes.length === 1 &&
    jsKeywordNames.classes[0].methodIds.length === 2 &&
    jsKeywordNames.nodes.some((node) => node.name === 'get') &&
    jsKeywordNames.nodes.some((node) => node.name === 'set') &&
    jsKeywordNames.edges.some((edge) => edge.from.includes('record') && edge.to.includes('format')),
  'JS 合法方法/函数名 record、get、set 不会被调用关键字表误过滤',
  JSON.stringify(jsKeywordNames.nodes.map((node) => node.name)),
);
const tsPrivate = api.flowAnalyzeFunctions(
  ['export class Cart {', '  add(item: Item): void {', '    this.#recalc();', '  }', '  #recalc() {', '    return 1;', '  }', '}'].join('\n').split('\n'),
  'ts',
  labels,
  'cart.ts',
);
check(tsPrivate.classes.length === 1 && tsPrivate.nodes.some((node) => node.name === 'recalc') && tsPrivate.edges.some((edge) => edge.from.includes('add') && edge.to.includes('recalc')), 'TS 私有方法与 this.#private() 调用被解析', JSON.stringify(tsPrivate.nodes.map((node) => node.name)));
const csNamespace = api.flowAnalyzeFunctions(
  ['namespace Shop {', '  public class Cart {', '    public void Add(Item item) {', '      Validate(item);', '    }', '    private void Validate(Item item) {', '    }', '  }', '}'].join('\n').split('\n'),
  'c',
  labels,
  'Cart.cs',
);
check(csNamespace.classes.length === 1 && csNamespace.classes[0].name === 'Cart' && csNamespace.nodes.length === 2, '命名空间内嵌的 C# 类方法不会被深度阈值丢弃', JSON.stringify(csNamespace.classes));
const javaDotted = api.flowAnalyzeFunctions(
  ['public class UserService {', '  private Repo repo;', '  public User find(String id) {', '    return repo.find(id);', '  }', '}'].join('\n').split('\n'),
  'java',
  labels,
  'UserService.java',
);
check(javaDotted.edges.length === 0, 'Java 外部对象 repo.find() 不会被误连成类内自环', JSON.stringify(javaDotted.edges));
const hierarchySample = [
  'class OrderService {',
  '  constructor(repo) { this.repo = repo; }',
  '  create(order) { return this.validate(order) && this.save(order); }',
  '  validate(order) { return order.total > 0; }',
  '  save(order) { return order; }',
  '}',
  'function run(order) {',
  '  const service = new OrderService(null);',
  '  return service.create(order);',
  '}',
].join('\n');
const hierarchyResult = api.flowAnalyzeFunctions(hierarchySample.split('\n'), 'js', labels, 'order.js');
const hierarchyClass = hierarchyResult.classes[0];
check(hierarchyResult.classes.length === 1 && hierarchyClass.methodIds.length === 4 && hierarchyResult.nodes.filter((node) => node.classId === hierarchyClass.id).length === 4, '类容器持有全部方法，顶层函数留在类外');
const hierarchyLayout = api.flowBuildLayout(hierarchyResult, labels, 'LR', { fitKey: 'order|function' });
const classFrame = hierarchyLayout.nodes.find((node) => node.kind === 'class');
const innerNodes = hierarchyLayout.nodes.filter((node) => node.parentClass === hierarchyClass.id);
const innerEdges = hierarchyLayout.edges.filter((edge) => edge.id.startsWith('call:'));
const outerEdges = hierarchyLayout.edges.filter((edge) => edge.id.startsWith('hier:'));
check(classFrame && classFrame.classInfo.memberCount === 4 && !classFrame.classInfo.collapsed && innerNodes.length === 4, '展开的类节点包含大容器与 4 个方法节点', JSON.stringify(classFrame && classFrame.classInfo));
check(innerNodes.every((node) => node.x >= classFrame.x && node.y >= classFrame.y && node.x + node.w <= classFrame.x + classFrame.w && node.y + node.h <= classFrame.y + classFrame.h), '类方法节点位于类大容器内部');
check(innerEdges.some((edge) => edge.from.includes('create') && edge.to.includes('validate')) && innerEdges.some((edge) => edge.from.includes('create') && edge.to.includes('save')), '类内部显示方法调用关系', innerEdges.map((edge) => edge.from + '>' + edge.to).join(','));
check(outerEdges.length >= 1 && outerEdges.every((edge) => edge.from === classFrame.id || edge.to === classFrame.id || hierarchyLayout.nodes.some((node) => node.id === edge.from && !node.parentClass) || hierarchyLayout.nodes.some((node) => node.id === edge.to && !node.parentClass)), '外部调用折叠到类大节点边界', outerEdges.map((edge) => edge.from + '>' + edge.to).join(','));
const collapsedLayout = api.flowBuildLayout(hierarchyResult, labels, 'LR', { collapsed: { [hierarchyClass.id]: true }, fitKey: 'order|function' });
const collapsedClass = collapsedLayout.nodes.find((node) => node.kind === 'class');
check(collapsedClass && collapsedClass.classInfo.collapsed && collapsedClass.h < classFrame.h && collapsedLayout.nodes.every((node) => !node.parentClass), '收起类后隐藏内部方法并缩小大节点', JSON.stringify(collapsedClass && collapsedClass.classInfo));
check(collapsedLayout.edges.every((edge) => edge.from !== hierarchyClass.id || edge.id.startsWith('hier:')) && collapsedLayout.edges.length < hierarchyLayout.edges.length, '收起类后移除内部关系连线');
check(collapsedLayout.fitKey === hierarchyLayout.fitKey, '展开/收起保持同一视图适配键');

// —— layout: finite coordinates, edges drawn, cycles and long chains are safe ——
const lineLayout = api.flowLayout(lineResult.nodes, lineResult.edges, { direction: 'TB' });
check(lineLayout.nodes.length === lineResult.nodes.length && lineLayout.edges.length === lineResult.edges.length, '布局保留全部节点与边');
check(lineLayout.width > 0 && lineLayout.height > 0, '布局有正的包围盒');
check(lineLayout.nodes.every((node) => [node.x, node.y, node.w, node.h].every((value) => Number.isFinite(value))), '节点坐标与尺寸有限');
check(lineLayout.edges.every((edge) => typeof edge.d === 'string' && edge.d.startsWith('M') && [edge.labelX, edge.labelY].every((value) => Number.isFinite(value))), '每条边都有可绘制路径和标签坐标');
check(lineLayout.edges.every((edge) => edge.bbox && edge.bbox.length === 4), '每条边都有视口裁剪包围盒');
check(
  lineLayout.edges.every((edge) => edge.bbox[0] >= 0 && edge.bbox[1] >= 0 && edge.bbox[2] <= lineLayout.width && edge.bbox[3] <= lineLayout.height),
  '连线包围盒包含在布局范围内（循环与侧边回路不越界）',
);
// —— 连线不重合：同一层间隙里的每条前向边各走一条轨道，端口也不共用锚点 ——
const fanNodes = [
  { id: 'a', kind: 'start', label: 'start' },
  { id: 'b', kind: 'process', label: 'b' },
  { id: 'c', kind: 'process', label: 'c' },
  { id: 'd', kind: 'process', label: 'd' },
  { id: 'e', kind: 'end', label: 'end' },
];
const fanEdges = [
  { id: 'ab', from: 'a', to: 'b' },
  { id: 'ac', from: 'a', to: 'c' },
  { id: 'ad', from: 'a', to: 'd' },
  { id: 'be', from: 'b', to: 'e' },
  { id: 'ce', from: 'c', to: 'e' },
  { id: 'de', from: 'd', to: 'e' },
];
// A forward edge's run along the gap axis. Two of them on the same line and overlapping in
// length are exactly the "which line is which" problem this guards against.
const gapRunClashes = (layout, direction) => {
  const runs = [];
  for (const edge of layout.edges) {
    const points = edge.points || [];
    for (let index = 0; index + 1 < points.length; index += 1) {
      const from = points[index];
      const to = points[index + 1];
      const flat = direction === 'TB' ? Math.abs(from.y - to.y) < 0.01 : Math.abs(from.x - to.x) < 0.01;
      if (!flat) continue;
      const along = direction === 'TB' ? [from.x, to.x] : [from.y, to.y];
      runs.push({ id: edge.id, pos: direction === 'TB' ? from.y : from.x, low: Math.min(along[0], along[1]), high: Math.max(along[0], along[1]) });
    }
  }
  const clashes = [];
  for (let left = 0; left < runs.length; left += 1) {
    for (let right = left + 1; right < runs.length; right += 1) {
      const one = runs[left];
      const other = runs[right];
      if (one.id === other.id || Math.abs(one.pos - other.pos) > 0.5) continue;
      if (Math.min(one.high, other.high) - Math.max(one.low, other.low) > 1) clashes.push(one.id + '/' + other.id + '@' + one.pos);
    }
  }
  return clashes;
};
const fanTB = api.flowLayout(fanNodes, fanEdges, { direction: 'TB' });
check(gapRunClashes(fanTB, 'TB').length === 0, 'TB 布局里同一间隙的连线不共线重叠', JSON.stringify(gapRunClashes(fanTB, 'TB')));
const fanLR = api.flowLayout(fanNodes, fanEdges, { direction: 'LR' });
check(gapRunClashes(fanLR, 'LR').length === 0, 'LR 布局里同一间隙的连线不共线重叠', JSON.stringify(gapRunClashes(fanLR, 'LR')));
const fanPorts = fanTB.edges.filter((edge) => edge.from === 'a').map((edge) => edge.points[0].x);
check(new Set(fanPorts).size === 3, '起止胶囊节点也分散端口，三条出线不在同一个锚点', JSON.stringify(fanPorts));
// 回边与自环以前全部落在间隙中线上：彼此重叠，还会压住前向边的轨道。
const loopNodes = [
  { id: 'a', kind: 'start', label: 'start' },
  { id: 'b', kind: 'process', label: 'b' },
  { id: 'c', kind: 'process', label: 'c' },
  { id: 'd', kind: 'end', label: 'end' },
];
const loopEdges = [
  { id: 'ab', from: 'a', to: 'b' },
  { id: 'bc', from: 'b', to: 'c' },
  { id: 'cd', from: 'c', to: 'd' },
  { id: 'cb', from: 'c', to: 'b' },
  { id: 'cc', from: 'c', to: 'c' },
  { id: 'cc2', from: 'c', to: 'c' },
];
const loopTB = api.flowLayout(loopNodes, loopEdges, { direction: 'TB' });
check(gapRunClashes(loopTB, 'TB').length === 0, 'TB 布局里回边与自环也各走一条轨道', JSON.stringify(gapRunClashes(loopTB, 'TB')));
const loopLR = api.flowLayout(loopNodes, loopEdges, { direction: 'LR' });
check(gapRunClashes(loopLR, 'LR').length === 0, 'LR 布局里回边与自环也各走一条轨道', JSON.stringify(gapRunClashes(loopLR, 'LR')));
// 两条回边共用同一个间隙：一条从这一层出发、一条回到这一层。方向映射写错时它们会一起
// 退回间隙中线，横向布局里就是两条重叠的竖线。
const crossNodes = [
  { id: 'a', kind: 'start', label: 'start' },
  { id: 'b1', kind: 'process', label: 'b1' },
  { id: 'b2', kind: 'process', label: 'b2' },
  { id: 'c', kind: 'end', label: 'end' },
];
const crossEdges = [
  { id: 'a-b1', from: 'a', to: 'b1' },
  { id: 'a-b2', from: 'a', to: 'b2' },
  { id: 'b1-c', from: 'b1', to: 'c' },
  { id: 'b2-c', from: 'b2', to: 'c' },
  { id: 'c-b1', from: 'c', to: 'b1' },
  { id: 'b2-a', from: 'b2', to: 'a' },
];
const crossTB = api.flowLayout(crossNodes, crossEdges, { direction: 'TB' });
check(gapRunClashes(crossTB, 'TB').length === 0, 'TB 布局里出发与到达共用间隙的两条回边不重叠', JSON.stringify(gapRunClashes(crossTB, 'TB')));
const crossLR = api.flowLayout(crossNodes, crossEdges, { direction: 'LR' });
check(gapRunClashes(crossLR, 'LR').length === 0, 'LR 布局里出发与到达共用间隙的两条回边不重叠', JSON.stringify(gapRunClashes(crossLR, 'LR')));
const cycle = api.flowAnalyzeFunctions(jsSample.split('\n'), 'js', labels, 'demo.js');
const cycleLayout = api.flowLayout(cycle.nodes.map((node) => Object.assign({}, node, { subtitle: 'L' + node.headerLine + '-' + node.endLine })), cycle.edges, { direction: 'LR' });
check(cycleLayout.nodes.length === cycle.nodes.length, '循环调用图仍可布局');
const manyFunctions = [];
for (let index = 0; index < 600; index += 1) {
  manyFunctions.push('function f' + index + '() {', '  return ' + (index + 1) + ';', '}');
}
const manyResult = api.flowAnalyzeFunctions(manyFunctions, 'js', labels, 'many.js');
check(manyResult.nodes.length === 600, '函数数量不截断（600 个）', String(manyResult.nodes.length));
const manyLayout = api.flowLayout(manyResult.nodes.map((node) => Object.assign({}, node, { subtitle: 'L' + node.headerLine })), manyResult.edges, { direction: 'LR' });
check(manyLayout.nodes.length === 600 && Number.isFinite(manyLayout.width), '大图布局可完成');
const manyLines = [];
for (let index = 0; index < 1400; index += 1) manyLines.push('value = ' + index + ';');
const manyLineResult = api.flowLineFlow(manyLines, 'js', labels, 'many-lines.js');
check(manyLineResult.nodes.length === 1402, '逐行节点数量不截断（1400 行）', String(manyLineResult.nodes.length));
const manyLineLayout = api.flowLayout(manyLineResult.nodes, manyLineResult.edges, { direction: 'TB' });
check(manyLineLayout.nodes.length === 1402, '长链布局不会递归爆栈');

// —— extracted view-model helpers: subtitles, card placement, viewport culling and zoom anchor ——
const builtLayout = api.flowBuildLayout(
  { nodes: [{ id: 'f', kind: 'function', label: 'f', headerLine: 2, endLine: 4 }], edges: [] },
  labels,
  'LR',
);
check(builtLayout.nodes[0].subtitle === 'Lines 2-4' && builtLayout.nodes[0].w > 0, '视图布局为节点补行范围并保留布局尺寸', builtLayout.nodes[0].subtitle);
const cardRight = api.flowCardPlacement({ x: 100, y: 100, w: 160, h: 60 }, { w: 1000, h: 700 }, { zoom: 1, x: 0, y: 0 });
const cardLeft = api.flowCardPlacement({ x: 700, y: 100, w: 160, h: 60 }, { w: 1000, h: 700 }, { zoom: 1, x: 0, y: 0 });
check(
  cardRight && cardRight.side === 'right' && cardRight.left >= 8 && cardRight.left + cardRight.width <= 992,
  '卡片在右侧有空间时放在节点右侧',
  JSON.stringify(cardRight),
);
check(
  cardLeft && cardLeft.side === 'left' && cardLeft.left >= 8 && cardLeft.left + cardLeft.width <= 992,
  '卡片右侧空间不足时回退到左侧并限制在舞台内',
  JSON.stringify(cardLeft),
);
check(api.flowCardPlacement({ x: 0, y: 0, w: 100, h: 40 }, { w: 0, h: 0 }, { zoom: 1, x: 0, y: 0 }) === null, '舞台未测量时不放置卡片');
// 两侧都放不下时改放上下：卡片不压在节点上，也不远离节点。
const narrowStage = { w: 620, h: 700 };
const narrowNode = { x: 120, y: 100, w: 160, h: 60 };
const narrowCard = api.flowCardPlacement(narrowNode, narrowStage, { zoom: 1, x: 0, y: 0 });
const coversNode = (card, node) =>
  Boolean(card) &&
  card.left < node.x + node.w &&
  card.left + card.width > node.x &&
  card.top < node.y + node.h &&
  card.top + card.height > node.y;
const gapToNode = (card, node) =>
  Math.max(card.left - (node.x + node.w), node.x - (card.left + card.width), card.top - (node.y + node.h), node.y - (card.top + card.height), 0);
check(
  narrowCard && (narrowCard.side === 'bottom' || narrowCard.side === 'top') && !coversNode(narrowCard, narrowNode),
  '左右都放不下时卡片改放上下，不再压在节点上',
  JSON.stringify(narrowCard),
);
check(
  narrowCard &&
    narrowCard.left >= 8 &&
    narrowCard.left + narrowCard.width <= narrowStage.w - 8 &&
    narrowCard.top >= 8 &&
    gapToNode(narrowCard, narrowNode) <= 24,
  '改放后的卡片仍在舞台内并贴着节点',
  JSON.stringify(narrowCard),
);
const culled = api.flowVisibleGraph(
  {
    nodes: [
      { id: 'near', x: 0, y: 0, w: 100, h: 50 },
      { id: 'far', x: 5000, y: 0, w: 100, h: 50 },
    ],
    edges: [
      { id: 'e-near', bbox: [0, 0, 100, 100] },
      { id: 'e-far', bbox: [5000, 0, 5100, 100] },
      { id: 'e-nobox', bbox: null },
    ],
  },
  { w: 800, h: 600 },
  { zoom: 1, x: 0, y: 0 },
);
check(culled.nodes.length === 1 && culled.nodes[0].id === 'near' && culled.edges.length === 1 && culled.edges[0].id === 'e-near', '视口裁剪只保留可见节点与边');
const anchored = api.flowZoomAtPoint({ zoom: 1, x: 0, y: 0 }, 2, 200, 100);
check(
  anchored.zoom === 2 && Math.abs(anchored.x - (200 - 200 * 2)) < 1e-9 && Math.abs(anchored.y - (100 - 100 * 2)) < 1e-9,
  '缩放保持光标下的世界坐标不动',
  JSON.stringify(anchored),
);
check(api.flowZoomAtPoint({ zoom: 1, x: 0, y: 0 }, 100, 0, 0).zoom === 2.4 && api.flowZoomAtPoint({ zoom: 1, x: 0, y: 0 }, 0.001, 0, 0).zoom === 0.02, '缩放比例夹在最小/最大范围内');

// —— 视口边界：缩放下限、平移软边界、DOM 估算、网格分层、帧率降档 ——
const boundsLayout = { nodes: [{ x: 0, y: 0, w: 200, h: 100 }], width: 200, height: 100 };
const boundsStage = { w: 800, h: 600 };
const boundsRect = api.flowContentRect(boundsLayout);
check(boundsRect.x === 0 && boundsRect.w === 200 && boundsRect.h === 100 && api.flowContentRect(null) === null, '内容包围盒覆盖全部节点');
check(api.flowMinZoom(boundsLayout, boundsStage) === Math.max(0.02, api.flowFitView(boundsLayout, boundsStage).zoom * 0.5), '缩放下限是适应缩放的一半');
const clamped = api.flowClampView({ zoom: 1, x: 50000, y: -50000 }, { rect: boundsRect, stage: boundsStage, minZoom: 0.02, maxZoom: 2.4 });
check(clamped.x === 800 && clamped.y === -100 && clamped.zoom === 1, '平移被软边界钳制在内容外扩一屏之内', JSON.stringify(clamped));
check(api.flowClampView({ zoom: 0.001, x: 0, y: 0 }, {}).zoom === 0.02, '没有布局时仍夹在绝对下限');
check(api.flowDomEstimate({ nodes: 600, edges: 1500, groups: 10, lod: 'full' }) > 4000, '全细节档的 DOM 估算超出预算');
check(api.flowDomEstimate({ nodes: 600, edges: 1500, groups: 10, lod: 'block' }) <= 4000, '色块档的 DOM 估算在预算内');
check(api.flowDomEstimate({}) === 40, '没有内容时只剩固定开销');
const fineGrid = api.flowGridLayers(1);
const coarseGrid = api.flowGridLayers(0.1);
check(fineGrid.fine.size === 26 && fineGrid.fine.opacity === 1 && fineGrid.coarse.opacity === 0, '高缩放只画细网格');
check(coarseGrid.fine.opacity === 0 && coarseGrid.coarse.opacity === 1 && coarseGrid.coarse.size === 16, '低缩放交叉淡入粗网格');
check(api.flowLodStep('full', 1) === 'compact' && api.flowLodStep('block', 5) === 'density' && api.flowLodStep('full', 0) === 'full', '帧率守卫按步降档且不低于最低档');
check(api.flowLayoutEffort(10).level === 'full' && api.flowLayoutEffort(10, 'reduced').level === 'reduced' && api.flowLayoutEffort(5000, 'full').level === 'full', '显式 effort 覆盖规模规则');

// —— 模块预算：超限只保留当前文件的直接依赖 ——
const subset = api.flowModuleSubset(['a.js', 'b.js', 'c.js'], ['./b'], 'a.js', 2);
check(subset.truncated === true && subset.total === 3 && subset.kept === 1 && subset.paths[0] === 'b.js', '模块超预算只保留直接依赖', JSON.stringify(subset));
check(api.flowModuleSubset(['a.js'], [], 'a.js', 5).truncated === false, '未超预算时全部保留');

// —— language detection: content first, the extension only as a fallback ——
const detect = (text, path, override) => api.flowDetectLang(String(text).split('\n'), path, override);
const pyText = [
  'import os',
  'class Loader:',
  '    def __init__(self, root):',
  '        self.root = root',
  '    def load(self, name):',
  '        if not name:',
  '            raise ValueError(name)',
  '        return self.root',
  'def main():',
  '    print(Loader(os.getcwd()).load("a"))',
  'if __name__ == "__main__":',
  '    main()',
].join('\n');
const cText = [
  '#include <stdio.h>',
  '#define MAX 64',
  'typedef struct Node { int value; } Node;',
  'int sum(const Node *head) {',
  '  int total = 0;',
  '  while (head != NULL) {',
  '    total += head->value;',
  '    head = head->next;',
  '  }',
  '  return total;',
  '}',
  'int main(void) {',
  '  printf("%d\\n", sum(NULL));',
  '  return 0;',
  '}',
].join('\n');
const jsText = [
  "import fs from 'fs';",
  'export function readConfig(file) {',
  '  const raw = fs.readFileSync(file, "utf8");',
  '  if (!raw) return null;',
  '  return JSON.parse(raw)?.config ?? {};',
  '}',
  'const run = (file) => {',
  '  const cfg = readConfig(file);',
  '  console.log("config", cfg);',
  '  return cfg === null ? undefined : cfg;',
  '};',
  'module.exports = { run };',
].join('\n');
const tsText = [
  "import { readFileSync } from 'fs';",
  'export interface Config {',
  '  retries: number;',
  '}',
  'export type Mode = "fast" | "safe";',
  'export function readConfig(file: string): Config | null {',
  '  const raw: string = readFileSync(file, "utf8");',
  '  if (!raw) return null;',
  '  return JSON.parse(raw) as Config;',
  '}',
  'export class Runner implements Config {',
  '  retries: number = 3;',
  '  private readonly mode: Mode = "fast";',
  '  run(file: string): Config | null {',
  '    return readConfig(file);',
  '  }',
  '}',
].join('\n');
const mdText = ['# Title', '', '```python', 'def f(x):', '    return x + 1', '```', ''].join('\n');
const jsonText = ['{', '  "name": "x",', '  "deps": { "a": "1.0.0" }', '}'].join('\n');
const yamlText = ['name: demo', 'on:', '  push:', '    branches:', '      - main', 'jobs:', '  build:', '    steps:', '      - run: npm test'].join('\n');

const pyOwn = detect(pyText, 'app.py');
check(pyOwn.lang === 'py' && pyOwn.source === 'content' && pyOwn.conflict === false, 'Python 内容与 .py 后缀一致时按内容识别', JSON.stringify(pyOwn));
const pyInC = detect(pyText, 'app.c');
check(pyInC.lang === 'py' && pyInC.source === 'content' && pyInC.conflict === true && pyInC.extensionLang === 'c', 'Python 内容存成 .c 时按内容判为 Python 并标记冲突', JSON.stringify(pyInC));
const cInPy = detect(cText, 'app.py');
check(cInPy.lang === 'c' && cInPy.source === 'content' && cInPy.conflict === true, 'C 内容存成 .py 时按内容判为 C 并标记冲突', JSON.stringify(cInPy));
const pyShebang = detect('#!/usr/bin/env python3\n' + pyText, 'app.js');
check(pyShebang.lang === 'py' && pyShebang.source === 'shebang' && pyShebang.conflict === true, 'shebang 优先于后缀与内容得分', JSON.stringify(pyShebang));
const nodeShebang = detect('#!/usr/bin/env node\n' + jsText, 'app');
check(nodeShebang.lang === 'js' && nodeShebang.source === 'shebang', '无后缀文件按 shebang 判为 JavaScript', JSON.stringify(nodeShebang));
const tsOwn = detect(tsText, 'app.ts');
check(tsOwn.lang === 'ts' && tsOwn.source === 'content' && tsOwn.conflict === false, 'TypeScript 类型注解足以判为 TypeScript', JSON.stringify(tsOwn));
const jsInTs = detect(jsText, 'app.ts');
check(jsInTs.lang === 'js' && jsInTs.conflict === true, '纯 JavaScript 内容存成 .ts 时判为 JavaScript 并标记冲突', JSON.stringify(jsInTs));
check(detect(jsText, 'app').lang === 'js' && detect(tsText, 'app').lang === 'ts', '无后缀的 JS/TS 文件按内容识别', JSON.stringify([detect(jsText, 'app'), detect(tsText, 'app')]));
check(detect(pyText, 'script').lang === 'py', '无后缀的 Python 文件按内容识别', JSON.stringify(detect(pyText, 'script')));
for (const [name, text] of [['Markdown', mdText], ['JSON', jsonText], ['YAML', yamlText]]) {
  const result = detect(text, 'notes');
  check(result.lang === '' && result.source === 'none', name + ' 不会被误判为代码', JSON.stringify(result));
}
const tinyPy = detect('x = 1\ny = 2', 'a.py');
check(tinyPy.lang === 'py' && tinyPy.source === 'extension', '证据不足时回退到后缀', JSON.stringify(tinyPy));
check(detect('x = 1', 'a').lang === '' && detect('', 'a.js').source === 'extension', '极短或空文件不产生内容结论', JSON.stringify([detect('x = 1', 'a'), detect('', 'a.js')]));
const forced = detect(pyText, 'app.c', 'c');
check(forced.lang === 'c' && forced.source === 'override' && forced.conflict === false, '手动覆盖优先于内容与后缀', JSON.stringify(forced));
check(detect(pyText, 'app.c', 'js').conflict === true, '手动覆盖与后缀不同时标记冲突', JSON.stringify(detect(pyText, 'app.c', 'js')));
check(detect(pyText, 'app.c', 'zz').lang === 'py', '无效覆盖值被忽略', JSON.stringify(detect(pyText, 'app.c', 'zz')));
const bigPy = detect(new Array(5000).fill('    value = compute(value)').join('\n') + '\n' + pyText, 'big.py');
check(bigPy.lang === 'py', '大文件采样有上限且结论稳定', JSON.stringify(bigPy).slice(0, 200));

// —— shape vocabulary, legend, module edge styles and the entry gate ——
const guardKinds = api
  .flowLineFlow(['try {', '  risky();', '} catch (error) {', '  recover();', '}'].join('\n').split('\n'), 'js', labels, 'k.js')
  .nodes.filter((node) => !node.synthetic)
  .map((node) => node.kind);
check(guardKinds[0] === 'guard' && guardKinds[2] === 'guard', '异常处理行使用独立的守卫形状', guardKinds.join(','));

const recursiveResult = api.flowAnalyzeFunctions(
  ['function fact(n) {', '  return n <= 1 ? 1 : n * fact(n - 1);', '}'].join('\n').split('\n'),
  'js',
  Object.assign({}, labels, { recursiveLabel: '递归' }),
  'fact.js',
);
check(
  recursiveResult.edges.some((edge) => edge.from === edge.to && edge.label === '递归'),
  '递归调用边标为递归',
  JSON.stringify(recursiveResult.edges),
);

const dualModule = api.flowAnalyzeModule(
  [
    { path: 'src/a.js', text: "import { helper } from './b.js';\nexport function main() {\n  return helper(1);\n}\n" },
    { path: 'src/b.js', text: 'export function helper(x) {\n  return x + 1;\n}\n' },
  ],
  'src/a.js',
  labels,
);
const dualEdges = dualModule.edges.map((edge) => edge.from + '>' + edge.to + '[' + edge.kind + ']').join(' | ');
check(dualEdges.includes('[import]') && dualEdges.includes('[call]'), '同一对文件同时保留依赖边与调用边', dualEdges);

check(viewSource.includes('function FlowLegend') && viewSource.includes("t('形状')") && viewSource.includes("t('连线')"), '流程图提供可折叠图例');
check(viewSource.includes("t('出口')") && viewSource.includes('dshcv-flowexit'), 'return / throw 节点带出口标记');
check(viewSource.includes("node.kind === 'jump'") && viewSource.includes("node.kind === 'guard'") && viewSource.includes("node.kind === 'connector'"), '跳转、守卫与汇合点各有独立形状');
check(viewSource.includes("t('显示注释')") && viewSource.includes('dshcv-flownotecap'), '注释可切换显示');
check(viewSource.includes('is-back') && src.includes('.dshcv-flowedge.is-back') && src.includes('.dshcv-flowedge.is-early'), '回边与错误返回各有线型');
check(src.includes('flowLangByExt') && src.includes('sniffedLang') && src.includes('flowDetectLang(String(state.text)'), '无后缀文件按内容嗅探决定是否提供流程图入口');

// —— integration contracts: flow view, hover timing, annotation bridge and 0.4 APIs ——
check(viewSource.includes('function CodeFlowDoc') && built.includes('function CodeFlowDoc'), '构建产物包含 CodeFlowDoc');
check(
  viewSource.includes('}, 800);') && viewSource.includes('拖动平移 · Ctrl+滚轮缩放') && !viewSource.includes('悬停 0.8 秒显示代码'),
  '悬停等待 0.8 秒，底部不再提示卡片显示',
);
check(viewSource.includes('onPointerEnter') && viewSource.includes('onPointerLeave') && viewSource.includes('maybeOpenHover') && viewSource.includes('leaveHoverNode'), '节点绑定悬停进入/离开');
check(
  viewSource.includes('onHoverEnter') && viewSource.includes('holdHoverOpen') && !viewSource.includes('onPinFromCard') && !viewSource.includes('固定并标注'),
  '悬停代码卡可进入并保持，不再带固定并标注按钮',
);
check(viewSource.includes('readPicked') && viewSource.includes('setPicked') && viewSource.includes('is-picked'), '固定卡片快照代码区选中的行范围并高亮');
check(
  !viewSource.includes('viewRef.current = view;') && viewSource.includes('drag.x = viewRef.current.x;'),
  '视口引用不被过期状态回滚，拖动在越过阈值时重新取基准',
);
check(
  viewSource.includes('onNoteFocus') && !viewSource.includes("(pinned ? ':pin' : ':hover')"),
  '悬停卡片带标注区并在聚焦时固定，同一节点不重挂卡片',
);
check(viewSource.includes('flowSoftBufferVerdict') && viewSource.includes('FLOW_SOFT_BUFFER') && viewSource.includes('armSoft'), '离开节点后由软缓冲区决定悬停卡片去留');
check(viewSource.includes("addMark({") && viewSource.includes("flowLevel: props.granularity") && viewSource.includes('setMarkNote'), '流程节点复用原有标注存储');
check(viewSource.includes('sendOneMark(saved)') && viewSource.includes("t('添加并发送')") && viewSource.includes("t('更新并发送')"), '代码卡支持添加并发送的一步标注操作');
check(src.includes('scrollbar-gutter:stable') && src.includes('::-webkit-scrollbar-thumb') && src.includes('pointer-events:auto'), '代码卡可交互且滚动条加宽常驻');
check(src.includes('.dshcv-flowcodeplain{margin:0;padding:10px;min-height:0;overflow:visible'), '大文件代码预览只保留外层单一滚动容器');
check(viewSource.includes('flowMarkHitsNode') && src.includes("mark.flowLevel === 'module'"), '原有标注可在流程图中命中节点');
check(src.includes('flowLang') && src.includes("flowMode ? t('源代码') : t('流程图')") && src.includes('h(CodeFlowDoc'), '代码文件提供源码/流程图切换');
check(src.includes('onBackToSource: () => switchFlowMode(false)') && viewSource.includes('props.onBackToSource'), '流程图工具栏复用同一返回源码入口');
check(viewSource.includes('if (node.line)') && viewSource.includes("className: 'dshcv-flowlinenum'"), '逐行节点显示源码行号');
check(viewSource.includes("data-style") && src.includes('data-style="blueprint"') && src.includes('data-style="neon"'), '内置多种流程图样式');
check(
  viewSource.includes('if (props.showLabel !== false)') && viewSource.includes('const showLabel = options.textReady !== false'),
  '大图首帧只画形状，节点标签由 showLabel 延后到下一帧',
);
check(
  viewSource.includes('data-lod="compact"] .dshcv-flowlabel') &&
    viewSource.includes('data-lod="block"] .dshcv-flowlabel') &&
    viewSource.includes('data-lod="compact"] .dshcv-flowgrouptitle') &&
    viewSource.includes('data-lod="block"] .dshcv-flowclasshead'),
  '精简、色块与概览档的主标签、分组标题和类标题保持屏幕可读字号',
);
check(viewSource.includes("flowReadWhole") && viewSource.includes('result.eof') && !viewSource.includes('maxPages') && viewSource.includes('flowReadWhole(sessionId, docPath'), '流程图读取完整文件，不受预览分页上限限制');
check(!viewSource.includes("addEventListener('keydown'") && !viewSource.includes('addEventListener("keydown"'), '流程图不新增全局键盘快捷键');
check(viewSource.includes('useFlowStageKeys') && viewSource.includes("key === 'Escape'") && viewSource.includes('flowNearestNodeInDirection'), '舞台元素自带键盘处理：方向键、Esc、缩放');
check(viewSource.includes('rovingId') && viewSource.includes('tabIndex'), '节点使用 roving tabindex，焦点在模型层维护');
check(viewSource.includes('flowPinchView') && viewSource.includes('pinchRef'), '双指捏合缩放');
check(viewSource.includes('flowStyleMenuKey') && viewSource.includes('onCloseStyle'), '样式菜单支持 Esc 与方向键');
check(viewSource.includes('flowChainFrom') && viewSource.includes('is-chain') && viewSource.includes('has-chain'), '沿控制流路径高亮');
check(viewSource.includes('flowSearchNodes') && viewSource.includes('dshcv-flowsearch') && viewSource.includes('useFlowSearch'), '工具栏提供按名称或行号搜索定位');
check(viewSource.includes('onZoom100') && viewSource.includes('onResetView'), '工具栏提供实际大小与回到初始视图');
check(
  viewSource.includes('FlowMinimap') &&
    viewSource.includes('dshcv-flowminimapframe') &&
    viewSource.includes('dshcv-flowminimapmap') &&
    viewSource.includes('flowOverviewShapes') &&
    !viewSource.includes('dshcv-flowminimapcanvas'),
  '小地图用语义节点缩略图与视口框渲染，不再是灰色密度位图',
);
check(viewSource.includes('useFlowAnchor') && viewSource.includes('flowAnchorNode'), '粒度切换以当前节点为锚点');
check(
  viewSource.includes('addCard(pinnedNode, true, false)') && viewSource.includes('if (hoverNode && hoverNode !== pinnedNode) addCard(hoverNode, false'),
  '固定卡片与悬停卡片可以同时存在',
);
check(
  viewSource.includes('if (pinnedRef.current === nodeId) return;') && !viewSource.includes('if (pinnedRef.current) return;'),
  '固定一个节点不再关掉其它节点的悬停卡片',
);
check(
  viewSource.includes('FlowMinimapDock') &&
    viewSource.includes('dshcv-flowminimapdock') &&
    viewSource.includes('dshcv-flowminimapbtn') &&
    viewSource.includes('minimapSize') &&
    viewSource.includes('FLOW_MINIMAP_BIG_W'),
  '小地图有展开/收起按钮并记住尺寸',
);

// —— 键盘与触控导航 ——
const navLayout = {
  nodes: [
    { id: 'a', x: 0, y: 0, w: 100, h: 40 },
    { id: 'b', x: 200, y: 0, w: 100, h: 40 },
    { id: 'c', x: 0, y: 200, w: 100, h: 40 },
    { id: 'd', x: 200, y: 200, w: 100, h: 40 },
  ],
  edges: [],
};
check(api.flowNearestNodeInDirection(navLayout, 'a', 'right') === 'b', '方向键向右到达右侧节点');
check(api.flowNearestNodeInDirection(navLayout, 'a', 'down') === 'c', '方向键向下到达下方节点');
check(api.flowNearestNodeInDirection(navLayout, 'd', 'up') === 'b', '方向键向上到达上方节点');
check(api.flowNearestNodeInDirection(navLayout, 'a', 'left') === '', '没有更左的节点时不移动');
check(api.flowPinchDistance({ x: 0, y: 0 }, { x: 3, y: 4 }) === 5, '双指距离计算正确');
const pinched = api.flowPinchView({ zoom: 1, x: 0, y: 0 }, 100, { x: 300, y: 200 }, 200, { x: 300, y: 200 });
check(Math.abs(pinched.zoom - 2) < 1e-9 && Math.abs(pinched.x + 300) < 1e-9 && Math.abs(pinched.y + 200) < 1e-9, '捏合放大时中点下的世界坐标不变', JSON.stringify(pinched));

const chainLayout = {
  nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
  edges: [
    { id: 'e1', from: 'a', to: 'b' },
    { id: 'e2', from: 'b', to: 'c' },
    { id: 'e3', from: 'c', to: 'a' },
    { id: 'e4', from: 'd', to: 'a' },
  ],
};
const chain = api.flowChainFrom(api.flowAdjacency(chainLayout), 'a', 60);
check(chain.nodes.has('a') && chain.nodes.has('b') && chain.nodes.has('c') && !chain.nodes.has('d'), '控制流链只包含下游可达节点');
check(chain.edges.has('e1') && chain.edges.has('e2') && chain.edges.has('e3') && !chain.edges.has('e4'), '控制流链只包含下游连线');
const cappedChain = api.flowChainFrom(api.flowAdjacency(chainLayout), 'a', 2);
check(cappedChain.nodes.size === 2, '控制流链按上限截断', String(cappedChain.nodes.size));

// —— 搜索定位 ——
const searchLayout = {
  nodes: [
    { id: 'a', label: 'parseConfig', subtitle: '函数', line: 10, startLine: 10, endLine: 20 },
    { id: 'b', label: 'render', subtitle: '方法', line: 40, startLine: 40, endLine: 55 },
    { id: 'c', label: 'parseTree', subtitle: '', line: 70, startLine: 70, endLine: 80 },
  ],
  edges: [],
};
check(api.flowSearchNodes(searchLayout, 'parse').join(',') === 'a,c', '按名称搜索命中全部匹配节点', api.flowSearchNodes(searchLayout, 'parse').join(','));
check(api.flowSearchNodes(searchLayout, 'L45').join(',') === 'b', '按行号搜索命中覆盖该行的节点');
check(api.flowSearchNodes(searchLayout, '99').length === 0, '没有节点覆盖该行时不返回结果');
check(api.flowSearchNodes(searchLayout, '   ').length === 0, '空查询不返回结果');

// —— 小地图与粒度锚点 ——
const minimapGeometry = api.flowMinimapGeometry({ nodes: [{ x: 0, y: 0, w: 100, h: 50 }, { x: 400, y: 200, w: 100, h: 50 }] }, 184, 124);
check(
  minimapGeometry && minimapGeometry.x === -24 && minimapGeometry.y === -24 && Math.abs(minimapGeometry.scale - Math.min(184 / minimapGeometry.w, 124 / minimapGeometry.h)) < 1e-9,
  '小地图几何按布局边界与盒子尺寸换算',
);
const overviewLayout = {
  nodes: [
    { id: 'a', kind: 'function', x: 0, y: 0, w: 100, h: 50 },
    { id: 'b', kind: 'decision', x: 200, y: 0, w: 80, h: 60 },
    { id: 'c', kind: 'function', x: 400, y: 200, w: 100, h: 50 },
  ],
  edges: [
    { id: 'e1', from: 'a', to: 'b', kind: 'call' },
    { id: 'e2', from: 'b', to: 'c', kind: 'false' },
  ],
};
const overviewShapes = api.flowOverviewShapes(overviewLayout);
check(
  overviewShapes.length === 2 &&
    overviewShapes.every((group) => group.d && group.count > 0) &&
    overviewShapes.reduce((sum, group) => sum + group.count, 0) === 3,
  '小地图概览按节点类型合并路径并覆盖全部节点',
  JSON.stringify(overviewShapes.map((group) => [group.kind, group.count])),
);
const overviewEdges = api.flowOverviewEdges(overviewLayout);
check(overviewEdges.length === 2 && overviewEdges.every((group) => group.d.startsWith('M')), '小地图概览按线型合并连线路径', JSON.stringify(overviewEdges.map((group) => group.key)));
check(api.flowFramePenalty(0) === 1 && api.flowFramePenalty(1) === 1 && api.flowFramePenalty(9) === 1, '帧率守卫的惩罚有上限，不会累计降到底');
const anchorLayout = {
  nodes: [
    { id: 'a', label: 'parseConfig', startLine: 10, endLine: 20 },
    { id: 'b', label: 'render', startLine: 40, endLine: 55 },
  ],
  edges: [],
};
check(api.flowAnchorNode(anchorLayout, { name: 'render', line: 0 }).id === 'b', '锚点先按名称匹配');
check(api.flowAnchorNode(anchorLayout, { name: '', line: 45 }).id === 'b', '名称找不到时按覆盖的行匹配');
check(api.flowAnchorNode(anchorLayout, { name: 'missing', line: 99 }) === null, '名称与行都找不到时不锚定');
check(pkg.engines.dsh === '^0.4.0-rc.2', '声明运行中的 DSH 0.4.0-rc.2 兼容范围');
check(src.includes("inject: ['slots', 'remote', 'remote:workspaceFiles', 'locale', 'uiConversation']"), '客户端注入 remote:workspaceFiles 与 uiConversation 服务');
check(src.includes("ctx.get('remote:workspaceFiles')") && src.includes('workspaceLocation('), 'workspaceFiles 使用绝对 WorkspaceLocation');
check(fs.readFileSync(path.join(root, 'index.js'), 'utf8').includes("path: '/dsh-canvas/root'"), '宿主提供会话工作区根路径路由');
// —— keyword chips, elif wording, depth rails and folded groups ——
check(api.flowLabelChip('if (total > 10) {', 'js').word === 'if', '节点标签首部关键字被识别为芯片');
check(api.flowLabelChip('if (total > 10) {', 'js').tone === 'branch', '芯片颜色跟随关键字语义');
check(api.flowLabelChip('return total', 'js').tone === 'exit', 'return 芯片用出口色');
check(api.flowLabelChip('} else {', 'js').word === 'else', '芯片忽略行首的收尾括号');
check(api.flowLabelChip('elif ok:', 'py').word === 'elif' && api.flowLabelChip('elsif ok', 'rb').word === 'elsif', '芯片用各语言自己的关键字');
check(api.flowLabelChip('total += x', 'js') === null, '普通语句没有芯片');
check(api.flowClauseWord({ kind: 'elif' }) === 'elif' && api.flowClauseWord({ kind: 'elif', text: 'elsif ok' }) === 'elsif', '分支用词取源码写法');

const elifEdges = api
  .flowLineFlow(['if a:', '    one()', 'elif b:', '    two()', 'else:', '    three()', 'done()'].join('\n').split('\n'), 'py', labels, 'e2.py')
  .edges.map((edge) => edge.from + '>' + edge.to + '[' + (edge.label || edge.kind) + ']')
  .join(' | ');
check(elifEdges.includes('ln:1>ln:3[NO \u2192 elif]'), 'elif 链的否分支标出下一个分支', elifEdges);

const foldedId = multiLineFlow.groups[0].id;
const foldedFlow = api.flowLineFlow(multiLineSample.split('\n'), 'js', labels, 'multi.js', { collapsedGroups: [foldedId] });
const foldedNodes = foldedFlow.nodes.filter((node) => node.group === foldedId);
check(foldedNodes.length === 1 && foldedNodes[0].kind === 'group', '折叠的分组只留一个占位节点', JSON.stringify(foldedNodes.map((node) => node.kind)));
check(foldedFlow.groups.find((group) => group.id === foldedId).collapsed === true, '分组元数据标记为已折叠');
check(foldedFlow.nodes.length < multiLineFlow.nodes.length, '折叠后节点更少', foldedFlow.nodes.length + ' < ' + multiLineFlow.nodes.length);
check(foldedFlow.edges.every((edge) => foldedFlow.nodes.some((node) => node.id === edge.from) && foldedFlow.nodes.some((node) => node.id === edge.to)), '折叠后没有指向已隐藏节点的边');

const pyLayout = api.flowBuildLayout(pyMultiFlow, labels, 'TB');
const pyGroup = pyLayout.groups[0];
const pyRails = api.flowDepthRails(pyGroup, pyLayout.nodes);
check(pyLayout.depthRails === true, '缩进家族标记深度轨');
check(pyRails.length >= 1 && pyRails.every((rail) => rail.x >= pyGroup.x && rail.x < pyGroup.x + pyGroup.w && rail.h > 0), '深度轨落在分组框左侧内', JSON.stringify(pyRails));
check(api.flowDepthRails(pyGroup, []) .length === 0, '没有节点时没有深度轨');

const stepJob = api.flowComputeLayoutSteps({ kind: 'line', lines: multiLineSample.split('\n'), lang: 'js', labels, docPath: 'multi.js' });
for (const step of stepJob.steps) step();
check(stepJob.result().nodes.length === multiLineLayout.nodes.length, '分片执行与一次性执行给出同样的节点数', String(stepJob.result().nodes.length));

const largestFlowPart = flowParts
  .map((name) => ({ name, lines: fs.readFileSync(path.join(partsDir, name), 'utf8').split('\n').length - 1 }))
  .sort((left, right) => right.lines - left.lines)[0];
check(
  largestFlowPart && largestFlowPart.lines <= 420,
  '代码流程图各部件保持可维护的体量（每文件不超过 420 行）',
  largestFlowPart ? largestFlowPart.name + ': ' + largestFlowPart.lines : 'missing',
);

// —— 源码 ↔ 流程图联动：语言检测复用、交接行聚焦、卡片跳回源码 ——
check(src.includes("const codeLang = doc.view === 'text' ? sniffedLang || codeLangOf(doc.path) : '';"), '源码高亮复用流程图的语言检测');
check(src.includes('function useFlowFocusLines(options) {'), '流程图按交接的行聚焦一次');
check(src.includes('useFlowFocusLines({ lines: props.focusLines, layout, focusNode: focus.focusNode, stop: tween.stop });'), '文档部件接上交接行聚焦');
check(src.includes('focusLines: flowLines') && src.includes('onOpenSource: (line) => switchFlowMode(false, line)'), '源码视图把选中行交给流程图并接住跳回');
check(src.includes("t('在源代码中打开第 {line} 行', { line: codeStart })"), '固定卡提供跳到源码的入口');
check(src.includes('setFlowLine(focusLine)') && src.includes("' dshcv-flowline'"), '跳回的源码行被标记');

// —— P1 易读性：箭头补偿、边标签底色、色条、对比、宽度上限与分组框内边距 ——
check(src.includes('.dshcv-flowedgelabel{') && src.includes('stroke-width:6px'), '边标签带加粗的胶囊底色');
check(src.includes('.dshcv-flownode::before{') && src.includes('background:var(--node-accent)'), '矩形节点带左侧色条');
check(src.includes('.dshcv-flownode.kind-decision::before') && src.includes('content:none'), '非矩形节点不画色条');
check(src.includes('color-mix(in srgb,var(--node-accent) 13%,var(--flow-node-bg))'), '节点填充对比提高');
const longLabelNode = api.flowNodeBox({ kind: 'process', line: 1, label: 'const total = ' + Array.from({ length: 30 }, (_, index) => 'value' + index).join(' + ') });
check(longLabelNode.w > 460, '长标签不再被旧的 460 宽度上限截断', String(longLabelNode.w));
check(api.flowNodeBox({ kind: 'process', line: 1, label: 'x = 1' }).w < 200, '短标签宽度不变');
const longSource = 'const total = ' + Array.from({ length: 30 }, (_, index) => 'value' + index).join(' + ');
const longFlow = api.flowLineFlow(longSource.split('\n'), 'js', labels, 'long.js');
const longLabels = longFlow.nodes.filter((node) => !node.synthetic).map((node) => node.label.length);
check(longLabels.some((length) => length === 200), '长语句标签放宽到 200 字符', JSON.stringify(longLabels));
const framedEdges = [];
for (const edge of multiLineLayout.edges) {
  const from = multiLineLayout.nodes.find((node) => node.id === edge.from);
  const to = multiLineLayout.nodes.find((node) => node.id === edge.to);
  if (!from || !to) continue;
  const frame = multiLineLayout.groups.find(
    (group) =>
      from.x >= group.x && from.x + from.w <= group.x + group.w + 0.01 && from.y >= group.y && from.y + from.h <= group.y + group.h + 0.01 &&
      to.x >= group.x && to.x + to.w <= group.x + group.w + 0.01 && to.y >= group.y && to.y + to.h <= group.y + group.h + 0.01,
  );
  if (frame) framedEdges.push([edge, frame]);
}
check(
  framedEdges.length > 0 &&
    framedEdges.every(([edge, frame]) => edge.bbox[0] >= frame.x - 0.01 && edge.bbox[1] >= frame.y - 0.01 && edge.bbox[2] <= frame.x + frame.w + 0.01 && edge.bbox[3] <= frame.y + frame.h + 0.01),
  '分组框尺寸计入框内连线（含回边泳道）',
  String(framedEdges.length),
);

// —— 首次可交互：大图首帧只画框架与色块，文字在下一帧补上 ——
check(src.includes('function flowFirstPaintTier(lod, textReady) {') && src.includes("return base === 'full' || base === 'compact' ? 'block' : base;"), '首帧降到只画形状的档位，密度档不抬升');
check(src.includes('const textReady = useFlowFirstPaint(layout);') && src.includes('lod: flowFirstPaintTier(lod, textReady)'), '文档部件接上首帧两阶段渲染');
check(src.includes('layout.nodes.length > 200'), '小图一次画完，不做两阶段');

// —— 入口分层与孤立函数收纳区 ——
const entryFnResult = api.flowAnalyzeFunctions(['function main() {', '  helper();', '}', 'function helper() {}'].join('\n').split('\n'), 'js', labels, 'm.js');
check(
  entryFnResult.nodes.some((node) => node.name === 'main' && node.entry === true) && entryFnResult.nodes.some((node) => node.name === 'helper' && !node.entry),
  '函数级入口被标记',
  JSON.stringify(entryFnResult.nodes.map((node) => [node.name, Boolean(node.entry)])),
);
const entryLayout = api.flowLayout(
  [
    { id: 'w', kind: 'function', label: 'wrapper' },
    { id: 'h', kind: 'function', label: 'helper' },
    { id: 'm', kind: 'function', label: 'main', entry: true },
  ],
  [
    { id: 'e1', from: 'w', to: 'h', kind: 'call' },
    { id: 'e2', from: 'w', to: 'm', kind: 'call' },
  ],
  { direction: 'TB' },
);
const entryNode = entryLayout.nodes.find((node) => node.id === 'm');
const siblingNode = entryLayout.nodes.find((node) => node.id === 'h');
check(entryNode.x < siblingNode.x, '入口节点排在同层最前', entryNode.x + ' < ' + siblingNode.x);
const orphanLayout = api.flowLayout(
  [
    { id: 'a', kind: 'function', label: 'a' },
    { id: 'b', kind: 'function', label: 'b' },
    { id: 'c', kind: 'function', label: 'c' },
  ],
  [{ id: 'e1', from: 'a', to: 'b', kind: 'call' }],
  { direction: 'TB' },
);
const orphanNode = orphanLayout.nodes.find((node) => node.id === 'c');
const connectedBottom = Math.max(...orphanLayout.nodes.filter((node) => !node.isolated).map((node) => node.y + node.h));
check(orphanNode.isolated === true && orphanNode.y >= connectedBottom, '孤立函数排在连通组件之后的收纳区', orphanNode.y + ' >= ' + connectedBottom);

// —— 节点 DOM 瘦身：形状合并到一张世界坐标 SVG，节点元素只留文字与命中区 ——
const decisionPath = api.flowShapePathData({ kind: 'decision', x: 10, y: 20, w: 200, h: 80 });
check(decisionPath.shape === 'M110,20 L210,60 L110,100 L10,60 Z' && decisionPath.tab === '', '菱形路径落在世界坐标', decisionPath.shape);
const functionPath = api.flowShapePathData({ kind: 'function', x: 0, y: 0, w: 200, h: 60 });
check(functionPath.shape.indexOf('M11,9') >= 0 && functionPath.shape.indexOf('M189,9') >= 0, '函数双竖线并入同一条路径', functionPath.shape);
const modulePath = api.flowShapePathData({ kind: 'module', x: 0, y: 0, w: 200, h: 70 });
check(modulePath.tab.indexOf('M12,1') >= 0, '模块页签单独一条路径', modulePath.tab);
check(src.includes("className: 'dshcv-flowshapes'") && src.includes('h(FlowShapeLayer,') && src.includes('groupRef: shapeGroupRef'), '形状层挂在舞台层并跟随视口');
check(!src.includes('dshcv-flowtextwrap'), '节点不再包一层文本容器');
check(src.includes("const FLOW_DOM_PER_NODE = { full: 5, compact: 3, block: 3, density: 1 };"), '节点 DOM 估算计入各可读档位的标签与密度档命中区');
check(
  src.includes('const hoverApi = useFlowHover(pinnedRef);') && src.includes('hover: hoverApi,'),
  '流程图把悬停接口对象（不是悬停状态）交给节点动作',
);

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
