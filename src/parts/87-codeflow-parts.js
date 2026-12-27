// Presentational pieces of the code-flow view: toolbar, edge layer, node element and status
// overlay. They receive state and callbacks from CodeFlowDoc and never mutate shared state.

function flowGranularityLabel(value) {
  if (value === 'module') return t('模块');
  if (value === 'function') return t('函数');
  return t('逐行');
}

function FlowToolbar(props) {
  const { layout, modelStatus, view, style, styleOpen, styleLabels, granularity, styleButtonRef } = props;
  return h(
    'div',
    { className: 'dshcv-tools dshcv-flowtools' },
    props.onBackToSource
      ? h(
          'button',
          {
            type: 'button',
            className: 'dshcv-btn',
            'aria-pressed': 'true',
            onClick: props.onBackToSource,
          },
          t('源代码'),
        )
      : null,
    h(
      'span',
      { className: 'dshcv-flowseg', role: 'group', 'aria-label': t('流程粒度') },
      FLOW_GRANULARITIES.map((value) =>
        h(
          'button',
          {
            key: value,
            type: 'button',
            className: 'dshcv-flowsegbtn',
            'aria-pressed': granularity === value ? 'true' : 'false',
            title: t('切换粒度'),
            onClick: () => props.onGranularity(value),
          },
          flowGranularityLabel(value),
        ),
      ),
    ),
    h(
      'span',
      { className: 'dshcv-flowstyle' },
      h(
        'button',
        {
          type: 'button',
          ref: styleButtonRef,
          className: 'dshcv-btn',
          title: t('选择流程图样式'),
          'aria-haspopup': 'menu',
          'aria-expanded': styleOpen ? 'true' : 'false',
          onClick: props.onToggleStyle,
        },
        t('样式') + '：' + styleLabels[style] + ' ▾',
      ),
      styleOpen
        ? h(
            'div',
            { className: 'dshcv-flowstylemenu', role: 'menu' },
            FLOW_STYLES.map((value) =>
              h(
                'button',
                {
                  key: value,
                  type: 'button',
                  role: 'menuitemradio',
                  'aria-checked': style === value ? 'true' : 'false',
                  className: 'dshcv-flowstyleitem' + (style === value ? ' is-current' : ''),
                  onClick: () => props.onPickStyle(value),
                },
                h('span', { className: 'dshcv-flowswatch', 'data-style': value }),
                styleLabels[value],
              ),
            ),
          )
        : null,
    ),
    h('span', { className: 'dshcv-spacer' }),
    h(
      'button',
      {
        type: 'button',
        className: 'dshcv-btn',
        title: t('缩小（Ctrl+滚轮）'),
        'aria-label': t('缩小'),
        onClick: () => props.onZoom(1 / 1.22),
      },
      '−',
    ),
    h('span', { className: 'dshcv-flowzoom' }, Math.round(view.zoom * 100) + '%'),
    h(
      'button',
      {
        type: 'button',
        className: 'dshcv-btn',
        title: t('放大（Ctrl+滚轮）'),
        'aria-label': t('放大'),
        onClick: () => props.onZoom(1.22),
      },
      '+',
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'dshcv-btn',
        title: t('适应窗口'),
        onClick: props.onFit,
      },
      t('适应'),
    ),
    layout && modelStatus === 'ready'
      ? h(
          'span',
          { className: 'dshcv-msg' },
          t('{nodes} 个节点 · {edges} 条连线', { nodes: layout.nodes.length, edges: layout.edges.length }),
        )
      : null,
  );
}

function FlowEdgeLayer(props) {
  const { visibleEdges, stage, view, focusId, markerId } = props;
  return h(
    'svg',
    {
      className: 'dshcv-flowedges',
      width: Math.max(0, stage.w),
      height: Math.max(0, stage.h),
      'aria-hidden': 'true',
      focusable: 'false',
    },
    h(
      'defs',
      null,
      [
        ['', 'dshcv-flowarrow'],
        ['-soft', 'dshcv-flowarrow is-soft'],
        ['-accent', 'dshcv-flowarrow is-accent'],
        ['-hot', 'dshcv-flowarrow is-hot'],
      ].map(([suffix, className]) =>
        h(
          'marker',
          {
            key: suffix || 'default',
            id: markerId + suffix,
            viewBox: '0 0 10 10',
            refX: '10',
            refY: '5',
            markerWidth: '8',
            markerHeight: '8',
            orient: 'auto-start-reverse',
            markerUnits: 'userSpaceOnUse',
          },
          h('path', { className, d: 'M0,0 L10,5 L0,10 Z' }),
        ),
      ),
    ),
    h(
      'g',
      { transform: 'translate(' + view.x + ' ' + view.y + ') scale(' + view.zoom + ')' },
      visibleEdges.map((edge) => {
        const hot = focusId && (edge.from === focusId || edge.to === focusId);
        const edgeKind =
          edge.kind === 'false' ? ' is-false' : edge.kind === 'loop' ? ' is-loop' : edge.kind === 'call' ? ' is-call' : edge.kind === 'import' ? ' is-import' : '';
        const markerSuffix = hot ? '-hot' : edge.kind === 'loop' ? '-accent' : edge.kind === 'false' || edge.kind === 'import' ? '-soft' : '';
        return h(
          'g',
          { key: edge.id, className: 'dshcv-flowedgegroup' + (hot ? ' is-hot' : '') + (edge.kind === 'loop' ? ' is-loop' : '') },
          h('path', { className: 'dshcv-flowedge' + edgeKind, d: edge.d, markerEnd: 'url(#' + markerId + markerSuffix + ')' }),
          edge.label
            ? h('text', { className: 'dshcv-flowedgelabel', x: edge.labelX, y: edge.labelY, textAnchor: 'middle' }, edge.label)
            : null,
        );
      }),
    ),
  );
}

function FlowNodeView(props) {
  const { node, view, currentPath, marks, markHot, pinned, hovered } = props;
  const safe = node.interactive !== false && !node.synthetic;
  const nodeMarks = (marks || []).filter((mark) => flowMarkHitsNode(node, mark, currentPath));
  const handleEnter = safe ? () => props.onEnter(node.id) : undefined;
  const handleLeave = safe ? () => props.onLeave(node.id) : undefined;
  const handleKey = safe
    ? (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          props.onPin(node.id);
        }
      }
    : undefined;
  const style = {
    left: view.x + node.x * view.zoom + 'px',
    top: view.y + node.y * view.zoom + 'px',
    width: node.w + 'px',
    height: node.h + 'px',
    transform: 'scale(' + view.zoom + ')',
    transformOrigin: '0 0',
  };
  const children = [h(React.Fragment, { key: 'shape' }, flowShapeElement(node, node.id))];
  if (node.line) {
    children.push(h('span', { key: 'line', className: 'dshcv-flowlinenum' }, 'L' + node.line));
  }
  children.push(
    h('div', { key: 'labelwrap', className: 'dshcv-flowtextwrap' }, h('span', { className: 'dshcv-flowlabel', title: node.label }, node.label)),
  );
  if (node.subtitle) children.push(h('span', { key: 'subtitle', className: 'dshcv-flowsub' }, node.subtitle));
  if (nodeMarks.length) {
    const shown = nodeMarks.slice(0, 3).map((mark) => h('span', { key: mark.id, className: 'dshcv-flowbadge', title: mark.note || '' }, String(mark.n)));
    if (nodeMarks.length > 3) shown.push(h('span', { key: 'more', className: 'dshcv-flowbadge' }, '+' + (nodeMarks.length - 3)));
    children.push(h('span', { key: 'badges', className: 'dshcv-flowbadges' }, shown));
  }
  return h(
    'div',
    {
      className:
        'dshcv-flownode' +
        ' kind-' +
        node.kind +
        (node.active ? ' is-active' : '') +
        (node.synthetic ? ' is-synthetic' : '') +
        (pinned ? ' is-pinned' : '') +
        (hovered ? ' is-hovered' : '') +
        (markHot ? ' is-mark-hot' : '') +
        (nodeMarks.length ? ' is-annotated' : ''),
      'data-flow-node': node.id,
      'data-kind': node.kind,
      role: safe ? 'button' : undefined,
      tabIndex: safe ? 0 : undefined,
      'aria-label': safe ? t('流程图节点：{label}', { label: node.label }) : undefined,
      style,
      onPointerEnter: handleEnter,
      onPointerLeave: handleLeave,
      onKeyDown: handleKey,
    },
    children,
  );
}

function FlowClassFrame(props) {
  const { node, view, onToggle } = props;
  const info = node.classInfo || {};
  const collapsed = Boolean(info.collapsed);
  const label = node.label || node.name || 'Class';
  const count = info.memberCount || 0;
  const actionLabel = collapsed ? t('展开类 {name}', { name: label }) : t('折叠类 {name}', { name: label });
  return h(
    'div',
    {
      className: 'dshcv-flowclass' + (collapsed ? ' is-collapsed' : ' is-expanded'),
      'data-flow-node': node.id,
      'data-kind': 'class',
      'data-class-state': collapsed ? 'collapsed' : 'expanded',
      style: {
        left: view.x + node.x * view.zoom + 'px',
        top: view.y + node.y * view.zoom + 'px',
        width: node.w + 'px',
        height: node.h + 'px',
        transform: 'scale(' + view.zoom + ')',
        transformOrigin: '0 0',
      },
    },
    h(
      'button',
      {
        type: 'button',
        className: 'dshcv-flowclasshead',
        'aria-expanded': collapsed ? 'false' : 'true',
        'aria-label': actionLabel,
        title: actionLabel,
        onClick: (event) => {
          event.stopPropagation();
          event.preventDefault();
          if (typeof onToggle === 'function') onToggle(node.id);
        },
      },
      h('span', { className: 'dshcv-flowclasschev', 'aria-hidden': 'true' }, collapsed ? '▸' : '▾'),
      h('span', { className: 'dshcv-flowclassbadge', 'aria-hidden': 'true' }, 'C'),
      h('span', { className: 'dshcv-flowclasstitle', title: label }, label),
      h('span', { className: 'dshcv-flowclasscount' }, t('{count} 个函数', { count })),
    ),
  );
}

function FlowOverlay(props) {
  const { model, textState, granularity, moduleState, progress } = props;
  if (model.status === 'error' || textState.status === 'error') {
    const message = model.error || textState.error || '';
    return h(
      'div',
      { className: 'dshcv-flowstate is-error' },
      h('div', null, t('无法生成流程图：{error}', { error: message })),
      h('button', { type: 'button', className: 'dshcv-btn', onClick: props.onRetry }, t('重试')),
    );
  }
  if (!model.layout || model.status !== 'ready') {
    let message = '';
    message = t('正在读取代码…');
    if (granularity === 'module' && moduleState.status === 'loading') {
      message = t('正在读取模块文件… {loaded}/{total}', { loaded: moduleState.loaded, total: moduleState.total });
    } else if (textState.status === 'ready') {
      message = t('正在生成流程图…');
    } else if (progress.lines) {
      message = t('正在读取代码… {lines} 行', { lines: progress.lines });
    }
    return h(
      'div',
      { className: 'dshcv-flowstate' },
      h('span', { className: 'dshcv-flowspinner', 'aria-hidden': 'true' }),
      h('span', null, message),
    );
  }
  if (!model.layout.nodes.length) {
    return h('div', { className: 'dshcv-flowstate' }, h('span', null, t('这一级没有可显示的代码行。')));
  }
  return null;
}
