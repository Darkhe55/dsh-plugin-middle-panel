
// An embedded conversation has to supply its own view: the content factory renders
// `conversation.session` through the `views` injection, and the shipped sidebar chat
// passes the same component. Hoisted to module scope so it is not a new type each render.
const EmbeddedConversationView = (viewProps) => viewProps.renderSlot('conversation.session', { view: 'chat' });
// The original always supplies the width handle; the panel has its own splitter, so a no-op
// keeps the factory assembly complete without drawing a second handle.
const NoopWidthControls = () => null;

function CanvasPanel(props) {      useVersion();
      const ratioKey = 'dsh.canvas.ratio.' + (store.sessionId || 'none');
      const [ratio, setRatio] = React.useState(() => {
        try {
          // The split is remembered per session, falling back to the old global key.
          const saved = parseFloat(localStorage.getItem(ratioKey) || localStorage.getItem('dsh.canvas.ratio') || '');
          return saved > 0.2 && saved < 0.8 ? saved : 0.52;
        } catch {
          return 0.52;
        }
      });
      const [helpOpen, setHelpOpen] = React.useState(false);
    // 帮助浮层分「快捷键 / 设置」两页；记住上次打开的页面，避免每次都要再点一次。
    const [helpTab, setHelpTab] = React.useState('keys');
      const panelRef = React.useRef(null);
      // 只在激活标签真的换了时滚一次，不然每次重渲染都会把用户的横向滚动拽回去。
      const scrolledTabRef = React.useRef('');
      const importInputRef = React.useRef(null);
      const paneRef = React.useRef(null);
      // Height of the annotation rail. 0 means "use the default max-height".
      const [railHeight, setRailHeight] = React.useState(() => {
        try {
          const saved = parseFloat(localStorage.getItem('dsh.canvas.rail') || '');
          return saved > 60 ? saved : 0;
        } catch {
          return 0;
        }
      });
      const railHeightRef = React.useRef(railHeight);
      railHeightRef.current = railHeight;

      const startRailDrag = (event) => {
        event.preventDefault();
        const pane = paneRef.current;
        if (!pane) return;
        const rect = pane.getBoundingClientRect();
        const move = (moveEvent) => {
          const next = Math.round(Math.min(rect.height * 0.8, Math.max(80, rect.bottom - moveEvent.clientY)));
          setRailHeight(next);
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          try {
            localStorage.setItem('dsh.canvas.rail', String(railHeightRef.current));
          } catch {
            /* storage is best effort */
          }
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      };
      const [toast, setToast] = React.useState('');
      // Marks ticked as handled stay visible but are left out of the next send.
      const doneCount = store.marks.filter((mark) => mark.done).length;
      const [pickerOpen, setPickerOpen] = React.useState(false);
      const [closing, setClosing] = React.useState(false);
      const reducedMotion = () =>
        Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      const animateOnMount = React.useMemo(() => {
        const reduced = reducedMotion();
        const recent = Date.now() - panelReveal.at < 2000;
        const play = !reduced && !recent;
        if (play) panelReveal.at = Date.now();
        return play;
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      const [revealed, setRevealed] = React.useState(() => !animateOnMount);
      const [animating, setAnimating] = React.useState(animateOnMount);

      React.useEffect(() => {
        if (reducedMotion() || revealed) return undefined;
        const frame = requestAnimationFrame(() => setRevealed(true));
        const timer = setTimeout(() => setAnimating(false), 260);
        return () => {
          cancelAnimationFrame(frame);
          clearTimeout(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);


    const closePanel = React.useRef(() => {});
      closePanel.current = () => {
        if (closing) return;
        // The next open is a real one, so let it animate again.
        panelReveal.at = 0;
        if (reducedMotion()) {
          selectPanel(null);
          return;
        }
        setAnimating(true);
        setClosing(true);
        setRevealed(false);
        setTimeout(() => selectPanel(null), 210);
      };
      const bodyRef = React.useRef(null);
      const convRef = React.useRef(null);
      const [convBox, setConvBox] = React.useState(null);

      const active = store.docs.find((doc) => doc.id === store.activeId) || store.docs[0];
    // Breakpoints need the panel's own width: two text columns under ~600px are
    // unreadable, and a stacked split only makes sense while it is tall enough.
    const [paneBox, setPaneBox] = React.useState({ width: 0, height: 0 });
    const [menuOpen, setMenuOpen] = React.useState(false);
    // Closing every tab is not the same as opening an empty canvas: while "remember
    // path" is on, return to the picker at this session's last folder instead of the guide.
    const sawDocsRef = React.useRef(store.docs.length > 0);
    React.useEffect(() => {
      const hadDocs = sawDocsRef.current;
      sawDocsRef.current = store.docs.length > 0;
      if (hadDocs && !store.docs.length && pickerRemember()) {
        setMenuOpen(false);
        setHelpOpen(false);
        setPickerOpen(true);
      }
    }, [store.docs.length]);
    // A quote clicked in the conversation brings the canvas back: close any
    // picker/menu/help overlay so the requested document and focus are visible.
    React.useEffect(() => {
      if (!store.focusTick) return;
      setPickerOpen(false);
      setMenuOpen(false);
      setHelpOpen(false);
    }, [store.focusTick]);
    // A click-to-focus highlight lives for a short moment. Any real interaction
    // in the panel or Escape hands the canvas back immediately.
    React.useEffect(() => {
      const node = panelRef.current;
      if (!node) return undefined;
      const dismiss = () => {
        if (store.focusMark) clearFocusMark();
      };
      const onKey = (event) => {
        if (event.key === 'Escape') dismiss();
      };
      node.addEventListener('pointerdown', dismiss, true);
      node.addEventListener('wheel', dismiss, { capture: true, passive: true });
      node.addEventListener('keydown', dismiss, true);
      window.addEventListener('keydown', onKey, true);
      return () => {
        node.removeEventListener('pointerdown', dismiss, true);
        node.removeEventListener('wheel', dismiss, true);
        node.removeEventListener('keydown', dismiss, true);
        window.removeEventListener('keydown', onKey, true);
      };
    }, []);
    React.useEffect(() => {
      const node = paneRef.current;
      if (!node || typeof ResizeObserver === 'undefined') return undefined;
      const measure = () => {
        const width = node.clientWidth || 0;
        const height = node.clientHeight || 0;
        setPaneBox((current) =>
          Math.abs(current.width - width) < 2 && Math.abs(current.height - height) < 2
            ? current
            : { width, height },
        );
      };
      measure();
      const observer = makeObserver(ResizeObserver, measure);
      observer.observe(node);
      return () => observer.disconnect();
    }, []);

    // Close the header menu on an outside press; Esc is handled by the panel's
    // own key handler below.
    React.useEffect(() => {
      if (!menuOpen) return undefined;
      const onDown = (event) => {
        const target = event.target;
        if (target && typeof target.closest === 'function' && target.closest('.dshcv-headmenu, .dshcv-more')) return;
        setMenuOpen(false);
      };
      window.addEventListener('pointerdown', onDown, true);
      return () => window.removeEventListener('pointerdown', onDown, true);
    }, [menuOpen]);

    // Unknown size (first paint, tests) must not switch the view off.
    const splitWanted = splitState().on && Boolean(secondDoc());
    const splitReady =
      splitWanted &&
      (paneBox.width === 0 || paneBox.width >= 600) &&
      (paneBox.height === 0 || paneBox.height >= 500);
    // Below ~860px two columns squeeze text; stack them instead.
    const splitDir = paneBox.width > 0 && paneBox.width < 860 ? 'column' : splitState().dir;
    // Annotations belong to files, so a split can hold marks from both halves; the
    // toolbar says how many come from the pane you are not looking at.
    const focusedPath =
      store.splitFocus === 'b'
        ? (secondDoc() || {}).path || ''
        : (store.docs.find((doc) => doc.id === store.activeId) || {}).path || '';
    const otherPaneMarks = splitReady
      ? store.marks.filter((mark) => !mark.done && focusedPath && !sameFile(mark.path, focusedPath)).length
      : 0;

      React.useEffect(() => {
        devlog('panel-mount', ['docs=' + store.docs.length, 'hasFactory=' + (typeof props.renderFactorySlot === 'function')]);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);

      // The embedded Conversation sizes its transcript and pins its sticky
      // composer from its own box; a percentage inside an absolutely filled
      // pane left that box content-sized, so the composer scrolled away and the
      // last messages hid under it. Hand it the measured pixels instead.
      React.useEffect(() => {
        const element = convRef.current;
        if (!element || typeof ResizeObserver !== 'function') return undefined;
        const measure = () => {
          const height = element.clientHeight;
          const width = element.clientWidth;
          if (height > 0 && width > 0) setConvBox({ height, width });
        };
        measure();
        const observer = makeObserver(ResizeObserver, measure);
        observer.observe(element);
        return () => observer.disconnect();
      }, []);

      // DSH 0.3 docks the composer and scrolls the transcript by itself: the scroll body is a
      // native `overflow-y:auto` flex item and the seat is sticky inside it. The old workaround
      // (forcing the overlay marker, making the inner view a second scroller) is gone — it
      // nested two scrollers and left the real one unable to move.

      React.useEffect(() => {
        const onKey = (event) => {
          if (!ownsKeyboard(event, panelRef.current)) return;
          const ctrl = event.ctrlKey || event.metaKey;
          if (ctrl && event.key === 'Tab') {
            event.preventDefault();
            cycleDoc(event.shiftKey ? -1 : 1);
            return;
          }
          if (event.altKey && event.key === '\\') {
          event.preventDefault();
          toggleSplit();
          return;
        }
        if (event.altKey && (event.key === '1' || event.key === '2')) {
          const state = splitState();
          if (!state.on) return;
          event.preventDefault();
          if (event.key === '2') {
            if (state.secondId) mutate({ splitFocus: 'b' });
          } else {
            mutate({ splitFocus: 'a' });
          }
          return;
        }
        if (event.key === 'Escape' && menuOpen) {
        event.preventDefault();
        setMenuOpen(false);
        return;
      }
      if (event.key === 'Escape' && splitState().on) {
          event.preventDefault();
          mutate({ split: Object.assign({}, splitState(), { on: false, secondId: null }), splitFocus: 'a' });
          return;
        }
        if (event.altKey && (event.key === 'w' || event.key === 'W')) {
            // Alt+W rather than Ctrl+W: the shell owns the window accelerator.
            event.preventDefault();
            if (store.activeId) closeDoc(store.activeId);
            return;
          }
          if (ctrl && event.key === 'Enter') {
            // Ctrl+Enter sends from anywhere in the panel, including the note fields.
            event.preventDefault();
            if (!store.marks.length) return;
            const result = sendMarks();
            setToast(result === 'ok' ? t('已填入输入框') : result === 'copied' ? t('已复制到剪贴板') : t('发送失败'));
            setTimeout(() => setToast(''), 2200);
            if (autoClearAfterSend()) clearMarks();
            return;
          }
          if (event.key === '?' || (event.shiftKey && event.key === '/')) {
            event.preventDefault();
            setHelpOpen((value) => !value);
            return;
          }
          if (event.key === 'Escape' && helpOpen) setHelpOpen(false);
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [helpOpen]);

      const startDrag = (event) => {
        event.preventDefault();
        const host = bodyRef.current;
        if (!host) return;
        const rect = host.getBoundingClientRect();
        const SPLIT = 9;
        const MIN_CONVERSATION = 320;
        const maxRatio = Math.max(0.25, Math.min(0.8, (rect.width - MIN_CONVERSATION - SPLIT) / rect.width));
        const move = (moveEvent) => {
          const raw = (moveEvent.clientX - rect.left) / rect.width;
          // The canvas pane owns a fixed basis, so the conversation always gets
          // the remainder; clamp before the conversation can hit its floor.
          const next = Math.min(maxRatio, Math.max(0.2, raw));
          setRatio(next);
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          setRatio((current) => {
            try {
              localStorage.setItem(ratioKey, String(current));
            } catch {
              /* ignore */
            }
            return current;
          });
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      };

      const send = () => {
        const result = sendMarks();
        setToast(result === 'ok' ? t('已填入输入框') : result === 'copied' ? t('已复制到剪贴板') : t('没有可发送的标注'));
        setTimeout(() => setToast(''), 2200);
      };

      // A host-side change in the factory slot must not take the whole panel down: if the
      // occurrence throws, fall back to a readable message and keep the rest of the panel.
      let conversation = null;
      if (props.renderFactorySlot) {
        try {
          conversation = props.renderFactorySlot(
            'conversation.content',
            {
              variant: 'embedded',
              phase: 'active',
              hero: false,
              ...(typeof props.openWorkspace === 'function' ? { onWorkspaceSelected: props.openWorkspace } : {}),
            },
            { slots: { views: EmbeddedConversationView, widthControls: NoopWidthControls } },
          );
        } catch (error) {
          devlog('conversation-failed', [String((error && error.message) || error)]);
          conversation = null;
        }
      }
      if (!conversation) conversation = h('div', { className: 'dshcv-empty' }, h('div', null, t('此窗口不支持嵌入对话')));

      return h(
        'div',
        { className: 'dshcv-root', ref: panelRef },
        h(Styles, { panel: true }),
        h(
          'div',
          { className: 'dshcv-head' },
          h('span', { className: 'dshcv-title' }, t('画布')),
          h('span', { className: 'dshcv-path' }, active ? active.path : t('未打开交付物')),
          h('span', { className: 'dshcv-spacer' }),
          // Narrow panels hide the secondary buttons; this opens them as a menu
          // instead of expanding the header in place.
          viewerButton(
            {
              className: 'dshcv-btn dshcv-more',
              title: t('更多操作'),
              'aria-haspopup': 'menu',
              'aria-expanded': menuOpen ? 'true' : 'false',
              'data-active': menuOpen ? '1' : '0',
              onClick: () => setMenuOpen((value) => !value),
            },
            '⋯',
          ),
          menuOpen
            ? h(
                'div',
                { className: 'dshcv-headmenu', role: 'menu' },
                viewerMenuItem(
                  () => {
                    setMenuOpen(false);
                    setPickerOpen(true);
                  },
                  [t('打开工作区文件'), h('span', { className: 'dshcv-menukey' }, '')],
                  { role: 'menuitem' },
                ),
                store.marks.length
                  ? viewerMenuItem(
                      () => {
                        setMenuOpen(false);
                        send();
                      },
                      [t('发送标注 ({count})', { count: pendingMarks().length })],
                      { role: 'menuitem' },
                    )
                  : null,
                store.marks.length
                  ? viewerMenuItem(
                      () => {
                        setMenuOpen(false);
                        exportMarks();
                      },
                      [t('导出标注 JSON')],
                      { role: 'menuitem' },
                    )
                  : null,
                viewerMenuItem(
                  () => {
                    setMenuOpen(false);
                    if (importInputRef.current) importInputRef.current.click();
                  },
                  [t('导入标注 JSON')],
                  { role: 'menuitem' },
                ),
                store.marks.length
                  ? viewerMenuItem(
                      () => {
                        setMenuOpen(false);
                        setFollowHover(!followHover.on);
                      },
                      [t('{state}悬停跟随', { state: followHover.on ? t('关闭') : t('开启') })],
                      { role: 'menuitem' },
                    )
                  : null,
                store.marks.length
                  ? viewerMenuItem(
                      () => {
                        setMenuOpen(false);
                        clearMarks();
                      },
                      [t('清空标注')],
                      { role: 'menuitem' },
                    )
                  : null,
                h('div', { className: 'dshcv-menurule' }),
                viewerMenuItem(
                  () => {
                    setMenuOpen(false);
                    setHelpOpen(true);
                  },
                  [t('帮助与键位')],
                  { role: 'menuitem' },
                ),
                viewerMenuItem(
                  () => {
                    setMenuOpen(false);
                    closePanel.current();
                  },
                  [t('回到对话')],
                  { role: 'menuitem' },
                ),
              )
            : null,
          viewerButton( { onClick: () => setPickerOpen(!pickerOpen) }, t('打开')),
          store.marks.length
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-toggle dshcv-opt',
                  'aria-pressed': followHover.on ? 'true' : 'false',
                  title: t('悬停标注时自动滚动到对应内容'),
                  onClick: () => setFollowHover(!followHover.on),
                },
                t('跟随'),
              )
            : null,
          store.marks.length
            ? viewerButton(
                {
                  'data-kind': 'primary',
                  onClick: send,
                  title:
                    doneCount
                      ? t('已处理 {count} 条不参与发送', { count: doneCount })
                      : otherPaneMarks > 0
                        ? t('把两个窗格的标注一起发送（其中 {count} 条来自另一窗格）', { count: otherPaneMarks })
                        : t('把全部标注发送到对话框'),
                },
                t('发送标注 ({count})', { count: pendingMarks().length }),
              otherPaneMarks > 0
                ? h(
                    'span',
                    {
                      className: 'dshcv-opt',
                      style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '11px' },
                      title: t('并排时另一个窗格里的标注会一起发送'),
                    },
                    t('另有 {count} 条在另一侧', { count: otherPaneMarks }),
                  )
              : null,
              )
            : null,
          store.marks.length
            ? viewerButton( { 'data-kind': 'quiet', onClick: clearMarks }, '清空')
            : null,
          store.marks.length
            ? viewerButton(
                { className: 'dshcv-btn dshcv-opt', 'data-kind': 'quiet', title: t('导出标注为 JSON'), onClick: () => exportMarks() },
                t('导出'),
              )
            : null,
          viewerButton(
            {
              className: 'dshcv-btn dshcv-opt',
              'data-kind': 'quiet',
              title: t('导入标注 JSON（相同位置复用原编号）'),
              onClick: () => {
                if (importInputRef.current) importInputRef.current.click();
              },
            },
            t('导入'),
          ),
          h('input', {
            ref: importInputRef,
            type: 'file',
            accept: 'application/json,.json',
            style: { display: 'none' },
            onChange: async (event) => {
              const picked = event.target.files && event.target.files[0];
              event.target.value = '';
              if (!picked) return;
              try {
                const result = await importMarks(picked);
                setToast(result.ok ? t('已导入 {added} 条{updated}', { added: result.added, updated: result.updated ? t('，更新 {count} 条', { count: result.updated }) : '' }) : result.reason);
              } catch (error) {
                setToast('导入失败：' + errText(error));
              }
            },
          }),
          store.marks.length
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-toggle dshcv-opt',
                  'aria-pressed': sendPrefs.autoClear ? 'true' : 'false',
                  title: t('发送标注后自动清空列表（Ctrl+Enter 也能发送）'),
                  onClick: toggleAutoClear,
                },
                t('发后清空'),
              )
            : null,
          viewerButton( { onClick: () => closePanel.current() }, t('回到对话')),
        ),
        h(
          'div',
          { className: 'dshcv-body', ref: bodyRef },
          h(
            'div',
            {
              className:
                'dshcv-pane' +
                (animateOnMount ? ' dshcv-reveal' : '') +
                (closing ? ' dshcv-closing' : '') +
                (animating ? ' dshcv-animating' : ''),
              ref: paneRef,
              style: {
                flex: '0 0 ' + (revealed ? Math.round(ratio * 1000) / 10 : 0) + '%',
                minWidth: 0,
              },
            },
            // Storage trouble is reported in place, and dismissing it only hides the
            // message: the marks behind it stay exactly as they were.
            store.storageIssue
              ? h(
                  'div',
                  { className: 'dshcv-notice', key: 'storage-issue', role: 'status' },
                  h('span', null, store.storageIssue),
                  viewerButton(
                    {
                      'data-kind': 'quiet',
                      onClick: () => mutate({ storageIssue: '' }),
                    },
                    t('知道了'),
                  ),
                )
              : null,
            store.docs.length
              ? h(
                  'div',
                  { className: 'dshcv-docs' },
                  h('span', { className: 'dshcv-doccount', title: t('已打开 {count} 个交付物', { count: store.docs.length }), 'aria-hidden': 'true' }, String(store.docs.length)),
                  h(
                    'div',
                    { className: 'dshcv-doctabs', role: 'tablist', 'aria-label': t('已打开的交付物') },
                    store.docs.map((doc) =>
                      h(
                        'div',
                        {
                          key: doc.id,
                          className: 'dshcv-dtab',
                          'data-active': doc.id === (active && active.id) ? '1' : '0',
                          'data-second': splitState().on && doc.id === splitState().secondId ? '1' : '0',
                        },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dshcv-dtab-label',
                            role: 'tab',
                            'aria-selected': doc.id === (active && active.id) ? 'true' : 'false',
                            title: doc.path,
                            onClick: () => focusDoc(doc),
                            // 激活的标签始终滚进可视区，别让新开的文件落在溢出区里看不见。
                            ref: (node) => {
                              if (!node || typeof node.scrollIntoView !== 'function') return;
                              if (doc.id !== (active && active.id)) return;
                              if (scrolledTabRef.current === doc.id) return;
                              scrolledTabRef.current = doc.id;
                              try {
                                node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                              } catch {
                                node.scrollIntoView(false);
                              }
                            },
                          },
                          basename(doc.path),
                        ),
                        splitState().on && doc.id === splitState().secondId
                          ? h('span', { className: 'dshcv-dtab-badge', title: t('在第二窗格') }, '2')
                          : null,
                        viewerButton(
                          {
                            className: 'dshcv-dtab-x',
                            title: t('关闭该交付物'),
                            'aria-label': t('关闭 {name}', { name: basename(doc.path) }),
                            onClick: () => closeDoc(doc.id),
                          },
                          '×',
                        ),
                      ),
                    ),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dshcv-btn',
                      'data-kind': splitState().on ? 'primary' : 'default',
                      'aria-pressed': splitState().on ? 'true' : 'false',
                      title: t('并排对比（Alt+\\\\\\\\）'),
                      style: { marginLeft: 'auto' },
                      onClick: toggleSplit,
                    },
                    '⧉',
                  ),
                  splitReady
                    ? viewerButton(
                        {
                          'data-kind': 'quiet',
                          title: splitDir === 'column' ? t('改为左右并排') : t('改为上下并排'),
                          onClick: () => setSplit({ dir: splitDir === 'column' ? 'row' : 'column' }),
                        },
                        splitDir === 'column' ? '↕' : '↔',
                      )
                    : null,
                )
              : null,
            pickerOpen
              ? h(FilePicker, {
                  sessionId: store.sessionId,
                  onOpen: (path) => openDoc({ path }),
                  onClose: () => setPickerOpen(false),
                })
              : active
                ? h(
                    'div',
                    {
                      className: 'dshcv-slots',
                      'data-dir': splitDir,
                      'data-split': splitReady ? '1' : '0',
                    },
                    h(
                      'div',
                      {
                        key: 'a',
                        className: 'dshcv-slot',
                        'data-active': splitReady && store.splitFocus === 'b' ? '0' : '1',
                        onMouseDown: () => {
                          if (splitReady && store.splitFocus !== 'a') mutate({ splitFocus: 'a' });
                        },
                        style:
                          splitReady
                            ? { flex: '0 0 ' + Math.round(splitState().ratio * 1000) / 10 + '%' }
                            : { flex: '1 1 0' },
                      },
                      viewerFor(active),
                    ),
                    splitReady
                      ? h(SplitDivider, { key: 'divider', dir: splitState().dir })
                      : null,
                    splitReady
                      ? h(
                          'div',
                          {
                            key: 'b',
                            className: 'dshcv-slot',
                            'data-active': store.splitFocus === 'b' ? '1' : '0',
                            onMouseDown: () => {
                              if (store.splitFocus !== 'b') mutate({ splitFocus: 'b' });
                            },
                            style: { flex: '1 1 0' },
                          },
                          viewerFor(secondDoc()),
                        )
                      : null,
                  )
                : h(
                    'div',
                    { className: 'dshcv-guide' },
                    h(
                      'div',
                      { className: 'dshcv-guidehead' },
                      h('div', { className: 'dshcv-guidetitle' }, t('画布 · 还没有打开交付物')),
                      h(
                        'div',
                        { className: 'dshcv-guidesub' },
                        t('在这里预览文件并逐处标注；每条标注自动编号，可一次性写回对话。'),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'dshcv-guideactions' },
                      viewerButton(
                        { 'data-kind': 'primary', onClick: () => setPickerOpen(true)  },
                        t('打开工作区文件'),
                      ),
                      h(
                        'span',
                        { className: 'dshcv-guidehint' },
                        store.sessionId
                          ? t('或让模型调用 canvas 工具，打开的文件会自动出现在这里')
                          : t('等待会话连接后即可打开文件…'),
                      ),
                    ),
                    h(
                      'ol',
                      { className: 'dshcv-steps' },
                      h('li', null, h('b', null, t('打开')), t('　点左上「打开工作区文件」，或由模型工具打开；同一文件只保留一个标签。')),
                      h(
                        'li',
                        null,
                        h('b', null, t('选取')),
                        t('　文本划选行、HTML 点选元素、图片框选区域、表格点选单元格、三维点选三角面、DXF 点选图元、PSD 点取样像素。'),
                      ),
                      h(
                        'li',
                        null,
                        h('b', null, t('发送')),
                        t('　在下方标注里写意见 → 点「发送标注」，按编号写入输入框；「清空」从 1 重新编号。'),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'dshcv-guidefoot' },
                      h('span', { className: 'dshcv-guidesec' }, t('支持')),
                      h(
                        'span',
                        { className: 'dshcv-tags' },
                        ['md', 'txt', 'html', 'svg', 'png/jpg', 'pdf', 'docx', 'xlsx', 'pptx', 'csv', 'stl/obj/ply', '3mf/glb', 'dxf', 'psd', 'sketch'].map((tag) =>
                          h('span', { key: tag, className: 'dshcv-tag' }, tag),
                        ),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'dshcv-guidefoot' },
                      h('span', { className: 'dshcv-guidesec' }, t('快捷键')),
                      h(
                        'span',
                        { className: 'dshcv-tags' },
                        [t('Alt+S 暂停/继续'), t('Alt+A/D 逐帧'), t('Ctrl+F 搜索'), t('? 全部键位')].map((tag) =>
                          h('span', { key: tag, className: 'dshcv-tag' }, tag),
                        ),
                      ),
                    ),
                  ),
            store.marks.length
              ? h('div', {
                  className: 'dshcv-hsplit',
                  title: t('拖动调整标注区高度（双击复位）'),
                  onPointerDown: startRailDrag,
                  onDoubleClick: () => {
                    setRailHeight(0);
                    try {
                      localStorage.removeItem('dsh.canvas.rail');
                    } catch {
                      /* ignore */
                    }
                  },
                })
              : null,
            h(MarksRail, {
              style: railHeight ? { flex: '0 0 ' + railHeight + 'px', maxHeight: 'none' } : undefined,
            }),
          ),
          h('div', { className: 'dshcv-split', onPointerDown: startDrag, title: t('拖动调整宽度') }),
          h(
            'div',
            { className: 'dshcv-conv', ref: convRef },
            h(
              React.Suspense,
              { fallback: h('div', { className: 'dshcv-empty' }, t('对话加载中…')) },
              h(
                'div',
                {
                  className: 'dshcv-convfill',
                  style: convBox ? { width: convBox.width + 'px', height: convBox.height + 'px' } : undefined,
                },
                conversation,
              ),
            ),
          ),
        ),
        store.flash ? h('div', { className: 'dshcv-toast' }, store.flash) : null,
        toast ? h('div', { className: 'dshcv-toast dshcv-toast-2' }, toast) : null,
        helpOpen
          ? h(
              React.Fragment,
              { key: 'help-layer' },
              // A click outside the card dismisses it, so closing never depends on the
              // panel owning the keyboard.
              h('div', {
                className: 'dshcv-helpbackdrop',
                key: 'help-backdrop',
                onClick: () => setHelpOpen(false),
              }),
              h(
                'div',
                {
                  className: 'dshcv-help',
                  key: 'help',
                  role: 'dialog',
                  'aria-label': helpTab === 'settings' ? t('帮助：设置') : t('帮助：快捷键'),
                  'aria-modal': 'true',
                },
                h(
                  'div',
                  { className: 'dshcv-helphead' },
                  h('span', null, helpTab === 'settings' ? t('帮助 · 设置') : t('帮助 · 快捷键')),
                  viewerButton(
                    {
                      'data-kind': 'quiet',
                      title: t('关闭帮助（Esc 或 ?）'),
                      'aria-label': t('关闭帮助'),
                      onClick: () => setHelpOpen(false),
                    },
                    t('关闭'),
                  ),
                ),
                // 页签表达「内容区停在哪一页」：aria-selected + 下划线，与开关的 aria-pressed 分开。
                h(
                  'div',
                  { className: 'dshcv-tabs', role: 'tablist', 'aria-label': t('帮助内容') },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dshcv-tab',
                      role: 'tab',
                      id: 'dshcv-help-tab-keys',
                      'aria-selected': helpTab === 'keys' ? 'true' : 'false',
                      'aria-controls': 'dshcv-help-panel-keys',
                      tabIndex: helpTab === 'keys' ? 0 : -1,
                      onClick: () => setHelpTab('keys'),
                      onKeyDown: (event) => moveHelpTab(event, helpTab, setHelpTab),
                    },
                    t('快捷键'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dshcv-tab',
                      role: 'tab',
                      id: 'dshcv-help-tab-settings',
                      'aria-selected': helpTab === 'settings' ? 'true' : 'false',
                      'aria-controls': 'dshcv-help-panel-settings',
                      tabIndex: helpTab === 'settings' ? 0 : -1,
                      onClick: () => setHelpTab('settings'),
                      onKeyDown: (event) => moveHelpTab(event, helpTab, setHelpTab),
                    },
                    t('设置'),
                  ),
                ),
                h(
                  'div',
                  {
                    className: 'dshcv-helppanel',
                    role: 'tabpanel',
                    id: 'dshcv-help-panel-keys',
                    'aria-labelledby': 'dshcv-help-tab-keys',
                    hidden: helpTab !== 'keys',
                  },
                  [
                ['Alt+S', t('暂停 / 继续（单手，悬停面板即可）')],
                ['Alt+A / Alt+D', t('后退 / 前进一帧（Shift 为 100ms）')],
                ['← →', t('逐帧步进（备用，Shift 为 100ms）')],
                ['F', t('复位取景（Shift+F 也复位视角）')],
                ['1-7', t('前 / 后 / 右 / 左 / 顶 / 底 / 等轴测')],
                ['Ctrl+Tab', t('切换标签（加 Shift 反向）')],
                ['Alt+W', t('关闭当前标签')],
['Alt+\\', t('并排对比（再按一次收起）')],
['Alt+1 / Alt+2', t('在并排的两个窗格里切换焦点')],
['Esc', t('并排时先退出并排')],
                ['?', t('显示 / 隐藏本帮助')],
                  ].map(([key, label]) => h('div', { key }, h('kbd', null, key), label)),
                ),
                h(
                  'div',
                  {
                    className: 'dshcv-helppanel',
                    role: 'tabpanel',
                    id: 'dshcv-help-panel-settings',
                    'aria-labelledby': 'dshcv-help-tab-settings',
                    hidden: helpTab !== 'settings',
                  },
                  settingRow(
                    t('打开方式'),
                    t('新产物自动打开'),
                    autoOpenNew(),
                    () => setAutoOpenNew(!autoOpenNew()),
                    t('模型产出新文件时切到画布并选中它；关闭后提示词也会改为不主动打开。同一开关也出现在插件配置里{memory}', {
                      memory: openPrefs.persisted === 'memory' ? t('（当前配置不可写，仅本次运行有效）') : '',
                    }),
                  ),
                  settingRow(t('打开方式'), t('记住路径'), pickerRemember(), togglePickerRemember, t('文件选择器下次回到上次目录')),
                  settingRow(t('标注'), t('发送后清空'), autoClearAfterSend(), toggleAutoClear, t('发送标注后清空列表')),
                  settingRow(t('标注'), t('悬停高亮'), followHoverOn(), () => setFollowHover(!followHoverOn()), t('悬停标注行时高亮画布中的位置')),
                  settingRow(t('预览'), t('注入标注脚本'), injectScriptAllowed(), toggleInjectScript, t('HTML 预览内是否运行点选脚本')),
                  settingRow(t('诊断'), t('渲染调试计数'), debugRender(), toggleDebugRender, t('显示三角形 / 绘制计数')),
                  h(
                    'div',
                    { style: { marginTop: '10px', display: 'flex', gap: '8px' } },
                    viewerButton(
                      { onClick: () => copyDiagnostics(setFlash) },
                      t('复制诊断信息'),
                    ),
                    viewerButton(
                      { 'data-kind': 'quiet', onClick: () => setHelpTab('keys') },
                      t('看快捷键'),
                    ),
                  ),
                ),
              ),
            )
          : null,
      );
    }

    // 页签的键盘行为：← → 循环、Home / End 到头尾；换页后把焦点交给新的当前页，
    // 读屏才会跟着念出「设置，标签页，已选中」。
    const moveHelpTab = (event, current, select) => {
      const order = ['keys', 'settings'];
      const at = order.indexOf(current);
      let next = null;
      if (event.key === 'ArrowRight') next = order[(at + 1) % order.length];
      else if (event.key === 'ArrowLeft') next = order[(at - 1 + order.length) % order.length];
      else if (event.key === 'Home') next = order[0];
      else if (event.key === 'End') next = order[order.length - 1];
      if (!next || next === current) return;
      event.preventDefault();
      select(next);
      const node =
        typeof document !== 'undefined' && document.getElementById
          ? document.getElementById('dshcv-help-tab-' + next)
          : null;
      if (node && typeof node.focus === 'function') node.focus();
    };

    // 设置页的一行：分组标签 + 开关 + 一句说明。标签短，解释放 title 与右侧弱化文字。
    const settingRow = (group, label, value, onToggle, hint) =>
      h(
        'div',
        { className: 'dshcv-settingrow', title: hint },
        h('kbd', null, group),
        h(
          'button',
          {
            type: 'button',
            className: 'dshcv-toggle',
            'aria-pressed': value ? 'true' : 'false',
            title: hint,
            onClick: onToggle,
          },
          label,
        ),
        h('span', { className: 'dshcv-settinghint' }, value ? t('开') : t('关')),
      );

    // 「复制诊断信息」：只复制计数与预算，不含文档正文与标注内容。
    const copyDiagnostics = (flash) => {
      let text = '';
      try {
        text = JSON.stringify(resourceReport(), null, 2);
      } catch (error) {
        text = 'resourceReport failed: ' + (error && error.message ? error.message : String(error));
      }
      const files = [];
      if (files.length >= 0) {
        /* noop */
      }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(
            () => flash(t('诊断信息已复制')),
            () => fallbackCopy(text, flash),
          );
          return;
        }
      } catch {
        /* fall through to the textarea path */
      }
      fallbackCopy(text, flash);
    };

    const fallbackCopy = (text, flash) => {
      try {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', 'readonly');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
        flash(t('诊断信息已复制'));
      } catch {
        flash(t('复制失败，可在控制台执行 __dshCanvasReport()'));
      }
    };
