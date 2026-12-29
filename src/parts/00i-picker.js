
    // ---------------- workspace picker ----------------
    const joinPath = (base, name) => {
      const prefix = String(base || '').replace(/\/+$/, '');
      return prefix ? prefix + '/' + name : name;
    };

    function FilePicker(props) {
      const { sessionId, onOpen, onClose } = props;
      const [state, setState] = React.useState({ path: '', status: 'loading', entries: [], error: '' });
      const [remember, setRemember] = React.useState(() => pickerRemember());

      const load = async (path, allowFallback) => {
        // The workspace file service rejects an empty path; '.' names its root.
        const target = path && path !== '.' ? path : '.';
        setState({ path: target === '.' ? '' : target, status: 'loading', entries: [], error: '' });
        try {
          const files = workspaceFiles();
          if (!files || typeof files.list !== 'function') throw new Error('workspaceFiles.list unavailable');
          const root = await workspaceRoot(sessionId);
          const result = unwrap(await files.list(sessionId, workspaceLocation(root, target))) || {};
          const entries = (result.entries || [])
            .map((entry) => ({
              name: String(entry.name || entry.path || ''),
              dir: entry.type === 'directory' || entry.kind === 'directory' || entry.isDirectory === true,
            }))
            .filter((entry) => entry.name);
          entries.sort((left, right) => (left.dir === right.dir ? left.name.localeCompare(right.name) : left.dir ? -1 : 1));
          let reported = String(result.path || target);
          if (isAbsolutePath(reported) && root) {
            const prefix = String(root).replace(/\/+$/, '') + '/';
            if (reported === root || reported === String(root).replace(/\/+$/, '')) reported = '';
            else if (reported.startsWith(prefix)) reported = reported.slice(prefix.length);
          }
          const resolved = reported === '.' ? '' : reported;
          setState({ path: resolved, status: 'ready', entries, error: '' });
          if (pickerRemember()) writePickerPath(sessionId, resolved);
        } catch (error) {
          // A remembered folder can be renamed or deleted; fall back to the root once
          // instead of leaving the picker stuck on an error.
          if (allowFallback !== false && target !== '.') {
            writePickerPath(sessionId, '');
            load('', false);
            return;
          }
          setState({ path: '', status: 'failed', entries: [], error: errText(error) });
        }
      };

      React.useEffect(() => {
        if (!sessionId) {
          setState({ path: '', status: 'failed', entries: [], error: t('等待会话…') });
          return;
        }
        // Resume where the last pick ended, but only while the switch is on.
        const resume = remember ? readPickerPath(sessionId) : '';
        load(resume);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [sessionId]);

      const toggleRemember = () => {
        const next = !remember;
        setRemember(next);
        setPickerRemember(next);
        // Turning it on mid-session records the folder currently on screen.
        if (next) writePickerPath(sessionId, state.path || '');
      };

      const segments = String(state.path || '').split('/').filter(Boolean);
      const crumbs = [h('button', { key: 'root', type: 'button', className: 'dshcv-chip', onClick: () => load('') }, t('工作区'))];
      segments.forEach((segment, index) => {
        crumbs.push(h('span', { key: 'sep' + index, className: 'dshcv-msg' }, '/'));
        crumbs.push(
          h(
            'button',
            {
              key: 'seg' + index,
              type: 'button',
              className: 'dshcv-chip',
              onClick: () => load(segments.slice(0, index + 1).join('/')),
            },
            segment,
          ),
        );
      });

      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' } },
        h(
          'div',
          { className: 'dshcv-tools' },
          h('button', { type: 'button', className: 'dshcv-btn', onClick: onClose }, t('返回')),
          h('span', { className: 'dshcv-crumbs' }, crumbs),
          h(
            'button',
            {
              type: 'button',
              // Same red/green switch the 3D view uses: the hue carries the state, so the
              // label stays constant instead of switching to a tick.
              className: 'dshcv-toggle',
              'aria-pressed': remember ? 'true' : 'false',
              title: remember ? t('下次打开回到这个目录（点击关闭）') : t('记住当前目录，下次打开直接回到这里'),
              onClick: toggleRemember,
            },
            t('记住路径'),
          ),
        ),
        h(
          'div',
          { className: 'dshcv-scroll', style: { padding: '6px 8px' } },
          state.status === 'loading' ? h('div', { className: 'dshcv-empty' }, t('读取中…')) : null,
          state.status === 'failed' ? h('div', { className: 'dshcv-empty' }, state.error) : null,
          state.status === 'ready' && !state.entries.length ? h('div', { className: 'dshcv-empty' }, t('空目录')) : null,
          state.entries.map((entry) =>
            h(
              'button',
              {
                key: entry.name,
                type: 'button',
                className: 'dshcv-row',
                onClick: () => {
                  if (entry.dir) load(joinPath(state.path, entry.name));
                  else {
                    onOpen(joinPath(state.path, entry.name));
                    onClose();
                  }
                },
              },
              // The glyph carries the kind, so a row is identifiable without reading
              // the extension; the trailing slash still marks a directory in text.
              fileIcon(fileKind(joinPath(state.path, entry.name)), entry.dir),
              h('span', { className: 'dshcv-rowname' }, entry.name + (entry.dir ? '/' : '')),
            ),
          ),
        ),
      );
    }

    // A panel shortcut may only fire when the panel itself owns the keyboard:
    // the pointer is over it with nothing else focused, or focus is inside it.
    // Anything typed into the composer, an input, or a contenteditable is left
    // strictly alone.
    const ownsKeyboard = (event, root) => {
      if (!root) return false;
      if (event.isComposing || event.keyCode === 229) return false;
      // Typing wins over hovering. The pointer habitually rests over the panel, and
      // the hover shortcut used to swallow arrows inside inputs (the caret could not
      // be moved) — so the editable check runs first.
      const target = event.target;
      if (target && target.isContentEditable) return false;
      if (target && typeof target.closest === 'function') {
        if (target.closest('input,textarea,select,[contenteditable="true"]')) return false;
      }
      // Otherwise the pointer resting over the panel means a shortcut is meant for it.
      if (typeof root.matches === 'function' && root.matches(':hover')) return true;
      const active = document.activeElement;
      return Boolean(active && root.contains(active));
    };
