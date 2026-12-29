
    // ---------------- tool card ----------------
    // The owner hands us a phase block whose shape is not part of the public
    // contract, so scan it (and any lazy accessor) for the object carrying our
    // `path` argument instead of assuming one field name.
    const deepArgs = (value, depth) => {
      if (value === undefined || value === null || depth > 4) return undefined;
      if (typeof value === 'function') {
        try {
          return deepArgs(value(), depth + 1);
        } catch {
          return undefined;
        }
      }
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
          try {
            return deepArgs(JSON.parse(trimmed), depth + 1);
          } catch {
            return undefined;
          }
        }
        return undefined;
      }
      if (Array.isArray(value)) {
        for (const item of value) {
          const found = deepArgs(item, depth + 1);
          if (found) return found;
        }
        return undefined;
      }
      if (typeof value === 'object') {
        if (typeof value.path === 'string' && value.path) return value;
        for (const key of Object.keys(value)) {
          if (key === 'props' || key === 'children' || key === '_owner') continue;
          const found = deepArgs(value[key], depth + 1);
          if (found) return found;
        }
      }
      return undefined;
    };

    const readToolArgs = (props) => deepArgs(props.block, 0) || deepArgs(props.args, 0);

    function CanvasToolCard(props) {
      useVersion();
      const opened = React.useRef('');
      const args = readToolArgs(props);
      const path = args && typeof args.path === 'string' ? args.path : '';
      const listed = args && Array.isArray(args.paths) ? args.paths.filter((item) => typeof item === 'string' && item.trim()) : [];
      // A single call may name several deliverables; the card opens all of them.
      const targets = listed.length ? listed : path ? [path] : [];

      React.useEffect(() => {
        if (props.phase === 'preparing') return;
        const key = String(props.callId || '') + '|' + targets.join('|');
        if (opened.current === key) return;
        opened.current = key;
        // Open the panel once per call. Without this, switching back to the
        // conversation remounts this card, whose effect would immediately
        // select the canvas again and the panel could never be closed.
        const decision = decideAutoOpen({
          enabled: autoOpenNew(),
          targets,
          callKey: key,
          seen: autoOpened,
          openPaths: store.docs.map((doc) => doc.path),
        });
        rememberAutoOpened(key);
        devlog('auto-open', [decision.action + ':' + decision.reason, 'call=' + String(props.callId || '')]);
        // 只在真的有新产物时展开：旧产物已经开着时，不把面板拉到前面。
        if (decision.action !== 'open') return;
        selectPanel(PANEL_KEY);
        openDocs(
          decision.fresh.map((item, index) => ({
            path: item,
            view: args && args.view,
            // The note and the focus line belong to the deliverable named first.
            note: index === 0 ? args && args.note : undefined,
            line: index === 0 ? args && args.line : undefined,
          })),
        );
      }, [props.phase, props.callId, targets.join('|')]);

      const glyph = h(
        'svg',
        {
          width: 16,
          height: 16,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': true,
          style: { flex: '0 0 auto', color: 'var(--dsw-alias-label-secondary)' },
        },
        h('rect', { x: 2.25, y: 2.75, width: 11.5, height: 10.5, rx: 2.25, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('path', { d: 'M6.6 3.2v9.6', stroke: 'currentColor', strokeWidth: 1.3 }),
      );

      if (!path) {
        return h(
          React.Fragment,
          null,
          h(Styles),
          h(
            'div',
            { className: 'dshcv-card' },
            glyph,
            h('div', { style: { flex: '1 1 auto', minWidth: 0 } }, t('在画布面板中查看')),
            h('button', { type: 'button', className: 'dshcv-btn', onClick: () => selectPanel(PANEL_KEY) }, t('打开')),
          ),
        );
      }
      return h(
        React.Fragment,
        null,
        h(Styles),
        h(
          'div',
          { className: 'dshcv-card' },
          glyph,
          h(
            'div',
            { style: { flex: '1 1 auto', minWidth: 0 } },
            h('div', { className: 'dshcv-path' }, path),
            h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, t('已在画布面板中打开')),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-btn',
              onClick: () => {
                openDoc({ path, view: args && args.view });
                selectPanel(PANEL_KEY);
              },
            },
            t('查看'),
          ),
        ),
      );
    }
