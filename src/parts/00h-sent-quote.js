
    // ---------------- clickable sent-annotation quotes ----------------
    // DSH renders `> ...` lines in user messages as blue quote previews. A quote
    // directly under one of our numbered "`path` \u2014 where" headings is an annotation
    // excerpt: this rule claims only those quotes and makes them open the canvas at
    // the same place. The sent text stays clean; existing messages work too.
    const CANVAS_QUOTE_NODE = 'canvas-annotation-quote';
    let canvasQuoteFocusSeq = 0;

    const flowSentQuoteText = (raw) =>
      String(raw || '').replace(/\r\n?/g, '\n').replace(/^ {0,3}>[ \t]?/gmu, '');

    const flowQuoteRunAt = (text, start) => {
      const match = /^ {0,3}>[^\r\n]*(?:\r?\n {0,3}>[^\r\n]*)*/.exec(String(text).slice(start));
      if (!match) return null;
      return { start, end: start + match[0].length, text: flowSentQuoteText(match[0]) };
    };

    const flowNextQuoteRun = (text, from) => {
      const pattern = /^ {0,3}>[^\r\n]*(?:\r?\n {0,3}>[^\r\n]*)*/gm;
      pattern.lastIndex = from;
      for (;;) {
        const match = pattern.exec(text);
        if (!match) return null;
        const decoded = flowSentQuoteText(match[0]);
        if (decoded.trim()) return { start: match.index, end: match.index + match[0].length, text: decoded };
      }
    };

    const flowAnnotationHeadingBefore = (text, quoteStart) => {
      const before = String(text).slice(Math.max(0, quoteStart - 1600), quoteStart).replace(/\r\n?/g, '\n');
      const lines = before.split('\n');
      for (let index = lines.length - 1; index >= 0; index -= 1) {
        const line = lines[index];
        if (!line.trim()) continue;
        const match = /^\s*(\d+)\.\s+`([^`]+)`\s+\u2014\s+(.+?)\s*$/.exec(line);
        if (!match) return null;
        return { n: Number(match[1]), path: match[2], where: match[3].trim() };
      }
      return null;
    };

    const flowFallbackAnnotationTarget = (heading) => {
      if (!heading || !heading.path) return null;
      const where = String(heading.where || '');
      const ext = (/\.([a-z0-9]+)$/i.exec(String(heading.path).trim()) || [, ''])[1].toLowerCase();
      const target = { v: 1, p: heading.path, k: 'text' };
      const percentages = [...where.matchAll(/(\d+)\s*%/g)].map((match) => Number(match[1]) / 100);
      const pageMatch = /(?:\u7b2c\s*(\d+)\s*\u9875|\bpage\s*(\d+)\b|seite\s*(\d+)|p\u00e1gina\s*(\d+)|pagina\s*(\d+)|\u0441\u0442\u0440\.?\s*(\d+))/i.exec(where);
      const page = pageMatch ? Number(pageMatch.slice(1).find((value) => value !== undefined)) : 0;
      if (page && percentages.length >= 4) {
        target.k = 'region';
        target.pg = page;
        target.nm = true;
        target.rc = percentages.slice(0, 4);
        return target;
      }
      if (page && /(?:\u5f15\u7528\u6587\u5b57|quoted|text|texte|texto|\u0442\u0435\u043a\u0441\u0442|\u30c6\u30ad\u30b9\u30c8)/i.test(where) && !/%/.test(where)) {
        target.k = 'region';
        target.pg = page;
        target.nm = true;
        target.tx = true;
        return target;
      }
      const time = /(\d{1,2}:\d{2}(?:\.\d+)?)\s*[\u2013~-]\s*(\d{1,2}:\d{2}(?:\.\d+)?)/.exec(where);
      if (time) {
        const seconds = (text) => text.split(':').map(Number).reduce((total, part) => total * 60 + part, 0);
        target.k = 'video';
        target.st = seconds(time[1]);
        target.en = seconds(time[2]);
        return target;
      }
      const selector = /`([^`]+)`/.exec(where);
      if (selector) {
        target.k = ext === 'svg' || /\u56fe\u5c42|layer/i.test(where) ? 'layer' : 'element';
        target.sl = selector[1];
        return target;
      }
      if (/(?:\u6bb5|paragraph|paragraphe|p\u00e1rrafo|absatz|\u0430\u0431\u0437\u0430\u0446|par\u00e1grafo)/i.test(where)) {
        const paragraph = /(\d+)/.exec(where);
        if (paragraph) {
          target.k = 'paragraph';
          target.pa = Number(paragraph[1]);
          return target;
        }
      }
      const cell = /^(?:(.+?)\s*\u00b7\s*)?([A-Z]{1,3})(\d+)$/.exec(where.trim());
      if (cell && /^(?:xlsx|xls|ods|csv|tsv)$/i.test(ext)) {
        target.k = 'spot';
        target.cl = cell[2].split('').reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
        target.rw = Math.max(0, Number(cell[3]) - 1);
        if (cell[1]) target.sh = cell[1];
        return target;
      }
      if (/(?:\u884c|line|ligne|zeile|l\u00ednea|linha|\u0441\u0442\u0440\u043e\u043a)/i.test(where)) {
        const numbers = [...where.matchAll(/\d+/g)].map((match) => Number(match[0]));
        if (numbers.length) {
          target.ln = [numbers[0], numbers.length > 1 ? numbers[1] : numbers[0]];
          return target;
        }
      }
      const face = /#\s*(\d+)/.exec(where);
      if (face && /^(?:stl|obj|ply|off|3mf|dae|glb|gltf)$/i.test(ext)) {
        target.k = 'spot';
        target.tr = Number(face[1]);
        return target;
      }
      const pixel = /\((\d+)\s*,\s*(\d+)\)/.exec(where);
      if (pixel && /\u50cf\u7d20|pixel/i.test(where)) {
        target.k = 'spot';
        target.px = [Number(pixel[1]), Number(pixel[2])];
        return target;
      }
      const rect = /\(([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\)/.exec(where);
      if (rect && /(?:\u533a\u57df|region|zone|bereich|regi\u00f3n|regi\u00e3o|\u043e\u0431\u043b\u0430\u0441\u0442\u044c|\u7bc4\u56f2|\u30a8\u30ea\u30a2|r\u00e9gion)/i.test(where)) {
        target.k = 'region';
        target.rc = [Number(rect[1]), Number(rect[2]), Number(rect[3]), Number(rect[4])];
        return target;
      }
      if (page) {
        target.k = 'spot';
        if (/^(?:ppt|pptx|odp)$/i.test(ext)) target.sd = page - 1;
        else target.pg = page;
        return target;
      }
      target.ln = [1, 1];
      return target;
    };

    const flowAnnotationQuoteMatch = (text, from) => {
      let position = Math.max(0, Number(from) || 0);
      for (let guard = 0; guard < 80; guard += 1) {
        const run = flowNextQuoteRun(text, position);
        if (!run) return null;
        const heading = flowAnnotationHeadingBefore(text, run.start);
        if (heading) {
          const target = flowFallbackAnnotationTarget(heading);
          if (target) return { id: CANVAS_QUOTE_NODE, start: run.start, end: run.end, data: { text: run.text, target } };
        }
        position = run.end + 1;
      }
      return null;
    };

    const canvasAnnotationQuoteRule = {
      id: CANVAS_QUOTE_NODE,
      order: -20,
      match(text, from) {
        return flowAnnotationQuoteMatch(String(text || ''), from) || undefined;
      },
    };

    const flowTargetMarkFromLocator = (locator, quote) => {
      if (!locator || typeof locator.p !== 'string' || !locator.p) return null;
      const finite = (value) => typeof value === 'number' && Number.isFinite(value);
      canvasQuoteFocusSeq += 1;
      const mark = {
        id: 'focus:' + Date.now().toString(36) + ':' + canvasQuoteFocusSeq,
        path: normalizePath(locator.p),
        kind: typeof locator.k === 'string' && locator.k ? locator.k : 'text',
        quote: String(quote || ''),
        focus: true,
      };
      if (Array.isArray(locator.ln) && locator.ln.length) {
        const from = Number(locator.ln[0]) || 1;
        mark.lines = [from, Number(locator.ln[1]) || from];
      }
      if (typeof locator.lv === 'string' && locator.lv) mark.flowLevel = locator.lv;
      if (finite(locator.pa)) mark.paragraph = locator.pa;
      if (Array.isArray(locator.rc) && locator.rc.length >= 4) mark.rect = locator.rc.slice(0, 4).map(Number);
      if (finite(locator.pg)) mark.page = locator.pg;
      if (locator.nm) mark.norm = true;
      if (locator.tx) mark.text = true;
      if (typeof locator.sl === 'string') mark.selector = locator.sl;
      if (finite(locator.st)) mark.start = locator.st;
      if (finite(locator.en)) mark.end = locator.en;
      if (typeof locator.sh === 'string') mark.sheet = locator.sh;
      if (finite(locator.rw)) mark.row = locator.rw;
      if (finite(locator.cl)) mark.column = locator.cl;
      if (finite(locator.sd)) mark.slide = locator.sd;
      if (Array.isArray(locator.px) && locator.px.length >= 2) mark.pixel = locator.px.slice(0, 2).map(Number);
      if (finite(locator.oi)) mark.outlineIndex = locator.oi;
      if (finite(locator.si)) mark.shapeIndex = locator.si;
      if (finite(locator.tr)) mark.triangle = locator.tr;
      return mark;
    };

    const openCanvasAnnotation = (locator, quote) => {
      const target = flowTargetMarkFromLocator(locator, quote);
      if (!target) return false;
      selectPanel(PANEL_KEY);
      openDoc({ path: target.path });
      focusCanvasMark(target);
      return true;
    };

    function CanvasAnnotationQuote(props) {
      const node = props && props.node;
      const data = (node && node.data) || {};
      const target = data.target || {};
      const text = String(data.text || '');
      const path = typeof target.p === 'string' ? target.p : '';
      const title = path ? text + '\n' + path : text;
      const interactive = props.interactive !== false;
      const content = [
        h('span', { key: 'mark', className: 'dshcv-sentquote-mark', 'aria-hidden': 'true' }, '\u201c'),
        h('span', { key: 'text', className: 'dshcv-sentquote-text' }, text),
      ];
      if (!interactive) {
        return h('span', { className: 'dshcv-sentquote is-static', title: text, 'data-canvas-quote': 'static' }, content);
      }
      return h(
        'button',
        {
          type: 'button',
          className: 'dshcv-sentquote',
          title,
          'data-canvas-quote': (node && node.id) || '',
          onClick: (event) => {
            event.preventDefault();
            event.stopPropagation();
            openCanvasAnnotation(target, text);
          },
        },
        content,
      );
    }
