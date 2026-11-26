    // ---------------- math (KaTeX, vendored) ----------------
    // TeX is rendered by KaTeX served from /dsh-canvas/vendor/katex, and only loaded when a
    // document actually contains math: client.js is loaded on every page, so the renderer
    // must not live inside it. The stylesheet is injected with whichever route shape worked
    // for the module, because the fonts it names are relative to that URL.
    const KATEX_PREFIX = '/dsh-canvas/vendor/katex/';
    const KATEX_EXACT = '/dsh-canvas/vendor?f=';
    let katexShape = 'prefix';
    let katexModule = null;
    let katexPromise = null;
    let katexCssFrom = '';

    const katexUrl = (name, shape) =>
      shape === 'exact' ? KATEX_EXACT + encodeURIComponent('katex/' + name) : KATEX_PREFIX + name;

    const ensureKatexCss = (shape) => {
      if (katexCssFrom === shape) return;
      try {
        if (typeof document === 'undefined' || !document.head) return;
        let link = document.querySelector('link[data-dshcv-katex]');
        if (!link) {
          link = document.createElement('link');
          link.rel = 'stylesheet';
          link.setAttribute('data-dshcv-katex', '1');
          document.head.appendChild(link);
        }
        link.href = katexUrl('katex.min.css', shape);
        katexCssFrom = shape;
      } catch {
        /* a page without a usable head still gets the module, just unstyled math */
      }
    };

    const loadKatex = () => {
      if (katexPromise) return katexPromise;
      const attempt = (shape) =>
        import(katexUrl('katex.mjs', shape)).then((mod) => {
          katexShape = shape;
          katexModule = mod && mod.default && mod.default.renderToString ? mod.default : mod;
          ensureKatexCss(shape);
          return katexModule;
        });
      katexPromise = attempt('prefix').catch(() => attempt('exact'));
      return katexPromise;
    };

    const renderTex = (tex, display) => {
      if (!katexModule || typeof katexModule.renderToString !== 'function') return '';
      try {
        return katexModule.renderToString(String(tex || ''), {
          displayMode: Boolean(display),
          throwOnError: false,
          // No \href, \htmlClass and friends: a deliverable is untrusted input.
          trust: false,
          strict: 'warn',
          output: 'htmlAndMathml',
          errorColor: 'var(--dsw-alias-label-secondary)',
        });
      } catch {
        return '';
      }
    };

    // `$5 到 $10` is money, not math: an inline value must not start or end with a space,
    // must not be a bare number, and stays short enough to be a formula.
    const isInlineMath = (tex) => {
      const value = String(tex == null ? '' : tex);
      if (!value.trim() || value.length > 200) return false;
      if (/^\s|\s$/.test(value)) return false;
      if (/^[\d.,]+$/.test(value.trim())) return false;
      if (/^(元|块|美元|rmb|usd|cny)$/i.test(value.trim())) return false;
      return true;
    };

    // Display math: `$$…$$` or `\[…\]`, on one line or opened and closed on their own
    // lines. An unclosed opener is left as text rather than swallowing the document.
    const readMathBlock = (source, index) => {
      const line = String(source[index] == null ? '' : source[index]);
      const single = /^\s*(\$\$|\\\[)([\s\S]+?)(\$\$|\\\])\s*$/.exec(line);
      if (single) return { tex: single[2], line: index + 1, end: index };
      const openOnly = /^\s*(\$\$|\\\[)\s*$/.exec(line);
      if (!openOnly) return null;
      const closer = openOnly[1] === '$$' ? /^\s*\$\$\s*$/ : /^\s*\\\]\s*$/;
      const body = [];
      for (let cursor = index + 1; cursor < source.length; cursor += 1) {
        if (closer.test(source[cursor])) return { tex: body.join('\n'), line: index + 1, end: cursor };
        body.push(source[cursor]);
      }
      return null;
    };

    // Keeps the TeX source visible until the renderer is ready, so a document never
    // flashes blank while KaTeX loads; a failed load leaves the source in place.
    const MathTex = (props) => {
      const tex = String(props.tex == null ? '' : props.tex);
      const display = Boolean(props.display);
      const [html, setHtml] = React.useState('');
      React.useEffect(() => {
        let alive = true;
        loadKatex()
          .then(() => {
            if (!alive) return;
            setHtml(renderTex(tex, display));
          })
          .catch(() => {
            /* keep the source */
          });
        return () => {
          alive = false;
        };
      }, [tex, display]);
      const className = 'dshcv-math' + (display ? ' dshcv-math-display' : '');
      if (!html) {
        return h('code', { className: className + ' dshcv-math-source', 'data-tex': tex, title: tex }, tex);
      }
      return h('span', {
        className,
        'data-tex': tex,
        dangerouslySetInnerHTML: { __html: html },
      });
    };
