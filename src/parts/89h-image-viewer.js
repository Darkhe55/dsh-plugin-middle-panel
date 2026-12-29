
    // ---------------- image viewer with region / layer picking ----------------
    // Ctrl (Cmd) + wheel on the image stage. Kept as a factory so the behaviour (one step
    // per frame, pointer anchor, cleanup) can be exercised without a browser DOM.
    const attachImageZoom = (node, deps) => {
      let frame = 0;
      let factor = 1;
      let anchor = null;
      const apply = () => {
        frame = 0;
        const step = factor;
        factor = 1;
        if (step === 1 || !anchor) return;
        const rect = node.getBoundingClientRect();
        const offsetX = anchor.x - rect.left;
        const offsetY = anchor.y - rect.top;
        const current = deps.getZoom();
        const next = Math.min(4, Math.max(0.25, Math.round(current * step * 100) / 100));
        if (next === current) return;
        // Content point under the cursor, in unscaled image coordinates.
        const contentX = (node.scrollLeft + offsetX) / current;
        const contentY = (node.scrollTop + offsetY) / current;
        deps.setPendingScroll({
          left: Math.max(0, contentX * next - offsetX),
          top: Math.max(0, contentY * next - offsetY),
        });
        deps.setZoom(next);
      };
      const onWheel = (event) => {
        if (!event.ctrlKey && !event.metaKey) return;
        if (typeof event.preventDefault === 'function') event.preventDefault();
        // Keep the viewport coordinates; apply() subtracts the box origin once.
        anchor = { x: event.clientX, y: event.clientY };
        // One physical gesture emits many events: fold them into a single step per frame.
        factor *= event.deltaY < 0 ? 1.1 : 1 / 1.1;
        if (!frame) frame = deps.requestFrame(apply);
      };
      node.addEventListener('wheel', onWheel, { passive: false });
      return () => {
        if (frame) deps.cancelFrame(frame);
        frame = 0;
        deps.setPendingScroll(null);
        node.removeEventListener('wheel', onWheel);
      };
    };

    function ImageDoc(props) {
      const { doc, sessionId } = props;
      const [state, setState] = React.useState({ status: 'idle', url: '', error: '' });
      const [zoom, setZoom] = React.useState(1);
      // Ctrl/Cmd + wheel zooms around the pointer, the way the PDF viewer does: one step
      // per frame, and the point under the cursor stays put.
      const zoomRef = React.useRef(1);
      const scrollRef = React.useRef(null);
      const pendingScroll = React.useRef(null);
      zoomRef.current = zoom;
      const [selecting, setSelecting] = React.useState(false);
      const [marquee, setMarquee] = React.useState(null);
      // Animated images (GIF/APNG/WebP) play natively in <img>. Freezing keeps the
      // frame you are looking at, the way the html viewer's pause does.
      const [frozenFrame, setFrozenFrame] = React.useState(null);
      const animatedImage = /\.(gif|apng|webp)$/i.test(String(doc.path || ''));
      const marqueeRef = React.useRef(null);
      const [layers, setLayers] = React.useState([]);
      const imageRef = React.useRef(null);
      const [sample, setSample] = React.useState(null);
      const [notice, setNotice] = React.useState('');
      // Ruler: two clicks give a pixel distance.
      const [ruler, setRuler] = React.useState({ on: false, points: [] });
      const rulerDistance = React.useMemo(() => {
        if (ruler.points.length !== 2) return 0;
        const [a, b] = ruler.points;
        return Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) * 10) / 10;
      }, [ruler.points]);
      const sampleCanvasRef = React.useRef(null);
      const hoverMark = useHoverMark(doc.path);
      const hoverRegion = hoverMark && hoverMark.kind === 'region' && Array.isArray(hoverMark.rect) ? hoverMark : null;
      const imageNode = imageRef.current;
      const displayFactor = imageNode && imageNode.naturalWidth && imageNode.clientWidth ? imageNode.naturalWidth / imageNode.clientWidth : 1;

      // Pixel sampling needs the raster in a canvas we control; an <img> cannot
      // be read back for cross-origin safety reasons once it is a blob.
      const ensureSampleCanvas = () => {
        if (sampleCanvasRef.current) return sampleCanvasRef.current;
        const image = imageRef.current;
        if (!image || !image.naturalWidth) return null;
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d');
        if (!context) return null;
        context.drawImage(image, 0, 0);
        sampleCanvasRef.current = canvas;
        return canvas;
      };
      const onSample = (event) => {
        if (!event.shiftKey) return;
        const canvas = ensureSampleCanvas();
        const image = imageRef.current;
        if (!canvas || !image) return;
        const rect = image.getBoundingClientRect();
        const x = Math.round(((event.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width);
        const y = Math.round(((event.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height);
        if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
        const context = canvas.getContext('2d');
        const pixel = context.getImageData(x, y, 1, 1).data;
        setSample({ x, y, r: pixel[0], g: pixel[1], b: pixel[2], a: pixel[3] });
      };

      // Ctrl (Cmd) + wheel zooms the picture, like the PDF viewer. React binds wheel
      // passively, so the listener is native: that is also what lets us stop the browser
      // from zooming the whole application instead.
      //
      // It is installed from a callback ref rather than an effect: the scroll container is
      // only rendered once the picture is ready, so an effect that read the ref on mount
      // found null and never attached anything.
      const wheelCleanup = React.useRef(null);
      const attachScroll = React.useCallback((node) => {
        if (wheelCleanup.current) {
          wheelCleanup.current();
          wheelCleanup.current = null;
        }
        scrollRef.current = node || null;
        if (!node) return;
        wheelCleanup.current = attachImageZoom(node, {
          getZoom: () => zoomRef.current,
          setZoom: (value) => setZoom(value),
          setPendingScroll: (value) => {
            pendingScroll.current = value;
          },
          requestFrame: (fn) => requestAnimationFrame(fn),
          cancelFrame: (id) => cancelAnimationFrame(id),
        });
      }, []);

      // The scroll correction lands after the scaled layout is committed, otherwise it
      // would be computed against the previous zoom.
      React.useLayoutEffect(() => {
        const pending = pendingScroll.current;
        if (!pending) return;
        pendingScroll.current = null;
        const node = scrollRef.current;
        if (!node) return;
        node.scrollLeft = pending.left;
        node.scrollTop = pending.top;
      });

      React.useEffect(() => {
        if (!sessionId) {
          setState({ status: 'idle', url: '', error: t('等待会话…') });
          return undefined;
        }
        const controller = new AbortController();
        let cancelled = false;
        let objectUrl = '';
        setState({ status: 'loading', url: '', error: '' });
        const load = async () => {
          const bytes = await readBytesFile(sessionId, doc.path, controller.signal);
          if (cancelled || !bytes) return;
          // Refuse a pixel bomb before the blob is decoded: a 2 MB file can still be
          // 400 megapixels, which allocates gigabytes and can take the renderer down.
          const oversized = imageTooLarge(bytes, doc.path);
          if (oversized) {
            setState({
              status: 'failed',
              url: '',
              error: t('图片分辨率为 {pixels} 百万像素，超过预览上限（{limit} 百万像素）。可用图片编辑器缩小后查看。', {
                pixels: Math.round(oversized / 1e6),
                limit: Math.round(MAX_IMAGE_PIXELS / 1e6),
              }),
            });
            devlog('image-too-large', ['pixels=' + oversized]);
            return;
          }
          objectUrl = createObjectUrl(new Blob([bytes], { type: mimeOf(doc.path) }));
          setState({ status: 'ready', url: objectUrl, error: '' });
          devlog('image-ready', ['path=' + doc.path, 'bytes=' + (bytes.byteLength || bytes.length || 0)]);
          if (/\.svg$/i.test(doc.path)) {
            const page = await readTextPages(sessionId, doc.path, controller.signal);
            let text = page.text;
            if (!text) {
              const svgBytes = await readBytesFile(sessionId, doc.path, controller.signal);
              if (svgBytes) text = new TextDecoder('utf-8', { fatal: false }).decode(svgBytes);
            }
            if (cancelled) return;
            const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
            const found = [];
            const nodes = parsed.querySelectorAll('[id], g, path, rect, circle, text, image');
            for (const node of Array.from(nodes)) {
              if (found.length >= 40) break;
              const id = node.getAttribute && node.getAttribute('id');
              const tag = node.tagName ? node.tagName.toLowerCase() : 'node';
              if (!id && tag !== 'g') continue;
              found.push({ key: (id || tag) + '-' + found.length, id, tag });
            }
            setLayers(found);
            devlog('svg-layers', ['count=' + found.length]);
          }
        };
        load().catch((error) => {
          if (cancelled) return;
          setState({ status: 'failed', url: '', error: errText(error) });
          devlog('image-failed', [errText(error)]);
        });
        return () => {
          cancelled = true;
          controller.abort();
          if (objectUrl) revokeObjectUrl(objectUrl);
        };
      }, [doc.path, sessionId]);

      const naturalRect = () => {
        const image = imageRef.current;
        if (!image) return null;
        const rect = image.getBoundingClientRect();
        const factor = image.naturalWidth ? image.naturalWidth / rect.width : 1;
        return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, factor };
      };

      const hexOf = (pixel) =>
        '#' +
        [pixel.r, pixel.g, pixel.b]
          .map((value) => Number(value || 0).toString(16).padStart(2, '0'))
          .join('')
          .toUpperCase();

      // Rasterize the marquee into a PNG blob; both copying and saving use it.
      const cropBlob = async () => {
        const image = imageRef.current;
        const rect = marqueeRef.current;
        const box = naturalRect();
        if (!image || !rect || !box) return null;
        const width = Math.max(1, Math.round(rect.width * box.factor));
        const height = Math.max(1, Math.round(rect.height * box.factor));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) return null;
        context.drawImage(
          image,
          Math.round(rect.left * box.factor),
          Math.round(rect.top * box.factor),
          width,
          height,
          0,
          0,
          width,
          height,
        );
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        return blob ? { blob, width, height } : null;
      };

      const copyCrop = async () => {
        const cropped = await cropBlob();
        if (!cropped) {
          setNotice(t('先框选一块区域'));
          return;
        }
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': cropped.blob })]);
          flash(t('已复制 {width} × {height} 的图像', { width: cropped.width, height: cropped.height }));
        } catch {
          setNotice(t('复制失败：当前环境不允许写剪贴板'));
        }
      };

      // Saving writes next to the source as <name>.crop.png, so the crop is a real
      // file the other tools (and the model) can pick up.
      const saveCrop = async () => {
        const cropped = await cropBlob();
        if (!cropped) {
          setNotice(t('先框选一块区域'));
          return;
        }
        const base64 = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = String(reader.result || '');
            resolve(result.slice(result.indexOf(',') + 1));
          };
          reader.onerror = () => resolve('');
          reader.readAsDataURL(cropped.blob);
        });
        if (!base64) {
          setNotice(t('无法编码图像'));
          return;
        }
        setNotice(t('正在保存…'));
        try {
          const response = await fetch(saveUrl(), {
            method: 'POST',
            mode: 'cors',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              sessionId: store.sessionId,
              path: doc.path.replace(/(\.[^.\/]+)?$/, '.crop.png'),
              content: base64,
              encoding: 'base64',
            }),
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload && payload.error ? payload.error : 'HTTP ' + response.status);
          flash(t('已保存 {width} × {height} 的裁剪', { width: cropped.width, height: cropped.height }));
          setNotice('');
        } catch (error) {
          setNotice(t('保存失败：{error}', { error: errText(error) }));
        }
      };

      // A click on the image either measures (ruler) or records a sample point.
      const onImageClick = (event) => {
        if (!ruler.on) return;
        const box = naturalRect();
        if (!box) return;
        const x = Math.round((event.clientX - box.left) * box.factor);
        const y = Math.round((event.clientY - box.top) * box.factor);
        setRuler({ on: true, points: ruler.points.concat([[x, y]]).slice(-2) });
      };

      const freezeFrame = () => {
        const image = imageRef.current;
        if (!image || !image.naturalWidth) return;
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d');
        if (!context) return;
        try {
          context.drawImage(image, 0, 0);
          setFrozenFrame(canvas.toDataURL('image/png'));
        } catch (error) {
          flash(t('无法冻结动图：{error}', { error: errText(error) }));
        }
      };

      const startSelect = (event) => {
        if (!selecting) return;
        const box = naturalRect();
        if (!box) return;
        event.preventDefault();
        const startX = event.clientX - box.left;
        const startY = event.clientY - box.top;
        const move = (moveEvent) => {
          const currentX = Math.min(box.width, Math.max(0, moveEvent.clientX - box.left));
          const currentY = Math.min(box.height, Math.max(0, moveEvent.clientY - box.top));
          const next = { left: Math.min(startX, currentX), top: Math.min(startY, currentY), width: Math.abs(currentX - startX), height: Math.abs(currentY - startY) };
          marqueeRef.current = next;
          setMarquee(next);
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          const current = marqueeRef.current;
          marqueeRef.current = null;
          setMarquee(null);
          if (current && current.width > 4 && current.height > 4) {
            addMark({
              kind: 'region',
              path: doc.path,
              rect: [
                Math.round(current.left * box.factor),
                Math.round(current.top * box.factor),
                Math.round(current.width * box.factor),
                Math.round(current.height * box.factor),
              ],
            });
          }
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      };

      if (state.status === 'failed') {
        return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法读取图片')), h('div', null, state.error));
      }
      if (state.status !== 'ready') {
        return h('div', { className: 'dshcv-empty' }, h('div', null, state.status === 'loading' ? t('读取中…') : state.error || '……'));
      }

      return h(
        'div',
        { style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
        h(
          'div',
          { style: { display: 'flex', gap: 8, alignItems: 'center', padding: '6px 12px', borderBottom: '1px solid var(--dsw-alias-border-l1)' } },
          h('button', { type: 'button', className: 'dshcv-toggle', 'aria-pressed': selecting ? 'true' : 'false', onClick: () => setSelecting(!selecting) }, selecting ? t('框选中…') : t('框选区域')),
          h('button', { type: 'button', className: 'dshcv-btn', onClick: () => setZoom(Math.max(0.25, zoom - 0.25)) }, '−'),
          h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, Math.round(zoom * 100) + '%'),
          h('button', { type: 'button', className: 'dshcv-btn', onClick: () => setZoom(Math.min(4, zoom + 0.25)) }, '+'),
          h('button', { type: 'button', className: 'dshcv-btn', onClick: () => setZoom(1) }, '1:1'),
          h('button', { type: 'button', className: 'dshcv-btn', onClick: () => setZoom(0.25) }, t('适应')),
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-toggle',
              'aria-pressed': ruler.on ? 'true' : 'false',
              title: t('点两处量像素距离'),
              onClick: () => setRuler({ on: !ruler.on, points: [] }),
            },
            t('标尺'),
          ),
          ruler.points.length === 2
            ? h('span', { className: 'dshcv-msg' }, 'Δ ' + rulerDistance + ' px')
            : null,
          sample
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-btn dshcv-opt',
                  'data-kind': 'quiet',
                  title: t('复制这个颜色的 HEX'),
                  onClick: () => {
                    copyText(hexOf(sample), t('已复制 {value}', { value: hexOf(sample) }));
                  },
                },
                hexOf(sample),
              )
            : h('span', { className: 'dshcv-msg' }, t('Shift 悬停取样')),
          sample
            ? h('span', { className: 'dshcv-msg dshcv-opt2' }, sample.x + ',' + sample.y + ' · a' + (sample.a / 255).toFixed(2))
            : null,
          // Only formats that can animate get a toggle; a static image has nothing
          // to pause, matching the html viewer rule.
          animatedImage && state.status === "ready"
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-btn',
                  title: frozenFrame ? t('继续播放动图') : t('暂停动图（停在当前帧）'),
                  'aria-pressed': Boolean(frozenFrame),
                  onClick: () => (frozenFrame ? setFrozenFrame(null) : freezeFrame()),
                },
                frozenFrame ? t('播放') : t('暂停'),
              )
            : null,
          marquee
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-btn',
                  title: t('把框选区域复制为 PNG'),
                  onClick: () => copyCrop(),
                },
                t('复制区域'),
              )
            : null,
          marquee
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-btn',
                  title: t('把框选区域保存为 <文件名>.crop.png'),
                  onClick: () => saveCrop(),
                },
                t('保存区域'),
              )
            : null,
          notice ? h('span', { className: 'dshcv-msg' }, notice) : null,
          layers.length ? h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, t('{count} 个 SVG 图层', { count: layers.length })) : null,
        ),
        h(
          'div',
          { className: 'dshcv-scroll', style: { position: 'relative' }, ref: attachScroll },
          h(
            'div',
            {
              style: { position: 'relative', display: 'inline-block', transform: 'scale(' + zoom + ')', transformOrigin: 'top left', cursor: selecting ? 'crosshair' : 'default' },
              onPointerDown: startSelect,
            },
            h('img', {
              ref: imageRef,
              src: frozenFrame || state.url,
              alt: doc.path,
              style: { display: 'block', maxWidth: '100%', userSelect: 'none' },
              draggable: false,
              onMouseMove: onSample,
              onClick: onImageClick,
            }),
            ruler.points.length === 2
              ? h(
                  'svg',
                  {
                    style: {
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      width: '100%',
                      height: '100%',
                      pointerEvents: 'none',
                    },
                  },
                  h('line', {
                    key: 'line',
                    x1: ruler.points[0][0] / displayFactor,
                    y1: ruler.points[0][1] / displayFactor,
                    x2: ruler.points[1][0] / displayFactor,
                    y2: ruler.points[1][1] / displayFactor,
                    stroke: 'var(--dsw-alias-brand-primary)',
                    strokeWidth: 2,
                    strokeDasharray: '6 4',
                  }),
                  ruler.points.map((point, index) =>
                    h('circle', {
                      key: 'p' + index,
                      cx: point[0] / displayFactor,
                      cy: point[1] / displayFactor,
                      r: 4,
                      fill: 'var(--dsw-alias-brand-primary)',
                    }),
                  ),
                )
              : null,
            marquee
              ? h('div', {
                  style: {
                    position: 'absolute',
                    left: marquee.left + 'px',
                    top: marquee.top + 'px',
                    width: marquee.width + 'px',
                    height: marquee.height + 'px',
                    border: '2px solid var(--dsw-alias-brand-primary)',
                    background: 'rgba(47,111,235,.12)',
                    pointerEvents: 'none',
                  },
                })
              : null,
            // Rail hover frames the marked region and dims the rest of the image.
            hoverRegion
              ? h('div', {
                  style: {
                    position: 'absolute',
                    left: hoverRegion.rect[0] / displayFactor + 'px',
                    top: hoverRegion.rect[1] / displayFactor + 'px',
                    width: hoverRegion.rect[2] / displayFactor + 'px',
                    height: hoverRegion.rect[3] / displayFactor + 'px',
                    border: '2px solid var(--dsw-alias-brand-primary)',
                    boxShadow: '0 0 0 9999px rgba(0,0,0,.3)',
                    pointerEvents: 'none',
                  },
                })
              : null,
          ),
        ),
        layers.length
          ? h(
              'div',
              { style: { maxHeight: 140, overflow: 'auto', borderTop: '1px solid var(--dsw-alias-border-l1)', padding: '6px 12px' } },
              layers.map((layer) =>
                h(
                  'button',
                  {
                    key: layer.key,
                    type: 'button',
                    className: 'dshcv-chip',
                    style: { marginRight: 6, marginBottom: 6 },
                    title: layer.id ? '#' + layer.id : layer.tag,
                    onClick: () =>
                      addMark({
                        kind: 'layer',
                        path: doc.path,
                        selector: layer.id ? '#' + layer.id : layer.tag,
                        quote: layer.tag,
                      }),
                  },
                  layer.id ? '#' + layer.id : '<' + layer.tag + '>',
                ),
              ),
            )
          : null,
      );
    }
