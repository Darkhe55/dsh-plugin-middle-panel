// Flow display budgets: exactly at the limit passes, one over degrades, and the visible set is
// capped without losing what is nearest to the viewport. Diagnostics stay off by default.
const fs = require('fs');
const path = require('path');

const partsDir = path.join(__dirname, '..', 'src', 'parts');
const names = fs
  .readdirSync(partsDir)
  .filter((name) => /^(75|77|85)-codeflow-.*\.js$/.test(name) || name === '86-codeflow-density.js')
  .sort();
const source = names.map((name) => fs.readFileSync(path.join(partsDir, name), 'utf8')).join('\n');

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};

const api = new Function(
  source +
    '\nreturn { FLOW_BUDGET, flowBudgetCheck, flowVisibleGraph, flowVisibleInRect, flowReadLangOverride, flowWriteLangOverride, flowDebugOn, flowApplyViewDom, flowWorldRect, flowViewportRect, flowRectContains, flowLodTier, flowLodForBudget, flowSpatialIndex, flowEdgeLook, flowMergeEdges, flowLayoutEffort, flowDensityGrid, flowDrawDensity, flowContentRect, flowMinZoom, flowClampView, flowDomEstimate, flowLodStep, flowGridLayers, flowBudgetHeavy, flowEdgeWeight, flowCardLink, flowTweenView, flowArrowSize, flowSizeArrowheads };',
)();

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

const limits = api.FLOW_BUDGET;
check(Object.values(limits).every((value) => Number.isFinite(value) && value > 0), '预算是正数', JSON.stringify(limits));

// 1) 缺数据不误杀
const empty = api.flowBudgetCheck({});
check(empty.ok === true && empty.level === 'ok' && empty.reasons.length === 0, '没有测量数据时放行', JSON.stringify(empty));
check(api.flowBudgetCheck().ok === true, '不传参数也放行');
check(empty.limits === limits, '限额来自统一常量');

// 2) 边界：正好等于上限放行，超 1 即降级
const cases = [
  ['visibleNodes', 'maxVisibleNodes', 'nodes', 'degrade'],
  ['visibleEdges', 'maxVisibleEdges', 'edges', 'degrade'],
  ['domElements', 'maxDomElements', 'dom', 'degrade'],
  ['layoutMs', 'layoutMs', 'layout-ms', 'degrade'],
  ['lineNodes', 'maxLineNodes', 'line-nodes', 'truncate'],
  ['moduleFiles', 'maxModuleFiles', 'module-files', 'truncate'],
];
for (const [stat, limit, reason, level] of cases) {
  const atLimit = api.flowBudgetCheck({ [stat]: limits[limit] });
  const over = api.flowBudgetCheck({ [stat]: limits[limit] + 1 });
  check(atLimit.ok === true && atLimit.level === 'ok', stat + ' 正好等于上限时放行', JSON.stringify(atLimit));
  check(over.ok === false && over.level === level && over.reasons.includes(reason), stat + ' 超 1 即降级并给出原因', JSON.stringify(over));
}

// 3) 可见集上限：保留离视口中心最近的节点，并保持原有顺序
const grid = [];
for (let index = 0; index < 2000; index += 1) {
  grid.push({ id: 'n' + index, x: (index % 50) * 20, y: Math.floor(index / 50) * 20, w: 18, h: 18 });
}
const stage = { w: 1000, h: 800 };
const capped = api.flowVisibleGraph({ nodes: grid, edges: [] }, stage, { zoom: 1, x: 0, y: 0 });
check(capped.nodes.length === limits.maxVisibleNodes, '可见节点数被裁到预算内', String(capped.nodes.length));
check(capped.totalNodes > limits.maxVisibleNodes && capped.totalEdges === 0, '裁剪前的真实数量一并返回', capped.totalNodes + '/' + capped.totalEdges);
const order = capped.nodes.map((node) => Number(node.id.slice(1)));
check(order.every((value, index) => index === 0 || value > order[index - 1]), '裁剪后保持原有节点顺序');
const centre = { x: 500, y: 400 };
const centreDistance = (node) => Math.hypot(node.x + node.w / 2 - centre.x, node.y + node.h / 2 - centre.y);
const farthest = capped.nodes.reduce((worst, node) => {
  const distance = centreDistance(node);
  return distance > worst.distance ? { distance, id: node.id } : worst;
}, { distance: 0, id: '' });
const nearestOutside = grid
  .filter((node) => !capped.nodes.includes(node))
  .reduce((best, node) => {
    const distance = centreDistance(node);
    return distance < best.distance ? { distance, id: node.id } : best;
  }, { distance: Infinity, id: '' });
check(farthest.distance <= nearestOutside.distance, '保留的是离视口中心最近的节点', farthest.id + ' vs ' + nearestOutside.id);

// 4) 预取按屏幕像素计算：同样的世界距离，缩放不同结果不同
const probe = { nodes: [{ id: 'out', x: 1100, y: 0, w: 50, h: 50 }], edges: [] };
const farAtZoomIn = api.flowVisibleGraph(probe, stage, { zoom: 2, x: 0, y: 0 });
const nearAtZoomOut = api.flowVisibleGraph(probe, stage, { zoom: 0.5, x: 0, y: 0 });
check(farAtZoomIn.nodes.length === 0, '放大时视口外 200 世界像素（400 屏幕像素）的节点不渲染');
check(nearAtZoomOut.nodes.length === 1, '缩小时视口外 200 世界像素（100 屏幕像素）的节点被预取');

// 5) 连线上限：保留最重要的边（同类里保留较长的），并保持原有顺序
const manyEdges = [];
for (let index = 0; index < 2000; index += 1) {
  const size = 10 + index;
  manyEdges.push({ id: 'e' + index, kind: 'flow', bbox: [0, 0, size, 10] });
}
const cappedEdges = api.flowVisibleGraph({ nodes: [], edges: manyEdges }, stage, { zoom: 1, x: 0, y: 0 });
check(cappedEdges.edges.length === limits.maxVisibleEdges, '可见连线数被裁到预算内', String(cappedEdges.edges.length));
check(
  cappedEdges.edges[0].id === 'e' + (2000 - limits.maxVisibleEdges) && cappedEdges.edges[cappedEdges.edges.length - 1].id === 'e1999',
  '同类边里保留较长的且顺序不变',
  cappedEdges.edges[0].id + ' … ' + cappedEdges.edges[cappedEdges.edges.length - 1].id,
);
const rankedEdges = [];
for (let index = 0; index < limits.maxVisibleEdges; index += 1) rankedEdges.push({ id: 'flow' + index, kind: 'flow', bbox: [0, 0, 500, 10] });
rankedEdges.push({ id: 'loop-edge', kind: 'loop', bbox: [0, 0, 20, 10] });
rankedEdges.push({ id: 'jump-edge', kind: 'jump', bbox: [0, 0, 20, 10] });
const keptRanked = api.flowVisibleInRect({ nodes: [], edges: rankedEdges }, { x: 0, y: 0, w: 2000, h: 2000 });
check(
  keptRanked.edges.length === limits.maxVisibleEdges && keptRanked.edges.some((edge) => edge.id === 'loop-edge') && keptRanked.edges.some((edge) => edge.id === 'jump-edge'),
  '语义边优先于顺序边保留',
  keptRanked.edges.length + ' / ' + keptRanked.edges.filter((edge) => edge.kind !== 'flow').length,
);

// 6) 语言覆盖按路径持久化，非法值不被记住
check(api.flowReadLangOverride('src/a.c') === '', '没有覆盖时返回空');
api.flowWriteLangOverride('src/a.c', 'py');
check(api.flowReadLangOverride('src/a.c') === 'py', '覆盖值可读回');
check(api.flowReadLangOverride('src\\a.c') === 'py', '路径分隔符不同也能命中同一覆盖');
api.flowWriteLangOverride('src/a.c', 'zz');
check(api.flowReadLangOverride('src/a.c') === '', '非法语言不会被保存');
api.flowWriteLangOverride('src/a.c', 'py');
api.flowWriteLangOverride('src/a.c', '');
check(api.flowReadLangOverride('src/a.c') === '', '写空值即恢复自动识别');

// 7) 命令式视口：一次写入世界层、连线组与网格，不经过 React
const domWorld = { style: {} };
const domBack = { style: {} };
const domGrid = { style: {} };
const domGroup = { attrs: {}, setAttribute(name, value) { this.attrs[name] = value; } };
api.flowApplyViewDom(
  { world: { current: domWorld }, worldBack: { current: domBack }, grid: { current: domGrid }, edgeGroup: { current: domGroup } },
  { zoom: 0.5, x: -40, y: 12 },
);
check(domWorld.style.transform === domBack.style.transform && domWorld.style.transform === 'translate(-40px, 12px) scale(0.5)', '前后两层世界容器拿到同一个 transform', domWorld.style.transform);
check(domGroup.attrs.transform === 'translate(-40 12) scale(0.5)', '连线组按视口变换', domGroup.attrs.transform);
check(domGrid.style.backgroundSize === '13px 13px' && domGrid.style.backgroundPosition === '-40px 12px', '网格随视口平移缩放', JSON.stringify(domGrid.style));
check(api.flowApplyViewDom(null, { zoom: 1, x: 0, y: 0 }) === undefined, '缺少引用时不抛错');

// 8) 渲染窗口：视口还在窗口内就不重算可见集
const windowRect = api.flowWorldRect({ zoom: 1, x: 0, y: 0 }, stage);
check(api.flowRectContains(windowRect, api.flowViewportRect({ zoom: 1, x: -100, y: 0 }, stage)) === true, '平移 100 屏幕像素仍在窗口内');
check(api.flowRectContains(windowRect, api.flowViewportRect({ zoom: 1, x: -400, y: 0 }, stage)) === false, '平移 400 屏幕像素才重算可见集');
check(api.flowRectContains(windowRect, api.flowViewportRect({ zoom: 2, x: 0, y: 0 }, stage)) === true, '放大后视口仍在窗口内，窗口继续有效');
check(api.flowRectContains(windowRect, api.flowViewportRect({ zoom: 0.5, x: 0, y: 0 }, stage)) === false, '缩小后视口超出窗口，需要重算');

// 9) 诊断默认关闭
check(api.flowDebugOn() === false, '诊断默认关闭');
storage.set('dsh.canvas.debug', '1');
check(api.flowDebugOn() === true, '打开调试开关后诊断可用');
storage.delete('dsh.canvas.debug');

// 10) 细节档位：边界、滞回与超预算降一档
const tier = api.flowLodTier;
check(tier(1) === 'full' && tier(0.9) === 'full', 'zoom 0.9 起为全量档');
check(tier(0.89) === 'compact' && tier(0.5) === 'compact', '0.5 到 0.9 为精简档');
check(tier(0.49) === 'block' && tier(0.2) === 'block', '0.2 到 0.5 为色块档');
check(tier(0.19) === 'density', '低于 0.2 为密度档');
check(tier(0.88, 'full') === 'full', '滞回：全量档在 0.85 以上不退回精简档');
check(tier(0.84, 'full') === 'compact', '低于 0.85 才退回精简档');
check(tier(0.92, 'compact') === 'compact', '滞回：精简档在 0.95 以下不升到全量档');
check(tier(0.96, 'compact') === 'full', '高于 0.95 才升到全量档');
check(tier(0.1, 'full') === 'density', '一次跨两档时不留滞回');
check(tier(0.1, 'bogus') === 'density', '未知的上一档按自然档位处理');
check(api.flowLodForBudget('full', api.flowBudgetCheck({})) === 'full', '预算内不降档');
check(api.flowLodForBudget('full', api.flowBudgetCheck({ visibleNodes: limits.maxVisibleNodes + 1 })) === 'compact', '节点超预算降一档');
check(api.flowLodForBudget('density', api.flowBudgetCheck({ visibleEdges: limits.maxVisibleEdges + 1 })) === 'density', '已是最低档时不再降');
check(api.flowLodForBudget('full', api.flowBudgetCheck({ lineNodes: limits.maxLineNodes + 1 })) === 'full', '截断类原因不降档');

// 11) 空间索引：与线性扫描结果一致，且保持原有顺序
const indexNodes = [];
const indexEdges = [];
for (let index = 0; index < 400; index += 1) {
  const x = (index % 20) * 300;
  const y = Math.floor(index / 20) * 180;
  indexNodes.push({ id: 'n' + index, x, y, w: 120, h: 60 });
  if (index % 3) indexEdges.push({ id: 'e' + index, from: 'n' + index, to: 'n' + (index + 1), bbox: [x, y, x + 420, y + 180] });
}
indexEdges.push({ id: 'e-no-box', from: 'n0', to: 'n1' });
const indexLayout = { nodes: indexNodes, edges: indexEdges };
const spatial = api.flowSpatialIndex(indexLayout);
check(spatial.nodes === 400 && spatial.edges === indexEdges.length - 1, '索引收录全部节点与带包围盒的连线', spatial.nodes + '/' + spatial.edges);
const rects = [
  { x: 0, y: 0, w: 800, h: 500 },
  { x: -400, y: -300, w: 900, h: 700 },
  { x: 2000, y: 1000, w: 1500, h: 900 },
  { x: 50000, y: 50000, w: 100, h: 100 },
];
const idList = (list) => list.map((item) => item.id).join(',');
let sameAsLinear = true;
let keepsOrder = true;
for (const rect of rects) {
  const linear = api.flowVisibleInRect(indexLayout, rect);
  const indexed = api.flowVisibleInRect(indexLayout, rect, spatial);
  if (idList(linear.nodes) !== idList(indexed.nodes) || idList(linear.edges) !== idList(indexed.edges)) sameAsLinear = false;
  const order = indexed.nodes.map((node) => Number(node.id.slice(1)));
  if (!order.every((value, position) => position === 0 || value > order[position - 1])) keepsOrder = false;
}
check(sameAsLinear, '索引查询与线性扫描给出同一组节点与连线');
check(keepsOrder, '索引查询保持原有顺序');
check(api.flowVisibleInRect(indexLayout, rects[3], spatial).nodes.length === 0, '远处的矩形不返回任何节点');

// 12) 边合并：每种线型一条直线路径
const mergeNodes = new Map([
  ['a', { id: 'a', x: 0, y: 0, w: 100, h: 40 }],
  ['b', { id: 'b', x: 300, y: 0, w: 100, h: 40 }],
  ['c', { id: 'c', x: 600, y: 0, w: 100, h: 40 }],
]);
const merged = api.flowMergeEdges(
  [
    { id: '1', from: 'a', to: 'b', kind: '' },
    { id: '2', from: 'b', to: 'c', kind: 'false' },
    { id: '3', from: 'a', to: 'c', kind: 'loop' },
    { id: '4', from: 'a', to: 'a', kind: '' },
    { id: '5', from: 'a', to: 'zz', kind: '' },
  ],
  mergeNodes,
);
check(merged.length === 3, '每种线型只生成一条路径', String(merged.length));
const plainGroup = merged.find((group) => group.key === 'plain');
check(Boolean(plainGroup) && plainGroup.count === 1 && plainGroup.d === 'M50 20L350 20', '顺序边合并为一条直线段', plainGroup && plainGroup.d);
check(merged.some((group) => group.line === 'is-false') && merged.some((group) => group.line === 'is-loop'), '合并后保留各自的线型类名');
check(api.flowEdgeLook({ kind: 'jump' }).line === 'is-jump' && api.flowEdgeLook({ kind: 'jump' }).marker === '-soft', '跳转边用点线与软箭头');
check(api.flowEdgeLook({ back: true }).line === 'is-back' && api.flowEdgeLook({ back: true }).marker === '-accent', '没有自带线型的回边按回边样式画');
check(api.flowEdgeLook({ kind: 'loop', back: true }).line === 'is-loop', '自带线型的回边保留原线型');

// 13) 布局规模阈值
check(api.flowLayoutEffort(400).level === 'full', '400 个节点仍走完整排序');
check(api.flowLayoutEffort(401).level === 'reduced' && api.flowLayoutEffort(401).sweeps === 1 && api.flowLayoutEffort(401).crossings === false, '超过 400 只做一轮且不算交叉');
check(api.flowLayoutEffort(1500).level === 'reduced', '1500 仍是降级排序');
check(api.flowLayoutEffort(1501).level === 'minimal' && api.flowLayoutEffort(1501).sweeps === 0, '超过 1500 直接用分层顺序');

// 14) 密度热区：计数、尺寸上限与一次绘制
const denseNodes = [];
for (let index = 0; index < 50; index += 1) denseNodes.push({ id: 'd' + index, x: index * 10, y: 0, w: 8, h: 8 });
const denseGrid = api.flowDensityGrid({ nodes: denseNodes });
const denseTotal = denseGrid.counts.reduce((sum, value) => sum + value, 0);
check(denseTotal === 50, '密度网格收录全部节点', String(denseTotal));
check(denseGrid.cols * denseGrid.rows <= 1024 * 1024, '密度位图不超过上限');
const hugeGrid = api.flowDensityGrid({ nodes: [{ id: 'x', x: 0, y: 0, w: 10, h: 10 }, { id: 'y', x: 400000, y: 400000, w: 10, h: 10 }] });
check(hugeGrid.cell > 128 && hugeGrid.cols <= 1024 && hugeGrid.rows <= 1024, '超大布局放大格子而不是位图', hugeGrid.cell + '/' + hugeGrid.cols + 'x' + hugeGrid.rows);
const fills = [];
const fakeCanvas = {
  width: 0,
  height: 0,
  getContext: () => ({
    clearRect: () => {},
    fillRect: (x, y, w, h) => fills.push([x, y, w, h]),
    set fillStyle(value) {
      this.color = value;
    },
  }),
};
api.flowDrawDensity(fakeCanvas, denseGrid);
check(fakeCanvas.width === denseGrid.cols && fakeCanvas.height === denseGrid.rows, '画布尺寸等于网格尺寸');
check(fills.length > 0 && fills.length <= 50, '只为非空格子上色', String(fills.length));
check(api.flowDrawDensity(null, denseGrid) === undefined, '缺少画布时不抛错');

// 15) 视口写入：反向缩放变量与缩放读数
const styledLayer = { style: { transform: '', setProperty(name, value) { this[name] = value; } } };
const zoomLabel = { textContent: '' };
api.flowApplyViewDom({ world: { current: styledLayer }, zoomLabel: { current: zoomLabel } }, { zoom: 0.25, x: 10, y: 20 });
check(styledLayer.style['--flow-inv-zoom'] === '4', '世界层写入反向缩放变量', styledLayer.style['--flow-inv-zoom']);
check(zoomLabel.textContent === '25%', '缩放读数随视口更新', zoomLabel.textContent);

// 16) DOM 预算按估算接线：全细节档超预算会降一档，色块档不会
const heavyDom = api.flowDomEstimate({ nodes: limits.maxVisibleNodes, edges: limits.maxVisibleEdges, groups: 0, lod: 'full' });
const lightDom = api.flowDomEstimate({ nodes: limits.maxVisibleNodes, edges: limits.maxVisibleEdges, groups: 0, lod: 'block' });
check(api.flowBudgetCheck({ domElements: heavyDom }).reasons.indexOf('dom') >= 0, '全细节档的估算触发 DOM 预算');
check(api.flowBudgetCheck({ domElements: lightDom }).ok === true, '色块档的估算在预算内');
check(api.flowLodForBudget('full', api.flowBudgetCheck({ domElements: heavyDom })) === 'compact', 'DOM 超预算降一档');
check(api.flowDomEstimate({ nodes: 10, edges: 10, groups: 1, lod: 'compact' }) === 40 + 4 + 40 + 20, '估算按档位与数量累加');

// 17) 降级顺序：先取消预取带，再降一档，仍超出则只画色块
check(api.flowBudgetHeavy(api.flowBudgetCheck({})) === false, '预算内不算重负载');
check(api.flowBudgetHeavy(api.flowBudgetCheck({ visibleNodes: limits.maxVisibleNodes + 1 })) === true, '节点超预算是重负载');
check(api.flowBudgetHeavy(api.flowBudgetCheck({ lineNodes: limits.maxLineNodes + 1 })) === false, '截断类原因不触发降档');
check(api.flowLodForBudget('full', api.flowBudgetCheck({ visibleNodes: limits.maxVisibleNodes + 1 }), true) === 'block', '降一档仍不够时只画色块');
check(api.flowLodForBudget('density', api.flowBudgetCheck({ visibleNodes: limits.maxVisibleNodes + 1 }), true) === 'density', '已是密度档时不再回到色块档');
check(api.flowLodForBudget('full', api.flowBudgetCheck({}), true) === 'full', '预算内不因为 settled 参数降档');

// 18) 边重要性：语义边优先，同类里较长的优先
check(api.flowEdgeWeight({ kind: 'loop', bbox: [0, 0, 10, 10] }) < api.flowEdgeWeight({ kind: 'flow', bbox: [0, 0, 1000, 1000] }), '循环边比顺序边重要');
check(api.flowEdgeWeight({ kind: 'flow', bbox: [0, 0, 400, 0] }) < api.flowEdgeWeight({ kind: 'flow', bbox: [0, 0, 100, 0] }), '同类边里较长的更重要');
check(api.flowEdgeWeight(null) > api.flowEdgeWeight({ kind: 'import', bbox: [0, 0, 1, 1] }), '缺少边对象时排在最后');

// 19) 卡片连接线与视口补间
const link = api.flowCardLink({ side: 'right', left: 300, top: 40, width: 360 }, { x: 100, y: 100, w: 120, h: 40 }, { zoom: 1, x: 0, y: 0 });
check(link && link.x1 === 300 && link.x2 === 160 && link.y2 === 120, '连接线从卡片边缘指向节点中心', JSON.stringify(link));
check(api.flowCardLink(null, null, null) === null, '缺少参数时没有连接线');
const mid = api.flowTweenView({ zoom: 1, x: 0, y: 0 }, { zoom: 4, x: 100, y: 50 }, 0.5);
check(mid.zoom === 2 && mid.x === 50 && mid.y === 25, '补间中点：缩放按几何、位移按线性', JSON.stringify(mid));
check(
  api.flowTweenView({ zoom: 1, x: 0, y: 0 }, { zoom: 4, x: 100, y: 50 }, 0).zoom === 1 &&
    api.flowTweenView({ zoom: 1, x: 0, y: 0 }, { zoom: 4, x: 100, y: 50 }, 1).zoom === 4,
  '补间两端等于起止视图',
);

// 箭头尺寸反向补偿：世界单位的箭头随 zoom 缩小，低 zoom 下按 1/zoom 放大并封顶
check(api.flowArrowSize(1) === 8 && api.flowArrowSize(2) === 8, 'zoom 不低于 1 时箭头保持设计尺寸');
check(api.flowArrowSize(0.5) === 10 && api.flowArrowSize(0.2) === 25, '低 zoom 时箭头按 1/zoom 放大');
check(api.flowArrowSize(0.02) === 40 && api.flowArrowSize(0) === 40, '放大有上限');
const markerStub = { setAttribute: (name, value) => { markerStub[name] = value; } };
api.flowSizeArrowheads({ querySelectorAll: () => [markerStub] }, 0.5);
check(markerStub.markerWidth === '10' && markerStub.markerHeight === '10', '补偿后的尺寸写到 marker 上');
check(api.flowSizeArrowheads(null, 1) === undefined && api.flowSizeArrowheads({}, 1) === undefined, '没有挂载 defs 时不报错');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}