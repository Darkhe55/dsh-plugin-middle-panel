
    // ---------------- office documents: read the container, show the content ----------------
    // OOXML files are zip containers. Chromium ships DecompressionStream, so the
    // archive opens without a dependency and the XML is read with DOMParser.
    const openZip = async (bytes) => {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let eocd = -1;
      const floor = Math.max(0, bytes.length - 66000);
      for (let index = bytes.length - 22; index >= floor; index -= 1) {
        if (view.getUint32(index, true) === 0x06054b50) {
          eocd = index;
          break;
        }
      }
      if (eocd < 0) throw new Error(t('不是有效的 zip 容器'));
      const count = view.getUint16(eocd + 10, true);
      let cursor = view.getUint32(eocd + 16, true);
      const entries = [];
      for (let index = 0; index < count; index += 1) {
        if (view.getUint32(cursor, true) !== 0x02014b50) break;
        const method = view.getUint16(cursor + 10, true);
        const compressed = view.getUint32(cursor + 20, true);
        const nameLength = view.getUint16(cursor + 28, true);
        const extraLength = view.getUint16(cursor + 30, true);
        const commentLength = view.getUint16(cursor + 32, true);
        const offset = view.getUint32(cursor + 42, true);
        const name = new TextDecoder().decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
        entries.push({ name, method, compressed, offset });
        cursor += 46 + nameLength + extraLength + commentLength;
      }
      const read = async (entry) => {
        const nameLength = view.getUint16(entry.offset + 26, true);
        const extraLength = view.getUint16(entry.offset + 28, true);
        const dataStart = entry.offset + 30 + nameLength + extraLength;
        const data = bytes.subarray(dataStart, dataStart + entry.compressed);
        if (entry.method === 0) return data;
        if (typeof DecompressionStream !== 'function') throw new Error(t('当前运行时不支持解压 zip'));
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      };
      const text = async (name) => {
        const entry = entries.find((candidate) => candidate.name === name);
        if (!entry) return '';
        return new TextDecoder('utf-8', { fatal: false }).decode(await read(entry));
      };
      return { entries, read, text };
    };

    const parseXml = (source) => new DOMParser().parseFromString(String(source || ''), 'application/xml');
    const xmlText = (node) => (node ? node.textContent || '' : '');

    const docxToParagraphs = (xml) => {
      const doc = parseXml(xml);
      return Array.from(doc.getElementsByTagName('w:p')).map((paragraph) => {
        const pieces = Array.from(paragraph.getElementsByTagName('w:t')).map(xmlText);
        const tabs = paragraph.getElementsByTagName('w:tab').length;
        return pieces.join('') + (tabs ? '\t'.repeat(tabs) : '');
      });
    };

    const pptxToSlides = (zip) =>
      zip.entries
        .map((entry) => entry.name)
        .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
        .sort((left, right) => Number(left.replace(/\D+/g, '')) - Number(right.replace(/\D+/g, '')));

    const columnIndex = (reference) => {
      const letters = String(reference || '').replace(/[^A-Z]/g, '');
      let value = 0;
      for (const letter of letters) value = value * 26 + (letter.charCodeAt(0) - 64);
      return Math.max(0, value - 1);
    };

    const xlsxToSheets = async (zip) => {
      const sharedXml = await zip.text('xl/sharedStrings.xml');
      const shared = sharedXml
        ? Array.from(parseXml(sharedXml).getElementsByTagName('si')).map((item) =>
            Array.from(item.getElementsByTagName('t')).map(xmlText).join(''),
          )
        : [];
      let sheetNames = [];
      try {
        const workbook = parseXml(await zip.text('xl/workbook.xml'));
        sheetNames = Array.from(workbook.getElementsByTagName('sheet')).map((sheet) => sheet.getAttribute('name') || '');
      } catch {
        sheetNames = [];
      }
      const sheetEntries = zip.entries
        .map((entry) => entry.name)
        .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
        .sort((left, right) => Number(left.replace(/\D+/g, '')) - Number(right.replace(/\D+/g, '')))
        .slice(0, 3);
      const sheets = [];
      for (let index = 0; index < sheetEntries.length; index += 1) {
        const sheet = parseXml(await zip.text(sheetEntries[index]));
        const rows = [];
        const rowNodes = Array.from(sheet.getElementsByTagName('row')).slice(0, 300);
        for (const rowNode of rowNodes) {
          const cells = [];
          for (const cell of Array.from(rowNode.getElementsByTagName('c')).slice(0, 30)) {
            const reference = cell.getAttribute('r') || '';
            const type = cell.getAttribute('t');
            let value = '';
            if (type === 's') value = shared[Number(xmlText(cell.getElementsByTagName('v')[0]))] || '';
            else if (type === 'inlineStr') value = Array.from(cell.getElementsByTagName('t')).map(xmlText).join('');
            else value = xmlText(cell.getElementsByTagName('v')[0]);
            const at = reference ? columnIndex(reference) : cells.length;
            while (cells.length < at) cells.push('');
            cells[at] = value;
          }
          rows.push(cells);
        }
        sheets.push({ name: sheetNames[index] || t('工作表 {index}', { index: index + 1 }), rows });
      }
      return sheets;
    };

    const parseDelimited = (source, delimiter) => {
      const rows = [];
      let row = [];
      let field = '';
      let quoted = false;
      const text = String(source || '').replace(/\r\n/g, '\n');
      for (let index = 0; index < text.length && rows.length < 300; index += 1) {
        const character = text[index];
        if (quoted) {
          if (character === '"' && text[index + 1] === '"') {
            field += '"';
            index += 1;
          } else if (character === '"') {
            quoted = false;
          } else {
            field += character;
          }
          continue;
        }
        if (character === '"') quoted = true;
        else if (character === delimiter) {
          row.push(field);
          field = '';
        } else if (character === '\n') {
          row.push(field);
          rows.push(row);
          row = [];
          field = '';
        } else field += character;
      }
      if (field || row.length) {
        row.push(field);
        rows.push(row);
      }
      return rows;
    };

    function DataTable(props) {
      const { rows, caption, onPick, sheet, spot } = props;
      const body = rows.slice(0, 200);
      const width = body.reduce((widest, row) => Math.max(widest, row.length), 0);
      const columns = Array.from({ length: width }, (_, index) => index);
      const columnName = (index) => {
        let name = '';
        let value = index + 1;
        while (value > 0) {
          const remainder = (value - 1) % 26;
          name = String.fromCharCode(65 + remainder) + name;
          value = Math.floor((value - 1) / 26);
        }
        return name;
      };
      return h(
        'div',
        { className: 'dshcv-tablewrap', 'data-sheet': sheet || undefined },
        caption ? h('div', { className: 'dshcv-tcaption' }, caption) : null,
        h(
          'table',
          { className: 'dshcv-table' },
          h('thead', null, h('tr', null, columns.map((column) => h('th', { key: 'h' + column }, columnName(column))))),
          h(
            'tbody',
            null,
            body.map((row, rowIndex) =>
              h(
                'tr',
                { key: 'r' + rowIndex },
                columns.map((column) =>
                  h(
                    'td',
                    {
                      key: 'c' + column,
                      title: row[column] || '',
                      'data-row': rowIndex,
                      'data-col': column,
                      className: spot && spot.row === rowIndex && spot.column === column ? 'dshcv-spot' : undefined,
                      style: onPick ? { cursor: 'pointer' } : undefined,
                      onClick: onPick ? () => onPick(rowIndex, column, row[column] || '') : undefined,
                    },
                    row[column] || '',
                  ),
                ),
              ),
            ),
          ),
        ),
        rows.length > body.length ? h('div', { className: 'dshcv-tcaption' }, t('仅显示前 {count} 行', { count: body.length })) : null,
      );
    }

    function OfficeDoc(props) {
      const { doc, sessionId } = props;
      const [state, setState] = React.useState({ status: 'idle', error: '', tables: [], slides: [], paragraphs: [], note: '' });
      const hoverSpot = useHoverMark(doc.path);
      const officeScrollRef = React.useRef(null);
      // Rail hover can bring the target into view; scrolling is not always wanted,
      // so it follows the persisted toggle.
      React.useEffect(() => {
        const host = officeScrollRef.current;
        if (!host || !hoverSpot || (!followHoverOn() && !hoverSpot.focus)) return;
        let node = null;
        if (hoverSpot.kind === 'paragraph' && hoverSpot.paragraph) {
          node = host.querySelector('[data-para="' + hoverSpot.paragraph + '"]');
        } else if (hoverSpot.kind === 'spot' && typeof hoverSpot.slide === 'number') {
          node = host.querySelector('[data-slide="' + (hoverSpot.slide + 1) + '"]');
        } else if (hoverSpot.kind === 'spot' && typeof hoverSpot.row === 'number') {
          node =
            Array.from(host.querySelectorAll('[data-row][data-col]')).find(
              (cell) =>
                Number(cell.dataset.row) === hoverSpot.row &&
                Number(cell.dataset.col) === hoverSpot.column &&
                (!hoverSpot.sheet ||
                  (cell.closest('[data-sheet]') && cell.closest('[data-sheet]').dataset.sheet === hoverSpot.sheet)),
            ) || null;
        }
        if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'center', behavior: 'smooth' });
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [hoverSpot && hoverSpot.id, state.status]);

      React.useEffect(() => {
        if (!sessionId) return undefined;
        const controller = new AbortController();
        let cancelled = false;
        setState({ status: 'loading', error: '', tables: [], slides: [], paragraphs: [], note: '' });
        const match = /\.([a-z0-9]+)$/i.exec(doc.path);
        const extension = match ? match[1].toLowerCase() : '';
        readBytesFile(sessionId, doc.path, controller.signal)
          .then(async (bytes) => {
            if (!bytes) throw new Error(t('读取不到文件内容'));
            if (['doc', 'xls', 'ppt', 'odt', 'ods', 'odp'].includes(extension)) {
              throw new Error(t('旧版 Office / OpenDocument 暂不支持预览，请先另存为 .docx / .xlsx / .pptx'));
            }
            const zip = await openZip(bytes);
            if (extension === 'docx') {
              const paragraphs = docxToParagraphs(await zip.text('word/document.xml'));
              if (cancelled) return;
              setState({ status: 'ready', error: '', tables: [], slides: [], paragraphs, note: t('{count} 段', { count: paragraphs.length }) });
              return;
            }
            if (extension === 'pptx') {
              const slides = [];
              for (const name of pptxToSlides(zip).slice(0, 40)) {
                const xml = parseXml(await zip.text(name));
                const lines = Array.from(xml.getElementsByTagName('a:t')).map(xmlText).filter(Boolean);
                slides.push({ title: lines[0] || '', lines });
              }
              if (cancelled) return;
              setState({ status: 'ready', error: '', tables: [], slides, paragraphs: [], note: t('{count} 页', { count: slides.length }) });
              return;
            }
            const tables = await xlsxToSheets(zip);
            if (cancelled) return;
            setState({ status: 'ready', error: '', tables, slides: [], paragraphs: [], note: t('{count} 个工作表', { count: tables.length }) });
          })
          .catch((error) => {
            if (cancelled) return;
            setState({ status: 'failed', error: errText(error), tables: [], slides: [], paragraphs: [], note: '' });
          });
        return () => {
          cancelled = true;
          controller.abort();
        };
      }, [doc.path, sessionId]);

      if (state.status === 'failed') {
        return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法预览该文档')), h('div', null, state.error));
      }
      if (state.status !== 'ready') {
        return h('div', { className: 'dshcv-empty' }, h('div', null, t('解析文档…')));
      }
      const body = [];
      if (state.paragraphs.length) {
        body.push(
          h(
            'div',
            { className: 'dshcv-doc' },
            state.paragraphs.map((line, index) =>
              h(
                'p',
                {
                  key: 'p' + index,
                  className:
                    (line.trim() ? 'dshcv-docp' : 'dshcv-docblank') +
                    (hoverSpot
                      ? hoverSpot.kind === 'paragraph' && hoverSpot.paragraph === index + 1
                        ? ' dshcv-spot'
                        : ' dshcv-dim'
                      : ''),
                  'data-para': index + 1,
                  title: line.trim() ? t('点击标注这一段') : undefined,
                  onClick: line.trim()
                    ? () => addMark({ kind: 'paragraph', path: doc.path, paragraph: index + 1, quote: line.trim().slice(0, 240) })
                    : undefined,
                },
                line || '\u00a0',
              ),
            ),
          ),
        );
      }
      for (let index = 0; index < state.tables.length; index += 1) {
        const table = state.tables[index];
        body.push(
          h(DataTable, {
            key: 't' + index,
            rows: table.rows,
            caption: table.name,
            sheet: table.name,
            spot: hoverSpot && hoverSpot.kind === 'spot' && hoverSpot.sheet === table.name ? hoverSpot : null,
            onPick: (rowIndex, column, value) =>
              addMark({
                kind: 'spot',
                path: doc.path,
                label: table.name + ' · ' + String.fromCharCode(65 + Math.min(25, column)) + (rowIndex + 1),
                quote: String(value || '').slice(0, 200),
                sheet: table.name,
                row: rowIndex,
                column,
              }),
          }),
        );
      }
      for (let index = 0; index < state.slides.length; index += 1) {
        const slide = state.slides[index];
        body.push(
          h(
            'div',
            {
              key: 's' + index,
              className:
                'dshcv-slide dshcv-docp' +
                (hoverSpot && hoverSpot.kind === 'spot'
                  ? hoverSpot.slide === index
                    ? ' dshcv-spot'
                    : ' dshcv-dim'
                  : ''),
              'data-slide': index + 1,
              title: t('点击标注这一页'),
              onClick: () =>
                addMark({
                  kind: 'spot',
                  path: doc.path,
                  label: t('第 {page} 页', { page: index + 1 }),
                  quote: (slide.title || slide.lines[0] || '').slice(0, 200),
                  slide: index,
                }),
            },
            h('div', { className: 'dshcv-slidehead' }, t('第 {page} 页{title}', { page: index + 1, title: slide.title ? ' · ' + slide.title : '' })),
            slide.lines.map((line, lineIndex) => h('p', { key: 'l' + lineIndex }, line)),
          ),
        );
      }
      return h(
        'div',
        { className: 'dshcv-docwrap', ref: officeScrollRef },
        h('div', { className: 'dshcv-tools' }, h('span', { className: 'dshcv-msg' }, state.note || t('已解析'))),
        ...body,
      );
    }

    function SheetDoc(props) {
      const { doc, sessionId } = props;
      const [state, setState] = React.useState({ status: 'idle', error: '', rows: [] });
      const hoverSpot = useHoverMark(doc.path);
      React.useEffect(() => {
        if (!sessionId) return undefined;
        const controller = new AbortController();
        let cancelled = false;
        readTextPages(sessionId, doc.path, controller.signal)
          .then((page) => {
            if (cancelled) return;
            const delimiter = /\.tsv$/i.test(doc.path) ? '\t' : ',';
            setState({ status: 'ready', error: '', rows: parseDelimited(page.text, delimiter) });
          })
          .catch((error) => {
            if (cancelled) return;
            setState({ status: 'failed', error: errText(error), rows: [] });
          });
        return () => {
          cancelled = true;
          controller.abort();
        };
      }, [doc.path, sessionId]);
      if (state.status === 'failed') return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法读取表格')), h('div', null, state.error));
      if (state.status !== 'ready') return h('div', { className: 'dshcv-empty' }, h('div', null, t('读取中…')));
      return h(
        'div',
        { className: 'dshcv-docwrap' },
        h(DataTable, {
          rows: state.rows,
          caption: t('{count} 行', { count: state.rows.length }),
          spot: hoverSpot && hoverSpot.kind === 'spot' && hoverSpot.sheet === undefined ? hoverSpot : null,
          onPick: (rowIndex, column, value) =>
            addMark({
              kind: 'spot',
              path: doc.path,
              label: String.fromCharCode(65 + Math.min(25, column)) + (rowIndex + 1),
              quote: String(value || '').slice(0, 200),
              row: rowIndex,
              column,
            }),
        }),
      );
    }
