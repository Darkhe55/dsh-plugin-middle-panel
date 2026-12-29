// Composition of an analysis into a laid-out graph. Pure: no DOM, React or locale access, so the
// same entry point runs on the main thread and inside the analysis worker.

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
  if (opts.fitKey) layout.fitKey = opts.fitKey;
  return layout;
}

// One task in, one layout out. The worker and the main-thread fallback both call this, so a
// worker that cannot start changes where the work happens, never what the result is.
function flowComputeLayout(task) {
  const labels = task.labels || {};
  if (task.kind === 'module') {
    const analysis = flowAnalyzeModule(task.files || [], task.docPath || '', labels);
    return flowBuildLayout(analysis, labels, 'LR', { fitKey: task.fitKey, effort: task.effort });
  }
  const analysis =
    task.kind === 'line'
      ? flowLineFlow(task.lines || [], task.lang, labels, task.docPath)
      : flowAnalyzeFunctions(task.lines || [], task.lang, labels, task.docPath);
  return flowBuildLayout(analysis, labels, task.kind === 'line' ? 'TB' : 'LR', {
    collapsed: task.collapsed || {},
    fitKey: task.fitKey,
    effort: task.effort,
  });
}
