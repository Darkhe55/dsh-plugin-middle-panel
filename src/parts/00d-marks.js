
    const addTextMark = (path, startLine, endLine, quote, context) => {
      if (!path) return 0;
      const created = {
        kind: 'text',
        path: normalizePath(path),
        lines: [startLine, endLine],
        quote: String(quote || '').slice(0, 1200),
      };
      if (context) created.context = context;
      return upsertMark(created);
    };

    // Marks store line numbers, which drift whenever the file is edited. Each text
    // mark also keeps the text just before and after it, so a moved passage can be
    // found again instead of merely being flagged as stale.
    const similarChars = (left, right) => {
      const a = String(left || '');
      const b = String(right || '');
      let score = 0;
      const limit = Math.min(a.length, b.length);
      for (let index = 0; index < limit; index += 1) {
        if (a[a.length - 1 - index] === b[b.length - 1 - index]) score += 1;
        else break;
      }
      return score;
    };
    const similarCharsForward = (left, right) => {
      const a = String(left || '');
      const b = String(right || '');
      let score = 0;
      const limit = Math.min(a.length, b.length);
      for (let index = 0; index < limit; index += 1) {
        if (a[index] === b[index]) score += 1;
        else break;
      }
      return score;
    };
    const relocateOne = (text, mark) => {
      const needle = String(mark.quote || '').split('\n')[0].trim().slice(0, 80);
      if (!needle) return null;
      const context = mark.context || {};
      let best = { index: -1, score: -1 };
      let from = text.indexOf(needle);
      let guard = 0;
      while (from >= 0 && guard < 200) {
        guard += 1;
        let score = 0;
        // The text before a passage is more discriminating than what follows it.
        if (context.before) score += 2 * similarChars(text.slice(Math.max(0, from - context.before.length), from), context.before);
        if (context.after) score += similarCharsForward(text.slice(from + needle.length, from + needle.length + context.after.length), context.after);
        if (score > best.score) best = { index: from, score };
        if (best.score >= 24) break;
        from = text.indexOf(needle, from + 1);
      }
      return best.index >= 0 ? best : null;
    };
    const relocateMarks = (path, text, version) => {
      if (!text || !version) return;
      const lineOf = (index) => text.slice(0, index).split('\n').length;
      let changed = 0;
      const next = store.marks.map((mark) => {
        if (!sameFile(mark.path, path) || mark.kind !== 'text' || !mark.quote || !mark.context) return mark;
        if (mark.mtimeMs && Math.abs(mark.mtimeMs - version) < 2) return mark;
        const found = relocateOne(text, mark);
        if (!found) return mark;
        const start = lineOf(found.index);
        const span = String(mark.quote).split('\n').length;
        const end = Math.max(start, start + span - 1);
        const already = mark.lines && mark.lines[0] === start && mark.lines[1] === end;
        if (already && Math.abs((mark.mtimeMs || 0) - version) < 2) return mark;
        changed += 1;
        return Object.assign({}, mark, { lines: [start, end], mtimeMs: version, relocated: true });
      });
      if (changed) {
        mutate({ marks: next });
        persist();
        devlog('marks-relocated', ['count=' + changed]);
      }
    };

    // A 3D mark names a face by index, which only holds for the exact export that
    // produced it. The centroid recorded with the mark finds the same face again
    // after a re-export: first at the same index, then by nearest match.
    // A full scan over a large model used to run inside one synchronous loop per mark,
    // which froze the viewer and the conversation for as long as it took. The scan is now
    // sliced, yields between slices, and is cancelled by a generation token; results are
    // committed in one pass at the end, so a cancelled or superseded run changes nothing.
    const relocationMetrics = {
      runs: 0,
      scannedTriangles: 0,
      totalTriangles: 0,
      elapsedMs: 0,
      cancelled: 0,
      matched: 0,
      lastSliceMs: 0,
    };
    const RELOCATE_SLICE_MS = 8;
    const RELOCATE_SLICE_TRIANGLES = 20000;
    let relocationGeneration = 0;

    const relocateSpotMarks = (path, positions, radius, options) => {
      if (!positions || !positions.length) return Promise.resolve(null);
      const total = Math.floor(positions.length / 9);
      if (!total) return Promise.resolve(null);
      const opts = options || {};
      const yieldTo = opts.yieldTo || ((run) => setTimeout(run, 0));
      const nowAt = opts.now || clock;
      const sliceMs = opts.sliceMs || RELOCATE_SLICE_MS;
      const sliceTriangles = opts.sliceTriangles || RELOCATE_SLICE_TRIANGLES;
      const tolerance = Math.max(1e-9, Number(radius || 1) * 0.01);
      const limit = tolerance * tolerance;
      const generation = ++relocationGeneration;
      const signal = opts.signal;
      relocationMetrics.runs += 1;
      count('relocationTasks', 1);
      const cancelledResult = (scanned) => ({
        cancelled: true,
        scannedTriangles: scanned,
        totalTriangles: total,
        elapsedMs: Math.round((opts.now || clock)() - startedAt),
        matched: 0,
      });
      const startedAt = (opts.now || clock)();

      const next = store.marks.slice();
      const targets = [];
      let changed = 0;

      store.marks.forEach((mark, index) => {
        if (!sameFile(mark.path, path) || mark.kind !== 'spot') return;
        if (typeof mark.triangle !== 'number') return;
        if (!Array.isArray(mark.centroid) || mark.centroid.length !== 3) return;
        const centerX = Number(mark.centroid[0]) || 0;
        const centerY = Number(mark.centroid[1]) || 0;
        const centerZ = Number(mark.centroid[2]) || 0;
        if (mark.triangle >= 0 && mark.triangle < total) {
          const base = mark.triangle * 9;
          const dx = (positions[base] + positions[base + 3] + positions[base + 6]) / 3 - centerX;
          const dy = (positions[base + 1] + positions[base + 4] + positions[base + 7]) / 3 - centerY;
          const dz = (positions[base + 2] + positions[base + 5] + positions[base + 8]) / 3 - centerZ;
          if (dx * dx + dy * dy + dz * dz <= limit) {
            // Still on the same face: only the stale flag may need clearing.
            if (mark.spotStale) {
              changed += 1;
              next[index] = Object.assign({}, mark, { spotStale: false });
            }
            return;
          }
        }
        targets.push({ index, centerX, centerY, centerZ, best: -1, bestDistance: Infinity });
      });

      const commit = (summary) => {
        if ((signal && signal.aborted) || generation !== relocationGeneration) {
          return Object.assign({}, summary, { cancelled: true, matched: 0 });
        }
        if (changed) {
          mutate({ marks: next });
          persist();
          devlog('spot-marks-relocated', ['changed=' + changed, 'scanned=' + summary.scannedTriangles]);
        }
        return summary;
      };

      if (!targets.length) {
        count('relocationTasks', -1);
        if (signal && signal.aborted) return Promise.resolve(cancelledResult(0));
        return Promise.resolve(commit({ scannedTriangles: 0, totalTriangles: total, elapsedMs: 0, cancelled: false, matched: 0 }));
      }

      const started = nowAt();
      let scanned = 0;
      let triangle = 0;
      return new Promise((resolve) => {
        const finish = () => {
          for (const target of targets) {
            const mark = store.marks[target.index];
            if (target.best >= 0 && target.bestDistance <= limit * 4) {
              next[target.index] = Object.assign({}, mark, {
                triangle: target.best,
                spotStale: false,
                relocated: true,
              });
              changed += 1;
              relocationMetrics.matched += 1;
            } else if (!mark.spotStale) {
              // No acceptable face: keep the old index and flag it for the user.
              next[target.index] = Object.assign({}, mark, { spotStale: true });
              changed += 1;
            }
          }
          const elapsedMs = Math.round(nowAt() - started);
          relocationMetrics.scannedTriangles = scanned;
          relocationMetrics.totalTriangles = total;
          relocationMetrics.elapsedMs = elapsedMs;
          resolve(commit({ scannedTriangles: scanned, totalTriangles: total, elapsedMs, cancelled: false, matched: relocationMetrics.matched }));
        };

        const step = () => {
          if (signal && signal.aborted) {
            count('relocationTasks', -1);
            relocationMetrics.cancelled += 1;
            resolve(cancelledResult(scanned));
            return;
          }
          if (generation !== relocationGeneration) {
            count('relocationTasks', -1);
            relocationMetrics.cancelled += 1;
            resolve({ scannedTriangles: scanned, totalTriangles: total, elapsedMs: Math.round(nowAt() - started), cancelled: true, matched: 0 });
            return;
          }
          const sliceStart = nowAt();
          let processed = 0;
          while (triangle < total && processed < sliceTriangles && nowAt() - sliceStart < sliceMs) {
            const base = triangle * 9;
            const cx = (positions[base] + positions[base + 3] + positions[base + 6]) / 3;
            const cy = (positions[base + 1] + positions[base + 4] + positions[base + 7]) / 3;
            const cz = (positions[base + 2] + positions[base + 5] + positions[base + 8]) / 3;
            for (const target of targets) {
              const dx = cx - target.centerX;
              const dy = cy - target.centerY;
              const dz = cz - target.centerZ;
              const value = dx * dx + dy * dy + dz * dz;
              if (value < target.bestDistance) {
                target.bestDistance = value;
                target.best = triangle;
              }
            }
            triangle += 1;
            processed += 1;
          }
          scanned += processed;
          relocationMetrics.lastSliceMs = Math.round(nowAt() - sliceStart);
          if (triangle < total) {
            yieldTo(step);
            return;
          }
          finish();
        };

        step();
      });
    };

    const addMark = (partial) => {
      if (!partial || !partial.path) return 0;
      const path = normalizePath(partial.path);
      // Stamp the file version the mark was made against, so a later edit can be
      // reported as "this annotation may have moved" instead of mismarking quietly.
      const known = fileVersionOf(path);
      const stamped = Object.assign({}, partial, { path });
      if (known && !stamped.mtimeMs) stamped.mtimeMs = known;
      return upsertMark(stamped);
    };

    const setMarkNote = (id, note) => {
      mutate({
        marks: store.marks.map((mark) => (mark.id === id ? Object.assign({}, mark, { note }) : mark)),
      });
      persist();
    };

    // Review receipt: a mark keeps its number, but once the change lands in the file
    // the mark can be ticked off instead of deleted, so the trail survives.
    const toggleDone = (id) => {
      mutate({
        marks: store.marks.map((mark) => (mark.id === id ? Object.assign({}, mark, { done: !mark.done }) : mark)),
      });
      persist();
    };
    const pendingMarks = () => store.marks.filter((mark) => !mark.done);

    const removeMark = (id) => {
      mutate({ marks: store.marks.filter((mark) => mark.id !== id) });
      persist();
    };

    const clearMarks = () => {
      mutate({ marks: [], seq: 0 });
      persist();
    };

    // One tool call may carry several deliverables: open them all, then make the
    // first one active so the call still lands on the thing it named first.
    const openDocs = (inputs) => {
      if (!Array.isArray(inputs) || !inputs.length) return '';
      let firstPath = '';
      for (const input of inputs) {
        const target = normalizePath(input && input.path);
        if (!target) continue;
        if (!firstPath) firstPath = target;
        openDoc(input);
      }
      if (firstPath) {
        const target = store.docs.find((doc) => sameFile(doc.path, firstPath));
        if (target && target.id !== store.activeId) mutate({ activeId: target.id });
      }
      return firstPath;
    };

    const openDoc = (input) => {
      const path = normalizePath(input && input.path);
      if (!path) return;
      clearFocusMark();
      const view = resolveView(input && input.view, path);
      // A pending flag that already equals the current session is stale: clear it instead of
      // queueing forever behind a switch that never completed.
      if (store.pendingSession === store.sessionId) store.pendingSession = undefined;
      // A known session that has not been restored yet is restored here: the conversation
      // bridge is the usual entry point, but the panel must not depend on it being mounted.
      if (store.sessionId && !store.restored && !store.pendingSession) restore();
      // The session may not be known yet, or a switch may be in flight; queue every target
      // instead of only the last one, and stamp it with the session it belongs to so a
      // pending tab can never leak into the next session.
      if (!store.sessionId || store.pendingSession) {
        const queue = Array.isArray(store.pendingList) ? store.pendingList : [];
        const belongsTo = store.pendingSession || store.sessionId || '';
        queue.push({ path, view: input && input.view, note: input && input.note, line: input && input.line, session: belongsTo });
        // Bounded: a switch that never resolves must not grow this forever.
        store.pendingList = queue.slice(-20);
        devlog('doc-pending', ['path=' + path, 'session=' + String(belongsTo)]);
        return;
      }
      const existing = store.docs.find((doc) => sameFile(doc.path, path));
      let docs;
      let activeId;
      if (existing) {
        docs = store.docs.map((doc) =>
          doc.id === existing.id
            ? Object.assign({}, doc, { view, note: input && input.note, line: input && input.line })
            : doc,
        );
        activeId = existing.id;
      } else {
        // Heavy previews each hold memory of their own, so there is a ceiling on how many
        // may be open at once. Existing documents are never closed to make room.
        const limit = pressureState();
        if (limit.docsHard) {
          store.storageIssue =
            t('已打开 {count} 个文档，达到同时预览上限（{limit}）。请先关闭一些再打开新文件。', { count: limit.docs, limit: pressure.docsHard });
          notify();
          devlog('doc-limit', [String(limit.docs)]);
          return;
        }
        if (limit.docsWarn) {
          store.storageIssue = t('已打开 {count} 个文档，占用较多内存；建议关闭不用的标签。', { count: limit.docs });
          notify();
        }
        // Drop any stale duplicate tab of the same file (older builds stored them).
        const kept = store.docs.filter((doc) => !sameFile(doc.path, path));
        const id = 'd' + Date.now().toString(36);
        docs = kept.concat({ id, path, view, note: input && input.note, line: input && input.line });
        activeId = id;
      }
      mutate({ docs, activeId });
      persist();
    };

    // Queue items belong to the session they were captured in; only the incoming
    // session's items are drained, the rest stay for when that session comes back.
    const sessionQueueFilter = (queue, session) => {
      const items = Array.isArray(queue) ? queue : [];
      const mine = items.filter((item) => !item || !item.session || item.session === session);
      const rest = items.filter((item) => mine.indexOf(item) === -1);
      return { mine, rest };
    };

    // Switch the store to another session. The order matters: the outgoing session is
    // flushed first (a debounced write must not be lost, and must not be written under the
    // new key), then the new session replaces it, then its snapshot is restored, and only
    // then are queued opens applied.
    const applySessionSwitch = (target) => {
      if (!target || store.sessionId === target) return false;
      flushPersist();
      // The digest is per session: a fresh session must not skip its first write because
      // it happens to serialize like the previous one.
      persistDigest = '';
      store.sessionId = target;
      store.pendingSession = undefined;
      store.docs = [];
      store.activeId = undefined;
      store.marks = [];
      store.hoverId = undefined;
      clearFocusMark();
      store.focusTick = 0;
      store.seq = 0;
      store.restored = false;
      // Meshes are keyed by session, so a switch makes every entry dead weight.
      meshCacheClear('session-switch');
      restore();
      const { mine, rest } = sessionQueueFilter(store.pendingList, target);
      store.pendingList = rest.length ? rest : undefined;
      if (mine.length) {
        devlog('doc-queue', ['session=' + target, 'n=' + mine.length]);
        openDocs(mine);
      }
      return true;
    };

    const atLeastTwoDocs = () => store.docs.length > 1;

    // The split is a view over two documents; the marks stay attached to files.
    const splitState = () => store.split || { on: false, secondId: null, ratio: 0.5, dir: 'row' };
    const secondDoc = () => {
      const state = splitState();
      if (!state.secondId) return null;
      return store.docs.find((doc) => doc.id === state.secondId) || null;
    };
    const setSplit = (patch) => mutate({ split: Object.assign({}, splitState(), patch) });

    const focusDoc = (doc) => {
      if (!doc) return;
      clearFocusMark();
      const state = splitState();
      if (!state.on) {
        mutate({ activeId: doc.id });
        return;
      }
      if (doc.id === store.activeId) {
        mutate({ splitFocus: 'a' });
        return;
      }
      if (doc.id === state.secondId) {
        mutate({ splitFocus: 'b' });
        return;
      }
      // A third tab replaces whichever half is not focused.
      if ((store.splitFocus || 'a') === 'b') {
        mutate({ activeId: doc.id, splitFocus: 'a' });
      } else {
        mutate({ split: Object.assign({}, state, { secondId: doc.id }), splitFocus: 'b' });
      }
    };

    const toggleSplit = () => {
      clearFocusMark();
      const state = splitState();
      if (state.on) {
        mutate({ split: Object.assign({}, state, { on: false, secondId: null }), splitFocus: 'a' });
        return;
      }
      const other = store.docs.find((doc) => doc.id !== store.activeId);
      if (!other) {
        flash(t('再打开一个交付物，就能并排对比'));
        return;
      }
      mutate({ split: Object.assign({}, state, { on: true, secondId: other.id }), splitFocus: 'a' });
    };

    const closeDoc = (id) => {
      clearFocusMark();
      const state = splitState();
      if (state.on && state.secondId === id) {
        const fallback = store.docs.find((doc) => doc.id !== id && doc.id !== store.activeId);
        mutate({
          split: Object.assign({}, state, { on: Boolean(fallback), secondId: fallback ? fallback.id : null }),
          splitFocus: 'a',
        });
        if (fallback) return;
      }
      const docs = store.docs.filter((doc) => doc.id !== id);
      const activeId = store.activeId === id ? (docs.length ? docs[docs.length - 1].id : undefined) : store.activeId;
      mutate({ docs, activeId });
      persist();
    };

    const activateDoc = (id) => {
      if (!id || id === store.activeId) return;
      clearFocusMark();
      mutate({ activeId: id });
      persist();
    };

    const cycleDoc = (delta) => {
      const docs = store.docs;
      if (docs.length < 2) return;
      const index = docs.findIndex((doc) => doc.id === store.activeId);
      const next = ((index < 0 ? 0 : index) + delta + docs.length) % docs.length;
      activateDoc(docs[next].id);
    };

    // Where a mark points, in words. Shared by the outline and the per-mark copy.
    // 00:12.4 — one decimal points at a frame pair without pretending to be exact.
    const formatTime = (value) => {
      const total = Math.max(0, Number(value) || 0);
      // Round first: 9.96 is ten seconds, not "010.0".
      const minutes = Math.floor(total / 60);
      const seconds = Math.round((total - minutes * 60) * 10) / 10;
      return String(minutes).padStart(2, '0') + ':' + (seconds < 10 ? '0' : '') + seconds.toFixed(1);
    };
    const timeLabel = (mark) => formatTime(mark && mark.start) + '–' + formatTime(mark && mark.end);

    // A clip mark jumps back to its moment when clicked.
    const seekVideoMark = (mark) => {
      mutate({ seek: { path: mark.path, time: Number(mark.start) || 0, stamp: Date.now() } });
    };
    const markPlace = (mark) =>
      mark.kind === 'video'
        ? h(
            'button',
            {
              key: 'where',
              type: 'button',
              className: 'dshcv-timecode',
              title: t('跳到这一时刻'),
              onClick: () => seekVideoMark(mark),
            },
            timeLabel(mark) + (Array.isArray(mark.rect) ? t(' · 画面区域') : ''),
          )
        : markWhere(mark);
