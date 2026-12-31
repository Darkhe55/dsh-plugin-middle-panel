
    // ---- time-sliced work ----
    // Parsing, decimating and measuring a large mesh used to run as one synchronous block.
    // Every heavy pass now goes through this runner: it does real work inside a slice, then
    // yields, and it stops between slices when the caller's AbortSignal fires.
    const SLICE_BUDGET_MS = 8;
    const SLICE_HARD_CAP_MS = 16;
    const sliceNow = () =>
      typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const runSliced = (total, each, options) => {
      const opts = options || {};
      const signal = opts.signal;
      const budgetMs = Math.min(SLICE_HARD_CAP_MS, Math.max(1, opts.budgetMs || SLICE_BUDGET_MS));
      const chunk = Math.max(1, opts.chunk || 4096);
      const yieldTo = opts.yieldTo || ((run) => setTimeout(run, 0));
      const shouldStop = typeof opts.shouldStop === 'function' ? opts.shouldStop : null;
      // Tests inject a clock so slicing can be asserted deterministically, not by luck.
      const nowAt = typeof opts.now === 'function' ? opts.now : sliceNow;
      return new Promise((resolve) => {
        let index = 0;
        let slices = 0;
        let maxSliceMs = 0;
        const finish = (cancelled) => resolve({ cancelled, processed: index, slices, maxSliceMs });
        const step = () => {
          if (signal && signal.aborted) {
            finish(true);
            return;
          }
          if (shouldStop && shouldStop()) {
            finish(false);
            return;
          }
          const started = nowAt();
          while (index < total) {
            const end = Math.min(total, index + chunk);
            each(index, end);
            index = end;
            if (nowAt() - started >= budgetMs) break;
          }
          const spent = nowAt() - started;
          if (spent > maxSliceMs) maxSliceMs = spent;
          slices += 1;
          if (index < total) {
            if (signal && signal.aborted) {
              finish(true);
              return;
            }
            yieldTo(step);
            return;
          }
          finish(false);
        };
        step();
      });
    };

    // Symmetric counters for resources this plugin creates, so resourceReport can show
    // growth instead of guessing. Every increment has a matching decrement site.
    const counters = {
      objectUrls: 0,
      pdfTasks: 0,
      observers: 0,
      rafs: 0,
      webglContexts: 0,
      canvasPixels: 0,
      modelTasks: 0,
      analysisTasks: 0,
      relocationTasks: 0,
    };
    const count = (key, delta) => {
      counters[key] = Math.max(0, (counters[key] || 0) + delta);
      return counters[key];
    };
    const createObjectUrl = (blob) => {
      const url = URL.createObjectURL(blob);
      count('objectUrls', 1);
      return url;
    };
    const revokeObjectUrl = (url) => {
      if (!url) return;
      try {
        URL.revokeObjectURL(url);
      } finally {
        count('objectUrls', -1);
      }
    };

    // Observer and frame helpers: creation and tear-down both go through these, so the
    // counters cannot drift from reality.
    const makeObserver = (Observer, handler) => {
      const observer = new Observer(handler);
      count('observers', 1);
      let closed = false;
      return {
        observe: (...args) => observer.observe(...args),
        disconnect: () => {
          if (closed) return;
          closed = true;
          count('observers', -1);
          observer.disconnect();
        },
        raw: observer,
      };
    };
    const requestFrameTracked = (fn) => {
      const id = requestAnimationFrame((time) => {
        count('rafs', -1);
        fn(time);
      });
      count('rafs', 1);
      return id;
    };
    const cancelFrameTracked = (id) => {
      if (!id) return;
      count('rafs', -1);
      cancelAnimationFrame(id);
    };

    // Coalesce DOM work to one pass per frame. Streaming output fires hundreds of
    // mutations per frame; without this each one ran its own querySelector pass.
    // The call rate is sampled so a runaway observer shows up in the log.
    const perFrame = (run, label) => {
      let frame = 0;
      let calls = 0;
      let windowStart = Date.now();
      let reported = false;
      const schedule = () => {
        calls += 1;
        const now = Date.now();
        if (now - windowStart >= 1000) {
          if (calls > 240 && !reported) {
            reported = true;
            devlog('observer-rate', [label + '=' + calls + '/s']);
          }
          calls = 0;
          windowStart = now;
        }
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          run();
        });
      };
      schedule.cancel = () => {
        if (frame) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
      };
      return schedule;
    };
    const subscribe = (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const useVersion = () => React.useSyncExternalStore(subscribe, () => version);
    // Fields that persistSnapshot() stores. Mutating one of them schedules a write, so a
    // call site cannot forget: "switch the active tab" was an in-memory change only, and the
    // next restore brought the previous tab back.
    const PERSISTED_FIELDS = new Set(['docs', 'activeId', 'marks', 'seq', 'split', 'splitFocus']);
    const mutate = (patch) => {
      Object.assign(store, patch);
      notify();
      if (Object.keys(patch || {}).some((key) => PERSISTED_FIELDS.has(key))) persist();
    };

    const storageKey = () => STORAGE_PREFIX + (store.sessionId || 'none');

    // Last mtime seen per file: it stamps new marks and detects marks that the
    // file has since outgrown. Bounded, because a long session reads many files:
    // entries still referenced by an open document or a mark are never evicted.
    const fileVersions = new Map();
    const FILE_VERSION_LIMIT = 400;
    const noteFileVersion = (path, version) => {
      const key = pathKey(path);
      const stamp = Number(version) || 0;
      if (!key || !stamp) return;
      if (fileVersions.get(key) === stamp) return;
      fileVersions.set(key, stamp);
      if (fileVersions.size > FILE_VERSION_LIMIT) {
        const keep = new Set();
        for (const doc of store.docs) keep.add(pathKey(doc.path));
        for (const mark of store.marks) keep.add(pathKey(mark.path));
        for (const existing of Array.from(fileVersions.keys())) {
          if (fileVersions.size <= FILE_VERSION_LIMIT) break;
          if (!keep.has(existing)) fileVersions.delete(existing);
        }
        devlog('file-versions-evicted', [String(fileVersions.size)]);
      }
      notify();
    };
    const fileVersionOf = (path) => fileVersions.get(pathKey(path)) || 0;

    // Hovering a mark in the rail spotlights the same spot in the viewer. This is
    // transient UI state: it is never persisted and never leaves the panel. It also
    // has its own subscription channel, so moving the mouse does not re-render
    // components that only care about marks and documents.
    const hoverListeners = new Set();
    let hoverVersion = 0;
    const notifyHover = () => {
      hoverVersion += 1;
      for (const listener of Array.from(hoverListeners)) listener();
    };
    const subscribeHover = (listener) => {
      hoverListeners.add(listener);
      return () => hoverListeners.delete(listener);
    };
    const useHoverVersion = () => React.useSyncExternalStore(subscribeHover, () => hoverVersion);
    // A click-to-focus highlight is temporary: keep it for a few seconds after the
    // viewer received it, then hand the canvas back to its normal appearance.
    const FOCUS_HIGHLIGHT_MS = 3000;
    let focusTimer = 0;
    const clearFocusTimer = () => {
      if (focusTimer) clearTimeout(focusTimer);
      focusTimer = 0;
    };
    const clearFocusMark = () => {
      clearFocusTimer();
      if (!store.focusMark) return;
      store.focusMark = null;
      notifyHover();
    };
    const setHoverMark = (id) => {
      const clearedFocus = Boolean(id) && Boolean(store.focusMark);
      if (clearedFocus) {
        clearFocusTimer();
        store.focusMark = null;
      }
      if (store.hoverId === id && !clearedFocus) return;
      store.hoverId = id;
      notifyHover();
    };
    const hoveredMarkFor = (path) => {
      if (store.hoverId) {
        const mark = store.marks.find((candidate) => candidate.id === store.hoverId);
        return mark && sameFile(mark.path, path) ? mark : null;
      }
      const focused = store.focusMark;
      return focused && sameFile(focused.path, path) ? focused : null;
    };
    // A quote clicked in the conversation asks the active viewer to reveal its
    // location. The target is transient: it never enters the mark rail or storage.
    const focusCanvasMark = (mark) => {
      clearFocusTimer();
      store.hoverId = undefined;
      store.focusMark = mark || null;
      store.focusTick = (Number(store.focusTick) || 0) + 1;
      if (mark) {
        focusTimer = setTimeout(() => {
          focusTimer = 0;
          if (!store.focusMark) return;
          store.focusMark = null;
          notifyHover();
        }, FOCUS_HIGHLIGHT_MS);
      }
      notifyHover();
      notify();
    };
    const useHoverMark = (path) => {
      useHoverVersion();
      return hoveredMarkFor(path);
    };
    // Following a hovered mark by scrolling is a preference, remembered per install.
    const followHover = { on: true };
    try {
      const saved = localStorage.getItem('dsh.canvas.follow');
      if (saved === '0' || saved === '1') followHover.on = saved === '1';
    } catch {
      /* storage is best effort */
    }
    const followHoverOn = () => followHover.on;
    // Whether sending also empties the rail; a review session often wants to keep
    // the entries around until the round is finished.
    const sendPrefs = { autoClear: false };
    try {
      sendPrefs.autoClear = localStorage.getItem('dsh.canvas.autoclear') === '1';
    } catch {
      /* storage is best effort */
    }
    const autoClearAfterSend = () => sendPrefs.autoClear;
    const toggleAutoClear = () => {
      sendPrefs.autoClear = !sendPrefs.autoClear;
      try {
        localStorage.setItem('dsh.canvas.autoclear', sendPrefs.autoClear ? '1' : '0');
      } catch {
        /* storage is best effort */
      }
      notify();
    };


    // Remembering where the workspace picker was left is opt-in, and the path is kept per
    // session: a remembered folder must not follow someone into another workspace.
    const pickerPrefs = { remember: false };
    try {
      pickerPrefs.remember = localStorage.getItem('dsh.canvas.picker.remember') === '1';
    } catch {
      /* storage is best effort */
    }
    const pickerRemember = () => pickerPrefs.remember;
    const setPickerRemember = (on) => {
      pickerPrefs.remember = Boolean(on);
      try {
        localStorage.setItem('dsh.canvas.picker.remember', pickerPrefs.remember ? '1' : '0');
      } catch {
        /* storage is best effort */
      }
    };
    // The help page needs the same global preference without the picker's local state,
    // so it gets its own module-scope toggle. (The picker keeps its own: turning the
    // switch on there also records the folder currently on screen.)
    const togglePickerRemember = () => {
      setPickerRemember(!pickerPrefs.remember);
      // Every other switch in this panel tells the store; without it the row keeps
      // painting the old value until some neighbouring toggle happens to re-render.
      notify();
    };

    const pickerPathKey = (sessionId) => 'dsh.canvas.picker.path.' + String(sessionId || '');    const readPickerPath = (sessionId) => {
      try {
        return localStorage.getItem(pickerPathKey(sessionId)) || '';
      } catch {
        return '';
      }
    };
    const writePickerPath = (sessionId, path) => {
      try {
        localStorage.setItem(pickerPathKey(sessionId), String(path || ''));
      } catch {
        /* storage is best effort */
      }
    };

    const setFollowHover = (on) => {
      followHover.on = Boolean(on);
      try {
        localStorage.setItem('dsh.canvas.follow', followHover.on ? '1' : '0');
      } catch {
        /* storage is best effort */
      }
      notify();
    };
    // A mark is stale once the file it points into reports a different mtime.
    const markStale = (mark) => {
      if (mark.spotStale) return true;
      const current = fileVersionOf(mark.path);
      return Boolean(mark.mtimeMs && current && Math.abs(mark.mtimeMs - current) > 1);
    };
