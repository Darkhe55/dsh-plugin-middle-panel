
    // ---------------- marks rail ----------------
    // Marks grouped by file, optionally limited to the open file, with per-mark
    // actions: copy one entry, delete, and hover-to-spotlight from the row.
    const railScope = { mode: 'all' };
    try {
      const savedScope = localStorage.getItem('dsh.canvas.railscope');
      if (savedScope === 'all' || savedScope === 'active') railScope.mode = savedScope;
    } catch {
      /* storage is best effort */
    }
    const setRailScope = (mode) => {
      railScope.mode = mode === 'active' ? 'active' : 'all';
      try {
        localStorage.setItem('dsh.canvas.railscope', railScope.mode);
      } catch {
        /* storage is best effort */
      }
      notify();
    };

    // A transient message that survives the component that triggered it: a copy
    // action usually happens while the eye is on the picture, not on the toolbar.
    let flashTimer = 0;
    const flash = (text) => {
      store.flash = String(text || '');
      notify();
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => {
        store.flash = '';
        notify();
      }, 1800);
    };

    // Same toast, but it stays long enough to be read and reported.
    const flashLong = (text) => {
      store.flash = String(text || '');
      notify();
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => {
        store.flash = '';
        notify();
      }, 4000);
    };

    // One clipboard path for text: the async API when available, a hidden textarea
    // otherwise. Both the mark copy button and the colour picker use it.
    const copyText = (text, label) => {
      const value = String(text == null ? '' : text);
      const fallback = () => {
        const area = document.createElement('textarea');
        area.value = value;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        try {
          document.execCommand('copy');
        } catch {
          /* ignore */
        }
        document.body.removeChild(area);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard
          .writeText(value)
          .then(() => flash(label || t('已复制')))
          .catch(() => {
            fallback();
            flash(label || t('已复制'));
          });
        return;
      }
      fallback();
      flash(label || t('已复制'));
    };

    const copyMark = (mark) => copyText(markToBlock(mark), t('已复制第 {n} 条', { n: mark.n }));
