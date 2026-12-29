

    // ---------------- cad drawings: dxf entities in, svg out ----------------
    const parseDxf = (text) => {
      const lines = String(text || '').split(/\r\n|\r|\n/);
      const pairs = [];
      for (let index = 0; index + 1 < lines.length; index += 2) {
        pairs.push([lines[index].trim(), lines[index + 1]]);
      }
      const entities = [];
      let inEntities = false;
      let current = null;
      for (const [code, rawValue] of pairs) {
        const value = String(rawValue || '').trim();
        if (code === '0') {
          if (current && current.type) entities.push(current);
          current = value === 'ENTITIES' ? null : { type: value, values: [] };
          inEntities = value === 'ENTITIES';
          if (value === 'ENDSEC') {
            inEntities = false;
            current = null;
          }
          continue;
        }
        if (current && value !== '') {
          if (code === '8') current.layer = rawValue;
          current.values.push([code, rawValue]);
        }
      }
      if (current && current.type) entities.push(current);
      return entities.filter((entity) => ['LINE', 'LWPOLYLINE', 'POLYLINE', 'CIRCLE', 'ARC', 'TEXT', 'MTEXT', 'POINT', 'SOLID'].includes(entity.type));
    };

    const dxfToShapes = (entities) => {
      const shapes = [];
      const layerOf = (entity) => (entity.layer && String(entity.layer).trim()) || '0';
      const numbers = (entity) => entity.values.filter(([code]) => code === '10' || code === '20' || code === '11' || code === '21' || code === '40' || code === '50' || code === '51' || code === '42');
      const first = (entity, code) => {
        const hit = entity.values.find(([candidate]) => candidate === code);
        return hit ? Number(hit[1]) : 0;
      };
      for (const entity of entities) {
        const before = shapes.length;
        if (entity.type === 'LINE') {
          shapes.push({ kind: 'line', a: [first(entity, '10'), first(entity, '20')], b: [first(entity, '11'), first(entity, '21')] });
        } else if (entity.type === 'CIRCLE' || entity.type === 'ARC') {
          const center = [first(entity, '10'), first(entity, '20')];
          const radius = first(entity, '40');
          if (entity.type === 'CIRCLE') {
            shapes.push({ kind: 'circle', center, radius });
          } else {
            shapes.push({ kind: 'arc', center, radius, start: first(entity, '50'), end: first(entity, '51') });
          }
        } else if (entity.type === 'LWPOLYLINE') {
          const points = [];
          let pendingX = null;
          for (const [code, raw] of entity.values) {
            if (code === '10') pendingX = Number(raw);
            else if (code === '20' && pendingX !== null) {
              points.push([pendingX, Number(raw)]);
              pendingX = null;
            }
          }
          if (points.length) shapes.push({ kind: 'polyline', points, closed: (first(entity, '70') & 1) === 1 });
        } else if (entity.type === 'TEXT' || entity.type === 'MTEXT') {
          const label = entity.values
            .filter(([code]) => code === '1' || code === '3')
            .map(([, raw]) => raw)
            .join(' ')
            .trim();
          if (label) shapes.push({ kind: 'text', at: [first(entity, '10'), first(entity, '20')], label, height: first(entity, '40') || 2.5 });
        } else if (entity.type === 'POINT') {
          shapes.push({ kind: 'point', at: [first(entity, '10'), first(entity, '20')] });
        }
        for (let index = before; index < shapes.length; index += 1) shapes[index].layer = layerOf(entity);
        void numbers;
      }
      return shapes;
    };

    function CadDoc(props) {
      const { doc, sessionId } = props;
      const [state, setState] = React.useState({ status: 'idle', error: '', shapes: [], info: '' });
      const [zoom, setZoom] = React.useState({ scale: 1, panX: 0, panY: 0 });
      const [hidden, setHidden] = React.useState(() => new Set());
      const wrapRef = React.useRef(null);
      const dragRef = React.useRef(null);
      const hoverShape = useHoverMark(doc.path);

      React.useEffect(() => {
        if (!sessionId) return undefined;
        const controller = new AbortController();
        let cancelled = false;
        readTextPages(sessionId, doc.path, controller.signal, 40)
          .then((page) => {
            if (cancelled) return;
            const entities = parseDxf(page.text);
            const shapes = dxfToShapes(entities);
            setState({ status: 'ready', error: '', shapes, info: t('{entities} 个实体 · {shapes} 个可绘制元素', { entities: entities.length, shapes: shapes.length }) });
          })
          .catch((error) => {
            if (!cancelled) setState({ status: 'failed', error: errText(error), shapes: [], info: '' });
          });
        return () => {
          cancelled = true;
          controller.abort();
        };
      }, [doc.path, sessionId]);

      const extents = React.useMemo(() => {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        const visit = (x, y) => {
          if (!Number.isFinite(x) || !Number.isFinite(y)) return;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        };
        for (const shape of state.shapes) {
          if (shape.points) for (const [x, y] of shape.points) visit(x, y);
          if (shape.a) visit(shape.a[0], shape.a[1]);
          if (shape.b) visit(shape.b[0], shape.b[1]);
          if (shape.center) {
            visit(shape.center[0] - shape.radius, shape.center[1] - shape.radius);
            visit(shape.center[0] + shape.radius, shape.center[1] + shape.radius);
          }
          if (shape.at) visit(shape.at[0], shape.at[1]);
        }
        if (!Number.isFinite(minX)) return { x: -1, y: -1, width: 2, height: 2 };
        const pad = Math.max((maxX - minX) * 0.05, (maxY - minY) * 0.05, 1);
        return { x: minX - pad, y: -maxY - pad, width: Math.max(maxX - minX + pad * 2, 1e-3), height: Math.max(maxY - minY + pad * 2, 1e-3) };
      }, [state.shapes]);

      const layers = React.useMemo(() => {
        const found = [];
        for (const shape of state.shapes) {
          const layer = shape.layer || '0';
          if (!found.includes(layer)) found.push(layer);
        }
        return found;
      }, [state.shapes]);

      const fit = () => setZoom({ scale: 1, panX: 0, panY: 0 });

      const renderShape = (shape, index) => {
        if (shape.kind === 'line') {
          return h('line', { key: index, x1: shape.a[0], y1: -shape.a[1], x2: shape.b[0], y2: -shape.b[1] });
        }
        if (shape.kind === 'polyline') {
          const points = shape.points.map(([x, y]) => x + ',' + -y).join(' ');
          return shape.closed ? h('polygon', { key: index, points }) : h('polyline', { key: index, points });
        }
        if (shape.kind === 'circle') {
          return h('circle', { key: index, cx: shape.center[0], cy: -shape.center[1], r: shape.radius });
        }
        if (shape.kind === 'arc') {
          const sweep = (((shape.end - shape.start) % 360) + 360) % 360 || 360;
          const startRad = (shape.start * Math.PI) / 180;
          const endRad = ((shape.start + sweep) * Math.PI) / 180;
          const x1 = shape.center[0] + shape.radius * Math.cos(startRad);
          const y1 = -(shape.center[1] + shape.radius * Math.sin(startRad));
          const x2 = shape.center[0] + shape.radius * Math.cos(endRad);
          const y2 = -(shape.center[1] + shape.radius * Math.sin(endRad));
          return h('path', {
            key: index,
            d: 'M ' + x1 + ' ' + y1 + ' A ' + shape.radius + ' ' + shape.radius + ' 0 ' + (sweep > 180 ? 1 : 0) + ' 0 ' + x2 + ' ' + y2,
          });
        }
        if (shape.kind === 'text') {
          return h('text', { key: index, x: shape.at[0], y: -shape.at[1], fontSize: Math.max(shape.height, 1) }, shape.label);
        }
        return h('circle', { key: index, cx: shape.at[0], cy: -shape.at[1], r: 0.6 });
      };

      // Pan and zoom work in drawing units so the cursor stays over its point.
      const toUnits = (pixels, along, box) => (pixels * (along === 'x' ? extents.width : extents.height)) / Math.max(1, box.width || box.height);

      const onPointerDown = (event) => {
        dragRef.current = { x: event.clientX, y: event.clientY };
        if (event.currentTarget && event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId);
      };
      const onPointerMove = (event) => {
        const drag = dragRef.current;
        const box = wrapRef.current ? wrapRef.current.getBoundingClientRect() : null;
        if (!drag || !box) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        dragRef.current = { x: event.clientX, y: event.clientY };
        setZoom((value) => Object.assign({}, value, {
          panX: value.panX - toUnits(dx, 'x', box) / value.scale,
          panY: value.panY - toUnits(dy, 'y', box) / value.scale,
        }));
      };
      const onPointerUp = () => {
        dragRef.current = null;
      };
      const onWheel = (event) => {
        if (!wrapRef.current) return;
        event.preventDefault();
        const box = wrapRef.current.getBoundingClientRect();
        const nx = (event.clientX - box.left) / Math.max(1, box.width) - 0.5;
        const ny = (event.clientY - box.top) / Math.max(1, box.height) - 0.5;
        setZoom((value) => {
          const factor = Math.sign(event.deltaY) > 0 ? 1 / 1.18 : 1.18;
          const scale = Math.max(0.15, Math.min(60, value.scale * factor));
          const ratio = (value.scale / scale) - 1;
          return {
            scale,
            panX: value.panX + nx * extents.width * ratio,
            panY: value.panY + ny * extents.height * ratio,
          };
        });
      };

      if (state.status === 'failed') return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法读取该图纸')), h('div', null, state.error));
      if (state.status !== 'ready') return h('div', { className: 'dshcv-empty' }, h('div', null, t('解析图纸…')));

      const viewBox = [
        extents.x + zoom.panX,
        extents.y + zoom.panY,
        extents.width / zoom.scale,
        extents.height / zoom.scale,
      ];
      const visible = state.shapes.filter((shape) => !hidden.has(shape.layer || '0'));
      return h(
        'div',
        { style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
        h(
          'div',
          { className: 'dshcv-tools' },
          h('span', { className: 'dshcv-msg' }, state.info),
          h('button', { type: 'button', className: 'dshcv-btn', onClick: fit }, t('适应窗口')),
          h('button', { type: 'button', className: 'dshcv-btn', onClick: () => setZoom((value) => Object.assign({}, value, { scale: value.scale * 1.4 })) }, t('放大')),
          h('button', { type: 'button', className: 'dshcv-btn', onClick: () => setZoom((value) => Object.assign({}, value, { scale: Math.max(0.15, value.scale / 1.4) })) }, t('缩小')),
          layers.length > 1
            ? h(
                'span',
                { className: 'dshcv-layers' },
                layers.slice(0, 12).map((layer) =>
                  h(
                    'button',
                    {
                      key: layer,
                      type: 'button',
                      className: 'dshcv-chip',
                      'data-on': hidden.has(layer) ? '0' : '1',
                      title: hidden.has(layer) ? t('显示该图层') : t('隐藏该图层'),
                      onClick: () =>
                        setHidden((value) => {
                          const next = new Set(value);
                          if (next.has(layer)) next.delete(layer);
                          else next.add(layer);
                          return next;
                        }),
                    },
                    layer,
                  ),
                ),
              )
            : null,
        ),
        h(
          'div',
          {
            ref: wrapRef,
            className: 'dshcv-cadwrap',
            onPointerDown,
            onPointerMove,
            onPointerUp,
            onPointerCancel: onPointerUp,
            onWheel,
            onDoubleClick: fit,
          },
          h(
            'svg',
            { viewBox: viewBox.join(' '), preserveAspectRatio: 'xMidYMid meet' },
            visible.map((shape, index) =>
              h(
                'g',
                {
                  key: index,
                  'data-shape': index,
                  className:
                    hoverShape && hoverShape.kind === 'spot'
                      ? hoverShape.shapeIndex === index
                        ? 'dshcv-cadhit'
                        : 'dshcv-dim'
                      : undefined,
                  style: { cursor: 'pointer' },
                  onClick: () =>
                    addMark({
                      kind: 'spot',
                      path: doc.path,
                      label: (shape.layer || '0') + ' · ' + String(shape.kind).toUpperCase(),
                      quote: shape.label || '',
                      shapeIndex: index,
                    }),
                },
                renderShape(shape, index),
              ),
            ),
          ),
        ),
        h('div', { className: 'dshcv-tools' }, h('span', { className: 'dshcv-msg' }, t('拖动平移 · 滚轮朝光标缩放 · 双击适应窗口'))),
      );
    }

    function UnsupportedDoc(props) {
      const { doc } = props;
      const match = /\.([a-z0-9]+)$/i.exec(doc.path);
      const extension = match ? match[1].toUpperCase() : t('该');
      return h(
        'div',
        { className: 'dshcv-empty' },
        h('div', null, t('{extension} 需要专业内核，暂不支持预览', { extension })),
        h('div', null, t('可导出为 .glb / .obj / .stl（三维）或 .dxf（二维图纸）后在面板中查看：')),
        h('code', null, doc.path),
      );
    }
