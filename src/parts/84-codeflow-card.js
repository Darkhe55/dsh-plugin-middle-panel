// Pinned/hover code card: node header, marks summary, source preview and annotation editor.

// The soft buffer between a node and its hover card: the pointer may leave the node on its way
// to the card, so the card stays while the pointer approaches it.
const FLOW_SOFT_BUFFER = 28; // px around the card that still counts as on the way to it
const FLOW_SOFT_IDLE_MS = 320; // a pointer that stops moving ends the travel

const flowCardRectDistance = (rect, x, y) => {
  const dx = Math.max(rect.left - x, 0, x - rect.right);
  const dy = Math.max(rect.top - y, 0, y - rect.bottom);
  return Math.sqrt(dx * dx + dy * dy);
};

// 'keep' inside the buffer and while the distance shrinks; 'close' once the pointer moves away
// from the card beyond the buffer distance.
const flowSoftBufferVerdict = (distance, lastDistance) => {
  if (distance <= FLOW_SOFT_BUFFER) return 'keep';
  if (lastDistance === null || distance < lastDistance) return 'keep';
  return 'close';
};

// The hover card element the pointer may be travelling to; a pinned card is never the target.
const flowHoverCardRect = () => {
  if (typeof document === 'undefined' || !document.querySelector) return null;
  const element = document.querySelector('.dshcv-flowcard:not(.is-pinned)');
  if (!element || typeof element.getBoundingClientRect !== 'function') return null;
  return element.getBoundingClientRect();
};

function FlowCard(props) {
  const node = props.node;
  const pinned = Boolean(props.pinned);
  const currentPath = props.currentPath;
  const sourceLines = props.sourceLines || [];
  useVersion();
  const marks = store.marks;
  const nodePath = flowNodePath(node, currentPath);
  const nodeMarks = marks.filter((mark) => flowMarkHitsNode(node, mark, currentPath));
  // A note may point at a fragment the reader selected in the code. The browser drops a text
  // selection the moment the textarea takes the focus, so the range is snapshotted here and the
  // annotation keeps pointing at that fragment instead of the whole node.
  const [picked, setPicked] = React.useState(null);
  const codeWrapRef = React.useRef(null);
  const target = picked ? { from: picked.from, to: picked.to } : flowNodeLineRange(node);
  const exactMark = picked
    ?
      (marks || []).find(
        (mark) =>
          mark.kind === 'text' &&
          Array.isArray(mark.lines) &&
          sameFile(mark.path, nodePath) &&
          mark.lines[0] === target.from &&
          mark.lines[1] === target.to,
      ) || null
    : flowNodeExactMark(node, marks, currentPath);
  const [note, setNote] = React.useState(exactMark ? exactMark.note || '' : '');
  const [message, setMessage] = React.useState('');
  const exactIdRef = React.useRef(exactMark ? exactMark.id : '');
  const noteRef = React.useRef(null);
  React.useEffect(() => {
    const currentId = exactMark ? exactMark.id : '';
    if (currentId !== exactIdRef.current) {
      exactIdRef.current = currentId;
      setNote(exactMark ? exactMark.note || '' : '');
    }
  }, [exactMark && exactMark.id]);
  const readPicked = () => {
    const wrap = codeWrapRef.current;
    const selection = typeof window !== 'undefined' && window.getSelection ? window.getSelection() : null;
    if (!wrap || !selection || !selection.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (!wrap.contains(range.commonAncestorContainer)) return;
    const lineOf = (node) => {
      const element = node && node.nodeType === 1 ? node : node && node.parentElement;
      const row = element && element.closest ? element.closest('[data-flow-line]') : null;
      return row ? Number(row.getAttribute('data-flow-line')) || 0 : 0;
    };
    const start = lineOf(range.startContainer);
    const end = lineOf(range.endContainer);
    const quote = String(selection.toString() || '').trim().slice(0, 1200);
    if (!start || !end || !quote) return;
    setPicked({ from: Math.min(start, end), to: Math.max(start, end), quote });
  };
  // Highlight with the language the flow view actually parsed: the active file's detection
  // result, otherwise a detection over the node's own code, with the extension as last resort.
  const nodeLang =
    (sameFile(nodePath, currentPath) && props.lang) ||
    flowDetectLang(String(node.code || '').split('\n'), nodePath, flowReadLangOverride(nodePath)).lang ||
    flowLangOf(nodePath);
  const codeStart = node.startLine || node.line || 1;
  // A statement's preceding comments are part of its reading context: show them above the code
  // and shift the numbering so the statement keeps its real line number.
  const noteLines = node.note ? String(node.note).split('\n') : [];
  const previewCode = noteLines.length ? noteLines.join('\n') + '\n' + (node.code || '') : node.code || '';
  const previewStart = Math.max(1, codeStart - noteLines.length);
  const codeHeight = Math.max(120, Math.min(420, props.maxCodeHeight || 360));
  const saveAnnotation = () => {
    try {
      if (exactMark) {
        if (typeof setMarkNote === 'function') setMarkNote(exactMark.id, note);
        return store.marks.find((mark) => mark.id === exactMark.id) || Object.assign({}, exactMark, { note });
      }
      const context = flowContextAround(
        sameFile(nodePath, currentPath) && sourceLines.length ? sourceLines : String(node.code || '').split('\n'),
        target.from,
        target.to,
      );
      const number = addMark({
        kind: 'text',
        path: nodePath,
        lines: [target.from, target.to],
        quote: picked ? picked.quote : node.kind === 'module' ? '' : String(node.code || '').slice(0, 1200),
        note: note || '',
        flowLevel: props.granularity || 'function',
        flowLabel: node.label || '',
        context,
      });
      if (!number) return null;
      return store.marks.find((mark) => mark.n === number) || null;
    } catch (error) {
      return null;
    }
  };
  const saveOnly = () => {
    const saved = saveAnnotation();
    if (!saved) {
      setMessage(t('未能添加标注'));
      return;
    }
    setMessage(exactMark ? t('已更新标注') : t('已标注为 #{number}', { number: saved.n }));
  };
  const saveAndSend = () => {
    const saved = saveAnnotation();
    if (!saved) {
      setMessage(t('未能添加标注'));
      return;
    }
    let result = 'failed';
    try {
      if (typeof sendOneMark === 'function') result = sendOneMark(saved);
    } catch (error) {
      result = 'failed';
    }
    setMessage(result === 'ok' ? t('已填入输入框') : result === 'copied' ? t('已复制到剪贴板') : t('发送失败'));
  };
  const pathLine = node.kind === 'module' ? node.path : node.path && node.path !== currentPath ? node.path : '';
  const header = h(
    'div',
    { className: 'dshcv-flowcardhead' },
    h(
      'div',
      { className: 'dshcv-flowcardtitlewrap' },
      h('span', { className: 'dshcv-flowcardkind', 'data-kind': node.kind }, flowNodeGlyph(node.kind)),
      h('span', { className: 'dshcv-flowcardtitle', title: node.label }, node.label),
    ),
    pinned
      ? h(
          'button',
          {
            type: 'button',
            className: 'dshcv-btn',
            'data-kind': 'quiet',
            title: t('关闭'),
            'aria-label': t('关闭'),
            onClick: props.onClose,
          },
          '×',
        )
      : null,
  );
  const meta = h(
    'div',
    { className: 'dshcv-flowcardmeta' },
    pathLine ? h('span', { className: 'dshcv-flowcardpath', title: pathLine }, pathLine) : null,
    pathLine && node.subtitle ? ' · ' : null,
    node.subtitle ? h('span', null, node.subtitle) : null,
    nodeMarks.length
      ? h(
          'span',
          { className: 'dshcv-flowcardtags' },
          nodeMarks.slice(0, 6).map((mark) => h('span', { key: mark.id, className: 'dshcv-flowtag', title: mark.note || '' }, '#' + mark.n)),
          nodeMarks.length > 6 ? h('span', { className: 'dshcv-flowtag' }, '+' + (nodeMarks.length - 6)) : null,
        )
      : null,
  );
  // The hover card carries the same annotation area as the pinned one; focusing it pins the node
  // so a note is never lost when the pointer leaves.
  const editor = h(
    'div',
    { className: 'dshcv-flowannot', onPointerDown: pinned ? undefined : props.onNoteFocus },
        picked
          ? h(
              'div',
              { className: 'dshcv-flowpicked' },
              h('span', null, t('已选第 {from}–{to} 行', { from: picked.from, to: picked.to })),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-btn',
                  'data-kind': 'quiet',
                  title: t('关闭'),
                  'aria-label': t('关闭'),
                  onClick: () => setPicked(null),
                },
                '×',
              ),
            )
          : null,
        h('textarea', {
          ref: noteRef,
          className: 'dshcv-flowcardnote',
          value: note,
          placeholder: t('写下对这段代码的修改意见'),
          spellCheck: false,
          onChange: (event) => setNote(event.target.value),
          onFocus: pinned ? undefined : props.onNoteFocus,
        }),
        h(
          'div',
          { className: 'dshcv-flowcardactions' },
          h(
            'button',
            { type: 'button', className: 'dshcv-btn', 'data-kind': 'primary', onClick: saveAndSend },
            exactMark ? t('更新并发送') : t('添加并发送'),
          ),
          h(
            'button',
            { type: 'button', className: 'dshcv-btn', 'data-kind': 'quiet', onClick: saveOnly },
            exactMark ? t('更新标注') : t('添加标注'),
          ),
          props.onOpenSource
            ? h(
                'button',
                { type: 'button', className: 'dshcv-btn', 'data-kind': 'quiet', onClick: () => props.onOpenSource(codeStart) },
                t('在源代码中打开第 {line} 行', { line: codeStart }),
              )
            : null,
          message ? h('span', { className: 'dshcv-msg' }, message) : null,
        ),
  );
  const style = {
    left: props.left + 'px',
    top: props.top + 'px',
    width: props.width + 'px',
    maxHeight: props.maxHeight + 'px',
  };
  return h(
    'div',
    {
      className:
        'dshcv-flowcard' +
        (pinned ? ' is-pinned' : '') +
        (props.leaving ? ' is-leaving' : '') +
        (props.side === 'left' ? ' is-left' : ''),
      style,
      onPointerDown: (event) => event.stopPropagation(),
      onPointerEnter: pinned ? undefined : props.onHoverEnter,
      onPointerLeave: pinned ? undefined : props.onHoverLeave,
      role: pinned ? 'dialog' : undefined,
      tabIndex: pinned ? -1 : undefined,
      'aria-label': node.label,
    },
    header,
    meta,
    h(
      'div',
      {
        className: 'dshcv-flowcodewrap',
        style: { maxHeight: codeHeight + 'px' },
        ref: codeWrapRef,
        onMouseUp: readPicked,
        onKeyUp: readPicked,
      },
      h(FlowCodePreview, {
        code: previewCode,
        lang: nodeLang,
        startLine: previewStart,
        pickedFrom: picked ? picked.from : 0,
        pickedTo: picked ? picked.to : 0,
      }),
    ),
    editor,
  );
}
