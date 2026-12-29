
    // ---------------- design files ----------------
    // PSD: read the flattened composite at the end of the file (raw or RLE), so a
    // quick look works without a full layer engine. .sketch / .xd are zip+JSON,
    // so their structure and copy can be listed. A .ai that carries a PDF
    // compatibility stream opens in the PDF viewer.
    const unpackBits = (data, offset, expected) => {
      const out = new Uint8Array(expected);
      let written = 0;
      let cursor = offset;
      while (written < expected && cursor < data.length) {
        const header = data[cursor];
        cursor += 1;
        if (header < 128) {
          const count = header + 1;
          for (let index = 0; index < count && written < expected; index += 1) out[written++] = data[cursor + index];
          cursor += count;
        } else if (header > 128) {
          const count = 257 - header;
          const value = data[cursor];
          cursor += 1;
          for (let index = 0; index < count && written < expected; index += 1) out[written++] = value;
        }
      }
      return out;
    };

    const parsePsd = async (bytes, options) => {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (bytes.length < 26 || view.getUint32(0, false) !== 0x38425053) throw new Error(t('不是有效的 PSD 文件'));
      const channels = view.getUint16(12, false);
      const height = view.getUint32(14, false);
      const width = view.getUint32(18, false);
      const depth = view.getUint16(22, false);
      const mode = view.getUint16(24, false);
      if (depth !== 8) throw new Error(t('仅支持 8 位/通道的 PSD（当前 {depth} 位）', { depth }));
      if (![1, 3].includes(mode)) throw new Error(t('仅支持 RGB / 灰度 PSD（当前色彩模式 {mode}）', { mode }));
      if (width * height > 40e6) {
        throw new Error(t('PSD 尺寸 {width}×{height} 过大（超过 4000 万像素），请先缩小后再导出', { width, height }));
      }
      let offset = 26;
      offset += 4 + view.getUint32(offset, false);
      offset += 4 + view.getUint32(offset, false);
      offset += 4 + view.getUint32(offset, false);
      const compression = view.getUint16(offset, false);
      offset += 2;
      const plane = width * height;
      const planes = [];
      if (compression === 0) {
        for (let channel = 0; channel < channels; channel += 1) {
          planes.push(bytes.subarray(offset + channel * plane, offset + channel * plane + plane));
        }
      } else if (compression === 1) {
        const rows = height * channels;
        const counts = [];
        for (let row = 0; row < rows; row += 1) counts.push(view.getUint16(offset + row * 2, false));
        let cursor = offset + rows * 2;
        for (let channel = 0; channel < channels; channel += 1) {
          const data = new Uint8Array(plane);
          for (let row = 0; row < height; row += 1) {
            const count = counts[channel * height + row];
            data.set(unpackBits(bytes, cursor, width), row * width);
            cursor += count;
            if (row % 512 === 511) {
              checkAbort(options);
              reportProgress(options, (channel * height + row) / (channels * height));
              await yieldFrame();
            }
          }
          planes.push(data);
        }
      } else {
        throw new Error(t('不支持的 PSD 压缩方式：{mode}', { mode: compression }));
      }
      const rgba = new Uint8ClampedArray(plane * 4);
      for (let index = 0; index < plane; index += 1) {
        const red = planes[0] ? planes[0][index] : 0;
        const green = mode === 3 && planes[1] ? planes[1][index] : red;
        const blue = mode === 3 && planes[2] ? planes[2][index] : red;
        const alpha = planes[3] ? planes[3][index] : 255;
        rgba[index * 4] = red;
        rgba[index * 4 + 1] = green;
        rgba[index * 4 + 2] = blue;
        rgba[index * 4 + 3] = mode === 3 ? alpha : red;
      }
      return { width, height, rgba, channels };
    };

    const sketchOutline = async (zip) => {
      const pages = zip.entries.map((entry) => entry.name).filter((name) => /^(pages|artboards)\/.*\.json$/.test(name));
      const found = [];
      for (const name of pages.slice(0, 20)) {
        try {
          const json = JSON.parse(await zip.text(name));
          const walk = (node, depth) => {
            if (!node || typeof node !== 'object' || depth > 6) return;
            const label = node.name || (node.attributedString && node.attributedString.string) || '';
            if (label && String(label).trim()) found.push({ path: name, label: String(label).trim().slice(0, 120) });
            for (const key of ['layers', 'children']) {
              if (Array.isArray(node[key])) for (const child of node[key]) walk(child, depth + 1);
            }
          };
          walk(json, 0);
        } catch {
          /* a page that does not parse is skipped */
        }
      }
      return found;
    };

    const xdOutline = async (zip) => {
      const entry = zip.entries.find((candidate) => /graphicContent\.agc$/.test(candidate.name));
      if (!entry) return [];
      const json = JSON.parse(new TextDecoder('utf-8', { fatal: false }).decode(await zip.read(entry)));
      const found = [];
      const walk = (node, depth) => {
        if (!node || typeof node !== 'object' || depth > 8) return;
        if (node.name || node.label) found.push({ path: 'artboards', label: String(node.name || node.label).slice(0, 120) });
        if (node.text && node.text.rawText) found.push({ path: 'text', label: String(node.text.rawText).slice(0, 120) });
        for (const key of ['children', 'artboards', 'resources']) {
          if (Array.isArray(node[key])) for (const child of node[key]) walk(child, depth + 1);
        }
      };
      walk(json, 0);
      return found;
    };

    function DesignDoc(props) {
      const { doc, sessionId } = props;
      const [state, setState] = React.useState({ status: 'idle', error: '', mode: '', bitmap: null, outline: [], info: '' });
      const canvasRef = React.useRef(null);
      const hoverSpot = useHoverMark(doc.path);
      const hoverPixel = hoverSpot && hoverSpot.kind === 'spot' && Array.isArray(hoverSpot.pixel) ? hoverSpot.pixel : null;
      const psdCanvas = canvasRef.current;
      const pixelFactor = state.bitmap && psdCanvas && psdCanvas.clientWidth ? state.bitmap.width / psdCanvas.clientWidth : 1;

      React.useEffect(() => {
        if (!sessionId) return undefined;
        const controller = new AbortController();
        let cancelled = false;
        // The .ai branch hands a blob URL to the viewer; the effect owns it and revokes
        // it on switch or unmount, since nothing else can free it.
        let aiUrl = '';
        setState({ status: 'loading', error: '', mode: '', bitmap: null, outline: [], info: '' });
        const match = /\.([a-z0-9]+)$/i.exec(doc.path);
        const extension = match ? match[1].toLowerCase() : '';
        readBytesFile(sessionId, doc.path, controller.signal)
          .then(async (bytes) => {
            if (cancelled || !bytes) return;
            if (extension === 'psd') {
              const bitmap = await parsePsd(bytes, { signal: controller.signal });
              if (cancelled) return;
              setState({
                status: 'ready',
                error: '',
                mode: 'bitmap',
                bitmap,
                outline: [],
                info: t('{width} × {height} · 合成图 · {channels} 通道', { width: bitmap.width, height: bitmap.height, channels: bitmap.channels }),
              });
              return;
            }
            if (extension === 'ai') {
              const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 5));
              if (head !== '%PDF-') {
                throw new Error(t('该 .ai 不含 PDF 兼容数据（可能是纯 EPS），请另存为 PDF 后再预览'));
              }
              const url = createObjectUrl(new Blob([bytes], { type: 'application/pdf' }));
              if (cancelled) {
                // The effect already ran its cleanup; nobody else would free this URL.
                revokeObjectUrl(url);
                return;
              }
              aiUrl = url;
              setState({ status: 'ready', error: '', mode: 'pdf', bitmap: null, outline: [], info: url });
              return;
            }
            if (extension === 'sketch' || extension === 'xd') {
              const zip = await openZip(bytes);
              if (cancelled) return;
              const outline = extension === 'sketch' ? await sketchOutline(zip) : await xdOutline(zip);
              if (cancelled) return;
              setState({ status: 'ready', error: '', mode: 'outline', bitmap: null, outline, info: t('{count} 个图层/文本', { count: outline.length }) });
              return;
            }
            throw new Error(t('该设计格式是私有封装，暂不支持解析，请导出为 PNG / PDF / .psd'));
          })
          .catch((error) => {
            if (!cancelled) setState({ status: 'failed', error: errText(error), mode: '', bitmap: null, outline: [], info: '' });
          });
        return () => {
          cancelled = true;
          controller.abort();
          if (aiUrl) {
            revokeObjectUrl(aiUrl);
            aiUrl = '';
          }
        };
      }, [doc.path, sessionId]);

      React.useEffect(() => {
        if (state.mode !== 'bitmap' || !state.bitmap) return undefined;
        const canvas = canvasRef.current;
        if (!canvas) return undefined;
        const { width, height, rgba } = state.bitmap;
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) return undefined;
        const image = new ImageData(rgba, width, height);
        context.putImageData(image, 0, 0);
        return undefined;
      }, [state.mode, state.bitmap]);

      if (state.status === 'failed') return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法预览该设计文件')), h('div', null, state.error));
      if (state.status !== 'ready') return h('div', { className: 'dshcv-empty' }, h('div', null, t('解析设计文件…')));
      const header = h('div', { className: 'dshcv-tools' }, h('span', { className: 'dshcv-msg' }, state.info));
      if (state.mode === 'bitmap') {
        return h(
          'div',
          { style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
          header,
          h(
            'div',
            { className: 'dshcv-canvaswrap' },
            h(
              'div',
              { style: { position: 'relative', display: 'inline-block' } },
              h('canvas', {
                ref: canvasRef,
                className: 'dshcv-bitmap',
                style: { cursor: 'crosshair' },
                onClick: (event) => {
                  const bitmap = state.bitmap;
                  if (!bitmap) return;
                  const rect = event.currentTarget.getBoundingClientRect();
                  const x = Math.round(((event.clientX - rect.left) / Math.max(1, rect.width)) * bitmap.width);
                  const y = Math.round(((event.clientY - rect.top) / Math.max(1, rect.height)) * bitmap.height);
                  if (x < 0 || y < 0 || x >= bitmap.width || y >= bitmap.height) return;
                  const at = (y * bitmap.width + x) * 4;
                  const red = bitmap.rgba[at];
                  const green = bitmap.rgba[at + 1];
                  const blue = bitmap.rgba[at + 2];
                  addMark({
                    kind: 'spot',
                    path: doc.path,
                    label: t('像素 ({x}, {y})', { x, y }),
                    quote: 'rgb(' + red + ', ' + green + ', ' + blue + ')',
                    pixel: [x, y],
                  });
                },
              }),
              hoverPixel
                ? h('div', {
                    style: {
                      position: 'absolute',
                      left: hoverPixel[0] / pixelFactor + 'px',
                      top: hoverPixel[1] / pixelFactor + 'px',
                      width: '16px',
                      height: '16px',
                      marginLeft: '-8px',
                      marginTop: '-8px',
                      border: '2px solid var(--dsw-alias-brand-primary)',
                      borderRadius: '50%',
                      boxShadow: '0 0 0 9999px rgba(0,0,0,.3)',
                      pointerEvents: 'none',
                    },
                  })
                : null,
            ),
          ),
        );
      }
      if (state.mode === 'pdf') {
        // A PDF-compatible .ai gets the full PDF viewer, not a bare embed: that is
        // where page navigation and the page/doc mark buttons live.
        return h(PdfDoc, { doc, sessionId });
      }
      return h(
        'div',
        { className: 'dshcv-docwrap' },
        header,
        state.outline.length
          ? h(
              'ul',
              { className: 'dshcv-outline' },
              state.outline.slice(0, 400).map((item, index) =>
                h(
                  'li',
                  {
                    key: index,
                    className:
                      hoverSpot && hoverSpot.kind === 'spot'
                        ? hoverSpot.outlineIndex === index
                          ? 'dshcv-spot'
                          : 'dshcv-dim'
                        : undefined,
                    style: { cursor: 'pointer' },
                    title: t('点击标注这一项'),
                    onClick: () =>
                      addMark({ kind: 'spot', path: doc.path, label: item.label, quote: item.path, outlineIndex: index }),
                  },
                  h('span', { className: 'dshcv-tcaption' }, item.path),
                  ' ',
                  item.label,
                ),
              ),
            )
          : h('div', { className: 'dshcv-msg' }, t('没有解析到图层或文本')),
      );
    }
