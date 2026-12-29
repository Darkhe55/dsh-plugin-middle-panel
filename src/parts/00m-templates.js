
    // ---- comment templates ----
    // Produced per use: a module-scope t() would run before the locale part is evaluated.
    const defaultTemplates = () => [t('这段太啰嗦，请精简'), t('改成主动语态'), t('术语前后不一致，请统一'), t('补上异常分支')];
    const loadTemplates = () => {
      try {
        const raw = localStorage.getItem('dsh.canvas.templates');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed.filter((item) => typeof item === 'string' && item.trim()).slice(0, 30);
        }
      } catch {
        /* storage is best effort */
      }
      // No stored list: the caller falls back to defaultTemplates() at render time, which
    // follows the active language. Returning the defaults here would freeze them in Chinese.
    return [];
    };
    const saveTemplates = (list) => {
      store.templates = list;
      try {
        localStorage.setItem('dsh.canvas.templates', JSON.stringify(list));
      } catch {
        /* storage is best effort */
      }
      notify();
    };
    store.templates = loadTemplates();

    // The rail scrolls (max-height 38%) and clips, so a menu opened from its last row used
    // to hang below the rail's bottom edge and could not be clicked. The menu stays absolute
    // inside the row (it scrolls with the content) but is measured against the rail's own
    // box: below the trigger when there is room, above it when there is not, with the height
    // capped by the room actually available.
    const TEMPLATE_MENU_WIDTH = 264;
    const TEMPLATE_MENU_MAX = 220;
    const TEMPLATE_MENU_MIN = 96;
    const placeTemplateMenu = (geometry) => {
      const { trigger, wrapper, rail } = geometry || {};
      const margin = 8;
      if (!trigger) return { top: 6, left: 0, maxHeight: TEMPLATE_MENU_MAX };
      const originTop = wrapper ? wrapper.top : 0;
      const originLeft = wrapper ? wrapper.left : 0;
      const bounds = rail || null;
      const spaceBelow = bounds ? bounds.bottom - trigger.bottom - margin : TEMPLATE_MENU_MAX + margin;
      const spaceAbove = bounds ? trigger.top - bounds.top - margin : TEMPLATE_MENU_MAX + margin;
      // Below when the whole menu fits, or at least when it is the roomier side.
      const below = spaceBelow >= TEMPLATE_MENU_MAX || spaceBelow >= spaceAbove;
      const room = Math.max(TEMPLATE_MENU_MIN, below ? spaceBelow : spaceAbove);
      const maxHeight = Math.min(TEMPLATE_MENU_MAX, room);
      // Opening upwards is a negative offset inside the row: keep it inside the rail, not
      // inside the row, otherwise the menu would start at the row's top and overflow again.
      const railTop = bounds ? bounds.top - originTop : 0;
      const wanted = below ? trigger.bottom - originTop + 6 : trigger.top - originTop - 6 - maxHeight;
      const top = Math.max(railTop, wanted);
      const right = bounds ? bounds.right - originLeft - margin : trigger.left - originLeft + TEMPLATE_MENU_WIDTH;
      const left = Math.max(0, Math.min(trigger.left - originLeft, right - TEMPLATE_MENU_WIDTH));
      return { top, left, maxHeight };
    };

    function MarksRail(props) {
      useVersion();
      useHoverVersion();
      const [query, setQuery] = React.useState('');
      const [menuFor, setMenuFor] = React.useState(null);
      const [menuAt, setMenuAt] = React.useState(null);
      // The menu is a popover, so it closes on Escape and on a click anywhere else.
      React.useEffect(() => {
        if (!menuFor) return undefined;
        const onKey = (event) => {
          if (event.key === 'Escape') setMenuFor(null);
        };
        const onDown = (event) => {
          const target = event.target;
          if (target && target.closest && target.closest('[data-menu-trigger]')) return;
          setMenuFor(null);
        };
        window.addEventListener('keydown', onKey);
        window.addEventListener('pointerdown', onDown);
        return () => {
          window.removeEventListener('keydown', onKey);
          window.removeEventListener('pointerdown', onDown);
        };
      }, [menuFor]);
      if (!store.marks.length) return null;

      // In a split the rail follows the focused half, not always the first one.
      const splitNow = splitState();
      const focusedDoc = splitNow.on && store.splitFocus === 'b' ? secondDoc() : store.docs.find((doc) => doc.id === store.activeId);
      const activeDoc = focusedDoc || store.docs.find((doc) => doc.id === store.activeId);
      const activePath = activeDoc ? activeDoc.path : '';
      const activeCount = activePath ? store.marks.filter((mark) => sameFile(mark.path, activePath)).length : 0;
      const needle = query.trim().toLowerCase();
      const visible = store.marks
        .filter((mark) => (railScope.mode === 'active' && activePath ? sameFile(mark.path, activePath) : true))
        .filter((mark) => {
          if (!needle) return true;
          const haystack = (mark.path + ' ' + (mark.quote || '') + ' ' + (mark.note || '') + ' ' + (mark.label || '') + ' ' + markWhere(mark)).toLowerCase();
          return haystack.includes(needle);
        })
        .sort((a, b) => a.n - b.n);
      if (!visible.length) return null;

      const groups = [];
      for (const mark of visible) {
        const key = pathKey(mark.path);
        let group = groups.find((entry) => entry.key === key);
        if (!group) {
          group = { key, path: mark.path, marks: [] };
          groups.push(group);
        }
        group.marks.push(mark);
      }
      const showGroupHeaders = groups.length > 1;

      const renderMark = (mark) =>
        h(
          'div',
          {
            key: mark.id,
            className:
              'dshcv-mark' +
              (store.hoverId === mark.id ? ' dshcv-markrow-on' : '') +
              (mark.done ? ' dshcv-mark-done' : ''),
            onMouseEnter: () => setHoverMark(mark.id),
            onMouseLeave: () => setHoverMark(undefined),
            tabIndex: 0,
            // Delete removes the row, Enter jumps into its note: the same two actions
            // the buttons offer, without a mouse.
            onKeyDown: (event) => {
              if (event.key === 'Delete' || event.key === 'Backspace') {
                event.preventDefault();
                removeMark(mark.id);
              } else if (event.key === 'Enter') {
                const note = event.currentTarget.querySelector('.dshcv-note');
                if (note) {
                  event.preventDefault();
                  note.focus();
                }
              }
            },
          },
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-badge' + (mark.done ? ' dshcv-badge-done' : ''),
              title: mark.done ? t('已处理，点击撤销') : t('标记为已处理'),
              onClick: () => toggleDone(mark.id),
            },
            mark.done ? '✓' : String(mark.n),
          ),
          markStale(mark)
            ? h('span', { className: 'dshcv-stale', title: t('文件已改动，这条标注的位置可能已偏移') }, '⚠')
            : mark.relocated
              ? h('span', { className: 'dshcv-stale', title: t('文件改动后已按上下文重新定位') }, '↻')
              : null,
          h(
            'div',
            { className: 'dshcv-markbody' },
            h(
              'div',
              { className: 'dshcv-meta' },
              showGroupHeaders
                ? markPlace(mark)
                : [
                    h('span', { key: 'path', className: 'dshcv-mpath', title: mark.path }, shortenPath(mark.path)),
                    ' · ',
                    markPlace(mark),
                  ],
            ),
            mark.quote ? h('div', { className: 'dshcv-quote' }, mark.quote.split('\n').slice(0, 3).join('\n')) : null,
            h('input', {
              className: 'dshcv-note',
              placeholder: t('写修改意见，发送时按编号带上'),
              value: mark.note || '',
              onChange: (event) => setMarkNote(mark.id, event.target.value),
            }),
            h(
              'div',
              { style: { position: 'relative', display: 'flex', gap: '6px', alignItems: 'center' } },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-btn',
                  'data-kind': 'quiet',
                  title: t('插入常用意见'),
                  'data-menu-trigger': mark.id,
                  onClick: (event) => {
                    if (menuFor === mark.id) {
                      setMenuFor(null);
                      return;
                    }
                    const trigger = event && event.currentTarget ? event.currentTarget : null;
                    const rectOf = (node) =>
                      node && typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null;
                    const rail = trigger && typeof trigger.closest === 'function' ? trigger.closest('.dshcv-marks') : null;
                    setMenuAt(
                      placeTemplateMenu({
                        trigger: rectOf(trigger),
                        wrapper: rectOf(trigger && trigger.parentElement),
                        rail: rectOf(rail),
                      }),
                    );
                    setMenuFor(mark.id);
                  },
                },
                t('常用意见'),
              ),
              menuFor === mark.id
                ? h(
                    'div',
                    {
                      className: 'dshcv-template-menu',
                      style: menuAt ? { top: menuAt.top, left: menuAt.left, maxHeight: menuAt.maxHeight } : undefined,
                    },
                    // The save action is an action, not a template, so it sits above the
                    // rule and carries its own accent instead of looking like an entry.
                    (mark.note || '').trim()
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'dshcv-btn dshcv-template-save',
                            onClick: () => {
                              const current = (mark.note || '').trim();
                              if (!current) return;
                              saveTemplates((store.templates || defaultTemplates()).concat([current]).slice(-30));
                              setMenuFor(null);
                            },
                          },
                          t('＋ 把当前意见存为模板'),
                        )
                      : null,
                    (mark.note || '').trim() ? h('div', { className: 'dshcv-template-rule' }) : null,
                    h(
                      'div',
                      { className: 'dshcv-template-list' },
                      (store.templates || defaultTemplates()).map((template, index) =>
                        h(
                          'div',
                          { key: 'tpl' + index, className: 'dshcv-template-row' },
                          h(
                            'span',
                            { className: 'dshcv-template-tag' },
                            t('已存'),
                          ),
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'dshcv-btn dshcv-template-pick',
                              title: template,
                              onClick: () => {
                                const current = (mark.note || '').trim();
                                setMarkNote(mark.id, current ? current + '；' + template : template);
                                setMenuFor(null);
                              },
                            },
                            template,
                          ),
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'dshcv-btn dshcv-template-remove',
                              'data-kind': 'quiet',
                              title: t('删除这条模板'),
                              onClick: () => saveTemplates((store.templates || defaultTemplates()).filter((item) => item !== template)),
                            },
                            '×',
                          ),
                        ),
                      ),
                    ),
                  )
                : null,
            ),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-btn',
              'data-kind': 'quiet',
              title: t('复制这一条的 Markdown'),
              onClick: () => copyMark(mark),
            },
            '⧉',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-btn',
              'data-kind': 'quiet',
              title: t('只把这一条发送到对话框'),
              onClick: () => sendOneMark(mark),
            },
            '↗',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-btn',
              'data-kind': 'quiet',
              title: t('删除标记'),
              onClick: () => removeMark(mark.id),
            },
            '×',
          ),
        );

      return h(
        'div',
        { className: 'dshcv-marks', style: props && props.style },
        h(
          'div',
          { className: 'dshcv-railhead' },
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-chip',
              'aria-pressed': railScope.mode === 'all' ? 'true' : 'false',
              onClick: () => setRailScope('all'),
            },
            t('全部 {count}', { count: store.marks.length }),
          ),
          activePath
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-chip',
                  'aria-pressed': railScope.mode === 'active' ? 'true' : 'false',
                  disabled: !activeCount,
                  title: activeCount ? t('只看当前文件的标注') : t('当前文件还没有标注'),
                  onClick: () => setRailScope('active'),
                },
                basename(activePath) + ' ' + activeCount,
              )
            : null,
          h('input', {
            type: 'search',
            className: 'dshcv-searchinput',
            value: query,
            placeholder: t('搜索标注（跨文件）'),
            style: { flex: '1 1 auto', minWidth: '80px' },
            onChange: (event) => {
              const value = event.target.value;
              setQuery(value);
              // Clearing the box must clear the highlights: they belong to the query.
              if (!value.trim()) {
                setHits([]);
                setHitIndex(0);
              }
            },
          }),
        ),
        ...groups.map((group) =>
          h(
            React.Fragment,
            { key: group.key },
            showGroupHeaders
              ? h(
                  'div',
                  { className: 'dshcv-railgroup', title: group.path },
                  h('span', { key: 'path', className: 'dshcv-mpath' }, shortenPath(group.path, 40)),
                  t(' · {count} 条', { count: group.marks.length }),
                )
              : null,
            group.marks.map((mark) => renderMark(mark)),
          ),
        ),
      );
    }
