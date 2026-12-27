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
const coreSource = flowSource(/codeflow-(shared|language|syntax|classes|functions|modules|lines)\.js$/);
const layoutSource = flowSource(/codeflow-(topology|layout|routing|hierarchy)\.js$/);
const dataSource = flowSource(/codeflow-data\.js$/);
const viewSource = flowSource(/codeflow-(style|shapes|card|data|hooks|parts|doc)\.js$/);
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
    '\nreturn { flowLangOf, flowAnalyzeFunctions, flowLineFlow, flowAnalyzeModule, flowLayout, flowImportSpecifiers, flowNodeBox, flowBuildLayout, flowCardPlacement, flowVisibleGraph, flowZoomAtPoint };',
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
check(api.flowZoomAtPoint({ zoom: 1, x: 0, y: 0 }, 100, 0, 0).zoom === 2.4 && api.flowZoomAtPoint({ zoom: 1, x: 0, y: 0 }, 0.001, 0, 0).zoom === 0.04, '缩放比例夹在最小/最大范围内');

// —— integration contracts: flow view, hover timing, annotation bridge and 0.4 APIs ——
check(viewSource.includes('function CodeFlowDoc') && built.includes('function CodeFlowDoc'), '构建产物包含 CodeFlowDoc');
check(viewSource.includes('}, 800);') && viewSource.includes('}, 180);'), '悬停等待 0.8 秒，移开触发 0.18 秒退场');
check(viewSource.includes('onPointerEnter') && viewSource.includes('onPointerLeave') && viewSource.includes('maybeOpenHover') && viewSource.includes('leaveHoverNode'), '节点绑定悬停进入/离开');
check(viewSource.includes('onHoverEnter') && viewSource.includes('holdHoverOpen') && viewSource.includes('onPinFromCard'), '悬停代码卡可进入、保持并可固定');
check(viewSource.includes("addMark({") && viewSource.includes("flowLevel: props.granularity") && viewSource.includes('setMarkNote'), '流程节点复用原有标注存储');
check(viewSource.includes('sendOneMark(saved)') && viewSource.includes("t('添加并发送')") && viewSource.includes("t('更新并发送')"), '代码卡支持添加并发送的一步标注操作');
check(src.includes('scrollbar-gutter:stable') && src.includes('::-webkit-scrollbar-thumb') && src.includes('pointer-events:auto'), '代码卡可交互且滚动条加宽常驻');
check(src.includes('.dshcv-flowcodeplain{margin:0;padding:10px;min-height:0;overflow:visible'), '大文件代码预览只保留外层单一滚动容器');
check(viewSource.includes('flowMarkHitsNode') && src.includes("mark.flowLevel === 'module'"), '原有标注可在流程图中命中节点');
check(src.includes('flowLang') && src.includes("flowMode ? t('源代码') : t('流程图')") && src.includes('h(CodeFlowDoc'), '代码文件提供源码/流程图切换');
check(src.includes('onBackToSource: () => switchFlowMode(false)') && viewSource.includes('props.onBackToSource'), '流程图工具栏复用同一返回源码入口');
check(viewSource.includes('if (node.line)') && viewSource.includes("className: 'dshcv-flowlinenum'"), '逐行节点显示源码行号');
check(viewSource.includes("data-style") && src.includes('data-style="blueprint"') && src.includes('data-style="neon"'), '内置多种流程图样式');
check(viewSource.includes("flowReadWhole") && viewSource.includes('result.eof') && !viewSource.includes('maxPages') && viewSource.includes('flowReadWhole(sessionId, docPath'), '流程图读取完整文件，不受预览分页上限限制');
check(!viewSource.includes("addEventListener('keydown'") && !viewSource.includes('addEventListener("keydown"'), '流程图不新增全局键盘快捷键');
check(pkg.engines.dsh === '^0.4.0-rc.1', '声明运行中的 DSH 0.4 兼容范围');
check(src.includes("inject: ['slots', 'remote', 'remote:workspaceFiles', 'locale']"), '客户端注入 remote:workspaceFiles（0.4 服务键）');
check(src.includes("ctx.get('remote:workspaceFiles')") && src.includes('workspaceLocation('), 'workspaceFiles 使用绝对 WorkspaceLocation');
check(fs.readFileSync(path.join(root, 'index.js'), 'utf8').includes("path: '/dsh-canvas/root'"), '宿主提供会话工作区根路径路由');
const largestFlowPart = flowParts
  .map((name) => ({ name, lines: fs.readFileSync(path.join(partsDir, name), 'utf8').split('\n').length - 1 }))
  .sort((left, right) => right.lines - left.lines)[0];
check(
  largestFlowPart && largestFlowPart.lines <= 420,
  '代码流程图各部件保持可维护的体量（每文件不超过 420 行）',
  largestFlowPart ? largestFlowPart.name + ': ' + largestFlowPart.lines : 'missing',
);

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
