
    // ---------------- tiny shared store ----------------
    const listeners = new Set();
    let version = 0;
    /** Tool calls whose panel opening already happened; a remounted card must not reopen it. */
    const autoOpened = new Set();
    // Long sessions must not grow this without bound: the oldest call ids are the ones a
    // remount is least likely to revisit.
    const AUTO_OPENED_LIMIT = 200;
    // 是否在新产物出现时自动展开面板。宿主里的插件配置是真相，localStorage 只用于首屏立刻可读。
    const openPrefs = { autoOpenNew: true, persisted: 'unknown' };
    try {
      const saved = localStorage.getItem('dsh.canvas.autoopen');
      if (saved === '0' || saved === '1') openPrefs.autoOpenNew = saved === '1';
    } catch {
      /* storage is best effort */
    }

    const autoOpenNew = () => openPrefs.autoOpenNew;
    const prefsUrl = '/dsh-canvas/prefs';

    const rememberAutoOpenLocal = (on) => {
      try {
        localStorage.setItem('dsh.canvas.autoopen', on ? '1' : '0');
      } catch {
        /* storage is best effort */
      }
    };

    // 用户点了开关：本地立刻生效，再交给宿主写进插件配置。写不进去也不回滚——本次运行仍然有效。
    const setAutoOpenNew = (on) => {
      const next = Boolean(on);
      openPrefs.autoOpenNew = next;
      rememberAutoOpenLocal(next);
      notify();
      try {
        fetch(prefsUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ autoOpenNew: next }),
          credentials: 'same-origin',
        })
          .then((response) => (response.ok ? response.json() : null))
          .then((body) => {
            if (!body || !body.ok) return;
            // persisted=false 表示宿主没有配置写入通道：值只在本次运行有效。
            openPrefs.persisted = body.persisted ? 'yes' : 'memory';
            notify();
          })
          .catch(() => {
            openPrefs.persisted = 'offline';
            notify();
          });
      } catch {
        openPrefs.persisted = 'offline';
        notify();
      }
    };

    // 页面加载时向宿主对齐：配置文件里的值优先于本地缓存，避免旧缓存覆盖用户在其他机器上的选择。
    const loadHostPrefs = () => {
      try {
        fetch(prefsUrl, { credentials: 'same-origin' })
          .then((response) => (response.ok ? response.json() : null))
          .then((body) => {
            if (!body || typeof body.autoOpenNew !== 'boolean') return;
            openPrefs.persisted = 'yes';
            if (body.autoOpenNew === openPrefs.autoOpenNew) return;
            openPrefs.autoOpenNew = body.autoOpenNew;
            rememberAutoOpenLocal(body.autoOpenNew);
            notify();
          })
          .catch(() => {
            /* 宿主不可达时沿用本地缓存 */
          });
      } catch {
        /* 老宿主没有这条路由 */
      }
    };
    loadHostPrefs();

    // 判定：有新产物才展开，否则什么都不做。纯函数，便于单测。
    // 把开关同步给宿主，让系统提示词与面板行为保持一致。失败只记录，不影响本地偏好。
    const syncHostPrefs = (value) => {
      try {
        const url = '/dsh-canvas/prefs';
        fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ autoOpenNew: Boolean(value) }),
          credentials: 'same-origin',
        }).catch(() => {});
      } catch {
        /* older hosts simply keep the default prompt */
      }
    };

    const decideAutoOpen = (input) => {
      const targets = Array.isArray(input.targets) ? input.targets : [];
      if (!input.enabled) return { action: 'skip', reason: 'off', fresh: [] };
      if (!targets.length) return { action: 'skip', reason: 'nopath', fresh: [] };
      if (input.seen && input.seen.has(input.callKey)) return { action: 'skip', reason: 'dup', fresh: [] };
      const openPaths = Array.isArray(input.openPaths) ? input.openPaths : [];
      const fresh = targets.filter((target) => !openPaths.some((open) => sameFile(open, target)));
      if (!fresh.length) return { action: 'skip', reason: 'unchanged', fresh: [] };
      return { action: 'open', reason: 'new', fresh };
    };

    const rememberAutoOpened = (key) => {
      autoOpened.add(key);
      while (autoOpened.size > AUTO_OPENED_LIMIT) {
        const oldest = autoOpened.values().next().value;
        if (oldest === undefined) break;
        autoOpened.delete(oldest);
      }
    };
    const store = {
      sessionId: undefined,
      actions: undefined,
      docs: [],
      activeId: undefined,
      // Targets waiting for the session id, drained in order once it arrives.
      pendingList: undefined,
      // Side by side: which second deliverable shares the panel, at what ratio.
      split: { on: false, secondId: null, ratio: 0.5, dir: 'row' },
      // Which slot the annotation rail and the toolbar follow.
      splitFocus: 'a',
      marks: [],
      // Transient focus target for a quote clicked in the conversation; never persisted.
      focusMark: null,
      focusTick: 0,
      seq: 0,
      restored: false,
      // Set while a session switch is being adopted, so opens queue instead of leaking
      // into the outgoing session.
      pendingSession: undefined,
      reportedBridge: false,
      reportedBlock: false,
      // Set when storage could not be trusted (too large, over a limit, quota error).
      // Shown to the user; never silently drops their marks.
      storageIssue: '',
      // Transient UI state: the floating confirmation shown after a copy action.
      flash: '',
    };
    const notify = () => {
      version += 1;
      for (const listener of Array.from(listeners)) listener();
    };
