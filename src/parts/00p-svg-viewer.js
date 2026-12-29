
    // ---------------- svg viewer (sandboxed preview, filter as a second layer) ----------------
    // SVG is injected inline so its elements can be picked, which means it shares this
    // page's origin: a hostile file could read the annotation store or call the save
    // route. The filter therefore removes every known way to run script — not only
    // <script> and on* attributes, but also foreignObject, external hrefs and SMIL
    // nodes that can rewrite an attribute after this pass.
    const sanitizeSvg = (text) => {
      const parsed = new DOMParser().parseFromString(String(text || ''), 'image/svg+xml');
      if (!parsed || !parsed.documentElement || parsed.querySelector('parsererror')) return null;
      const root = parsed.documentElement;
      const dropTags = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'handler', 'audio', 'video'];
      for (const tag of dropTags) {
        for (const node of Array.from(root.getElementsByTagName(tag))) node.remove();
      }
      // External references would either execute or leak a request to a third party.
      const allowedHref = (value) => {
        const target = String(value || '').trim().toLowerCase();
        return target === '' || target.startsWith('#') || target.startsWith('data:image/');
      };
      const executable = /(?:javascript|vbscript|data:text\/html)/i;
      const rewrite = (node) => {
        for (const attribute of Array.from(node.attributes || [])) {
          const name = attribute.name.toLowerCase();
          const value = String(attribute.value || '');
          if (name.startsWith('on')) {
            node.removeAttribute(attribute.name);
            continue;
          }
          if ((name === 'href' || name === 'xlink:href' || name === 'src') && !allowedHref(value)) {
            node.removeAttribute(attribute.name);
            continue;
          }
          if (executable.test(value) && /^(href|xlink:href|src|style|values|to|from|attributeName)$/.test(name)) {
            node.removeAttribute(attribute.name);
          }
        }
        if (node.children && node.children.length) {
          for (const child of Array.from(node.children)) {
            const tag = String(child.localName || child.tagName || '').toLowerCase();
            // SMIL can retarget an attribute at runtime, which would defeat the pass
            // above: an <animate attributeName="href" values="javascript:..."> is the
            // classic bypass, so only keep animation of visual attributes.
            if (tag === 'set' || tag === 'animate') {
              const target = String(child.getAttribute('attributeName') || '').toLowerCase();
              if (!target || target.startsWith('on') || target === 'href' || target === 'xlink:href' || target === 'src') {
                child.remove();
                continue;
              }
            }
            rewrite(child);
          }
        }
      };
      rewrite(root);
      // A stylesheet can pull in a remote URL (@import) even with no other reference.
      for (const style of Array.from(root.getElementsByTagName('style'))) {
        const body = String(style.textContent || '');
        if (/@import|url\s*\(\s*['"]?\s*(?:https?:|javascript:|data:text)/i.test(body)) style.remove();
      }
      return root.outerHTML;
    };

    // The SVG runs inside the same sandboxed iframe as an HTML preview: it keeps the
    // picker, the dwell spotlight and the SMIL controls, but a hostile file can no
    // longer touch this page's origin, its annotation store or the save route.
    const buildSvgDocument = (markup) =>
      [
        '<!doctype html><html><head><meta charset="utf-8">',
        '<style>',
        'html,body{height:100%;margin:0;background:transparent}',
        'body{display:flex;align-items:center;justify-content:center;overflow:hidden}',
        'svg{max-width:100%;max-height:100%}',
        '</style></head><body>',
        markup,
        '</body></html>',
      ].join('');

    function SvgDoc(props) {
      const { doc, sessionId } = props;
      const [state, setState] = React.useState({ status: 'idle', url: '', error: '' });
      const [anim, setAnim] = React.useState({ paused: false, duration: 0, current: 0, count: 0 });
  // Whether the injected picker ever reported: a silent miss looks like a still
  // document, so it is tracked and surfaced instead.
  const [picker, setPicker] = React.useState('waiting');
      const frameRef = React.useRef(null);
      const rootRef = React.useRef(null);
      const pausedRef = React.useRef(false);

      const post = (cmd, extra) => {
        const frame = frameRef.current;
        if (!frame || !frame.contentWindow) return;
        frame.contentWindow.postMessage(Object.assign({ source: 'dshcv-cmd', cmd }, extra || {}), '*');
      };

      // Rail hover spotlights the matching layer inside the sandbox.
      const hovered = useHoverMark(doc.path);
      const hoverSelector = hovered && hovered.kind === 'layer' ? hovered.selector || '' : '';
      React.useEffect(() => {
        if (state.status !== 'ready') return;
        post('spot', { selector: hoverSelector });
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [hoverSelector, state.status]);

      React.useEffect(() => {
        if (!sessionId) {
          setState({ status: 'idle', url: '', error: t('等待会话…') });
          return undefined;
        }
        const controller = new AbortController();
        let cancelled = false;
        let objectUrl = '';
        readTextPages(sessionId, doc.path, controller.signal)
          .then(async (page) => {
            let text = page.text;
            if (!text) {
              const bytes = await readBytesFile(sessionId, doc.path, controller.signal);
              if (bytes) text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
            }
            if (cancelled) return;
            // The filter is defence in depth now, not the only boundary: the document
            // never runs in this origin even if a bypass exists.
            const markup = sanitizeSvg(text);
            if (!markup) {
              setState({ status: 'failed', url: '', error: t('无法解析 SVG') });
              return;
            }
            const html = buildSvgDocument(markup);
            objectUrl = createObjectUrl(
              new Blob([injectScriptAllowed() ? injectPicker(html) : html], { type: 'text/html' }),
            );
            setState({ status: 'ready', url: objectUrl, error: '' });
          })
          .catch((error) => {
            if (cancelled) return;
            setState({ status: 'failed', url: '', error: errText(error) });
          });
        return () => {
          cancelled = true;
          controller.abort();
          if (objectUrl) revokeObjectUrl(objectUrl);
        };
      }, [doc.path, sessionId]);

      React.useEffect(() => {
        const onMessage = (event) => {
          const frame = frameRef.current;
          if (!frame || event.source !== frame.contentWindow) return;
          const data = event.data;
          if (!data) return;
          if (data.source === 'dshcv-anim' && data.state) {
            setPicker('ready');
            pausedRef.current = Boolean(data.state.paused);
            setAnim(data.state);
            return;
          }
          if (data.source !== 'dshcv-picker') return;
          // The iframe decides when picking is allowed (frozen, or nothing to
          // animate). Re-checking paused here silently dropped every click in a
          // still document.
          const target = String(data.selector || '');
          if (!target) return;
          addMark({ kind: 'layer', path: doc.path, selector: target, quote: String(data.tag || '') });
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
      }, [doc.path]);

      React.useEffect(() => {
        const onKey = (event) => {
          if (!ownsKeyboard(event, rootRef.current)) return;
          if (event.altKey && (event.key === 's' || event.key === 'S')) {
            event.preventDefault();
            post(pausedRef.current ? 'resume' : 'pause');
            return;
          }
          if (event.altKey && (event.key === 'a' || event.key === 'A' || event.key === 'd' || event.key === 'D')) {
            event.preventDefault();
            const forward = event.key === 'd' || event.key === 'D';
            post('pause');
            post('step', { dir: forward ? 1 : -1 });
          }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, []);

      React.useEffect(() => {
        if (state.status !== 'ready') return undefined;
        const timer = setTimeout(() => {
          setPicker((now) => (now === 'waiting' ? 'missing' : now));
        }, 1500);
        return () => clearTimeout(timer);
      }, [state.status]);

      if (state.status === 'failed') {
        return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法预览该 SVG')), h('div', null, state.error));
      }
      if (state.status !== 'ready') {
        return h('div', { className: 'dshcv-empty' }, h('div', null, state.status === 'loading' ? t('解析中…') : '……'));
      }
      return h(
        'div',
        { ref: rootRef, style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
        // A document that ships nothing animated needs no playback UI: the frame is
        // already still, so picking works directly.
        anim.count > 0
          ? h(AnimBar, {
            anim,
            onPause: () => post('pause'),
            onResume: () => post('resume'),
            onSeek: (time) => post('seek', { time }),
            onStep: (dir) => post('step', { dir }),
          })
          : null,
        picker === 'missing'
          ? h(
              'div',
              { className: 'dshcv-msg', style: { padding: '4px 2px 8px' } },
              t('选择器未注入：右上角菜单里的「注入脚本」开关是关闭状态，打开后悬停元素才能选中。'),
            )
          : null,
        h('iframe', {
          ref: frameRef,
          src: state.url,
          title: 'canvas svg preview',
          sandbox: 'allow-scripts',
          onLoad: () => post('state'),
          style: { flex: '1 1 auto', minHeight: 0, width: '100%', border: '0', background: 'transparent' },
        }),
      );
    }
    // Long parses yield to the event loop so the UI keeps painting, a cancel can
    // take effect, and progress can be reported.
    const yieldFrame = () => new Promise((resolve) => setTimeout(resolve, 0));
    const checkAbort = (options) => {
      if (options && options.signal && options.signal.aborted) throw new Error(t('已取消'));
    };
    const reportProgress = (options, fraction) => {
      if (options && typeof options.onProgress === 'function') options.onProgress(Math.max(0, Math.min(1, fraction)));
    };
