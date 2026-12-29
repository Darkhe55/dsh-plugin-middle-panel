/**
 * Client half of the canvas panel bundle.
 *
 * The panel is a global `main` panel, so the middle column becomes
 *   [canvas | live conversation occurrence]
 * and the frame keeps the workspace list on the left.
 *
 * The conversation half is the shipped Conversation Factory rendered as an
 * embedded occurrence; the canvas half is ours.
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-middle-panel',
  factory(require) {
    const React = require('react');
    const h = React.createElement;


    const PANEL_KEY = 'canvas';
    const STORAGE_PREFIX = 'dsh.canvas.v1.';

    const errText = (error) => (error && error.message ? error.message : String(error));
    // "Failed to fetch" tells the user nothing; a network-level failure here always
    // means the request never reached this app's own server.
    const netText = (error, action) => {
      const raw = errText(error);
      if (/failed to fetch|networkerror|load failed/i.test(raw)) {
        return t('{action}失败：请求没有到达本机服务（{origin}）。请确认 DSH 仍在运行，然后刷新页面重试。', { action, origin: location.origin });
      }
      return t('{action}失败：{message}', { action, message: raw });
    };
    const basename = (path) => String(path || '').split(/[\\/]/).pop() || String(path || '');

    // A rail row shows the path the tab header shows, so a reviewer can tell two
    // same-named files apart. Long paths keep the first segment and the file name
    // and fold the middle, which is the part that repeats.
    const shortenPath = (path, max) => {
      const value = String(path || '');
      const limit = max || 30;
      if (value.length <= limit) return value;
      const parts = value.split('/');
      const name = parts[parts.length - 1] || value;
      const head = parts.length > 1 ? parts[0] : '';
      if (head && name.length + head.length + 4 <= limit) return head + '/…/' + name;
      if (name.length + 2 <= limit) return '…/' + name;
      return '…' + value.slice(-(limit - 1));
    };

    // One file, one tab: the model may name the same file as `a/b`, `./a/b`,
    // `a\b`, or an absolute path; compare the normalized form.
    const normalizePath = (path) => {
      let value = String(path || '').trim().replace(/\\/g, '/');
      while (value.startsWith('./')) value = value.slice(2);
      value = value.replace(/\/{2,}/g, '/');
      if (value.length > 1 && value.endsWith('/')) value = value.slice(0, -1);
      return value;
    };
    const pathKey = (path) => normalizePath(path).replace(/^[a-z]:/i, (drive) => drive.toLowerCase());
    const isAbsolutePath = (path) => /^[a-z]:\//i.test(path) || path.startsWith('/');
    const sameFile = (left, right) => {
      const a = pathKey(left);
      const b = pathKey(right);
      if (!a || !b) return false;
      if (a === b) return true;
      // An absolute and a workspace-relative spelling of the same file.
      if (isAbsolutePath(a) === isAbsolutePath(b)) return false;
      const absolute = isAbsolutePath(a) ? a : b;
      const relative = isAbsolutePath(a) ? b : a;
      return absolute.endsWith('/' + relative);
    };

    // Diagnostics are opt-in: silent in normal use, and only reachable through the
    // debug toggle. Nothing here logs document text or mark contents.
    const devlogState = { on: false };
    try {
      devlogState.on = localStorage.getItem('dsh.canvas.debug') === '1';
    } catch {
      /* storage is best effort */
    }
    const devlog = (...args) => {
      if (!devlogState.on) return;
      try {
        console.debug('[canvas]', ...args);
      } catch {
        /* console is best effort */
      }
    };
