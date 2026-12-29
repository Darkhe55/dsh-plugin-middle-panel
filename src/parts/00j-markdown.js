
    // ---------------- markdown ----------------
    // Small renderer: no dependency, and it builds React nodes instead of
    // injecting HTML, so a document can never execute markup.
    const inlineMd = (text) => {
      const nodes = [];
      const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(~~[^~\n]+~~)|(\*[^*\n]+\*)|(!\[[^\]]*\]\([^)\s]+\))|(\[[^\]]+\]\((?:https?:|mailto:|#)[^\s)]+\))|(\\\([^)\n]*\\\))|(\\\[[^\]\n]*\\\])|(\$[^$\n]+\$)/g;
      let last = 0;
      let match;
      while ((match = pattern.exec(text)) !== null) {
        if (match.index > last) nodes.push(text.slice(last, match.index));
        const token = match[0];
        const key = 'i' + match.index;
        if (token.startsWith('`')) nodes.push(h('code', { key }, token.slice(1, -1)));
        else if (token.startsWith('**')) nodes.push(h('strong', { key }, token.slice(2, -2)));
        else if (token.startsWith('~~')) nodes.push(h('del', { key }, token.slice(2, -2)));
        else if (token.startsWith('![')) {
          // A preview document has no base URL for relative assets, so an image is
          // shown as a labelled chip instead of a broken <img>.
          const image = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(token);
          nodes.push(
            h(
              'span',
              { key, className: 'dshcv-imgchip', title: image ? image[2] : '' },
              (image && image[1] ? image[1] : t('图片')) + ' · ' + (image ? image[2] : ''),
            ),
          );
        } else if (token.startsWith('*')) nodes.push(h('em', { key }, token.slice(1, -1)));
        else if (token.startsWith('\\(') || token.startsWith('\\[')) {
          nodes.push(h(MathTex, { key, tex: token.slice(2, -2), display: token.startsWith('\\[') }));
        } else if (token.startsWith('$')) {
          const tex = token.slice(1, -1);
          // Money and bare numbers stay text; only a plausible formula is rendered.
          if (isInlineMath(tex)) nodes.push(h(MathTex, { key, tex }));
          else nodes.push(token);
        } else {
          const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
          nodes.push(h('a', { key, href: link[2], target: '_blank', rel: 'noreferrer' }, link[1]));
        }
        last = match.index + token.length;
      }
      if (last < text.length) nodes.push(text.slice(last));
      return nodes;
    };

    const parseMarkdown = (text) => {
      const source = String(text || '').split('\n');
      const blocks = [];
      let paragraph = [];
      let paragraphLine = 0;
      let list = null;
      let fence = null;
      // Every block remembers the source line it came from, so a selection in the
      // rendered view can still be numbered as line ranges.
      const push = (element, line) => blocks.push(React.cloneElement(element, { 'data-line': line }));
      const flushParagraph = () => {
        if (!paragraph.length) return;
        push(h('p', { key: 'p' + blocks.length }, inlineMd(paragraph.join(' '))), paragraphLine);
        paragraph = [];
      };
      const flushList = () => {
        if (!list) return;
        push(
          h(
            list.ordered ? 'ol' : 'ul',
            { key: 'l' + blocks.length },
            list.items.map((item, index) =>
              h(
                'li',
                {
                  key: index,
                  'data-line': item.line,
                  className: list.task ? 'dshcv-task' : undefined,
                },
                list.task ? h('span', { className: 'dshcv-check' }, item.checked ? '☑' : '☐') : null,
                inlineMd(item.text),
              ),
            ),
          ),
          list.line,
        );
        list = null;
      };
      const flushAll = () => {
        flushParagraph();
        flushList();
      };

      for (let index = 0; index < source.length; index += 1) {
        const line = source[index];
        const lineNo = index + 1;
        if (fence) {
          if (/^```/.test(line)) {
            // ```math / ```latex / ```tex carry a formula, not code to read.
            if (/^(math|latex|tex)$/i.test(fence.lang)) {
              push(h(MathTex, { key: 'm' + blocks.length, tex: fence.lines.join('\n'), display: true }), fence.line);
            } else {
              push(h('pre', { key: 'c' + blocks.length }, h('code', null, fence.lines.join('\n'))), fence.line);
            }
            fence = null;
          } else {
            fence.lines.push(line);
          }
          continue;
        }
        const fenceStart = /^```(\w*)/.exec(line);
        if (fenceStart) {
          flushAll();
          fence = { lang: fenceStart[1] || '', lines: [], line: lineNo };
          continue;
        }
        if (!line.trim()) {
          flushAll();
          continue;
        }
        // Display math comes before headings: an opener starts a block like `#` does.
        const mathBlock = readMathBlock(source, index);
        if (mathBlock) {
          flushAll();
          push(h(MathTex, { key: 'm' + blocks.length, tex: mathBlock.tex, display: true }), mathBlock.line);
          index = mathBlock.end;
          continue;
        }
        const heading = /^(#{1,6})\s+(.*)$/.exec(line);
        if (heading) {
          flushAll();
          push(h('h' + heading[1].length, { key: 'h' + blocks.length }, inlineMd(heading[2])), lineNo);
          continue;
        }
        if (/^(\s*)(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
          flushAll();
          push(h('hr', { key: 'r' + blocks.length }), lineNo);
          continue;
        }
        const quote = /^>\s?(.*)$/.exec(line);
        if (quote) {
          flushAll();
          push(h('blockquote', { key: 'q' + blocks.length }, inlineMd(quote[1])), lineNo);
          continue;
        }
        // Tables: a pipe row followed by a separator row.
        if (/^\s*\|.*\|\s*$/.test(line) && index + 1 < source.length && /^\s*\|?[\s:-]*-[\s|:-]*\|?\s*$/.test(source[index + 1])) {
          flushAll();
          const cells = (row) =>
            row
              .replace(/^\s*\|/, '')
              .replace(/\|\s*$/, '')
              .split('|')
              .map((cell) => cell.trim());
          const head = cells(line);
          const rows = [];
          const tableLine = lineNo;
          let cursor = index + 2;
          while (cursor < source.length && /^\s*\|.*\|\s*$/.test(source[cursor])) {
            rows.push({ cells: cells(source[cursor]), line: cursor + 1 });
            cursor += 1;
          }
          index = cursor - 1;
          push(
            h(
              'table',
              { key: 'tb' + blocks.length, className: 'dshcv-mdtable' },
              h('thead', null, h('tr', null, head.map((cell, column) => h('th', { key: 'th' + column }, inlineMd(cell))))),
              h(
                'tbody',
                null,
                rows.map((row, rowIndex) =>
                  h(
                    'tr',
                    { key: 'tr' + rowIndex },
                    head.map((cell, column) => h('td', { key: 'td' + column }, inlineMd(row.cells[column] || ''))),
                  ),
                ),
              ),
            ),
            tableLine,
          );
          continue;
        }
        // Task list items carry a checkbox state in the marker.
        const task = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(line);
        if (task) {
          flushParagraph();
          if (!list || list.ordered || !list.task) {
            flushList();
            list = { ordered: false, task: true, items: [], line: lineNo };
          }
          list.items.push({ text: task[2], line: lineNo, checked: task[1].toLowerCase() === 'x' });
          continue;
        }
        const unordered = /^\s*[-*+]\s+(.*)$/.exec(line);
        const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
        if (unordered || ordered) {
          flushParagraph();
          const isOrdered = Boolean(ordered);
          if (!list || list.ordered !== isOrdered) {
            flushList();
            list = { ordered: isOrdered, items: [], line: lineNo };
          }
          list.items.push({ text: (unordered || ordered)[1], line: lineNo });
          continue;
        }
        flushList();
        if (!paragraph.length) paragraphLine = lineNo;
        paragraph.push(line.trim());
      }
      // The last block has no terminating blank line, so flush what is pending.
      if (fence) {
        if (/^(math|latex|tex)$/i.test(fence.lang)) {
          push(h(MathTex, { key: 'm' + blocks.length, tex: fence.lines.join('\n'), display: true }), fence.line || source.length);
        } else {
          push(h('pre', { key: 'c' + blocks.length }, h('code', null, fence.lines.join('\n'))), fence.line || source.length);
        }
      }
      flushAll();
      return blocks;
    };

    // Hover classes are applied to an already parsed tree, so moving the mouse
    // never re-parses the document.
    const applyMarkdownHover = (blocks, from, to) => {
      if (!from || !to) return blocks;
      const spans = blocks.map((block, index) => {
        const start = Number(block.props['data-line']) || 0;
        const next = index + 1 < blocks.length ? Number(blocks[index + 1].props['data-line']) || 0 : 0;
        return { start, end: next > start ? next - 1 : Infinity };
      });
      return blocks.map((block, index) => {
        const span = spans[index];
        const hit = span.start > 0 && from <= span.end && to >= span.start;
        if (hit) return supportsCssHighlights() ? block : React.cloneElement(block, { className: (block.props.className ? block.props.className + ' ' : '') + 'dshcv-spot' });
        return React.cloneElement(block, {
          className: (block.props.className ? block.props.className + ' ' : '') + 'dshcv-dim',
        });
      });
    };

    const MarkdownBody = (props) => {
      const blocks = React.useMemo(() => parseMarkdown(props.text), [props.text]);
      const shown = React.useMemo(
        () => applyMarkdownHover(blocks, props.hoverFrom, props.hoverTo),
        [blocks, props.hoverFrom, props.hoverTo],
      );
      return h('div', { className: 'dshcv-md' }, shown);
    };
