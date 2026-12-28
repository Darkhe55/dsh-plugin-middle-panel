// Keyboard, focus and pinch behaviour of the flow stage. The handlers are closures over hooks, so
// the render test cannot reach them: this mounts them with a small React stub and fake events.
const fs = require('fs');
const path = require('path');

const partsDir = path.join(__dirname, '..', 'src', 'parts');
const read = (name) => fs.readFileSync(path.join(partsDir, name), 'utf8');

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

const React = {
  useRef: (init) => ({ current: init }),
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {},
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
};

const source = ['85-codeflow-data.js', '85-codeflow-nav.js', '86-codeflow-keys.js', '86-codeflow-drag.js'].map(read).join('\n');
const api = new Function(
  'React',
  source +
    '\nreturn { flowNearestNodeInDirection, flowPinchView, flowPinchDistance, useFlowStageKeys, useFlowNodeFocus, useFlowStageDrag };',
)(React);

// —— 舞台键盘处理 ——
const makeNodeTarget = (id, kind) => ({
  closest: (selector) => {
    if (selector === '[data-flow-node]') return { getAttribute: (name) => (name === 'data-flow-node' ? id : kind || 'process') };
    return null;
  },
});
const makeCardTarget = () => ({ closest: (selector) => (selector.indexOf('dshcv-flowcard') >= 0 ? { getAttribute: () => '' } : null) });
const makeEvent = (key, target, extra) =>
  Object.assign(
    {
      key,
      target,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {},
    },
    extra || {},
  );

const buildKeys = (overrides) => {
  const calls = [];
  const handler = api.useFlowStageKeys(
    Object.assign(
      {
        focusId: 'a',
        focusNode: (id) => calls.push(['focus', id]),
        moveFocus: (from, direction) => calls.push(['move', from, direction]),
        pinnedRef: { current: '' },
        clearPin: () => calls.push(['clearPin']),
        hoverId: '',
        hideHoverNow: () => calls.push(['hideHover']),
        styleOpen: false,
        closeStyle: () => calls.push(['closeStyle']),
        zoomBy: (factor) => calls.push(['zoom', factor]),
        fit: () => calls.push(['fit']),
      },
      overrides || {},
    ),
  );
  return { calls, handler };
};

const arrow = buildKeys();
const arrowEvent = makeEvent('ArrowRight', makeNodeTarget('a'));
arrow.handler(arrowEvent);
check(
  arrow.calls.length === 1 && arrow.calls[0][0] === 'move' && arrow.calls[0][1] === 'a' && arrow.calls[0][2] === 'right' && arrowEvent.defaultPrevented,
  '方向键在节点间移动焦点',
  JSON.stringify(arrow.calls),
);

const escPin = buildKeys({ pinnedRef: { current: 'p1' } });
escPin.handler(makeEvent('Escape', makeNodeTarget('p1')));
check(
  escPin.calls.length === 2 && escPin.calls[0][0] === 'clearPin' && escPin.calls[1][0] === 'focus' && escPin.calls[1][1] === 'p1',
  'Esc 关闭固定卡并把焦点还给节点',
  JSON.stringify(escPin.calls),
);

const escStyle = buildKeys({ styleOpen: true, pinnedRef: { current: 'p1' } });
escStyle.handler(makeEvent('Escape', makeNodeTarget('a')));
check(escStyle.calls.length === 1 && escStyle.calls[0][0] === 'closeStyle', '样式菜单打开时 Esc 先关菜单', JSON.stringify(escStyle.calls));

const escHover = buildKeys({ hoverId: 'h1' });
escHover.handler(makeEvent('Escape', makeNodeTarget('a')));
check(escHover.calls.length === 1 && escHover.calls[0][0] === 'hideHover', 'Esc 收起悬停卡', JSON.stringify(escHover.calls));

const zoomKeys = buildKeys();
zoomKeys.handler(makeEvent('+', makeNodeTarget('a')));
zoomKeys.handler(makeEvent('-', makeNodeTarget('a')));
zoomKeys.handler(makeEvent('0', makeNodeTarget('a')));
check(
  zoomKeys.calls.length === 3 && zoomKeys.calls[0][0] === 'zoom' && zoomKeys.calls[1][0] === 'zoom' && zoomKeys.calls[2][0] === 'fit',
  '+/- 缩放、0 适应',
  JSON.stringify(zoomKeys.calls),
);

const inCard = buildKeys();
inCard.handler(makeEvent('ArrowRight', makeCardTarget()));
check(inCard.calls.length === 0, '焦点在卡片内时方向键不移动节点焦点', JSON.stringify(inCard.calls));

const classNode = buildKeys();
classNode.handler(makeEvent('ArrowRight', makeNodeTarget('c1', 'class')));
check(classNode.calls.length === 0, '类容器不参与方向键移动', JSON.stringify(classNode.calls));

const withCtrl = buildKeys();
withCtrl.handler(makeEvent('ArrowRight', makeNodeTarget('a'), { ctrlKey: true }));
check(withCtrl.calls.length === 0, '带修饰键的方向键不拦截', JSON.stringify(withCtrl.calls));

// —— roving 焦点：目标在视口外时先平移 ——
const layout = {
  nodes: [
    { id: 'a', x: 0, y: 0, w: 100, h: 40 },
    { id: 'b', x: 4000, y: 0, w: 100, h: 40 },
  ],
  edges: [],
};
const applied = [];
const focus = api.useFlowNodeFocus({
  stageRef: { current: { querySelectorAll: () => [] } },
  layout,
  stage: { w: 800, h: 600 },
  viewRef: { current: { zoom: 1, x: 100, y: 100 } },
  applyView: (next, immediate) => applied.push({ next, immediate }),
});
focus.focusNode('a');
check(applied.length === 0, '目标已在视口内时不移动视口', JSON.stringify(applied));
focus.moveFocus('a', 'right');
check(
  applied.length === 1 && applied[0].immediate === true && applied[0].next.x === 400 - 4050 && applied[0].next.y === 300 - 20,
  '目标在视口外时先把视口移到节点上',
  JSON.stringify(applied),
);

// —— 双指捏合与单指平移 ——
const stage = { getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture: () => {}, releasePointerCapture: () => {} };
const views = [];
const taps = [];
const drag = api.useFlowStageDrag({
  viewRef: { current: { zoom: 1, x: 0, y: 0 } },
  applyView: (next) => views.push(next),
  onTapNode: (id) => taps.push('node:' + id),
  onTapBlank: () => taps.push('blank'),
});
const pointer = (type, id, x, y) =>
  drag.handlers[type]({ pointerId: id, clientX: x, clientY: y, button: 0, currentTarget: stage, target: { closest: () => null }, preventDefault() {} });

pointer('onPointerDown', 1, 300, 200);
pointer('onPointerDown', 2, 400, 200);
pointer('onPointerMove', 2, 500, 200);
const pinched = views[views.length - 1];
check(
  views.length === 1 && Math.abs(pinched.zoom - 2) < 1e-9 && Math.abs(pinched.x + 300) < 1e-9 && Math.abs(pinched.y + 200) < 1e-9,
  '双指张开一倍时以两指中点为锚放大',
  JSON.stringify(views),
);
pointer('onPointerUp', 2, 500, 200);
pointer('onPointerUp', 1, 300, 200);
check(taps.length === 0, '捏合结束不会被当成点击', JSON.stringify(taps));

const panViews = [];
const panDrag = api.useFlowStageDrag({ viewRef: { current: { zoom: 1, x: 0, y: 0 } }, applyView: (next) => panViews.push(next) });
const panPointer = (type, id, x, y) =>
  panDrag.handlers[type]({ pointerId: id, clientX: x, clientY: y, button: 0, currentTarget: stage, target: { closest: () => null }, preventDefault() {} });
panPointer('onPointerDown', 7, 100, 100);
panPointer('onPointerMove', 7, 140, 130);
check(panViews.length === 1 && panViews[0].x === 40 && panViews[0].y === 30, '单指拖拽仍然平移', JSON.stringify(panViews));

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
