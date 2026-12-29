    // One 3D viewport must not allocate more than this many backing-store pixels.
const MAX_CANVAS_PIXELS = 4096 * 1024;

function EmbeddedPdfDoc(props) {
      const { doc, sessionId } = props;
      const [state, setState] = React.useState({ status: 'idle', url: '', size: 0, error: '', pages: 0, aspect: 0 });
      const [page, setPage] = React.useState(1);
      // The embedded PDF runs in a plugin process, so its clicks never reach us.
      // A capture layer over it, switched on demand, is how a region gets picked.
      const [markMode, setMarkMode] = React.useState(false);
      const [drag, setDrag] = React.useState(null);
      const pdfRef = React.useRef(null);
      const pageRef = React.useRef(null);
      const layerRef = React.useRef(null);
      const pressRef = React.useRef(null);
      const hovered = useHoverMark(doc.path);
      const hoverRegion =
        hovered &&
        hovered.kind === 'region' &&
        hovered.norm &&
        Array.isArray(hovered.rect) &&
        hovered.page === page
          ? hovered.rect
          : null;
      const hoverPage =
        hovered && hovered.kind === 'region' && hovered.norm && hovered.page !== page ? hovered.page : 0;

      // Ratios are taken against the page box, not the viewer: the page keeps its
      // aspect and is letterboxed, so viewer fractions drift when the pane resizes.
      const ratioOf = (event) => {
        const page = pageRef.current;
        if (!page) return null;
        const rect = page.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        return {
          x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
          y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
        };
      };

      const onLayerDown = (event) => {
        if (event.button !== 0) return;
        const at = ratioOf(event);
        if (!at) return;
        event.preventDefault();
        pressRef.current = at;
        setDrag({ from: at, to: at });
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch (error) {
          /* capture is a nicety */
        }
      };

      const onLayerMove = (event) => {
        if (!pressRef.current) return;
        const at = ratioOf(event);
        if (!at) return;
        setDrag({ from: pressRef.current, to: at });
      };

      const onLayerUp = (event) => {
        const from = pressRef.current;
        pressRef.current = null;
        const box = drag;
        setDrag(null);
        if (!from || !box) return;
        const at = ratioOf(event) || box.to;
        const x = Math.min(from.x, at.x);
        const y = Math.min(from.y, at.y);
        const w = Math.abs(at.x - from.x);
        const h = Math.abs(at.y - from.y);
        // A stray click is not a region.
        if (w * h < 0.0008) return;
        addMark({
          kind: 'region',
          path: doc.path,
          page,
          norm: true,
          rect: [
            Math.round(x * 10000) / 10000,
            Math.round(y * 10000) / 10000,
            Math.round(w * 10000) / 10000,
            Math.round(h * 10000) / 10000,
          ],
          quote: t('第 {page} 页区域', { page }),
        });
      };
      React.useEffect(() => {
        if (!sessionId) return undefined;
        const controller = new AbortController();
        let cancelled = false;
        let objectUrl = '';
        readBytesFile(sessionId, doc.path, controller.signal)
          .then((bytes) => {
            if (cancelled || !bytes) return;
            objectUrl = createObjectUrl(new Blob([bytes], { type: 'application/pdf' }));
            // Page objects are usually plain text in the file, which is enough to
            // offer page-numbered annotations without shipping a full renderer.
            const raw = new TextDecoder('latin1').decode(bytes.slice(0, Math.min(bytes.length, 8 * 1024 * 1024)));
            const found = (raw.match(/\/Type\s*\/Page[^s]/g) || []).length;

            // The page aspect decides where the page actually sits inside the viewer,
            // which is what keeps a stored region in place when the pane is resized.
            const mediaBox = /\/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/.exec(raw);
            const mediaAspect = mediaBox
              ? (() => {
                  const width = Number(mediaBox[3]) - Number(mediaBox[1]);
                  const height = Number(mediaBox[4]) - Number(mediaBox[2]);
                  return width > 0 && height > 0 ? width / height : 0;
                })()
              : 0;
            setState({ status: 'ready', url: objectUrl, size: bytes.length, error: '', pages: found, aspect: mediaAspect });
          })
          .catch((error) => {
            if (!cancelled) setState({ status: 'failed', url: '', size: 0, error: errText(error) });
          });
        return () => {
          cancelled = true;
          controller.abort();
          if (objectUrl) revokeObjectUrl(objectUrl);
        };
      }, [doc.path, sessionId]);
      if (state.status === 'failed') return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法读取 PDF')), h('div', null, state.error));
      if (state.status !== 'ready') return h('div', { className: 'dshcv-empty' }, h('div', null, t('读取中…')));
      if (navigator.pdfViewerEnabled === false) {
        return h(
          'div',
          { className: 'dshcv-empty' },
          h('div', null, t('当前运行时不支持内置 PDF 预览')),
          h('div', null, t('文件已读取（{kb} KB），可用系统阅读器打开：', { kb: Math.round(state.size / 1024) })),
          h('code', null, doc.path),
        );
      }
      return h(
        'div',
        { style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
        h(
          'div',
          { className: 'dshcv-tools' },
          h(
            'span',
            { className: 'dshcv-msg' },
            t('{kb} KB · {pages}', { kb: Math.round(state.size / 1024), pages: state.pages ? t('共 {pages} 页', { pages: state.pages }) : t('页数未知（压缩流）') }),
          ),
          h('input', {
            type: 'number',
            min: 1,
            max: state.pages || 9999,
            value: page,
            title: t('页码'),
            style: { width: '58px' },
            className: 'dshcv-searchinput',
            onChange: (event) => setPage(Math.max(1, Math.min(Number(event.target.value) || 1, state.pages || 9999))),
          }),
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-btn',
              'data-kind': 'primary',
              onClick: () =>
                addMark({ kind: 'spot', path: doc.path, label: t('第 {page} 页', { page }), quote: '', page }),
            },
            t('标记此页'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-btn',
              onClick: () => addMark({ kind: 'spot', path: doc.path, label: t('整份 PDF'), quote: '' }),
            },
            t('标记整份文档'),
          ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-btn',
                  'data-kind': markMode ? 'primary' : 'quiet',
                  'aria-pressed': markMode,
                  title: markMode ? t('退出框选，恢复滚动') : t('在页面上拖出一块区域并标注'),
                  onClick: () => {
                    setMarkMode((on) => !on);
                    setDrag(null);
                    pressRef.current = null;
                  },
                },
                markMode ? t('退出框选') : t('框选标注'),
              ),
        ),
        h(
          'div',
          {
            style: { position: 'relative', flex: '1 1 auto', minHeight: 0, display: 'flex', overflow: 'hidden' },
          },
          h(
            FitStage,
            { enabled: props.fit, designWidth: 900 },
            h(
              'div',
              {
                ref: pageRef,
                className: 'dshcv-pdfpage',
                style: state.aspect
                  ? { top: 0, left: 0, width: "100%", aspectRatio: String(state.aspect) }
                  : { inset: 0 },
              },
              h('iframe', {
                ref: pdfRef,
                title: 'canvas pdf preview',
                src: state.url,
                style: { position: 'absolute', inset: 0, width: '100%', height: '100%', border: '0', background: '#fff' },
              }),
              hoverRegion
                ? h('div', {
                  className: 'dshcv-pdfregion',
                  style: {
                    left: hoverRegion[0] * 100 + '%',
                    top: hoverRegion[1] * 100 + '%',
                    width: hoverRegion[2] * 100 + '%',
                    height: hoverRegion[3] * 100 + '%',
                  },
                })
                : null,
              drag
                ? h('div', {
                  className: 'dshcv-pdfmarquee',
                  style: {
                    left: Math.min(drag.from.x, drag.to.x) * 100 + '%',
                    top: Math.min(drag.from.y, drag.to.y) * 100 + '%',
                    width: Math.abs(drag.to.x - drag.from.x) * 100 + '%',
                    height: Math.abs(drag.to.y - drag.from.y) * 100 + '%',
                  },
                })
                : null,
              h('div', {
                ref: layerRef,
                className: markMode ? 'dshcv-pdflayer dshcv-pdflayer-on' : 'dshcv-pdflayer',
                style: { pointerEvents: markMode ? 'auto' : 'none' },
                onPointerDown: onLayerDown,
                onPointerMove: onLayerMove,
                onPointerUp: onLayerUp,
                onPointerCancel: onLayerUp,
              }),
            ),
          ),
          markMode
            ? h(
              'div',
              { className: 'dshcv-msg', style: { position: 'absolute', left: 10, bottom: 8, padding: '2px 8px', background: 'rgba(0,0,0,.55)', color: '#fff', borderRadius: 6 } },
              t('拖出一块区域即可标注；框选期间滚轮不可用，再点一次按钮退出') +
                (hoverPage ? t('（当前页 {page}，该标注在第 {hover} 页）', { page, hover: hoverPage }) : ''),
            )
            : null,
        ),
      );
    }
