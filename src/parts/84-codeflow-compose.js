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
  if (analysis.depthRails) layout.depthRails = true;
  if (opts.fitKey) layout.fitKey = opts.fitKey;
  return layout;
}

// One task in, one layout out. The worker and the main-thread fallback both call this, so a
// worker that cannot start changes where the work happens, never what the result is.
function flowComputeLayout(task) {
  const job = flowComputeLayoutSteps(task);
  for (const step of job.steps) step();
  return job.result();
}

// The same work cut into steps, so the main-thread fallback can yield between them instead of
// blocking the panel for the whole analysis. The result is identical to `flowComputeLayout`.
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
