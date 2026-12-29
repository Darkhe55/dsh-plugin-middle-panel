// Pinned/hover code card: node header, marks summary, source preview and annotation editor.

function FlowCard(props) {
  const node = props.node;
  const pinned = Boolean(props.pinned);
  const currentPath = props.currentPath;
  const sourceLines = props.sourceLines || [];
  useVersion();
  const marks = store.marks;
  const nodePath = flowNodePath(node, currentPath);
  const nodeMarks = marks.filter((mark) => flowMarkHitsNode(node, mark, currentPath));
  const exactMark = flowNodeExactMark(node, marks, currentPath);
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
        node.startLine,
        node.endLine,
      );
      const number = addMark({
        kind: 'text',
        path: nodePath,
        lines: [node.startLine, node.endLine],
        quote: node.kind === 'module' ? '' : String(node.code || '').slice(0, 1200),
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
  const editor = pinned
    ? h(
        'div',
        { className: 'dshcv-flowannot' },
        h('textarea', {
          ref: noteRef,
          className: 'dshcv-flowcardnote',
          value: note,
          placeholder: t('写下对这段代码的修改意见'),
          spellCheck: false,
          onChange: (event) => setNote(event.target.value),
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
      )
    : h(
        'button',
        { type: 'button', className: 'dshcv-btn dshcv-flowcardpin', onClick: props.onPinFromCard },
        t('固定并标注'),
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
      { className: 'dshcv-flowcodewrap', style: { maxHeight: codeHeight + 'px' } },
      h(FlowCodePreview, { code: previewCode, lang: nodeLang, startLine: previewStart }),
    ),
    editor,
  );
}
