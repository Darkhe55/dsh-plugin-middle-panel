// SVG shapes and the syntax-highlighted code preview used by flow nodes and code cards.

function flowShapeRect(key, w, height, radius) {
  return h('rect', {
    key,
    className: 'dshcv-flowshape',
    x: 0.75,
    y: 0.75,
    width: Math.max(1, w - 1.5),
    height: Math.max(1, height - 1.5),
    rx: radius,
    ry: radius,
  });
}

function flowNodeGlyph(kind) {
  if (kind === 'module') return 'M';
  if (kind === 'class') return 'C';
  if (kind === 'line') return 'L';
  return 'ƒ';
}

function flowShapeElement(node, keyPrefix) {
  const w = node.w;
  const height = node.h;
  const components = [];
  const key = (name) => String(keyPrefix || 's') + ':' + name;
  if (node.kind === 'decision') {
    components.push(
      h('polygon', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        points: w / 2 + ',0 ' + w + ',' + height / 2 + ' ' + w / 2 + ',' + height + ' 0,' + height / 2,
      }),
    );
  } else if (node.kind === 'io') {
    const skew = Math.min(20, w * 0.08);
    components.push(
      h('polygon', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        points: skew + ',0 ' + w + ',0 ' + (w - skew) + ',' + height + ' 0,' + height,
      }),
    );
  } else if (flowIsTerminalKind(node.kind)) {
    components.push(flowShapeRect(key('shape'), w, height, Math.min(height / 2, 24)));
  } else if (node.kind === 'jump') {
    // A jump statement is a small tag: pointed on the left, flat on the right.
    const notch = Math.min(14, Math.max(6, w * 0.1));
    components.push(
      h('polygon', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        points: notch + ',0 ' + w + ',0 ' + w + ',' + height + ' ' + notch + ',' + height + ' 0,' + height / 2,
      }),
    );
  } else if (node.kind === 'guard') {
    // A guard clause (try / catch / rescue / defer) is a hexagon: a body with a point at both ends.
    const tip = Math.min(16, Math.max(8, w * 0.08));
    components.push(
      h('polygon', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        points: tip + ',0 ' + (w - tip) + ',0 ' + w + ',' + height / 2 + ' ' + (w - tip) + ',' + height + ' ' + tip + ',' + height + ' 0,' + height / 2,
      }),
    );
  } else if (node.kind === 'connector') {
    // A join with no statement of its own is a small hollow diamond.
    const half = Math.min(w, height) / 2;
    const cx = w / 2;
    const cy = height / 2;
    components.push(
      h('polygon', {
        key: key('shape'),
        className: 'dshcv-flowshape',
        points: cx + ',' + (cy - half) + ' ' + (cx + half) + ',' + cy + ' ' + cx + ',' + (cy + half) + ' ' + (cx - half) + ',' + cy,
      }),
    );
  } else {
    const radius = node.kind === 'module' ? 10 : node.kind === 'jump' ? 8 : 12;
    components.push(flowShapeRect(key('shape'), w, height, radius));
    if (flowIsFunctionKind(node.kind)) {
      components.push(
        h('line', {
          key: key('left'),
          className: 'dshcv-flowruleshape',
          x1: 11,
          y1: 9,
          x2: 11,
          y2: Math.max(9, height - 9),
        }),
      );
      components.push(
        h('line', {
          key: key('right'),
          className: 'dshcv-flowruleshape',
          x1: Math.max(11, w - 11),
          y1: 9,
          x2: Math.max(11, w - 11),
          y2: Math.max(9, height - 9),
        }),
      );
    }
    if (node.kind === 'module') {
      components.push(
        h('path', {
          key: key('tab'),
          className: 'dshcv-flowtabshape',
          d: 'M12,1 H' + Math.min(84, w - 14) + ' V9 H12 Z',
        }),
      );
    }
  }
  return h(
    'svg',
    {
      className: 'dshcv-flownodeshape',
      width: node.w,
      height: node.h,
      viewBox: '0 0 ' + node.w + ' ' + node.h,
      'aria-hidden': 'true',
      focusable: 'false',
    },
    components,
  );
}

function FlowCodePreview(props) {
  const code = String(props.code || '');
  const startLine = Number(props.startLine) || 1;
  const lang = props.lang || '';
  const manageable = code.length <= 240000 && code.split('\n').length <= 4000;
  const rows = React.useMemo(() => {
    if (!manageable) return null;
    const lines = code.split('\n');
    const tokens = buildCodeLines(code, lang);
    return lines.map((line, index) =>
      h(
        'div',
        { key: 'line' + index, className: 'dshcv-flowline', 'data-flow-line': startLine + index },
        h('span', { className: 'dshcv-flownumcol' }, String(startLine + index)),
        h(
          'span',
          { className: 'dshcv-flowtextcol' },
          tokens && tokens[index]
            ? tokens[index].map(([text, cls], tokenIndex) =>
                h('span', { key: tokenIndex, className: cls ? 'dshcv-tok dshcv-tok-' + cls : undefined }, text),
              )
            : line || ' ',
        ),
      ),
    );
  }, [code, lang, startLine, manageable]);
  if (!manageable) {
    return h('pre', { className: 'dshcv-flowcodeplain' }, code);
  }
  return h('div', { className: 'dshcv-flowcode' }, rows);
}
