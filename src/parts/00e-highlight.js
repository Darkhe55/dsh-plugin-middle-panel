
    // ---------------- code highlighting ----------------
    // A small tokenizer instead of a syntax library: the panel ships as one file with
    // no runtime dependencies, and reading code only needs keywords, strings,
    // comments, numbers and call sites to stand apart.
    const CODE_LANG = {
      js: 'js', mjs: 'js', cjs: 'js', jsx: 'js',
      ts: 'ts', tsx: 'ts', mts: 'ts', cts: 'ts',
      json: 'json', jsonc: 'json', json5: 'json',
      html: 'html', htm: 'html', xml: 'html', xsl: 'html', vue: 'html',
      css: 'css', scss: 'css', sass: 'css', less: 'css', styl: 'css',
      py: 'py', pyw: 'py',
      rs: 'rs', go: 'go',
      java: 'java', kt: 'java', kts: 'java', scala: 'java', groovy: 'java',
      c: 'c', h: 'c', cc: 'c', cpp: 'c', cxx: 'c', hpp: 'c', cs: 'c',
      php: 'php', rb: 'rb', lua: 'lua',
      sh: 'sh', bash: 'sh', zsh: 'sh', fish: 'sh', ps1: 'sh', bat: 'sh', cmd: 'sh',
      yml: 'yaml', yaml: 'yaml', toml: 'yaml', ini: 'yaml', cfg: 'yaml', conf: 'yaml',
      sql: 'sql',
      graphql: 'js', gql: 'js', prisma: 'js',
    };

    const codeLangOf = (path) => {
      const match = /\.([a-z0-9]+)$/i.exec(String(path || ''));
      return match ? CODE_LANG[match[1].toLowerCase()] || '' : '';
    };

    const CODE_KEYWORDS = {
      js: 'const let var function return if else for while do switch case break continue new class extends super this import export from default async await try catch finally throw typeof instanceof in of delete void yield static null undefined true false',
      ts: 'const let var function return if else for while do switch case break continue new class extends super this import export from default async await try catch finally throw typeof instanceof in of delete void yield static null undefined true false interface type enum implements declare readonly public private protected abstract as satisfies namespace keyof infer never unknown any',
      json: 'true false null',
      css: 'important media supports keyframes import font-face root',
      py: 'def class return if elif else for while break continue import from as pass raise try except finally with lambda yield global nonlocal assert del in is not and or None True False async await self match case',
      rs: 'fn let mut const struct enum impl trait for while loop if else match return use mod pub crate self super as where async await move ref dyn box unsafe true false Some None Ok Err',
      go: 'func var const type struct interface map chan go defer select case switch default for range if else return break continue package import nil true false make new len cap append',
      java: 'public private protected class interface extends implements new return if else for while do switch case break continue static final void int long double float boolean char byte short this super try catch finally throw throws import package abstract synchronized volatile transient native enum record true false null instanceof var',
      c: 'int char float double void long short unsigned signed struct union enum typedef static const volatile extern return if else for while do switch case break continue sizeof goto class namespace template public private protected virtual override new delete this nullptr true false using include define',
      php: 'function class return if else elseif foreach for while switch case break continue new echo print public private protected static const use namespace try catch finally throw true false null array isset unset',
      rb: 'def end class module return if elsif else unless while until for in do begin rescue ensure raise yield lambda proc true false nil self require include attr_accessor',
      lua: 'function local return if then elseif else end for while repeat until do break in pairs ipairs true false nil and or not require',
      sh: 'if then else elif fi for while do done case esac function return export local set unset echo cd exit source alias read shift',
      yaml: 'true false null yes no on off',
      sql: 'select from where insert into values update set delete create table alter drop index join left right inner outer on group by order having limit offset union all distinct as and or not null is in like between case when then else end primary key foreign references default',
    };

    // \x60 keeps a literal backtick out of this source line while still quoting
    // template strings; the second entry is a single quote.
    const CODE_BACKTICK = '\x60';
    const CODE_SINGLE = String.fromCharCode(39);
    const CODE_DOUBLE = String.fromCharCode(34);

    const CODE_COMMENT = {
      js: '//', ts: '//', css: '', json: '', html: '',
      py: '#', rs: '//', go: '//', java: '//', c: '//', php: '//',
      rb: '#', lua: '--', sh: '#', yaml: '#', sql: '--',
    };
    const CODE_BLOCK = {
      js: ['/*', '*/'], ts: ['/*', '*/'], css: ['/*', '*/'], c: ['/*', '*/'],
      java: ['/*', '*/'], php: ['/*', '*/'], rs: ['/*', '*/'], go: ['/*', '*/'],
      sql: ['/*', '*/'], html: ['<!--', '-->'],
    };
    const CODE_TYPE_LANGS = { ts: true, rs: true, go: true, java: true, c: true };

    const codeQuotes = (lang) => {
      const base = CODE_SINGLE + CODE_DOUBLE;
      if (lang === 'js' || lang === 'ts' || lang === 'go') return base + CODE_BACKTICK;
      if (lang === 'json') return CODE_DOUBLE;
      if (lang === 'rs' || lang === 'yaml' || lang === 'py') return base;
      if (lang === 'sql') return base;
      return base;
    };

    const codeKeywords = (lang) => new Set(String(CODE_KEYWORDS[lang] || '').split(' ').filter(Boolean));

    const tokensOf = (tokens) => {
      const push = (text, cls) => {
        if (!text) return;
        const last = tokens[tokens.length - 1];
        if (last && last[1] === cls) last[0] += text;
        else tokens.push([text, cls]);
      };
      return push;
    };

    // One pass per line; only block comments carry state to the next line.
    const tokenizeCodeLine = (line, lang, state) => {
      const tokens = [];
      const push = tokensOf(tokens);
      const comment = CODE_COMMENT[lang] || '';
      const block = CODE_BLOCK[lang];
      const quotes = codeQuotes(lang);
      const keywords = codeKeywords(lang);
      let open = state && state.block ? state.block : '';
      let i = 0;
      while (i < line.length) {
        if (open) {
          const close = line.indexOf(open, i);
          if (close < 0) {
            push(line.slice(i), 'com');
            return { tokens, state: { block: open } };
          }
          push(line.slice(i, close + open.length), 'com');
          i = close + open.length;
          open = '';
          continue;
        }
        if (block && line.startsWith(block[0], i)) {
          open = block[1];
          i += block[0].length;
          continue;
        }
        if (comment && line.startsWith(comment, i)) {
          push(line.slice(i), 'com');
          return { tokens, state: { block: '' } };
        }
        const char = line[i];
        if (quotes.includes(char)) {
          let j = i + 1;
          while (j < line.length) {
            if (line[j] === '\\') {
              j += 2;
              continue;
            }
            if (line[j] === char) {
              j += 1;
              break;
            }
            j += 1;
          }
          push(line.slice(i, j), 'str');
          i = j;
          continue;
        }
        if (char >= '0' && char <= '9') {
          let j = i + 1;
          while (j < line.length && /[0-9a-fA-FxX._]/.test(line[j])) j += 1;
          push(line.slice(i, j), 'num');
          i = j;
          continue;
        }
        if (/[A-Za-z_$@]/.test(char)) {
          let j = i + 1;
          while (j < line.length && /[A-Za-z0-9_$-]/.test(line[j])) j += 1;
          const word = line.slice(i, j);
          const lower = word.toLowerCase();
          const isCall = /^\s*\(/.test(line.slice(j));
          let cls = '';
          if (keywords.has(word) || keywords.has(lower)) cls = 'kw';
          else if (isCall) cls = 'fn';
          else if (CODE_TYPE_LANGS[lang] && /^[A-Z]/.test(word)) cls = 'type';
          push(word, cls);
          i = j;
          continue;
        }
        if ('{}()[];,.:=+-*/%<>!&|^~?'.includes(char)) {
          push(char, 'punc');
          i += 1;
          continue;
        }
        push(char, '');
        i += 1;
      }
      return { tokens, state: { block: open } };
    };

    // Markup gets its own pass: tags and attribute names are what make a page readable.
    const tokenizeHtmlLine = (line, state) => {
      const tokens = [];
      const push = tokensOf(tokens);
      let open = state && state.block ? state.block : '';
      let i = 0;
      while (i < line.length) {
        if (open) {
          const close = line.indexOf('-->', i);
          if (close < 0) {
            push(line.slice(i), 'com');
            return { tokens, state: { block: open } };
          }
          push(line.slice(i, close + 3), 'com');
          i = close + 3;
          open = '';
          continue;
        }
        if (line.startsWith('<!--', i)) {
          open = '-->';
          i += 4;
          continue;
        }
        const char = line[i];
        if (char === '<') {
          const close = line.indexOf('>', i);
          const end = close < 0 ? line.length : close + 1;
          const chunk = line.slice(i, end);
          const match = /^(<\/?)([A-Za-z0-9:-]+)/.exec(chunk);
          if (match) {
            push(match[1], 'punc');
            push(match[2], 'tag');
            let rest = chunk.slice(match[0].length);
            let at = 0;
            while (at < rest.length) {
              const attr = /^\s*([A-Za-z_:@][-A-Za-z0-9_:.]*)(=)("[^"]*"|'[^']*')?/.exec(rest.slice(at));
              if (!attr) break;
              push(attr[1], 'attr');
              push(attr[2], 'punc');
              if (attr[3]) push(attr[3], 'str');
              at += attr[0].length;
            }
            push(rest.slice(at), 'punc');
          } else {
            push(chunk, 'punc');
          }
          i = end;
          continue;
        }
        if (char === CODE_DOUBLE || char === CODE_SINGLE) {
          const close = line.indexOf(char, i + 1);
          const end = close < 0 ? line.length : close + 1;
          push(line.slice(i, end), 'str');
          i = end;
          continue;
        }
        let j = i;
        while (j < line.length && line[j] !== '<' && line[j] !== CODE_DOUBLE && line[j] !== CODE_SINGLE) j += 1;
        push(line.slice(i, j), '');
        i = j;
      }
      return { tokens, state: { block: open } };
    };

    // Lines beyond the budget stay plain: a huge log should not cost tokens it
    // never shows.
    const HIGHLIGHT_LINE_BUDGET = 4000;
    const buildCodeLines = (text, lang) => {
      if (!lang) return null;
      const lines = String(text || '').split('\n');
      const out = [];
      let state = { block: '' };
      for (let index = 0; index < lines.length; index += 1) {
        if (index >= HIGHLIGHT_LINE_BUDGET) {
          out.push([[lines[index], '']]);
          continue;
        }
        const result =
          lang === 'html' ? tokenizeHtmlLine(lines[index], state) : tokenizeCodeLine(lines[index], lang, state);
        state = result.state || { block: '' };
        out.push(result.tokens.length ? result.tokens : [['', '']]);
      }
      return out;
    };

    const parseTime = (text) => {
    // Lenient on purpose: "1:" means one minute, ":30" means half a minute.
    const raw = String(text === undefined || text === null ? '' : text).replace(/\s+/g, '');
    if (!raw) return NaN;
    const parts = raw.split(':');
    if (parts.length > 3) return NaN;
    let total = 0;
    for (const part of parts) {
      if (part === '') {
        total *= 60;
        continue;
      }
      if (!/^\d+(\.\d+)?$/.test(part)) return NaN;
      total = total * 60 + Number(part);
    }
    return total;
    };

    // "4% x 37%" says nothing about where; a coarse anchor plus the exact offset
    // does, and it stays short enough for the rail.
    const regionWhere = (rect) => {
      const values = (rect || []).map((value) => Number(value) || 0);
      const x = values[0];
      const y = values[1];
      const w = values[2];
      const h = values[3];
      const centerX = x + w / 2;
      const centerY = y + h / 2;
      const column = centerX < 0.34 ? t('左') : centerX > 0.66 ? t('右') : t('中');
      const row = centerY < 0.34 ? t('上') : centerY > 0.66 ? t('下') : t('中');
      const anchor = row === t('中') && column === t('中') ? t('中部') : row + column;
      return t('{anchor} · 距左 {left}%、距上 {top}% · {width}% × {height}%', {
        anchor,
        left: Math.round(x * 100),
        top: Math.round(y * 100),
        width: Math.round(w * 100),
        height: Math.round(h * 100),
      });
    };

    const markWhere = (mark) =>
      mark.kind === 'text'
        ? mark.flowLevel === 'module'
          ? t('整文件')
          : mark.lines && mark.lines[0] === mark.lines[1]
          ? t('第 {line} 行', { line: mark.lines[0] })
          : t('第 {from}-{to} 行', { from: mark.lines[0], to: mark.lines[1] })
        : mark.kind === 'paragraph'
          ? t('第 {index} 段', { index: mark.paragraph })
          : mark.kind === 'spot'
            ? mark.label || t('选取')
            : mark.kind === 'element'
              ? t('元素 `{selector}`', { selector: mark.selector })
              : mark.kind === 'layer'
                ? t('图层 `{selector}`', { selector: mark.selector })
                : mark.kind === 'video'
? timeLabel(mark) + (Array.isArray(mark.rect) ? t(' · 画面区域') : '')
  : mark.text && Array.isArray(mark.bands)
    ? t('第 {page} 页 · 引用文字（{lines} 行）', { page: mark.page || 1, lines: mark.bands.length })
  : mark.norm && Array.isArray(mark.rect)
    ? t('第 {page} 页 · {where}', { page: mark.page || 1, where: regionWhere(mark.rect) })
    : t('区域 ({rect})', { rect: (mark.rect || []).join(', ') });

    const markToBlock = (mark) => {
      const lines = [mark.n + '. `' + mark.path + '` — ' + markWhere(mark)];
      if (mark.quote) {
        for (const quoteLine of String(mark.quote).split('\n').slice(0, 6)) lines.push('   > ' + quoteLine);
      }
      // A 3D face needs more than an index: the index is only meaningful inside the
      // exact file version that produced it, while the corners and normal let the
      // reader locate the same face again.
      if (mark.kind === 'spot' && Array.isArray(mark.vertices) && mark.vertices.length === 3) {
        const point = (value) => '(' + value.map((item) => Number(item).toFixed(3)).join(', ') + ')';
        lines.push('   > ' + t('顶点 {points}', { points: mark.vertices.map(point).join(' ') }));
        const bits = [];
        if (Array.isArray(mark.normal)) bits.push(t('法线 {normal}', { normal: point(mark.normal) }));
        if (typeof mark.area === 'number') bits.push(t('面积 {area}', { area: mark.area.toFixed(3) }));
        if (mark.place) bits.push(t('位于模型 {place}', { place: mark.place }));
        if (typeof mark.triangles === 'number') bits.push(t('该模型共 {count} 个三角面', { count: Number(mark.triangles).toLocaleString() }));
        if (bits.length) lines.push('   > ' + bits.join(' · '));
      }
      lines.push(t('   意见：{note}', { note: mark.note && mark.note.trim() ? mark.note.trim() : t('（未填写，请按引用判断）') }));
      return lines.join('\n');
    };

    const buildMarkdown = () => {
      const marks = store.marks.filter((mark) => !mark.done).sort((a, b) => a.n - b.n);
      if (!marks.length) return '';
      const lines = [t('以下是我在画布面板中的标注（共 {count} 条），请按编号逐条处理：', { count: marks.length }), ''];
      // Group by file: a review that touches three files reads far better when the
      // marks arrive under the file they belong to.
      let currentFile = '';
      for (const mark of marks) {
        if (mark.path !== currentFile) {
          currentFile = mark.path;
          lines.push('### `' + currentFile + '`');
          lines.push('');
        }
        lines.push(markToBlock(mark));
        lines.push('');
      }
      return lines.join('\n').slice(0, 12000);
    };

    // Insert arbitrary text into the composer, sharing one path with sendMarks.
    const insertIntoComposer = (text) => {
      const actions = store.actions;
      if (actions && typeof actions.captureInsertion === 'function' && typeof actions.insertText === 'function') {
        try {
          const captured = actions.captureInsertion();
          const span = captured && captured.span !== undefined ? captured.span : captured;
          actions.insertText(text, span);
          return 'ok';
        } catch (error) {
          devlog('insert-failed', [errText(error)]);
        }
      }
      if (actions && typeof actions.setDraft === 'function') {
        try {
          actions.setDraft(text);
          return 'ok';
        } catch (error) {
          devlog('insert-draft-failed', [errText(error)]);
        }
      }
      return 'failed';
    };

    // One mark straight to the composer, for the ⟶ button on a rail row.
    const sendOneMark = (mark) => {
      const result = insertIntoComposer(markToBlock(mark) + '\n');
      if (result !== 'ok') {
        copyMark(mark);
        return result;
      }
      // Auto-clear means "sent marks leave the rail"; for a single send that is
      // this one mark, never the whole list.
      if (sendPrefs.autoClear) {
        mutate({ marks: store.marks.filter((item) => item.id !== mark.id) });
        persist();
      }
      return result;
    };

    // Marks live in localStorage, so a review is otherwise tied to this install.
    // Exporting writes a small JSON document that can be versioned or handed over.
    const exportMarks = () => {
      if (!store.marks.length) return t('空标注');
      const payload = {
        kind: 'dsh-canvas-marks',
        version: 1,
        exportedAt: new Date().toISOString(),
        marks: store.marks,
      };
      const text = JSON.stringify(payload, null, 2);
      const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
      try {
        const blob = new Blob([text], { type: 'application/json' });
        const url = createObjectUrl(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'canvas-marks-' + stamp + '.json';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        setTimeout(() => revokeObjectUrl(url), 1000);
        return 'ok';
      } catch {
        return 'failed';
      }
    };

    // Import merges by locator: an identical spot keeps its existing number, a new
    // one continues the sequence, and notes from the file win when the row exists.
    const importMarks = async (file) => {
      const text = await file.text();
      let payload;
      try {
        payload = JSON.parse(text);
      } catch {
        return { ok: false, reason: t('不是有效的 JSON') };
      }
      const incoming = Array.isArray(payload) ? payload : payload && Array.isArray(payload.marks) ? payload.marks : null;
      if (!incoming) return { ok: false, reason: t('文件里没有 marks 数组') };
      let added = 0;
      let updated = 0;
      for (const raw of incoming) {
        if (!raw || !raw.path) continue;
        const candidate = Object.assign({}, raw, { path: normalizePath(raw.path) });
        delete candidate.n;
        const existing = store.marks.find((mark) => sameLocator(mark, candidate));
        if (existing) {
          if (candidate.note && candidate.note !== existing.note) {
            setMarkNote(existing.id, candidate.note);
            updated += 1;
          }
          continue;
        }
        addMark(candidate);
        added += 1;
      }
      return { ok: true, added, updated };
    };

    const sendMarks = () => {
      const text = buildMarkdown();
      if (!text) return t('空标注');
      const actions = store.actions;
      if (actions && typeof actions.captureInsertion === 'function' && typeof actions.insertText === 'function') {
        try {
          const captured = actions.captureInsertion();
          const span = captured && captured.span !== undefined ? captured.span : captured;
          actions.insertText(text + '\n', span);
          devlog('send', ['ok-insertText', 'capture=' + (captured ? Object.keys(captured).join(',') : 'none')]);
          return 'ok';
        } catch (error) {
          devlog('send-insertText-failed', [errText(error)]);
        }
      }
      if (actions && typeof actions.setDraft === 'function') {
        try {
          actions.setDraft(text + '\n');
          devlog('send', ['ok-setDraft']);
          return 'ok';
        } catch (error) {
          devlog('send-setDraft-failed', [errText(error)]);
        }
      }
      if (!actions) devlog('send', ['no-actions']);
      try {
        navigator.clipboard.writeText(text);
        return 'copied';
      } catch (error) {
        return 'failed';
      }
    };
