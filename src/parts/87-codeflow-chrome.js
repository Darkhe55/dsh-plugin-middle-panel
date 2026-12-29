// Toolbar, language picker and legend of the code-flow view: the screen-space chrome around the
// stage. They receive state and callbacks from CodeFlowDoc and never mutate shared state.

function flowGranularityLabel(value) {
  if (value === 'module') return t('模块');
  if (value === 'function') return t('函数');
  return t('逐行');
}

function FlowToolbar(props) {
  const { layout, modelStatus, view, style, styleOpen, styleLabels, granularity, styleButtonRef } = props;
  // Opening the menu moves the focus onto the current style, so the arrows and Escape work at once.
  React.useEffect(() => {
    if (!props.styleOpen) return;
    const menu = props.styleMenuRef && props.styleMenuRef.current;
    if (!menu || typeof menu.querySelector !== 'function') return;
    const current = menu.querySelector('[aria-checked="true"]') || menu.querySelector('button');
    if (current && typeof current.focus === 'function') current.focus();
  }, [props.styleOpen]);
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
            {
              className: 'dshcv-flowstylemenu',
              role: 'menu',
              ref: props.styleMenuRef,
              onKeyDown: (event) => {
                if (flowStyleMenuKey(event, props.styleMenuRef && props.styleMenuRef.current) === 'close' && props.onCloseStyle) props.onCloseStyle();
              },
            },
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
    h(
      'button',
      {
        type: 'button',
        className: 'dshcv-btn',
        title: t('显示注释'),
        'aria-pressed': props.showNotes ? 'true' : 'false',
        onClick: props.onToggleNotes,
      },
      t('注释'),
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'dshcv-btn',
        title: t('图例'),
        'aria-expanded': props.legendOpen ? 'true' : 'false',
        onClick: props.onToggleLegend,
      },
      t('图例'),
    ),
    h(
      'span',
      { className: 'dshcv-flowsearch' },
      h('input', {
        type: 'search',
        className: 'dshcv-flowsearchinput',
        value: props.query || '',
        placeholder: t('搜索节点或行号'),
        'aria-label': t('搜索节点或行号'),
        onChange: (event) => props.onQuery(event.target.value),
        onKeyDown: (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (event.shiftKey) props.onPrev();
            else props.onNext();
            return;
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            props.onQuery('');
          }
        },
      }),
      props.query
        ? h('span', { className: 'dshcv-flowsearchcount' }, props.matchCount ? t('{count} 个匹配', { count: props.matchCount }) : t('没有匹配'))
        : null,
      h(
        'button',
        {
          type: 'button',
          className: 'dshcv-btn',
          title: t('上一个匹配'),
          'aria-label': t('上一个匹配'),
          disabled: !props.matchCount,
          onClick: props.onPrev,
        },
        '↑',
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'dshcv-btn',
          title: t('下一个匹配'),
          'aria-label': t('下一个匹配'),
          disabled: !props.matchCount,
          onClick: props.onNext,
        },
        '↓',
      ),
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'dshcv-btn',
        title: t('小地图'),
        'aria-pressed': props.minimapOn ? 'true' : 'false',
        onClick: props.onToggleMinimap,
      },
      t('小地图'),
    ),
    h('span', { className: 'dshcv-spacer' }),
    // The minus button, the percentage and the plus button are one control: when the toolbar
    // wraps they have to move together, or half of the zoom control ends up on each line.
    h(
      'span',
      { className: 'dshcv-flowzoomgroup' },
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
      h('span', { className: 'dshcv-flowzoom', ref: props.zoomLabelRef }, Math.round(view.zoom * 100) + '%'),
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
    h(
      'button',
      {
        type: 'button',
        className: 'dshcv-btn',
        title: t('实际大小'),
        onClick: props.onZoom100,
      },
      t('实际大小'),
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'dshcv-btn',
        title: t('回到初始视图'),
        onClick: props.onResetView,
      },
      t('回到初始视图'),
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

// Language chip plus the manual override. The chip names the language the view is really
// parsing; when the content disagrees with the file extension the disagreement is spelled out
// instead of being silently applied.
function FlowLangPicker(props) {
  const { detected, override, onPick } = props;
  const langName = FLOW_LANG_NAMES[detected.lang] || '';
  const extName = FLOW_LANG_NAMES[detected.extensionLang] || '';
  const ext = flowExtOf(props.path);
  const options = [h('option', { key: 'auto', value: '' }, t('自动识别'))];
  for (const key of Object.keys(FLOW_LANG_NAMES)) {
    options.push(h('option', { key, value: key }, FLOW_LANG_NAMES[key]));
  }
  return h(
    'span',
    { className: 'dshcv-flowlang' + (detected.conflict ? ' is-conflict' : '') },
    h('span', { className: 'dshcv-flowlangname' }, langName || t('未知语言')),
    detected.conflict && extName && langName
      ? h('span', { className: 'dshcv-flowlangwarn' }, t('后缀 .{ext} 指向 {extLang}，内容更像 {lang}', { ext, extLang: extName, lang: langName }))
      : null,
    h(
      'select',
      {
        className: 'dshcv-flowlangselect',
        value: override || '',
        'aria-label': t('流程图语言'),
        title: t('手动指定语言'),
        onChange: (event) => onPick(event.target.value),
      },
      options,
    ),
  );
}
// Collapsible legend: every shape and line style the view can draw, so a reader never has to guess
// what a mark means.
function FlowLegend(props) {
  if (!props.open) return null;
  const shapes = [
    ['start', t('开始') + ' / ' + t('结束')],
    ['terminal', t('返回 / 抛出')],
    ['decision', t('判断')],
    ['guard', t('异常')],
    ['io', t('输入 / 输出')],
    ['declare', t('声明')],
    ['process', t('语句')],
    ['jump', t('跳出') + ' / ' + t('继续')],
    ['connector', t('汇合点')],
    ['function', t('函数')],
    ['module', t('模块')],
  ];
  const lines = [
    ['', t('顺序 / 调用')],
    ['is-false', t('条件为否')],
    ['is-loop', t('循环')],
    ['is-jump', t('跳转')],
    ['is-early', t('错误返回')],
    ['is-back', t('回边')],
    ['is-import', t('依赖')],
  ];
  return h(
    'div',
    { className: 'dshcv-flowlegend', onPointerDown: (event) => event.stopPropagation() },
    h('div', { className: 'dshcv-flowlegendtitle' }, t('图例')),
    h('div', { className: 'dshcv-flowlegendgroup' }, t('形状')),
    shapes.map(([kind, label]) =>
      h(
        'div',
        { key: 's:' + kind, className: 'dshcv-flowlegendrow' },
        h(
          'span',
          { className: 'dshcv-flowlegenditem kind-' + kind },
          flowShapeElement({ kind, w: 40, h: 18 }, 'legend:' + kind),
          kind === 'terminal' ? h('span', { className: 'dshcv-flowexit is-mini' }) : null,
        ),
        h('span', null, label),
      ),
    ),
    h('div', { className: 'dshcv-flowlegendgroup' }, t('连线')),
    lines.map(([cls, label]) =>
      h(
        'div',
        { key: 'l:' + cls, className: 'dshcv-flowlegendrow' },
        h(
          'svg',
          { className: 'dshcv-flowlegendsvg', width: 40, height: 12, 'aria-hidden': 'true', focusable: 'false' },
          h('path', { className: 'dshcv-flowedge ' + cls, d: 'M2,6 H38' }),
        ),
        h('span', null, label),
      ),
    ),
  );
}

// Keyboard handling of the style menu: Escape closes it, the arrows and Home/End move the focus
// between the items. The return value tells the caller what it has to do.
function flowStyleMenuKey(event, menu) {
  if (!event) return '';
  const key = event.key;
  if (key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    return 'close';
  }
  if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return '';
  const items = menu && typeof menu.querySelectorAll === 'function' ? Array.prototype.slice.call(menu.querySelectorAll('button')) : [];
  if (!items.length) return '';
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const index = items.indexOf(active);
  let next = 0;
  if (key === 'Home') next = 0;
  else if (key === 'End') next = items.length - 1;
  else if (key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % items.length;
  else next = index <= 0 ? items.length - 1 : index - 1;
  event.preventDefault();
  if (typeof items[next].focus === 'function') items[next].focus();
  return 'move';
}

// Footer of the flow view: the interaction hint, the culling warning, the read progress and the
// language picker.
function FlowFoot(props) {
  return h(
    'div',
    { className: 'dshcv-flowfoot' },
    h('span', null, t('拖动平移 · Ctrl+滚轮缩放 · 悬停 0.8 秒显示代码 · 点击节点固定并标注')),
    h(
      'span',
      { className: 'dshcv-flowfootright' },
      props.culled
        ? h('span', { className: 'dshcv-flowfootwarn' }, t('内容较多，仅渲染视口附近的 {nodes} 个节点与 {edges} 条连线', { nodes: props.visibleNodes, edges: props.visibleEdges }))
        : null,
      props.loading ? h('span', null, t('已读取 {lines} 行', { lines: props.lines })) : null,
      h(FlowLangPicker, { path: props.path, detected: props.detected, override: props.override, onPick: props.onPickLang }),
    ),
  );
}
