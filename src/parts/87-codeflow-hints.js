// Degradation notices of the stage: what the budget folded or cut, and the one action that
// undoes it. Nothing here refuses to open a file; it only says what was left out.

function flowDegradeHints(options) {
  const { lineOverBudget, layout, moduleTruncated, onShowLines } = options;
  const hints = [];
  if (lineOverBudget && layout) {
    hints.push({
      id: 'line-nodes',
      text: t('逐行模式有 {nodes} 个节点，超过 {limit} 个，已折叠为函数分组', { nodes: layout.nodes.length, limit: FLOW_BUDGET.maxLineNodes }),
      actionLabel: t('仍然逐行显示'),
      action: onShowLines,
    });
  }
  if (moduleTruncated) {
    hints.push({
      id: 'module-files',
      text: t('模块文件 {total} 个，超过 {limit} 个，仅显示当前文件与直接依赖（{kept} 个）', {
        total: moduleTruncated.total,
        limit: FLOW_BUDGET.maxModuleFiles,
        kept: moduleTruncated.kept,
      }),
    });
  }
  return hints;
}

function FlowHints(props) {
  const hints = props.hints || [];
  if (!hints.length) return null;
  return h(
    'div',
    { className: 'dshcv-flowhints' },
    hints.map((hint) =>
      h(
        'div',
        { key: hint.id, className: 'dshcv-flowhint', onPointerDown: (event) => event.stopPropagation() },
        h('span', null, hint.text),
        hint.action ? h('button', { type: 'button', className: 'dshcv-btn', onClick: hint.action }, hint.actionLabel) : null,
      ),
    ),
  );
}
