// The pure half of the performance acceptance: fixed 500 / 2000 / 8000 node graphs, the spatial
// index against a brute-force scan, the culling caps and the DOM budget. Frame rates stay a
// manual probe (see test/fps-probe.test.cjs and test/frame-scheduler.test.cjs).
const fs = require('fs');
const path = require('path');
const { FLOW_BENCH_SIZES, flowBenchGraph } = require('./_codeflow-bench.cjs');

const partsDir = path.join(__dirname, '..', 'src', 'parts');
const source = fs
  .readdirSync(partsDir)
  .filter((name) => /^(75|77|85)-codeflow-.*\.js$/.test(name) || name === '83-codeflow-shapes.js')
  .sort()
  .map((name) => fs.readFileSync(path.join(partsDir, name), 'utf8'))
  .join('\n');
const api = new Function(
  source +
    '\nreturn { FLOW_BUDGET, flowBudgetCheck, flowVisibleInRect, flowSpatialIndex, flowIndexQuery, flowBoxHitsWorld, flowDomEstimate, flowLodForBudget, flowLayoutEffort, flowMergeEdges, flowMinimapGeometry, flowOverviewShapes, flowOverviewEdges };',
)();

const limits = api.FLOW_BUDGET;
let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

const hit = (node, world) => api.flowBoxHitsWorld([node.x, node.y, node.x + node.w, node.y + node.h], world);

for (const size of FLOW_BENCH_SIZES) {
  const layout = flowBenchGraph(size, size);
  const started = Date.now();
  const index = api.flowSpatialIndex(layout);
  const indexMs = Date.now() - started;
  const tag = size + ' 节点：';

  // 1) 空间索引与暴力扫描给出同一批节点、同一顺序
  const world = { x: 400, y: 300, w: 1400, h: 900 };
  const brute = layout.nodes.filter((node) => hit(node, world));
  const viaIndex = api.flowIndexQuery(index, world).nodes.filter((node) => hit(node, world));
  check(
    brute.length === viaIndex.length && brute.every((node, at) => node.id === viaIndex[at].id),
    tag + '空间索引与暴力扫描一致',
    brute.length + ' / ' + viaIndex.length,
  );

  // 2) 常规视口：可见集与 DOM 估算都在预算内
  const real = api.flowVisibleInRect(layout, world, index);
  const realDom = api.flowDomEstimate({ nodes: real.nodes.length, edges: real.edges.length, groups: 0, lod: 'full' });
  check(realDom <= limits.maxDomElements, tag + '常规视口的全细节 DOM 在预算内', String(realDom));
  check(
    api.flowBudgetCheck({ visibleNodes: real.totalNodes, visibleEdges: real.totalEdges, domElements: realDom }).ok === true,
    tag + '常规视口不触发降级',
  );

  // 3) 整图视口：裁剪把可见集压在预算内，并报告真实总量
  const whole = api.flowVisibleInRect(layout, { x: 0, y: 0, w: layout.width, h: layout.height }, index);
  check(
    whole.nodes.length <= limits.maxVisibleNodes && whole.edges.length <= limits.maxVisibleEdges,
    tag + '整图视口的可见集不超过预算',
    whole.nodes.length + ' / ' + whole.edges.length,
  );
  check(whole.totalNodes === layout.nodes.length && whole.totalEdges === layout.edges.length, tag + '裁剪前的真实总量被记录');
  const blockDom = api.flowDomEstimate({ nodes: whole.nodes.length, edges: whole.edges.length, groups: 0, lod: 'block' });
  check(blockDom <= limits.maxDomElements, tag + '色块档的 DOM 在预算内', String(blockDom));

  // 4) 布局规模档位、边合并与密度网格都有界
  check(
    api.flowLayoutEffort(size).level === (size > 1500 ? 'minimal' : size > 400 ? 'reduced' : 'full'),
    tag + '布局规模档位正确',
    api.flowLayoutEffort(size).level,
  );
  const merged = api.flowMergeEdges(whole.edges, new Map(layout.nodes.map((node) => [node.id, node])));
  check(merged.length > 0 && merged.length <= 8, tag + '色块档把边合并成不超过 8 条路径', String(merged.length));
  const minimap = api.flowMinimapGeometry(layout, 180, 120);
  check(minimap && minimap.width <= 180 + 1e-6 && minimap.height <= 120 + 1e-6, tag + '小地图几何落在给定盒内');
  const overview = api.flowOverviewShapes(layout);
  check(
    overview.length > 0 && overview.reduce((sum, group) => sum + group.count, 0) === layout.nodes.length,
    tag + '小地图语义缩略图覆盖全部节点',
    String(overview.reduce((sum, group) => sum + group.count, 0)),
  );
  const overviewEdges = api.flowOverviewEdges(layout);
  check(overviewEdges.length > 0 && overviewEdges.length <= 8, tag + '小地图连线合并为不超过 8 条路径', String(overviewEdges.length));

  // 5) 建索引耗时有界（宽松上限，慢机器不误报）
  check(indexMs < 3000, tag + '建索引耗时在宽松上限内', indexMs + ' ms');
}

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
