// Graph topology for layered code-flow layout: weak components, DFS back edges and layer
// assignment. Pure topology; sizing and routing live in 82-codeflow-routing.js.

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

// Iterative DFS marks back edges so cyclic call graphs and loop-heavy flows layer as a DAG.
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
