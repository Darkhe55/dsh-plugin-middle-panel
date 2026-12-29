// Presentational pieces of the code-flow view: edge layer, node element, class frame and status
// overlay. They receive state and callbacks from CodeFlowDoc and never mutate shared state.

// The tier a render actually uses: before the text is ready a large graph drops to the block tier,
// where the node views omit their labels for one frame; the density tier is never raised.
function flowFirstPaintTier(lod, textReady) {
  const base = lod || 'full';
  if (textReady !== false) return base;
  return base === 'full' || base === 'compact' ? 'block' : base;
}

// The edge layer is a stage-sized SVG whose group carries the viewport transform, so the strokes
// keep their on-screen width at any zoom. The transform is written by flowApplyViewDom.
function FlowEdgeLayer(props) {
  const { visibleEdges, stage, focusId, markerId, groupRef, defsRef, viewRef, lod, nodeMap, chainEdges } = props;
  const tier = lod || 'full';
  // The density tier draws no edges; the block tier draws one straight path per style.
  const merged = tier === 'block' ? flowMergeEdges(visibleEdges, nodeMap) : null;
  // A re-render puts the marker sizes back to their defaults, so re-apply the zoom compensation.
  React.useLayoutEffect(() => {
    flowSizeArrowheads(defsRef && defsRef.current, viewRef && viewRef.current ? viewRef.current.zoom : 1);
  });
  return h(
    'svg',
    {
      className: 'dshcv-flowedges' + (props.chainDim ? ' has-chain' : ''),
      width: Math.max(0, stage.w),
      height: Math.max(0, stage.h),
      'aria-hidden': 'true',
      focusable: 'false',
    },
    h(
      'defs',
      { ref: defsRef },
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
      { ref: groupRef },
      merged
        ? merged.map((group) =>
            h('path', { key: group.key, className: 'dshcv-flowedge' + (group.line ? ' ' + group.line : ''), d: group.d }),
          )
        : tier === 'density'
          ? null
          : visibleEdges.map((edge) => {
              const look = flowEdgeLook(edge);
              const hot = focusId && (edge.from === focusId || edge.to === focusId);
              const markerSuffix = hot ? '-hot' : look.marker;
              return h(
                'g',
                {
                  key: edge.id,
                  className:
                    'dshcv-flowedgegroup' +
                    (hot ? ' is-hot' : '') +
                    (chainEdges && chainEdges.has(edge.id) ? ' is-chain' : '') +
                    (look.group ? ' ' + look.group : ''),
                },
                h('path', {
                  className: 'dshcv-flowedge' + (look.line ? ' ' + look.line : ''),
                  d: edge.d,
                  markerEnd: 'url(#' + markerId + markerSuffix + ')',
                }),
                // Edge labels are text: they only survive the full tier.
                tier === 'full' && edge.label
                  ? h('text', { className: 'dshcv-flowedgelabel', x: edge.labelX, y: edge.labelY, textAnchor: 'middle' }, edge.label)
                  : null,
              );
            }),
    ),
  );
}

// Nodes live in world coordinates inside the transformed world layer, so a node never carries a
// transform of its own and panning cannot re-render it.
const FlowNodeView = React.memo(function FlowNodeView(props) {
  const { node, currentPath, marks, markHot, pinned, hovered } = props;
  const safe = node.interactive !== false && !node.synthetic;
  const nodeMarks = (marks || []).filter((mark) => flowMarkHitsNode(node, mark, currentPath));
  const handleEnter = safe ? () => props.onEnter(node.id) : undefined;
  const handleLeave = safe ? () => props.onLeave(node.id) : undefined;
  const handleKey = safe
    ? (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          props.onPin(node.id, true);
        }
      }
    : undefined;
  const handleFocus = safe && props.onFocus ? () => props.onFocus(node.id) : undefined;
  const style = {
    left: node.x + 'px',
    top: node.y + 'px',
    width: node.w + 'px',
    height: node.h + 'px',
  };
  // Detail tiers: the full tier draws everything; compact and block keep a readable label
  // (styled in screen pixels by the stylesheet) and drop the secondary information. The very
  // first paint of a large graph passes showLabel=false so shapes can appear before text.
  const tier = props.lod || 'full';
  // The shape lives in the shared shape layer, so this element is the hit area and the text.
  const children = [];
  if (props.showLabel !== false) {
    // A label that starts with a keyword shows it as a chip, in the colour of that keyword's
    // meaning; the rest of the label stays plain text.
    const chip = flowLabelChip(node.label, props.lang);
    if (chip) {
      children.push(h('span', { key: 'chip', className: 'dshcv-flowchip tone-' + chip.tone }, chip.word));
      children.push(h('span', { key: 'label', className: 'dshcv-flowlabel', title: node.text || node.label }, chip.rest.trim()));
    } else {
      children.push(h('span', { key: 'label', className: 'dshcv-flowlabel', title: node.text || node.label }, node.label));
    }
  }
  if (tier === 'full') {
    if (node.line) children.push(h('span', { key: 'line', className: 'dshcv-flowlinenum' }, 'L' + node.line));
    if (node.subtitle) children.push(h('span', { key: 'subtitle', className: 'dshcv-flowsub' }, node.subtitle));
    if (node.note) children.push(h('span', { key: 'note', className: 'dshcv-flownote', title: node.note }, t('注')));
    if (node.note && props.showNotes) {
      children.push(h('span', { key: 'notecap', className: 'dshcv-flownotecap', title: node.note }, String(node.note).split('\n')[0]));
    }
    if (node.entry) children.push(h('span', { key: 'entry', className: 'dshcv-flowentry' }, t('入口')));
    // A return or throw is a capsule like Start and End, told apart by its exit marker.
    if (node.kind === 'terminal' && !node.synthetic) children.push(h('span', { key: 'exit', className: 'dshcv-flowexit' }, t('出口')));
    if (nodeMarks.length) {
      const shown = nodeMarks.slice(0, 3).map((mark) => h('span', { key: mark.id, className: 'dshcv-flowbadge', title: mark.note || '' }, String(mark.n)));
      if (nodeMarks.length > 3) shown.push(h('span', { key: 'more', className: 'dshcv-flowbadge' }, '+' + (nodeMarks.length - 3)));
      children.push(h('span', { key: 'badges', className: 'dshcv-flowbadges' }, shown));
    }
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
        (node.isolated ? ' is-isolated' : '') +
        (pinned ? ' is-pinned' : '') +
        (hovered ? ' is-hovered' : '') +
        (markHot ? ' is-mark-hot' : '') +
        (nodeMarks.length ? ' is-annotated' : '') +
        (props.chained ? ' is-chain' : ''),
      'data-flow-node': node.id,
      'data-kind': node.kind,
      role: safe ? 'button' : undefined,
      tabIndex: safe ? (props.tabIndex === undefined ? 0 : props.tabIndex) : undefined,
      'aria-label': safe ? t('流程图节点：{label}', { label: node.label }) : undefined,
      style,
      onPointerEnter: handleEnter,
      onPointerLeave: handleLeave,
      onKeyDown: handleKey,
      onFocus: handleFocus,
    },
    children,
  );
});


// A function group of the line flow: a titled frame that folds like a class container, with the
// depth rails of an indentation language drawn in its left gutter.
const FlowGroupFrame = React.memo(function FlowGroupFrame(props) {
  const { group, rails, onToggle } = props;
  const collapsed = Boolean(group.collapsed);
  const actionLabel = collapsed ? t('展开分组 {name}', { name: group.title }) : t('折叠分组 {name}', { name: group.title });
  return h(
    'div',
    {
      className: 'dshcv-flowgroup' + (collapsed ? ' is-collapsed' : ''),
      'data-group-state': collapsed ? 'collapsed' : 'expanded',
      style: { left: group.x + 'px', top: group.y + 'px', width: group.w + 'px', height: group.h + 'px' },
    },
    (rails || []).map((rail) =>
      h('div', {
        key: 'rail' + rail.depth,
        className: 'dshcv-flowrail',
        style: { left: rail.x - group.x + 'px', top: rail.y - group.y + 'px', height: rail.h + 'px' },
      }),
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'dshcv-flowgrouptitle',
        title: actionLabel,
        'aria-label': actionLabel,
        'aria-expanded': collapsed ? 'false' : 'true',
        onClick: (event) => {
          event.stopPropagation();
          event.preventDefault();
          if (typeof onToggle === 'function') onToggle(group.id);
        },
      },
      h('span', { className: 'dshcv-flowgroupchev', 'aria-hidden': 'true' }, collapsed ? '\u25b8' : '\u25be'),
      h('span', { className: 'dshcv-flowgroupdot', 'aria-hidden': 'true' }),
      h('span', { className: 'dshcv-flowgrouptitletext', title: group.title }, group.title),
      collapsed ? h('span', { className: 'dshcv-flowgroupcount' }, t('{count} 个节点', { count: group.count })) : null,
    ),
  );
});

// The hover or pinned card, positioned by the pure placement helper. The key changes with the
// pin state so switching between hover and pin mounts a fresh card.
function FlowDocCard(props) {
  const { node, placement, pinned, leaving, currentPath, sourceLines, lang, granularity } = props;
  if (!node || !placement) return null;
  return h(
    FlowCard,
    Object.assign(
      {
        key: node.id + (pinned ? ':pin' : ':hover'),
        node,
        pinned,
        leaving,
        currentPath,
        sourceLines,
        lang,
        granularity,
        onClose: props.onClose,
        onHoverEnter: props.onHoverEnter,
        onHoverLeave: props.onHoverLeave,
        onPinFromCard: props.onPinFromCard,
        onOpenSource: props.onOpenSource,
      },
      placement,
    ),
  );
}

// The line that ties a card to the node it describes, drawn in stage pixels above the world
// layers and below the card.
function flowCardLinkElement(link, stage, linkKey) {
  if (!link || !stage) return null;
  return h(
    'svg',
    {
      key: linkKey || 'cardlink',
      className: 'dshcv-flowcardlink',
      width: Math.max(0, stage.w),
      height: Math.max(0, stage.h),
      'aria-hidden': 'true',
      focusable: 'false',
    },
    h('path', { d: 'M' + link.x1 + ' ' + link.y1 + ' L' + link.x2 + ' ' + link.y2 }),
  );
}

// The card element for the hovered or pinned node; FlowDocCard renders nothing without one.
function flowCardElement(props) {
  return h(FlowDocCard, Object.assign({ key: 'card' }, props));
}

const FlowClassFrame = React.memo(function FlowClassFrame(props) {
  const { node, onToggle } = props;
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
        left: node.x + 'px',
        top: node.y + 'px',
        width: node.w + 'px',
        height: node.h + 'px',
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
});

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

// Groups and class frames stay behind the edge layer; nodes stay in front of it. Both live in
// world coordinates, so the viewport is a single transform per layer.
function flowWorldChildren(layout, visible, options) {
  const { currentPath, marks, hoverMark, pinnedId, hoverId, showNotes, handlers, lod, focusId, onFocus, chainNodes, groupOnly, lang } = options;
  const tier = flowFirstPaintTier(lod, options.textReady);
  const showLabel = options.textReady !== false;
  // Roving tabindex: exactly one node is a tab stop, the one the keyboard focus is on, or the
  // first focusable node of the rendered window when the focus is elsewhere.
  let rovingId = '';
  if (focusId && visible.nodes.some((node) => node.id === focusId)) rovingId = focusId;
  if (!rovingId) {
    const first = visible.nodes.find((node) => node.interactive !== false && !node.synthetic && !node.classInfo);
    rovingId = first ? first.id : '';
  }
  const backChildren = [];
  const worldChildren = [];
  const shapeChildren = [];
  for (const group of (layout && layout.groups) || []) {
    const rails = tier === 'full' && layout && layout.depthRails ? flowDepthRails(group, visible.nodes) : null;
    backChildren.push(h(FlowGroupFrame, { key: 'group:' + group.id, group, rails, onToggle: handlers.onToggleGroup }));
  }
  for (const node of visible.nodes) {
    // A collapsed group keeps one placeholder node so the layout can frame it; the frame draws it.
    if (node.kind === 'group') continue;
    if (node.kind === 'class' && node.classInfo) {
      // At the overview tier the class silhouette carries the container; its DOM frame and
      // header would be too small to read and would duplicate the silhouette.
      if (tier === 'density') continue;
      backChildren.push(h(FlowClassFrame, { key: node.id, node, onToggle: handlers.onToggleClass }));
      continue;
    }
    // A line flow over the node budget keeps its function groups and folds the charts inside them.
    if (groupOnly) continue;
    const markHot = Boolean(hoverMark && flowMarkHitsNode(node, hoverMark, currentPath));
    const hovered = hoverId === node.id;
    const pinned = pinnedId === node.id;
    // The density tier draws silhouettes only: a node contributes a bare hit area, no label or shape.
    if (tier !== 'density') {
      shapeChildren.push(...flowShapePaths(node, { hovered, pinned, markHot, focused: focusId === node.id, chained: Boolean(chainNodes && chainNodes.has(node.id)) }));
    }
    worldChildren.push(
      h(FlowNodeView, {
        key: node.id,
        node,
        lod: tier,
        showLabel: tier === 'density' ? false : showLabel,
        lang,
        showNotes,
        currentPath,
        marks,
        markHot,
        pinned,
        hovered,
        onEnter: handlers.onEnter,
        onLeave: handlers.onLeave,
        onPin: handlers.onPin,
        onFocus,
        chained: Boolean(chainNodes && chainNodes.has(node.id)),
        tabIndex: node.id === rovingId ? 0 : -1,
      }),
    );
  }
  // The coarsest tier paints the whole layout as semantic silhouettes instead of gray cells:
  // paths grouped by node kind and edge style keep the overview cheap and readable.
  if (tier === 'density') shapeChildren.push(...flowOverviewChildren(layout));
  return { backChildren, worldChildren, shapeChildren };
}
