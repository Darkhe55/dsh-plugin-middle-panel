
    // ---------------- text viewer ----------------
    // Always same-origin. In the Web UI that is the server itself; in the desktop
    // shell the page is `dsh-app://app`, whose protocol handler forwards every path
    // that is not a static asset straight to the loopback host. Hardcoding
    // `http://127.0.0.1:1296` bypassed that forwarding and broke the moment the
    // server picked another port, which surfaced as "Failed to fetch" after a
    // two-second connect timeout.
    const SAVE_PATH = '/dsh-canvas/save';
    const saveUrl = () => SAVE_PATH;
    const fileUrl = () => '/dsh-canvas/file';
    // Media is streamed, not read: the element asks for byte ranges and the host answers
    // them, so playback and seeking do not depend on the file fitting in memory.
    const mediaUrl = () => '/dsh-canvas/media';
    const openExternalUrl = () => '/dsh-canvas/open-external';

    const openExternally = async (sessionId, path) => {
      if (!sessionId || !path) return false;
      try {
        const response = await fetch(openExternalUrl(), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, path }),
        });
        return Boolean(response && response.ok);
      } catch (error) {
        return false;
      }
    };

    // Preview budgets. A viewer that survives a 500 MB file is worth less than
    // one that says so clearly, so every heavy reader asks for the size first.
    // Reading a large file is fine; editing one inline is not, because the draft,
    // the baseline and every snapshot copy the whole string. So the two limits differ.
    const LIMITS = { model: 64, design: 64, office: 32, pdf: 256, html: 16, sheet: 32, text: 16, video: 256, image: 64 };
    const EDIT_LIMIT = { text: 4 };
    const MB = 1024 * 1024;

    const readFileInfo = async (sessionId, path, signal) => {
      if (!sessionId) return null;
      try {
        const query = new URLSearchParams({ sessionId, path });
        const response = await fetch(fileUrl() + '?' + query.toString(), { signal });
        if (!response.ok) return null;
        const body = await response.json();
        if (!body || typeof body.size !== 'number') return null;
        const info = { size: body.size, mtimeMs: Number(body.mtimeMs) || 0 };
        // Every probe doubles as a version stamp for mark staleness.
        if (info.mtimeMs) noteFileVersion(path, info.mtimeMs);
        return info;
      } catch {
        return null;
      }
    };

    const readFileSize = async (sessionId, path, signal) => {
      const info = await readFileInfo(sessionId, path, signal);
      return info ? info.size : null;
    };

        // Parsed meshes are expensive and tab switching unmounts the viewer, so a byte-budgeted
    // LRU keeps a few around. The budget is deliberately below the old 256 MB: several
    // previews plus a decimated copy used to overlap inside that number.
    const MESH_CACHE_LIMIT = 96 * MB;
    const MESH_CACHE_HARD_LIMIT = 128 * MB;
    const MESH_CACHE_ITEM_LIMIT = 32 * MB;
    const meshCache = new Map();
    const meshCacheStats = { bytes: 0, entries: 0, hits: 0, misses: 0, evictions: 0, skipped: 0 };
    const meshCacheBytesOf = (entry) =>
      (entry.positions ? entry.positions.byteLength : 0) + (entry.colors ? entry.colors.byteLength : 0);
    const meshCacheTouch = (key, entry) => {
      // Re-inserting moves the key to the end of the Map: iteration order is the LRU order.
      meshCache.delete(key);
      meshCache.set(key, entry);
    };
    const meshCacheEvict = (key) => {
      const entry = meshCache.get(key);
      if (!entry) return;
      meshCacheStats.bytes -= entry.size || 0;
      meshCacheStats.entries = meshCache.size - 1;
      meshCache.delete(key);
      meshCacheStats.evictions += 1;
    };
    const meshCacheClear = (reason) => {
      if (!meshCache.size) return 0;
      const released = meshCacheStats.bytes;
      meshCache.clear();
      meshCacheStats.bytes = 0;
      meshCacheStats.entries = 0;
      devlog('mesh-cache-clear', [reason || 'manual', 'bytes=' + released]);
      return released;
    };
    const meshCacheGet = (key) => {
      const entry = meshCache.get(key);
      if (!entry) {
        meshCacheStats.misses += 1;
        return null;
      }
      meshCacheStats.hits += 1;
      entry.lastUsed = Date.now();
      meshCacheTouch(key, entry);
      return entry;
    };
    const meshCacheSet = (key, value) => {
      const size = (value.positions ? value.positions.byteLength : 0) + (value.colors ? value.colors.byteLength : 0);
      // One oversized mesh must not evict everything else for a single hit; it is simply
      // not cached, and the viewer keeps its own live copy.
      if (!size || size > MESH_CACHE_ITEM_LIMIT) {
        meshCacheStats.skipped += 1;
        return false;
      }
      if (meshCache.has(key)) meshCacheEvict(key);
      while (meshCache.size && meshCacheStats.bytes + size > MESH_CACHE_LIMIT) {
        const oldest = meshCache.keys().next().value;
        meshCacheEvict(oldest);
      }
      const entry = { key, size, positions: value.positions, colors: value.colors || null, lastUsed: Date.now() };
      meshCache.set(key, entry);
      meshCacheStats.bytes += size;
      meshCacheStats.entries = meshCache.size;
      return true;
    };
    const meshCacheReport = () => ({
      entries: meshCache.size,
      bytes: meshCacheStats.bytes,
      limit: MESH_CACHE_LIMIT,
      hardLimit: MESH_CACHE_HARD_LIMIT,
      itemLimit: MESH_CACHE_ITEM_LIMIT,
      hits: meshCacheStats.hits,
      misses: meshCacheStats.misses,
      evictions: meshCacheStats.evictions,
      skipped: meshCacheStats.skipped,
    });
    // Memory pressure, page hide and session switches all release the cache; the renderer
    // keeps its own reference to whatever array it is currently drawing.
    const releaseMesh = (key) => meshCacheEvict(key);

// File contents come from the in-process workspace channel; the HTTP route
    // only answers metadata, so nothing here can read arbitrary bytes.

    const assertFits = async (sessionId, path, kind, signal) => {
      const limit = (LIMITS[kind] || 32) * MB;
      const size = await readFileSize(sessionId, path, signal);
      if (size !== null && size > limit) {
        throw new Error(
          kind === 'video'
            ? t('视频 {size} MB，超过预览上限 {limit} MB；请先裁切，或用更低的码率重新导出。', { size: (size / MB).toFixed(1), limit: Math.round(limit / MB) })
            : t('文件 {size} MB，超过预览上限 {limit} MB；请先转换或裁切后再看。', { size: (size / MB).toFixed(1), limit: Math.round(limit / MB) }),
        );
      }
      return size;
    };


    // Chromium exposes ::highlight; without it the row keeps the older wash.
    // Render counters are a debugging aid, not something a reviewer needs to see;
    // they stay hidden unless a GL error appears or the toggle is on.
    const debugState = { on: false };
    try {
      debugState.on = localStorage.getItem('dsh.canvas.debug') === '1';
    } catch {
      /* storage is best effort */
    }
    // Injecting the picker into a preview document is what makes element picking
    // work, but it does run our code inside someone else's page; it can be turned
    // off for HTML that is not trusted.
    const injectState = { on: true };
    try {
      injectState.on = localStorage.getItem('dsh.canvas.injectscript') !== '0';
    } catch {
      /* storage is best effort */
    }
    const injectScriptAllowed = () => injectState.on;
    const toggleInjectScript = () => {
      injectState.on = !injectState.on;
      try {
        localStorage.setItem('dsh.canvas.injectscript', injectState.on ? '1' : '0');
      } catch {
        /* storage is best effort */
      }
      notify();
    };

    const debugRender = () => debugState.on;
    const toggleDebugRender = () => {
      debugState.on = !debugState.on;
      try {
        localStorage.setItem('dsh.canvas.debug', debugState.on ? '1' : '0');
      } catch {
        /* storage is best effort */
      }
      notify();
    };

    const supportsCssHighlights = () =>
      typeof CSS !== 'undefined' && Boolean(CSS.highlights) && typeof Highlight !== 'undefined';

    // Locate the exact characters of a quote inside a container and return a
    // Range. Multi-line quotes are matched by their first and last line, so the
    // highlight covers the whole selection without guessing whitespace between
    // rows (the raw view has no newline characters between line elements).
    const collectTextNodes = (host) => {
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, null);
      const entries = [];
      let flat = '';
      let node = walker.nextNode();
      while (node) {
        let line = 0;
        let element = node.parentElement;
        while (element && element !== host) {
          if (element.dataset && element.dataset.line) {
            line = Number(element.dataset.line) || 0;
            break;
          }
          element = element.parentElement;
        }
        entries.push({ node, start: flat.length, length: (node.nodeValue || '').length, line });
        flat += node.nodeValue || '';
        node = walker.nextNode();
      }
      return { entries, flat };
    };

    // Find one needle, preferring the occurrence closest to a source line.
    const locateNeedle = (entries, needle, preferLine, fromIndex) => {
      if (!needle) return null;
      const matches = [];
      for (const entry of entries) {
        const text = entry.node.nodeValue || '';
        let at = text.indexOf(needle);
        while (at >= 0) {
          matches.push({ entry, offset: at, line: entry.line });
          at = text.indexOf(needle, at + 1);
          if (matches.length > 200) break;
        }
      }
      if (!matches.length) return null;
      const usable = fromIndex === undefined ? matches : matches.filter((match) => match.entry.start >= fromIndex);
      const pool = usable.length ? usable : matches;
      let best = pool[0];
      if (preferLine) {
        let bestDistance = Infinity;
        for (const match of pool) {
          const distance = match.line ? Math.abs(match.line - preferLine) : 999;
          if (distance < bestDistance) {
            bestDistance = distance;
            best = match;
          }
        }
      }
      return best;
    };

    const findQuoteRange = (host, quote, preferLine, endLine) => {
      if (!host || !quote || typeof document === 'undefined') return null;
      const wanted = String(quote)
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      if (!wanted.length) return null;
      const { entries } = collectTextNodes(host);
      if (!entries.length) return null;

      const firstNeedle = wanted[0].slice(0, 120);
      const first = locateNeedle(entries, firstNeedle, preferLine);
      if (!first) return null;

      let last = first;
      let lastNeedle = firstNeedle;
      if (wanted.length > 1) {
        const tail = wanted[wanted.length - 1].slice(-120);
        const tailShort = tail.slice(0, 60);
        const found = locateNeedle(entries, tail, endLine || preferLine, first.entry.start);
        if (found) {
          last = found;
          lastNeedle = tail;
        } else {
          const fallback = locateNeedle(entries, tailShort, endLine || preferLine, first.entry.start);
          if (fallback) {
            last = fallback;
            lastNeedle = tailShort;
          }
        }
      }

      const range = document.createRange();
      try {
        range.setStart(first.entry.node, first.offset);
        range.setEnd(last.entry.node, Math.min(last.entry.length, last.offset + lastNeedle.length));
      } catch {
        return null;
      }
      return range;
    };

    // Line diff for "what changed while I was editing". Common prefix and suffix are
    // trimmed first, then the middle is compared with an LCS; if the middle is too
    // large for the table, it degrades to a block replacement instead of hanging.
    const diffLines = (leftText, rightText, context) => {
      const a = String(leftText == null ? '' : leftText).split('\n');
      const b = String(rightText == null ? '' : rightText).split('\n');
      let start = 0;
      while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
      let endA = a.length - 1;
      let endB = b.length - 1;
      while (endA >= start && endB >= start && a[endA] === b[endB]) {
        endA -= 1;
        endB -= 1;
      }
      const middleA = a.slice(start, endA + 1);
      const middleB = b.slice(start, endB + 1);
      const rows = [];
      for (let index = 0; index < start; index += 1) rows.push({ type: 'same', text: a[index], left: index + 1, right: index + 1 });

      if (middleA.length * middleB.length <= 400000) {
        const width = middleB.length + 1;
        const table = new Uint32Array((middleA.length + 1) * width);
        for (let i = middleA.length - 1; i >= 0; i -= 1) {
          for (let j = middleB.length - 1; j >= 0; j -= 1) {
            table[i * width + j] =
              middleA[i] === middleB[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
          }
        }
        let i = 0;
        let j = 0;
        while (i < middleA.length && j < middleB.length) {
          if (middleA[i] === middleB[j]) {
            rows.push({ type: 'same', text: middleA[i], left: start + i + 1, right: start + j + 1 });
            i += 1;
            j += 1;
          } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
            rows.push({ type: 'del', text: middleA[i], left: start + i + 1 });
            i += 1;
          } else {
            rows.push({ type: 'add', text: middleB[j], right: start + j + 1 });
            j += 1;
          }
        }
        while (i < middleA.length) {
          rows.push({ type: 'del', text: middleA[i], left: start + i + 1 });
          i += 1;
        }
        while (j < middleB.length) {
          rows.push({ type: 'add', text: middleB[j], right: start + j + 1 });
          j += 1;
        }
      } else {
        middleA.forEach((text, index) => rows.push({ type: 'del', text, left: start + index + 1 }));
        middleB.forEach((text, index) => rows.push({ type: 'add', text, right: start + index + 1 }));
      }
      for (let index = endA + 1; index < a.length; index += 1) {
        rows.push({ type: 'same', text: a[index], left: index + 1, right: index + (b.length - a.length) + 1 });
      }

      // Keep only the interesting band: context lines around a change, gaps elsewhere.
      const keep = Math.max(1, Number(context) || 3);
      const changed = rows.map((row, index) => (row.type === 'same' ? -1 : index)).filter((index) => index >= 0);
      if (!changed.length) return { rows: [], added: 0, removed: 0, firstChange: 0 };
      const first = Math.max(0, changed[0] - keep);
      const last = Math.min(rows.length - 1, changed[changed.length - 1] + keep);
      const trimmed = [];
      let gap = false;
      for (let index = first; index <= last; index += 1) {
        const row = rows[index];
        const near = changed.some((at) => Math.abs(at - index) <= keep);
        if (row.type === 'same' && !near) {
          if (!gap) trimmed.push({ type: 'gap', text: '…' });
          gap = true;
          continue;
        }
        gap = false;
        trimmed.push(row);
      }
      return {
        rows: trimmed,
        added: rows.filter((row) => row.type === 'add').length,
        removed: rows.filter((row) => row.type === 'del').length,
        firstChange: changed[0] + 1,
      };
    };

    // Side-by-side is overkill for a review panel: one column with -/+ rows reads
    // better at half width.
    const DiffView = (props) => {
      const diff = React.useMemo(() => diffLines(props.left, props.right, 3), [props.left, props.right]);
      return h(
        'div',
        { className: 'dshcv-diff' },
        h(
          'div',
          { className: 'dshcv-difhead' },
          h('span', null, props.title || t('差异')),
          h('span', { className: 'dshcv-msg' }, '+' + diff.added + ' / -' + diff.removed),
          h('span', { className: 'dshcv-spacer' }),
          viewerButton( { onClick: props.onClose }, t('关闭')),
        ),
        diff.rows.length
          ? h(
              'div',
              { className: 'dshcv-diffbody' },
              diff.rows.map((row, index) =>
                h(
                  'div',
                  { key: index, className: 'dshcv-difrow dshcv-dif-' + row.type },
                  h('span', { className: 'dshcv-difnum' }, row.type === 'add' ? '' : String(row.left || '')),
                  h('span', { className: 'dshcv-difnum' }, row.type === 'del' ? '' : String(row.right || '')),
                  h('span', { className: 'dshcv-difsign' }, row.type === 'add' ? '+' : row.type === 'del' ? '-' : row.type === 'gap' ? '⋯' : ' '),
                  h('span', { className: 'dshcv-diftext' }, row.text || ' '),
                ),
              ),
            )
          : h('div', { className: 'dshcv-msg', style: { padding: '10px 12px' } }, t('两边内容一致')),
      );
    };

    function TextDoc(props) {
      const { doc, sessionId } = props;
      const [state, setState] = React.useState({ status: 'idle', text: '', absolutePath: '', version: undefined, size: 0, error: '' });
      const [picked, setPicked] = React.useState(null);
      const [editing, setEditing] = React.useState(false);
      const [pageBudget, setPageBudget] = React.useState(12);
      const hovered = useHoverMark(doc.path);
      const hoverLines =
        hovered && hovered.kind === 'text' && hovered.lines ? { from: hovered.lines[0], to: hovered.lines[1] } : null;
      const [draft, setDraft] = React.useState('');
      const [saving, setSaving] = React.useState(false);
      const [message, setMessage] = React.useState('');
      const [conflict, setConflict] = React.useState(null);
      const [reloadTick, setReloadTick] = React.useState(0);
      // Editing safety net: the text as it was on disk, plus periodic snapshots so
      // a bad edit can be undone without leaving the editor.
      const [snapshots, setSnapshots] = React.useState([]);
      const [baseline, setBaseline] = React.useState('');
      const [diffState, setDiffState] = React.useState(null);
      const [fontSize, setFontSize] = React.useState(() => {
        const saved = Number(localStorage.getItem('dsh.canvas.fontsize'));
        return saved >= 10 && saved <= 22 ? saved : 12;
      });
      const applyFontSize = (next) => {
        const value = Math.max(10, Math.min(22, next));
        setFontSize(value);
        try {
          localStorage.setItem('dsh.canvas.fontsize', String(value));
        } catch {
          /* storage is best effort */
        }
      };
      const isMarkdown = doc.view === 'markdown';
      const flowLangByExt = doc.view === 'text' ? flowLangOf(doc.path) : '';
      // One detection for the whole document, content first and extension as fallback: the source
      // highlighting, the code card and the flow view all parse with the same language, so a
      // Python file stored as .c reads the same in all three places. A file that reads as code
      // without a known extension gets the flowchart entry, anything else does not.
      const sniffedLang = React.useMemo(() => {
        if (doc.view !== 'text' || state.status !== 'ready' || !state.text) return '';
        return flowDetectLang(String(state.text).split('\n'), doc.path, flowReadLangOverride(doc.path)).lang;
      }, [doc.view, doc.path, state.status, state.text]);
      const flowLang = flowLangByExt || sniffedLang;
      // Code files get a token layer; plain text and markdown source stay as they are.
      const codeLang = doc.view === 'text' ? sniffedLang || codeLangOf(doc.path) : '';
      // What the source view hands to the flow view (the selected lines, else the line at the top
      // of the view), and the line a flow card asked to open in the source.
      const [flowLines, setFlowLines] = React.useState(null);
      const [flowLine, setFlowLine] = React.useState(0);
      const [flowMode, setFlowMode] = React.useState(() => {
        if (!flowLang) return false;
        try {
          return localStorage.getItem('dsh.canvas.codeview.' + pathKey(doc.path)) === 'flow';
        } catch {
          return false;
        }
      });
      // A file whose language is only known after reading still honours the remembered view.
      React.useEffect(() => {
        if (!sniffedLang || flowMode) return;
        try {
          if (localStorage.getItem('dsh.canvas.codeview.' + pathKey(doc.path)) === 'flow') setFlowMode(true);
        } catch {
          /* storage is best effort */
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [sniffedLang]);
      // The line a flow card asked for stays marked for a while, then fades on its own, so the
      // reader never has to click the mark away.
      React.useEffect(() => {
        if (!flowLine) return undefined;
        const timer = setTimeout(() => setFlowLine(0), 8000);
        return () => clearTimeout(timer);
      }, [flowLine]);
      const [rendered, setRendered] = React.useState(isMarkdown);
      const scrollRef = React.useRef(null);
      const editorRef = React.useRef(null);
      const anchorRef = React.useRef(null);

      const lineHeightOf = (node) => {
        if (!node || typeof window === 'undefined') return 19.2;
        try {
          const style = window.getComputedStyle(node);
          const height = parseFloat(style.lineHeight);
          if (height > 0) return height;
          const size = parseFloat(style.fontSize);
          return size > 0 ? size * 1.6 : 19.2;
        } catch (error) {
          return 19.2;
        }
      };

      // Called just before the body switches: records the source line at the top of the
      // viewport (or a scroll ratio when nothing line-tagged is on screen).
      const rememberPosition = () => {
        if (editing) {
          const node = editorRef.current;
          const max = node ? node.scrollHeight - node.clientHeight : 0;
          anchorRef.current = {
            line: node ? Math.round(node.scrollTop / lineHeightOf(node)) + 1 : 1,
            ratio: max > 0 ? node.scrollTop / max : 0,
          };
          return;
        }
        const node = scrollRef.current;
        if (!node) return;
        const top = node.getBoundingClientRect().top;
        const max = node.scrollHeight - node.clientHeight;
        let line = 0;
        const rows = node.querySelectorAll('[data-line]');
        for (let index = 0; index < rows.length; index += 1) {
          const row = rows[index];
          if (row.getBoundingClientRect().bottom < top + 1) continue;
          line = Number(row.getAttribute('data-line')) || 0;
          break;
        }
        anchorRef.current = { line, ratio: max > 0 ? node.scrollTop / max : 0 };
      };

      // After the swap, put the same line back at the top. The layout effect runs after the
      // new body is in the DOM, which is what makes the position stick for both entering and
      // leaving the editor.
      React.useLayoutEffect(() => {
        const anchor = anchorRef.current;
        anchorRef.current = null;
        if (!anchor) return;
        if (editing) {
          const node = editorRef.current;
          if (!node) return;
          if (anchor.line > 1) node.scrollTop = Math.max(0, (anchor.line - 1) * lineHeightOf(node));
          else node.scrollTop = anchor.ratio * Math.max(0, node.scrollHeight - node.clientHeight);
          return;
        }
        const node = scrollRef.current;
        if (!node) return;
        if (anchor.line) {
          const rows = node.querySelectorAll('[data-line]');
          let target = null;
          for (let index = 0; index < rows.length; index += 1) {
            const row = rows[index];
            if ((Number(row.getAttribute('data-line')) || 0) >= anchor.line) {
              target = row;
              break;
            }
          }
          if (target) {
            node.scrollTop += target.getBoundingClientRect().top - node.getBoundingClientRect().top;
            return;
          }
        }
        node.scrollTop = anchor.ratio * Math.max(0, node.scrollHeight - node.clientHeight);
      }, [editing, rendered, flowMode]);

      React.useEffect(() => {
        if (!sessionId) {
          setState({ status: 'idle', text: '', absolutePath: '', version: undefined, error: '', truncated: false });
          return undefined;
        }
        const controller = new AbortController();
        let cancelled = false;
        setState({ status: 'loading', text: '', absolutePath: '', version: undefined, error: '', truncated: false });
        setEditing(false);
        const load = async () => {
          try {
            const info = await readFileInfo(sessionId, doc.path, controller.signal);
            const page = await readTextPages(sessionId, doc.path, controller.signal, pageBudget);
            if (cancelled) return;
            noteFileVersion(doc.path, page.version);
            relocateMarks(doc.path, page.text, Number(page.version) || 0);
            setState({
              status: 'ready',
              text: page.text,
              absolutePath: page.absolutePath,
              version: (info && info.mtimeMs) || page.version,
              size: info ? Number(info.size) || 0 : 0,
              error: '',
              truncated: page.truncated,
            });
          } catch (error) {
            if (cancelled) return;
            setState({ status: 'failed', text: '', absolutePath: '', version: undefined, error: errText(error), truncated: false });
          }
        };
        load();
        return () => {
          cancelled = true;
          controller.abort();
        };
      }, [doc.path, sessionId, pageBudget, reloadTick]);

      // Snapshot the draft once typing pauses, so undo has somewhere to go back to.
      React.useEffect(() => {
        if (!editing) return undefined;
        const timer = setTimeout(() => {
          setSnapshots((list) => {
            if (!list.length || list[list.length - 1] !== draft) {
              const next = list.concat([draft]);
              return next.length > 24 ? next.slice(next.length - 24) : next;
            }
            return list;
          });
        }, 1200);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [draft, editing]);
      React.useEffect(() => {
        if (!message) return undefined;
        const timer = setTimeout(() => setMessage(''), 3000);
        return () => clearTimeout(timer);
      }, [message]);

      const codeLines = React.useMemo(
        () => buildCodeLines(state.text, codeLang),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [state.text, codeLang],
      );

      const lineElements = React.useMemo(() => {
        if (state.status !== 'ready') return [];
        return state.text.split('\n');
      }, [state]);

      const [searchOpen, setSearchOpen] = React.useState(false);
      const [searchQuery, setSearchQuery] = React.useState('');
      const [searchIndex, setSearchIndex] = React.useState(-1);

      // One scan for both the live and the deferred query. The deferred one keeps falling
      // back to the live hits while it has not caught up with a cleared query.
      const findHitLines = (lines, query) => {
        const needle = String(query || '').trim().toLowerCase();
        if (!needle) return [];
        const hits = [];
        for (let index = 0; index < lines.length; index += 1) {
          if (lines[index] && lines[index].toLowerCase().includes(needle)) hits.push(index + 1);
          if (hits.length >= 2000) break;
        }
        return hits;
      };

      const searchHits = React.useMemo(() => findHitLines(lineElements, searchQuery), [lineElements, searchQuery]);

      // Typing stays on the fast path: the query is deferred, so keystrokes are not
      // blocked by highlighting thousands of lines.
      const deferredQuery = React.useDeferredValue(searchQuery);
      const deferredHits = React.useMemo(() => {
        if (!deferredQuery.trim()) return searchHits;
        return findHitLines(lineElements, deferredQuery);
      }, [lineElements, deferredQuery, searchHits]);

      const highlight = (line, query) => {
        const needle = String(query || '').trim();
        if (!needle || !line) return line || ' ';
        const lower = line.toLowerCase();
        const target = needle.toLowerCase();
        const pieces = [];
        let from = 0;
        let at = lower.indexOf(target);
        let guard = 0;
        while (at >= 0 && guard < 200) {
          if (at > from) pieces.push(line.slice(from, at));
          pieces.push(h('mark', { key: 'm' + at + '-' + guard, className: 'dshcv-hit' }, line.slice(at, at + needle.length)));
          from = at + needle.length;
          at = lower.indexOf(target, from);
          guard += 1;
        }
        if (from < line.length) pieces.push(line.slice(from));
        return pieces.length ? pieces : line;
      };

      // Rows are rebuilt only when the content, the search or the spotlight change:
      // a 12-page file is tens of thousands of nodes.
      const hoverFrom = hoverLines ? hoverLines.from : 0;
      const hoverTo = hoverLines ? hoverLines.to : 0;
      const rows = React.useMemo(
        () =>
          lineElements.map((line, index) =>
            h(
              'div',
              {
                key: index,
                className:
                  'dshcv-line' +
                  (deferredHits.includes(index + 1) ? ' dshcv-linehit' : '') +
                  (searchIndex >= 0 && deferredHits[searchIndex] === index + 1 ? ' dshcv-linehitcur' : '') +
                  (hoverFrom
                    ? index + 1 >= hoverFrom && index + 1 <= hoverTo
                      ? supportsCssHighlights()
                        ? ''
                        : ' dshcv-spot'
                      : ' dshcv-dim'
                    : '') +
                  (flowLine === index + 1 ? ' dshcv-flowline' : ''),
                'data-line': index + 1,
              },
              h('span', { className: 'dshcv-num' }, String(index + 1)),
              h('span', { className: 'dshcv-text' + (codeLang ? ' dshcv-code' : '') },
            codeLines && codeLines[index]
              ? codeLines[index].map(([text, cls], tokenIndex) =>
                h('span', { key: tokenIndex, className: cls ? 'dshcv-tok dshcv-tok-' + cls : undefined }, text),
                )
              : highlight(line, deferredQuery),
          ),
            ),
          ),
        [lineElements, deferredHits, searchIndex, deferredQuery, hoverFrom, hoverTo, flowLine],
      );

      // One stepper for the keyboard and the two buttons, so both cannot drift.
      const stepSearch = (delta) => {
        if (!searchHits.length) return;
        setSearchIndex((value) => {
          const size = searchHits.length;
          return (((Math.max(0, value) + delta) % size) + size) % size;
        });
      };

      React.useEffect(() => {
        if (searchIndex < 0 || !searchHits.length) return;
        const line = searchHits[Math.min(searchIndex, searchHits.length - 1)];
        const host = scrollRef.current;
        const node = host && host.querySelector('[data-line="' + line + '"]');
        if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'center' });
      }, [searchIndex, searchHits]);

      // Rail hover covers exactly the marked characters (CSS Highlights), so a long
      // paragraph keeps its context while the quote itself stands out.
      React.useEffect(() => {
        if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return undefined;
        CSS.highlights.delete('dshcv-hover');
        const host = scrollRef.current;
        const mark = hovered;
        if (!host || !mark || mark.kind !== 'text' || !mark.quote) return undefined;
        const range = findQuoteRange(host, mark.quote, mark.lines ? mark.lines[0] : 0);
        if (range) {
          CSS.highlights.set('dshcv-hover', new Highlight(range));
        }
        return () => {
          try {
            CSS.highlights.delete('dshcv-hover');
          } catch {
            /* ignore */
          }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [hovered && hovered.id, rendered]);

      // Rail hover scrolls the marked lines into view, unless following is off.
      React.useEffect(() => {
        const host = scrollRef.current;
        if (!host || !hoverLines || (!followHoverOn() && !(hovered && hovered.focus))) return;
        const node = host.querySelector('[data-line="' + hoverLines.from + '"]');
        if (node && typeof node.scrollIntoView === 'function') {
          node.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [hovered && hovered.id, state.status]);

      React.useEffect(() => {
        const onKey = (event) => {
          if (!ownsKeyboard(event, scrollRef.current)) return;
          if ((event.ctrlKey || event.metaKey) && (event.key === 'f' || event.key === 'F')) {
            event.preventDefault();
            setSearchOpen(true);
            return;
          }
          if (event.key === 'Escape' && searchOpen) {
            setSearchOpen(false);
            setSearchQuery('');
            setSearchIndex(-1);
          }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [searchOpen]);

      const clampNode = (node) => {
        let element = node && node.nodeType === 3 ? node.parentElement : node;
        while (element && !(element.dataset && element.dataset.line)) element = element.parentElement;
        return element && element.dataset && element.dataset.line ? element : null;
      };

      const onMouseUp = () => {
        if (editing) return;
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || !selection.rangeCount) {
          setPicked(null);
          return;
        }
        const range = selection.getRangeAt(0);
        const host = scrollRef.current;
        if (!host || !host.contains(range.commonAncestorContainer)) return;
        const startElement = clampNode(range.startContainer);
        const endElement = clampNode(range.endContainer);
        if (!startElement || !endElement) return;
        // A formula is quoted as its TeX source: that is what the model can act on, and
        // the rendered glyphs are not the text that lives in the file.
        const mathSource = (node) => {
          let element = node && node.nodeType === 3 ? node.parentElement : node;
          while (element && !(element.dataset && element.dataset.tex)) element = element.parentElement;
          return element && element.dataset ? String(element.dataset.tex || '') : '';
        };
        const quote =
          mathSource(range.startContainer) || mathSource(range.endContainer) || String(selection.toString());
        if (!quote.trim()) {
          setPicked(null);
          return;
        }
        const rect = range.getBoundingClientRect();
        setPicked({
          startLine: Number(startElement.dataset.line),
          endLine: Number(endElement.dataset.line),
          quote,
          top: Math.max(8, rect.top),
          left: Math.min(window.innerWidth - 90, Math.max(46, rect.left + rect.width / 2)),
        });
      };

      const commit = () => {
        if (!picked) return;
        // Capture the surrounding text so the mark can be found again after an edit.
        const context = (() => {
          const source = state.text || '';
          const rows = source.split('\n');
          const startLine = Math.max(0, picked.startLine - 1);
          const offset = rows.slice(0, startLine).reduce((sum, row) => sum + row.length + 1, 0);
          const block = rows.slice(startLine, picked.endLine).join('\n');
          return {
            before: source.slice(Math.max(0, offset - 24), offset),
            after: source.slice(offset + block.length, offset + block.length + 24),
          };
        })();
        const number = addTextMark(doc.path, picked.startLine, picked.endLine, picked.quote, context);
        if (number) setMessage(t('已标注为 #{number}', { number }));
        setPicked(null);
        try {
          window.getSelection().removeAllRanges();
        } catch {
          /* ignore */
        }
      };

      const beginEdit = () => {
        const editable = (EDIT_LIMIT[fileKind(doc.path)] || 8) * MB;
        if (state.size && state.size > editable) {
          setMessage(
            t('文件 {size} MB，超过可编辑上限 {limit} MB；可以只读查看，需要修改请用外部编辑器。', {
              size: (state.size / MB).toFixed(1),
              limit: Math.round(editable / MB),
            }),
          );
          anchorRef.current = null;
          return;
        }
        setDraft(state.text);
        setBaseline(state.text);
        setSnapshots([]);
        setDiffState(null);
        setEditing(true);
        setRendered(false);
        setPicked(null);
        setMessage('');
      };

      const cancelEdit = () => {
        setEditing(false);
        setDraft('');
        setDiffState(null);
        setSnapshots([]);
        setMessage('');
      };

      const switchFlowMode = (next, focusLine) => {
        if (editing) cancelEdit();
        if (next) {
          // Source → flow: the flow view opens on the node that covers what the reader had
          // selected, or else the line at the top of the source view.
          rememberPosition();
          const anchor = anchorRef.current;
          const from = picked ? picked.startLine : anchor && anchor.line ? anchor.line : 0;
          setFlowLines(from > 0 ? [from, picked ? picked.endLine : from] : null);
          setPicked(null);
          setFlowLine(0);
        } else if (focusLine > 0) {
          // Flow → source, asked for by a card: open on that line and mark it.
          anchorRef.current = { line: focusLine, ratio: 0 };
          setFlowLine(focusLine);
        }
        setFlowMode(next);
        try {
          localStorage.setItem('dsh.canvas.codeview.' + pathKey(doc.path), next ? 'flow' : 'code');
        } catch {
          /* storage is best effort */
        }
      };

      const save = async (force) => {
        if (!state.absolutePath) {
          setMessage(t('未取得文件绝对路径，无法保存'));
          return;
        }
        setSaving(true);
        setConflict(null);
        if (!state.version && !state.size) setMessage(t('缺少版本信息，本次保存无法检测外部改动'));
        else setMessage(t('保存中…'));
        try {
          const response = await fetch(saveUrl(), {
            method: 'POST',
            mode: 'cors',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              sessionId,
              path: doc.path,
              absolutePath: state.absolutePath,
              content: draft,
              expectedMtime: state.version || 0,
              expectedSize: state.size || 0,
              force: force === true,
            }),
          });
          const payload = await response.json().catch(() => ({}));
          if (response.status === 409) {
            setConflict({ mtimeMs: payload && payload.mtimeMs ? payload.mtimeMs : 0, size: payload && payload.size ? payload.size : 0 });
            setMessage(t('文件已被外部修改'));
            return;
          }
          if (!response.ok) throw new Error(payload && payload.error ? payload.error : 'HTTP ' + response.status);
          const nextVersion = payload && payload.mtimeMs ? payload.mtimeMs : state.version;
          noteFileVersion(doc.path, nextVersion);
          setState(
            Object.assign({}, state, {
              text: draft,
              version: nextVersion,
              size: payload && payload.size ? payload.size : state.size,
            }),
          );
          rememberPosition();
          setEditing(false);
          setMessage(t('已保存'));
        } catch (error) {
          setMessage(netText(error, t('保存')));
        } finally {
          setSaving(false);
        }
      };

      const undoDraft = () => {
        setSnapshots((list) => {
          if (!list.length) {
            setDraft(baseline);
            return list;
          }
          const next = list.slice(0, list.length - 1);
          setDraft(next.length ? next[next.length - 1] : baseline);
          return next;
        });
      };

      const compareWithBaseline = () => {
        setDiffState({ left: baseline, right: draft, title: t('与打开时的内容对比') });
      };

      // Pull the current disk text and diff it against the draft; used from the
      // conflict bar so "overwrite or discard" is not a blind choice.
      const compareWithDisk = async () => {
        try {
          const page = await readTextPages(sessionId, doc.path, undefined, pageBudget);
          setDiffState({ left: page.text || '', right: draft, title: t('磁盘内容 ← → 我的修改') });
        } catch (error) {
          setMessage(t('无法读取磁盘内容：{error}', { error: errText(error) }));
        }
      };

      const reloadFromDisk = () => {
        setConflict(null);
        rememberPosition();
        setEditing(false);
        setMessage(t('已重新读取'));
        setReloadTick((value) => value + 1);
      };

      if (state.status === 'failed') {
        // A tab can outlive its file: the note was renamed, moved or deleted after it was
        // opened. Say so, and offer the only actions that help (retry, close the tab).
        const missing = /no entry|enoent|not found|does not exist|不存在|找不到/i.test(String(state.error || ''));
        return h(
          'div',
          { className: 'dshcv-empty' },
          h('div', null, missing ? t('文件不存在或已被移动') : t('无法读取该文件')),
          h('div', null, state.error || ''),
          missing ? h('div', null, t('标签还指向旧位置；把它关掉即可，不会影响磁盘上的文件。')) : null,
          h(
            'div',
            { style: { display: 'flex', gap: 8, marginTop: 8, justifyContent: 'center' } },
            viewerButton( { onClick: () => setReloadTick((value) => value + 1) }, t('重试')),
            viewerButton( { onClick: () => closeDoc(doc.id) }, t('关闭标签')),
          ),
        );
      }
      if (state.status !== 'ready') {
        return h('div', { className: 'dshcv-empty' }, h('div', null, state.status === 'loading' ? t('读取中…') : state.error || '……'));
      }

      const toolbar = h(
        'div',
        { className: 'dshcv-tools' },
        flowLang
          ? h(
              'button',
              {
                type: 'button',
                className: 'dshcv-btn',
                'aria-pressed': flowMode ? 'true' : 'false',
                onClick: () => switchFlowMode(!flowMode),
              },
              flowMode ? t('源代码') : t('流程图'),
            )
          : null,
        viewerButton(
          {
            onClick: () => {
              // Remember the reading position for both directions of the toggle.
              rememberPosition();
              if (editing) cancelEdit();
              else beginEdit();
            },
          },
          editing ? t('退出编辑') : t('编辑'),
        ),
        isMarkdown
          ? viewerButton(
              {
                title: rendered ? t('显示 Markdown 原文') : t('显示渲染结果'),
                onMouseDown: (event) => event.preventDefault(),
                onClick: () => {
                  rememberPosition();
                  setRendered(!rendered);
                },
              },
              rendered ? t('原文') : t('渲染'),
            )
          : null,
        h('span', { className: 'dshcv-spacer' }),
        searchOpen
          ? h(
              'span',
              { className: 'dshcv-search' },
              h('input', {
                type: 'search',
                className: 'dshcv-searchinput',
                value: searchQuery,
                placeholder: t('查找…'),
                onChange: (event) => {
                  setSearchQuery(event.target.value);
                  setSearchIndex(0);
                },
                onKeyDown: (event) => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  stepSearch(event.shiftKey ? -1 : 1);
                },
              }),
              viewerButton(
                {
                  'data-kind': 'quiet',
                  'data-icon': '1',
                  disabled: !searchHits.length,
                  title: t('上一个匹配（Shift+Enter）'),
                  onClick: () => stepSearch(-1),
                },
                '‹',
              ),
              h(
                'span',
                { className: 'dshcv-msg' },
                searchHits.length ? Math.max(0, searchIndex) + 1 + '/' + searchHits.length : t('无匹配'),
              ),
              viewerButton(
                {
                  'data-kind': 'quiet',
                  'data-icon': '1',
                  disabled: !searchHits.length,
                  title: t('下一个匹配（Enter）'),
                  onClick: () => stepSearch(1),
                },
                '›',
              ),
            )
          : null,
        state.truncated
          ? viewerButton(
              {
                title: t('文件超过一次读取量，点击继续加载'),
                onClick: () => setPageBudget((value) => value + 12),
              },
              t('已截断 · 继续加载'),
            )
          : null,
        message ? h('span', { className: 'dshcv-msg' }, message) : null,
        editing
          ? viewerButton(
              { 'data-kind': 'quiet', title: t('回到上一个快照'), onClick: undoDraft },
              t('撤销'),
            )
          : null,
        editing && draft !== baseline
          ? viewerButton(
              { 'data-kind': 'quiet', title: t('丢弃修改，恢复打开时的内容'), onClick: () => setDraft(baseline) },
              t('回滚'),
            )
          : null,
        editing
          ? viewerButton(
              { className: 'dshcv-btn dshcv-opt', 'data-kind': 'quiet', title: t('与打开时的内容逐行对比'), onClick: compareWithBaseline },
              t('对比'),
            )
          : null,
        editing
          ? viewerButton(
              { 'data-kind': 'primary', disabled: saving, onClick: () => save(false)  },
              saving ? t('保存中…') : t('保存'),
            )
          : null,
      );

      // Save conflict: the file moved on disk while this editor was open.
      const toolbarWithBanner = conflict
        ? h(
            React.Fragment,
            null,
            toolbar,
            h(
              'div',
              { className: 'dshcv-conflict' },
              h(
                'span',
                null,
                t('文件已被外部修改{size}，直接保存会覆盖对方的改动。', { size: conflict.size ? t('（磁盘上 {bytes} 字节）', { bytes: conflict.size.toLocaleString() }) : '' }),
              ),
              viewerButton( { 'data-kind': 'primary', disabled: saving, onClick: () => save(true) }, '仍然覆盖'),
              viewerButton( { onClick: compareWithDisk }, t('查看差异')),
              viewerButton( { onClick: reloadFromDisk }, t('放弃我的修改并重读')),
            ),
          )
        : toolbar;
      const pickButton = picked
        ? viewerButton(
            {
              className: 'dshcv-btn dshcv-pick',
              'data-kind': 'primary',
              style: { top: picked.top, left: picked.left },
              onMouseDown: (event) => event.preventDefault(),
              onClick: commit,
            },
            t('标记 {range}', { range: picked.startLine === picked.endLine ? t('第 {line} 行', { line: picked.startLine }) : t('第 {from}-{to} 行', { from: picked.startLine, to: picked.endLine }) }),
          )
        : null;

      if (flowMode && flowLang) {
        return h(CodeFlowDoc, {
          doc,
          sessionId,
          lang: flowLang,
          focusLines: flowLines,
          onBackToSource: () => switchFlowMode(false),
          onOpenSource: (line) => switchFlowMode(false, line),
        });
      }

      if (diffState) {
        return h(
          React.Fragment,
          null,
          toolbarWithBanner,
          h(DiffView, {
            left: diffState.left,
            right: diffState.right,
            title: diffState.title,
            onClose: () => setDiffState(null),
          }),
        );
      }
      if (isMarkdown && rendered && !editing) {
        return h(
          React.Fragment,
          null,
          toolbarWithBanner,
          h(
            'div',
            { className: 'dshcv-scroll', ref: scrollRef, onMouseUp: onMouseUp, style: { '--dshcv-text-size': fontSize + 'px' } },
            h(MarkdownBody, { text: state.text, hoverFrom: hoverLines && hoverLines.from, hoverTo: hoverLines && hoverLines.to }),
          ),
          pickButton,
        );
      }

      if (editing) {
        return h(
          React.Fragment,
          null,
          toolbarWithBanner,
          h('textarea', {
            ref: editorRef,
            className: 'dshcv-editor',
            value: draft,
            spellCheck: false,
            onChange: (event) => setDraft(event.target.value),
            onKeyDown: (event) => {
              if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
                event.preventDefault();
                save();
              }
            },
          }),
        );
      }


      return h(
        React.Fragment,
        null,
        toolbarWithBanner,
        h(
          'div',
          { className: 'dshcv-scroll', ref: scrollRef, onMouseUp: onMouseUp, style: { '--dshcv-text-size': fontSize + 'px' } },
          h('div', { className: 'dshcv-code' }, rows),
        ),
        picked
          ? pickButton
          : null,
      );
    }
