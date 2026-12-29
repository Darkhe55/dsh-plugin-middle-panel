
    // ---------------- panel ----------------
    let ctxRef;
    const selectPanel = (panelId) => {
      const layout = ctxRef && ctxRef.get('layout');
      if (!layout) return false;
      try {
        layout.selectPanel(panelId);
        return true;
      } catch (error) {
        devlog('select-failed', [errText(error)]);
        return false;
      }
    };

    // A remount driven by a content refresh must not replay the reveal; only a
    // genuine open (nothing played in the last two seconds) animates.
    const panelReveal = { at: 0 };

    // A plugin must never take the whole window down with it. Without a boundary a
    // single render error unmounts the host tree and leaves a blank page, which is
    // how a hook-order slip turns into "clicking canvas whites out the app".
    class PanelBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { error: null };
      }
      static getDerivedStateFromError(error) {
        return { error };
      }
      render() {
        const error = this.state.error;
        if (!error) return this.props.children;
        return h(
          'div',
          { className: 'dshcv-empty', style: { alignItems: 'flex-start', gap: '10px' } },
          h('div', { style: { fontSize: '13px' } }, t('画布渲染出错，已隔离，界面其余部分不受影响')),
          h(
            'div',
            { style: { font: '11px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace', maxWidth: '70ch', opacity: 0.85, overflowWrap: 'anywhere' } },
            String((error && error.message) || error),
          ),
          h(
            'div',
            { style: { display: 'flex', gap: '8px', marginTop: '4px' } },
            h('button', { type: 'button', className: 'dshcv-btn', 'data-kind': 'primary', onClick: () => this.setState({ error: null }) }, '重试'),
            h(
              'button',
              {
                type: 'button',
                className: 'dshcv-btn',
                onClick: () => {
                  mutate({ docs: [], activeId: undefined });
                  this.setState({ error: null });
                },
              },
              t('关闭所有标签'),
            ),
          ),
        );
      }
    }

    const guardPanel = (Component) => (props) => h(PanelBoundary, null, h(Component, props));

        // One viewer per document; both halves of the split render through it.
    const viewerFor = (doc) =>
doc.view === 'html'
        ? h(HtmlDoc, { key: doc.id + '-html', doc, sessionId: store.sessionId, fit: splitState().on })
        : doc.view === 'image'
          ? /\.svg$/i.test(doc.path)
            ? h(SvgDoc, { key: doc.id + '-svg', doc, sessionId: store.sessionId })
            : h(ImageDoc, { key: doc.id + '-image', doc, sessionId: store.sessionId })
          : doc.view === 'video'
          ? h(VideoDoc, {
              key: doc.id + '-video',
              doc,
              sessionId: store.sessionId,
              focused: !splitState().on || (store.splitFocus === 'b' ? doc.id === splitState().secondId : doc.id === store.activeId),
            })
        : doc.view === 'pdf'
            ? h(PdfDoc, { key: doc.id + '-pdf', doc, sessionId: store.sessionId, fit: splitState().on })
            : doc.view === 'model'
              ? h(ModelDoc, { key: doc.id + '-model', doc, sessionId: store.sessionId })
              : doc.view === 'cad'
                ? h(CadDoc, { key: doc.id + '-cad', doc, sessionId: store.sessionId })
                : doc.view === 'unsupported'
                  ? h(UnsupportedDoc, { key: doc.id + '-unsupported', doc })
                  : doc.view === 'design'
                    ? h(DesignDoc, { key: doc.id + '-design', doc, sessionId: store.sessionId })
                  : doc.view === 'office'
              ? h(OfficeDoc, { key: doc.id + '-office', doc, sessionId: store.sessionId })
              : doc.view === 'sheet'
                ? h(SheetDoc, { key: doc.id + '-sheet', doc, sessionId: store.sessionId })
                : h(TextDoc, { key: doc.id + '-text', doc, sessionId: store.sessionId })
;

// Fit a fixed-width preview into a narrow half without reflowing the page inside
// it: the content keeps its own layout width and the whole box is scaled down, so
// a side-by-side pane shows the same page rather than a squashed one.
function FitStage(props) {
  const ref = React.useRef(null);
  const [box, setBox] = React.useState({ width: 0, height: 0 });
  const designWidth = Number(props.designWidth) || 1280;
  const enabled = props.enabled !== false;

  React.useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const width = node.clientWidth || 0;
      const height = node.clientHeight || 0;
      setBox((current) =>
        Math.abs(current.width - width) < 1 && Math.abs(current.height - height) < 1 ? current : { width, height },
      );
    };
    measure();
    const observer = makeObserver(ResizeObserver, measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const scale = enabled && box.width ? Math.min(1, box.width / designWidth) : 0;
  const scaled = scale > 0 && scale < 0.999;

  return h(
    'div',
    {
      ref,
      className: 'dshcv-fit',
      'data-scaled': scaled ? '1' : '0',
      style: { flex: '1 1 auto', minHeight: 0, position: 'relative', overflow: 'hidden' },
    },
    h(
      'div',
      {
        style: scaled
          ? {
              position: 'absolute',
              top: 0,
              left: 0,
              width: designWidth + 'px',
              height: Math.max(1, Math.round(box.height / scale)) + 'px',
              transform: 'scale(' + scale + ')',
              transformOrigin: 'top left',
              display: 'flex',
              flexDirection: 'column',
            }
          : { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' },
      },
      props.children,
    ),
  );
}

// Drag handle between the two halves. Snaps on release so a half never ends up
// too narrow to read, and double-click returns to an even split.
function SplitDivider(props) {
  const dragging = React.useRef(false);

  const applyFrom = (clientX, clientY, rect, dir) => {
    const raw = dir === 'column' ? (clientY - rect.top) / rect.height : (clientX - rect.left) / rect.width;
    const clamped = Math.min(0.8, Math.max(0.2, raw));
    setSplit({ ratio: Math.round(clamped * 100) / 100 });
  };

  const snap = (ratio) => {
    const steps = [0.3, 0.4, 0.5, 0.6, 0.7];
    for (const step of steps) {
      if (Math.abs(ratio - step) < 0.028) return step;
    }
    return ratio;
  };

  const onPointerDown = (event) => {
    event.preventDefault();
    const container = event.currentTarget.parentElement;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const dir = props.dir === 'column' ? 'column' : 'row';
    dragging.current = true;
    const move = (moveEvent) => {
      if (!dragging.current) return;
      applyFrom(moveEvent.clientX, moveEvent.clientY, rect, dir);
    };
    const up = (upEvent) => {
      dragging.current = false;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const raw = dir === 'column' ? (upEvent.clientY - rect.top) / rect.height : (upEvent.clientX - rect.left) / rect.width;
      setSplit({ ratio: snap(Math.min(0.8, Math.max(0.2, Math.round(raw * 100) / 100))) });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return h('div', {
    className: 'dshcv-divider',
    role: 'separator',
    tabIndex: 0,
    'aria-orientation': props.dir === 'column' ? 'horizontal' : 'vertical',
    'aria-label': t('调整两侧比例'),
    title: t('拖动调整比例 · 双击复位'),
    onPointerDown,
    onDoubleClick: () => setSplit({ ratio: 0.5 }),
    onKeyDown: (event) => {
      const state = splitState();
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 0.04 : -0.04;
      setSplit({ ratio: Math.min(0.8, Math.max(0.2, Math.round((state.ratio + step) * 100) / 100)) });
    },
  });
}
