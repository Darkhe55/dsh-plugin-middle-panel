
    // ---- persistence ----
    // Every mark edit used to stringify the whole state and block the main thread on a
    // localStorage write. Under rapid annotation (or streamed tool output causing many
    // mutations) that became O(n) work per keystroke, so writes are now trailing-debounced,
    // merged into a single task, skipped when nothing changed, and bounded on failure.
    const PERSIST_QUIET_MS = 350;
    const PERSIST_MAX_WAIT_MS = 2500;
    const PERSIST_MAX_RETRIES = 3;
    // Restoring is guarded separately: parsing a huge string on the main thread is the
    // same freeze we just removed from the write path.
    const PERSIST_RESTORE_LIMIT = 4 * 1024 * 1024;
    const markLimit = { max: 5000 };
    const persistMetrics = {
      revision: 0,
      writes: 0,
      skipped: 0,
      coalesced: 0,
      serializedBytes: 0,
      stringifyDurationMs: 0,
      writeDurationMs: 0,
      pending: false,
      lastError: '',
      retryCount: 0,
    };
    let persistTimer = null;
    let persistQueuedAt = 0;
    let persistDigest = '';
    let persistErrorAt = 0;
    const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
    // FNV-1a over the serialized text plus its length: two numbers instead of holding a
    // second multi-megabyte copy of the state just to compare it.
    const digestOf = (text) => {
      let hash = 0x811c9dc5;
      for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193) >>> 0;
      }
      return hash.toString(36) + ':' + text.length;
    };

    const persistSnapshot = () => ({
      docs: store.docs,
      activeId: store.activeId,
      marks: store.marks,
      seq: store.seq,
      split: splitState(),
      splitFocus: store.splitFocus,
    });

    // One stringify, one comparison, one write — or none of them.
    const writePersisted = () => {
      if (!store.sessionId) return;
      let text;
      const stringifyAt = clock();
      try {
        text = JSON.stringify(persistSnapshot());
      } catch (error) {
        persistMetrics.lastError = 'stringify: ' + errText(error);
        devlog('persist-failed', [persistMetrics.lastError]);
        return;
      }
      persistMetrics.stringifyDurationMs = Math.round(clock() - stringifyAt);
      const digest = digestOf(text);
      if (digest === persistDigest) {
        // Nothing observable changed; do not touch storage.
        persistMetrics.skipped += 1;
        return;
      }
      const writeAt = clock();
      try {
        localStorage.setItem(storageKey(), text);
        // Only a small digest is retained; keeping the serialized copy around doubled the
        // memory of every save for nothing.
        persistDigest = digest;
        persistMetrics.revision += 1;
        persistMetrics.writes += 1;
        persistMetrics.serializedBytes = text.length;
        persistMetrics.retryCount = 0;
        persistMetrics.lastError = '';
        persistErrorAt = 0;
      } catch (error) {
        // Keep the in-memory state and the previous stored value; retry a bounded number
        // of times with backoff instead of hammering a full or blocked quota.
        persistMetrics.lastError = errText(error);
        persistMetrics.retryCount += 1;
        persistErrorAt = Date.now();
        devlog('persist-failed', [persistMetrics.lastError, 'retry=' + persistMetrics.retryCount]);
        if (persistMetrics.retryCount <= PERSIST_MAX_RETRIES) {
          const backoff = 500 * Math.pow(2, persistMetrics.retryCount - 1);
          if (persistTimer) clearTimeout(persistTimer);
          persistMetrics.pending = true;
          persistTimer = setTimeout(() => {
            persistTimer = null;
            persistMetrics.pending = false;
            writePersisted();
          }, backoff);
        }
      } finally {
        persistMetrics.writeDurationMs = Math.round(clock() - writeAt);
      }
    };

    const flushPersist = () => {
      if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      persistMetrics.pending = false;
      persistQueuedAt = 0;
      writePersisted();
    };

    // Trailing debounce with a ceiling, so a steady stream of edits still lands within
    // a couple of seconds instead of only after it stops.
    const persist = () => {
      persistMetrics.coalesced += 1;
      if (!store.sessionId) return;
      const now = Date.now();
      if (!persistQueuedAt) persistQueuedAt = now;
      const waited = now - persistQueuedAt;
      const delay = Math.max(0, Math.min(PERSIST_QUIET_MS, PERSIST_MAX_WAIT_MS - waited));
      if (persistTimer) clearTimeout(persistTimer);
      persistMetrics.pending = true;
      persistTimer = setTimeout(() => {
        persistTimer = null;
        persistMetrics.pending = false;
        persistQueuedAt = 0;
        writePersisted();
      }, delay);
    };

    // A tab that is being hidden or closed must not lose the last edit. The handlers are
    // installed once per window: a hot reload or a second injection would otherwise stack
    // another pair on top and flush several times per event.
    const lifecycle = { installed: false, target: null, onPageHide: null, onVisibility: null };
    const installLifecycle = () => {
      if (lifecycle.installed) return false;
      if (typeof window === 'undefined' || !window.addEventListener) return false;
      lifecycle.onPageHide = () => {
        flushPersist();
        meshCacheClear('pagehide');
      };
      lifecycle.onVisibility = () => {
        if (typeof document === 'undefined') return;
        if (document.visibilityState === 'hidden') flushPersist();
      };
      window.addEventListener('pagehide', lifecycle.onPageHide);
      if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('visibilitychange', lifecycle.onVisibility);
      }
      lifecycle.target = window;
      lifecycle.installed = true;
      return true;
    };
    const uninstallLifecycle = () => {
      if (!lifecycle.installed) return false;
      try {
        window.removeEventListener('pagehide', lifecycle.onPageHide);
        if (typeof document !== 'undefined' && document.removeEventListener) {
          document.removeEventListener('visibilitychange', lifecycle.onVisibility);
        }
      } catch {
        /* the page is going away */
      }
      lifecycle.installed = false;
      lifecycle.target = null;
      return true;
    };
    installLifecycle();

    // Bounded schema checks: a corrupted or hand-edited entry must not abort startup,
    // and an oversized one must be reported instead of parsed on the main thread.
    const restoreBounds = { docs: 200, marks: markLimit.max, quote: 4000, path: 1024, note: 20000 };

    // Counters only — no paths, no mark text. Enough to see pressure building up, which
    // is what the debug toggle and the thresholds below report.
    const resourceReport = () => ({
      docs: store.docs.length,
      marks: store.marks.length,
      fileVersions: fileVersions.size,
      autoOpened: autoOpened.size,
      persist: {
        revision: persistMetrics.revision,
        writes: persistMetrics.writes,
        skipped: persistMetrics.skipped,
        coalesced: persistMetrics.coalesced,
        serializedBytes: persistMetrics.serializedBytes,
        stringifyDurationMs: persistMetrics.stringifyDurationMs,
        writeDurationMs: persistMetrics.writeDurationMs,
        pending: persistMetrics.pending,
        retryCount: persistMetrics.retryCount,
        lastError: persistMetrics.lastError,
      },
      relocation: {
        runs: relocationMetrics.runs,
        scannedTriangles: relocationMetrics.scannedTriangles,
        totalTriangles: relocationMetrics.totalTriangles,
        elapsedMs: relocationMetrics.elapsedMs,
        cancelled: relocationMetrics.cancelled,
        matched: relocationMetrics.matched,
        lastSliceMs: relocationMetrics.lastSliceMs,
      },
      storageIssue: Boolean(store.storageIssue),
      meshCache: meshCacheReport(),
      // 模型预算与最近一次结果：真实文件测试时直接看这里，不用猜是哪条限额拦下的。
      modelBudget: typeof modelBudgetReport === 'function' ? modelBudgetReport() : null,
      active: {
        modelTasks: counters.modelTasks,
        analysisTasks: counters.analysisTasks,
        relocationTasks: counters.relocationTasks,
        objectUrls: counters.objectUrls,
        pdfTasks: counters.pdfTasks,
        observers: counters.observers,
        raf: counters.rafs,
        webglContexts: counters.webglContexts,
        canvasBackingPixels: counters.canvasPixels,
      },
    });
    // Soft ceilings: report once when crossed, and refuse new heavy work rather than
    // letting a long session degrade until something else breaks.
    const pressure = { docsWarn: 12, docsHard: 24, marksWarn: 1500, marksHard: markLimit.max, once: new Set() };
    const noteOnce = (key, message) => {
      if (pressure.once.has(key)) return;
      pressure.once.add(key);
      devlog('pressure', [key, message]);
    };
    const pressureState = () => {
      const docs = store.docs.length;
      const marks = store.marks.length;
      if (marks >= pressure.marksWarn) noteOnce('marks-warn', String(marks));
      if (docs >= pressure.docsWarn) noteOnce('docs-warn', String(docs));
      return {
        docs,
        marks,
        docsHard: docs >= pressure.docsHard,
        docsWarn: docs >= pressure.docsWarn,
        marksHard: marks >= pressure.marksHard,
        marksWarn: marks >= pressure.marksWarn,
      };
    };
    const restoreIssue = (rawLength) => {
      store.storageIssue = t('本地状态过大（{kb} KB），已跳过加载以免卡顿。原有数据未被删除，请先导出或清理后再打开面板。', {
        kb: Math.round(rawLength / 1024),
      });
      devlog('restore-too-large', [String(rawLength)]);
    };

    // Debug builds expose the counters so a manual verification can read them from the
    // console instead of guessing: __dshCanvasReport(). Off unless dsh.canvas.debug is set.
    if (devlogState.on && typeof window !== 'undefined') {
      try {
        window.__dshCanvasReport = () => resourceReport();
        window.__dshCanvasClearMeshCache = () => meshCacheClear('manual');
      } catch {
        /* a frozen window is fine */
      }
    }

    // Heal state saved by earlier builds: one tab per file, one number per spot.
    const dedupeDocs = (docs) => {
      const kept = [];
      for (const doc of docs) {
        if (!doc || typeof doc.path !== 'string') continue;
        if (kept.some((existing) => sameFile(existing.path, doc.path))) continue;
        kept.push(doc);
      }
      return kept;
    };
    const dedupeMarks = (marks) => {
      const kept = [];
      for (const mark of marks) {
        if (!mark || typeof mark.path !== 'string') continue;
        if (kept.some((existing) => sameLocator(existing, mark))) continue;
        kept.push(mark);
      }
      return kept;
    };

    const restore = () => {
      if (store.restored || !store.sessionId) return;
      store.restored = true;
      try {
        const raw = localStorage.getItem(storageKey());
        if (!raw) return;
        // Check the size before parsing: a multi-megabyte string is the freeze we avoid.
        if (raw.length > PERSIST_RESTORE_LIMIT) {
          restoreIssue(raw.length);
          return;
        }
        const data = JSON.parse(raw);
        // Schema validation, not truncation: anything that fails a type check is dropped,
        // but a list that merely exceeds the soft bound is loaded whole and reported.
        const docsOk = Array.isArray(data.docs) ? data.docs.filter((doc) => doc && typeof doc.path === 'string' && doc.path.length <= restoreBounds.path) : [];
        const marksOk = Array.isArray(data.marks)
          ? data.marks.filter(
              (mark) =>
                mark &&
                typeof mark.path === 'string' &&
                mark.path.length <= restoreBounds.path &&
                (!mark.quote || String(mark.quote).length <= restoreBounds.quote) &&
                (!mark.note || String(mark.note).length <= restoreBounds.note),
            )
          : [];
        if (Array.isArray(data.docs) && docsOk.length === data.docs.length) store.docs = dedupeDocs(docsOk);
        else store.docs = dedupeDocs(docsOk);
        store.marks = dedupeMarks(marksOk);
        if (docsOk.length > restoreBounds.docs) {
          store.storageIssue = t('打开的文档较多（{count} 个），可能影响性能；可关闭部分标签。', { count: docsOk.length });
        }
        if (marksOk.length > restoreBounds.marks) {
          store.storageIssue = t('标注数量已超过上限（{count}/{max}），仍全部保留，但不会再新增。', { count: marksOk.length, max: restoreBounds.marks });
        }
        if (typeof data.activeId === 'string') store.activeId = data.activeId;
      if (data.split && typeof data.split === 'object') {
        store.split = {
          on: Boolean(data.split.on),
          secondId: typeof data.split.secondId === 'string' ? data.split.secondId : null,
          ratio: Math.min(0.8, Math.max(0.2, Number(data.split.ratio) || 0.5)),
          dir: data.split.dir === 'column' ? 'column' : 'row',
        };
        // A stale second id would leave an empty half behind.
        if (store.split.on && !store.docs.some((doc) => doc.id === store.split.secondId)) {
          store.split = { on: false, secondId: null, ratio: store.split.ratio, dir: store.split.dir };
        }
      }
      if (data.splitFocus === 'b') store.splitFocus = 'b';
        const highest = store.marks.reduce((max, mark) => Math.max(max, Number(mark.n) || 0), 0);
        store.seq = Math.max(Number(data.seq) || 0, highest);
        if (!store.docs.some((doc) => doc.id === store.activeId)) store.activeId = store.docs.length ? store.docs[0].id : undefined;
        devlog('restored', ['docs=' + store.docs.length, 'marks=' + store.marks.length]);
      } catch (error) {
        devlog('restore-failed', [errText(error)]);
      }
    };

    const fileKind = (path) => {
      const match = /\.([a-z0-9]+)$/i.exec(String(path || ''));
      const ext = match ? match[1].toLowerCase() : '';
      if (['html', 'htm', 'xhtml'].includes(ext)) return 'html';
      if (['md', 'markdown'].includes(ext)) return 'markdown';
      if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'apng'].includes(ext)) return 'image';
if (['mp4', 'm4v', 'webm', 'ogv', 'ogg', 'mov', 'avi', 'mkv', 'wmv', 'flv', 'mpg', 'mpeg', '3gp', 'ts', 'mts', 'm2ts'].includes(ext)) return 'video';
      if (ext === 'pdf') return 'pdf';
      if (['stl', 'obj', 'glb', 'gltf', 'ply', 'off', 'noff', 'coff', 'cnoff', '3mf', 'dae'].includes(ext)) return 'model';
      if (ext === 'dxf') return 'cad';
      if (['psd', 'ai', 'sketch', 'xd', 'fig', 'eps', 'afdesign'].includes(ext)) return 'design';
      if (['step', 'stp', 'iges', 'igs', 'dwg', 'fbx', '3ds', 'blend', 'skp', 'sldprt', 'ipt'].includes(ext)) return 'unsupported';
      if (['docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt', 'odt', 'ods', 'odp'].includes(ext)) return 'office';
      if (['csv', 'tsv'].includes(ext)) return 'sheet';
      return 'text';
    };

    // A 14px glyph per kind so a list row can be read at a glance: the page frame says
    // "this is a file", and the mark inside it carries the type colour that people
    // already associate with that format. Marks are tagged MARK; the frame stays in the
    // theme colour so the colours sit on one neutral shape instead of twelve.
    const PAGE = ['M4.1 2.6h5.1l3.2 3.2v7.6H4.1z', 'M9.2 2.7v3.1h3.2'];
    const MARK = 'mark';
    const ICON_SHAPES = {
      folder: [
        ['path', { d: 'M2.1 5.1a1.1 1.1 0 0 1 1.1-1.1h2.4l1.2 1.5h5a1.1 1.1 0 0 1 1.1 1.1v5.1a1.1 1.1 0 0 1-1.1 1.1H3.2a1.1 1.1 0 0 1-1.1-1.1V5.1z' }, MARK],
      ],
      text: [
        ['path', { d: PAGE[0] }],
        ['path', { d: PAGE[1] }],
        ['path', { d: 'M6 8.9h4' }, MARK],
        ['path', { d: 'M6 11.1h2.6' }, MARK],
      ],
      markdown: [
        ['path', { d: PAGE[0] }],
        ['path', { d: PAGE[1] }],
        ['path', { d: 'M5.7 8.4l1.6 1.9 1.6-1.9' }, MARK],
      ],
      html: [
        ['path', { d: PAGE[0] }],
        ['path', { d: PAGE[1] }],
        ['path', { d: 'M6.9 9.1 5.5 10.6l1.4 1.5' }, MARK],
        ['path', { d: 'M9.4 9.1l1.4 1.5-1.4 1.5' }, MARK],
      ],
      pdf: [
        ['path', { d: PAGE[0] }],
        ['path', { d: PAGE[1] }],
        ['path', { d: 'M5.9 8.7h4.3' }, MARK],
        ['path', { d: 'M5.9 11.2h2.1' }, MARK],
        ['path', { d: 'M9.4 10.6v1.4' }, MARK],
      ],
      office: [
        ['path', { d: PAGE[0] }],
        ['path', { d: PAGE[1] }],
        ['path', { d: 'M5.8 8.6h4.4v3.8H5.8z' }, MARK],
        ['path', { d: 'M5.8 10.5h4.4' }, MARK],
      ],
      sheet: [
        ['path', { d: PAGE[0] }],
        ['path', { d: PAGE[1] }],
        ['path', { d: 'M5.8 8.6h4.4v3.8H5.8z' }, MARK],
        ['path', { d: 'M8 8.6v3.8' }, MARK],
      ],
      image: [
        ['rect', { x: '2.6', y: '3.6', width: '10.8', height: '8.8', rx: '1.1' }, MARK],
        ['circle', { cx: '6', cy: '6.6', r: '1' }, MARK],
        ['path', { d: 'M3.4 11.5l2.6-2.9 1.9 2 1.3-1.3 2.4 2.2' }, MARK],
      ],
      video: [
        ['rect', { x: '2.6', y: '3.9', width: '10.8', height: '8.2', rx: '1.6' }, MARK],
        ['path', { d: 'M6.8 6.4l2.7 1.7-2.7 1.7z' }, MARK],
      ],
      model: [
        ['path', { d: 'M8 2.6l4.5 2.4v5.4L8 13.4 3.5 10.4V5z' }, MARK],
        ['path', { d: 'M3.5 5L8 7.4l4.5-2.4' }, MARK],
        ['path', { d: 'M8 7.4v6' }, MARK],
      ],
      cad: [
        ['path', { d: 'M3.2 12.7h9.5V3.4z' }, MARK],
        ['path', { d: 'M5.6 10.3h2.4' }, MARK],
        ['path', { d: 'M8.6 12.7v-2.4' }, MARK],
      ],
      design: [
        ['path', { d: 'M8 2.9a5.1 5.1 0 1 0 0 10.2c.9 0 1.2-.6 1.2-1.2 0-.9.7-1.2 1.4-1.2h.9a1.6 1.6 0 0 0 1.6-1.6A5.1 5.1 0 0 0 8 2.9z' }, MARK],
        ['circle', { cx: '6.1', cy: '6.6', r: '.7' }, MARK],
        ['circle', { cx: '9.4', cy: '6.2', r: '.7' }, MARK],
      ],
      unsupported: [
        ['path', { d: PAGE[0] }],
        ['path', { d: PAGE[1] }],
        // 问号比斜线更直白：这条是「不知道/打不开」，不是「禁止」
        ['path', { d: 'M6.7 9.3c0-1 .8-1.6 1.7-1.6 1 0 1.7.6 1.7 1.5 0 1.2-1.6 1.3-1.6 2.4' }, MARK],
        ['circle', { cx: '8.5', cy: '12.6', r: '.55', fill: 'currentColor', stroke: 'none' }, MARK],
      ],
    };

    // Mid-tone hues: they carry on a white sheet and on a dark one, and they follow the
    // colours these formats already use elsewhere (PDF red, HTML orange, Word blue,
    // Excel green). Text stays neutral so ordinary files do not compete for attention.
    const ICON_COLORS = {
      folder: '#c08a2e',
      text: '#8a8f98',
      markdown: '#2f7bd6',
      html: '#d9553a',
      pdf: '#cf3d33',
      office: '#2b6cb0',
      sheet: '#2f8f5b',
      image: '#8a5cd6',
      video: '#c94a86',
      model: '#1f96a4',
      cad: '#b8791f',
      design: '#b8449a',
      unsupported: '#a4791f',
    };

    const fileIcon = (kind, isDir) => {
      const key = isDir ? 'folder' : kind;
      const shapes = ICON_SHAPES[key] || ICON_SHAPES.text;
      const accent = ICON_COLORS[key] || ICON_COLORS.text;
      return h(
        'svg',
        {
          className: 'dshcv-rowicon',
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.25,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        shapes.map(([tag, props, role], index) => {
          const merged = Object.assign({ key: tag + index }, props);
          if (role === MARK) {
            // The mark carries the type colour; a filled dot has to follow it too.
            merged.stroke = accent;
            if (merged.fill === 'currentColor') merged.fill = accent;
          }
          return h(tag, merged);
        }),
      );
    };

    const resolveView = (requested, path) =>
      !requested || requested === 'auto' ? fileKind(path) : requested;

    const findMark = (id) => store.marks.find((mark) => mark.id === id);

    // The same spot keeps its number: marking it again only refreshes the quote.
    const sameLocator = (left, right) => {
      if (left.kind !== right.kind || !sameFile(left.path, right.path)) return false;
      if (left.kind === 'text') return Boolean(left.lines && right.lines) && left.lines[0] === right.lines[0] && left.lines[1] === right.lines[1];
      if (left.kind === 'element' || left.kind === 'layer') return left.selector === right.selector;
      if (left.kind === 'paragraph') return left.paragraph === right.paragraph;

    // A clip mark is the same spot when both ends land within a fifth of a second.
      if (left.kind === 'video') {
        return Math.abs(Number(left.start) - Number(right.start)) <= 0.2 && Math.abs(Number(left.end) - Number(right.end)) <= 0.2;
      }
      // A generic pick: page, cell, slide, triangle, layer or pixel, identified by
      // its human-readable locator.
      if (left.kind === 'spot') return left.label === right.label;
      if (left.kind === 'region') {
        // A text mark is identified by its quote too: two different quotes can share one
        // line box, and collapsing them would silently drop the second mark.
        if (left.text || right.text) {
          if (String(left.quote || '') !== String(right.quote || '')) return false;
        }
        if (Boolean(left.norm) !== Boolean(right.norm)) return false;
        if (left.norm && Number(left.page || 0) !== Number(right.page || 0)) return false;
        const a = left.rect || [];
        const b = right.rect || [];
        // Normalised rectangles (0..1) need a proportional tolerance; pixels use 2px.
        const tolerance = left.norm ? 0.01 : 2;
        return (
          a.length === b.length &&
          a.every((value, index) => Math.abs(Number(value) - Number(b[index])) <= tolerance)
        );
      }
      return false;
    };

    const upsertMark = (mark) => {
      const existing = store.marks.find((candidate) => sameLocator(candidate, mark));
      if (existing) {
        mutate({
          marks: store.marks.map((candidate) =>
            candidate.id === existing.id ? Object.assign({}, candidate, { quote: mark.quote || candidate.quote }) : candidate,
          ),
        });
        persist();
        devlog('mark-reused', ['n=' + existing.n]);
        return existing.n;
      }
      // At the ceiling new marks are refused with a visible reason. Existing marks are
      // never dropped to make room: losing a user's annotation is worse than saying no.
      if (store.marks.length >= markLimit.max) {
        store.storageIssue = t('标注数量已达上限（{max}），本次没有新增。请先导出或清理一部分。', { max: markLimit.max });
        notify();
        devlog('mark-limit', [String(store.marks.length)]);
        return 0;
      }
      // Numbers stay dense: they follow the marks that exist, so a cleared or
      // restored list always continues from what is actually on screen.
      const highest = store.marks.reduce((max, candidate) => Math.max(max, Number(candidate.n) || 0), 0);
      const n = highest + 1;
      const created = Object.assign({ id: 'm' + Date.now().toString(36) + n, n, note: '' }, mark);
      mutate({ marks: store.marks.concat(created), seq: n });
      persist();
      devlog('mark-added', ['n=' + n, 'kind=' + created.kind]);
      return n;
    };
