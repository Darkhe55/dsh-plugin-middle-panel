// Deterministic synthetic graphs for the code-flow budgets: the same 500 / 2000 / 8000 node
// graphs on every run, so a budget or index change shows up as a failure instead of a flaky
// number. A manual probe can require this file the same way the tests do.
const FLOW_BENCH_SIZES = [500, 2000, 8000];

function flowBenchRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function flowBenchEdge(id, from, to, kind) {
  const x1 = from.x + from.w;
  const y1 = from.y + from.h / 2;
  const x2 = to.x;
  const y2 = to.y + to.h / 2;
  return {
    id,
    from: from.id,
    to: to.id,
    kind,
    d: 'M' + x1 + ' ' + y1 + 'L' + x2 + ' ' + y2,
    bbox: [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)],
  };
}

// A grid of small charts: nodes in rows of twelve, each linked to its left neighbour and now and
// then to the node above it. Close enough to a line flow for the culling and index budgets.
function flowBenchGraph(count, seed) {
  const random = flowBenchRandom(seed || 1);
  const columns = 12;
  const cellW = 220;
  const cellH = 120;
  const nodes = [];
  const edges = [];
  for (let index = 0; index < count; index += 1) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const node = {
      id: 'n' + index,
      kind: index % 7 === 0 ? 'decision' : 'process',
      label: 'node ' + index,
      x: column * cellW + Math.round(random() * 20),
      y: row * cellH + Math.round(random() * 20),
      w: 160,
      h: 44,
    };
    nodes.push(node);
    if (column > 0) edges.push(flowBenchEdge('e' + index + 'a', nodes[index - 1], node, 'call'));
    if (row > 0 && random() < 0.35) edges.push(flowBenchEdge('e' + index + 'b', nodes[index - columns], node, 'loop'));
  }
  return { nodes, edges, width: columns * cellW, height: Math.ceil(count / columns) * cellH, groups: [] };
}

module.exports = { FLOW_BENCH_SIZES, flowBenchGraph, flowBenchRandom };
