// Mounts the code-flow pieces with a small React stub: this catches render-time references,
// shape switches and annotation-card wiring without needing a browser.
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'client.js');
let source = fs.readFileSync(file, 'utf8');
const exportAnchor = 'return {\ninject:';
if (!source.includes(exportAnchor)) {
  console.log('FAIL 构建产物缺少工厂导出锚点');
  process.exit(1);
}
source = source.replace(
  exportAnchor,
  'return {\nCodeFlowDoc, FlowToolbar, FlowCard, FlowCodePreview, flowShapeElement, flowNodeSubtitle, flowInitialView, flowFitView, useFlowMinimap, FlowMinimapDock, flowWorldChildren, useFlowHover, useFlowNodeActions, useFlowStageDrag, flowSoftBufferVerdict, flowCardRectDistance,\ninject:',
);

const noop = () => {};
const storage = new Map();
const React = {
  createElement: (type, props, ...children) => ({ type, props: Object.assign({}, props || {}, children.length ? { children: children.length === 1 ? children[0] : children } : {}) }),
  Fragment: 'Fragment',
  useState: (init) => [typeof init === 'function' ? init() : init, noop],
  useEffect: noop,
  useLayoutEffect: noop,
  useMemo: (fn) => fn(),
  useRef: (init) => ({ current: init }),
  useCallback: (fn) => fn,
  memo: (component) => component,
  useSyncExternalStore: (subscribe, snapshot) => snapshot(),
  useDeferredValue: (value) => value,
  Children: { toArray: () => [] },
  Component: class {
    constructor(props) { this.props = props || {}; this.state = {}; }
    setState(patch) { Object.assign(this.state, typeof patch === 'function' ? patch(this.state) : patch); }
    render() { return null; }
  },
};
const windowStub = {
  addEventListener: noop,
  removeEventListener: noop,
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  localStorage: {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  },
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  cancelAnimationFrame: noop,
  getSelection: () => null,
  innerWidth: 1440,
  innerHeight: 900,
  __ModuleLoader__: { load: (spec) => { registered = spec; } },
};
let registered = null;
global.window = windowStub;
global.localStorage = windowStub.localStorage;
global.document = {
  addEventListener: noop,
  removeEventListener: noop,
  querySelector: () => null,
  querySelectorAll: () => [],
  activeElement: null,
  documentElement: { style: { setProperty: noop } },
  body: { appendChild: noop, style: {} },
  createElement: () => ({ style: {}, appendChild: noop }),
};
global.location = { protocol: 'http:', origin: 'http://127.0.0.1:1296', href: 'http://127.0.0.1:1296/' };
global.navigator = { userAgent: 'node', pdfViewerEnabled: true };
global.requestAnimationFrame = windowStub.requestAnimationFrame;
global.cancelAnimationFrame = noop;

new Function('window', 'document', 'location', 'navigator', 'localStorage', source)(
  windowStub, global.document, global.location, global.navigator, global.localStorage,
);
const exported = registered.factory((name) => (name === 'react' ? React : {}));

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

check(typeof exported.CodeFlowDoc === 'function', 'CodeFlowDoc 被导出用于测试');
check(typeof exported.FlowCard === 'function' && typeof exported.flowShapeElement === 'function', '流程图子组件可渲染');

// A loading-state CodeFlowDoc render exercises the toolbar, labels, toolbar menus and stage shell.
let docTree = null;
try {
  docTree = exported.CodeFlowDoc({
    doc: { id: 'd1', path: 'demo/app.js', view: 'text' },
    sessionId: 'session-1',
    lang: 'js',
  });
} catch (error) {
  check(false, 'CodeFlowDoc 首次渲染不抛错', error && error.message ? error.message : String(error));
}
check(Boolean(docTree && docTree.type === 'div' && docTree.props && docTree.props.className.includes('dshcv-flow')), '首次渲染得到流程图外壳');
let toolbarTree = null;
try {
  toolbarTree = exported.FlowToolbar({
    layout: { nodes: [], edges: [] },
    modelStatus: 'loading',
    view: { zoom: 1, x: 0, y: 0 },
    style: 'paper',
    styleOpen: false,
    styleLabels: { paper: '纸墨', blueprint: '蓝图', neon: '霓虹' },
    granularity: 'function',
    styleButtonRef: { current: null },
    onGranularity: noop,
    onToggleStyle: noop,
    onPickStyle: noop,
    onZoom: noop,
    onFit: noop,
  });
} catch (error) {
  check(false, '流程图工具栏可渲染', error && error.message ? error.message : String(error));
}
const buttons = [];
const walk = (element, depth) => {
  if (!element || typeof element !== 'object' || depth > 30) return;
  if (element.props) {
    if (element.props.type === 'button' && element.props.children) {
      const text = Array.isArray(element.props.children) ? element.props.children.filter((item) => typeof item === 'string').join('') : element.props.children;
      if (typeof text === 'string') buttons.push(text);
    }
    if (Array.isArray(element.props.children)) element.props.children.forEach((child) => walk(child, depth + 1));
    else if (element.props.children && typeof element.props.children === 'object') walk(element.props.children, depth + 1);
  }
};
if (toolbarTree) walk(toolbarTree, 0);
check(buttons.includes('模块') && buttons.includes('函数') && buttons.includes('逐行'), '工具栏包含三档粒度', buttons.join(' | '));
check(buttons.some((label) => label.includes('样式：')), '工具栏包含样式选择器', buttons.join(' | '));
check(buttons.includes('−') && buttons.includes('+') && buttons.includes('适应'), '工具栏包含缩放/适应控件', buttons.join(' | '));
// The zoom control must stay one piece when the toolbar wraps: minus, percentage and plus in one group.
let zoomGroup = null;
const findGroup = (element, depth) => {
  if (zoomGroup || !element || typeof element !== 'object' || depth > 30) return;
  if (element.props && typeof element.props.className === 'string' && element.props.className.includes('dshcv-flowzoomgroup')) {
    zoomGroup = element;
    return;
  }
  const children = element.props ? element.props.children : null;
  if (Array.isArray(children)) children.forEach((child) => findGroup(child, depth + 1));
  else if (children && typeof children === 'object') findGroup(children, depth + 1);
};
if (toolbarTree) findGroup(toolbarTree, 0);
const groupParts = zoomGroup && Array.isArray(zoomGroup.props.children) ? zoomGroup.props.children : [];
check(
  groupParts.length === 3 &&
    groupParts[0].props.children === '−' &&
    groupParts[1].props.className === 'dshcv-flowzoom' &&
    groupParts[2].props.children === '+',
  '缩放的减号、百分比与加号在同一组内',
  groupParts.map((part) => (part && part.props ? part.props.className || String(part.props.children) : '?')).join(' | '),
);
check(source.includes('.dshcv-flowzoomgroup{'), '样式表里有缩放分组规则（换行时不拆开）');

const node = {
  id: 'fn:10:f',
  kind: 'function',
  label: 'f',
  subtitle: 'Lines 10-20',
  path: 'demo/app.js',
  startLine: 10,
  endLine: 20,
  code: 'function f(x) {\n  return x + 1;\n}\n',
  synthetic: false,
};
const card = exported.FlowCard({
  node,
  pinned: true,
  currentPath: 'demo/app.js',
  sourceLines: [],
  granularity: 'function',
  left: 0,
  top: 0,
  width: 360,
  maxHeight: 500,
  maxCodeHeight: 200,
  leaving: false,
  side: 'right',
});
let cardClass = '';
if (card && card.props) cardClass = String(card.props.className || '');
check(card && cardClass.includes('dshcv-flowcard') && cardClass.includes('is-pinned'), '标注卡片可渲染并处于固定态', cardClass);
let cardText = '';
const collectText = (element, depth) => {
  if (typeof element === 'string') { cardText += element; return; }
  if (!element || typeof element !== 'object' || depth > 40) return;
  if (element.props) {
    if (typeof element.props.value === 'string') cardText += element.props.value;
    if (Array.isArray(element.props.children)) element.props.children.forEach((child) => collectText(child, depth + 1));
    else if (element.props.children !== undefined) collectText(element.props.children, depth + 1);
  }
};
collectText(card, 0);
check(cardText.includes('添加标注') || cardText.includes('更新标注'), '固定卡片提供标注操作', cardText.slice(0, 160));
check(cardText.includes('添加并发送') && cardText.includes('添加标注'), '固定卡片提供一步发送与仅添加两种标注操作', cardText.slice(0, 160));
let previewCode = '';
const collectCode = (element, depth) => {
  if (!element || typeof element !== 'object' || depth > 40) return;
  if (element.props && typeof element.props.code === 'string' && element.props.code.length > previewCode.length) previewCode = element.props.code;
  if (Array.isArray(element.props && element.props.children)) element.props.children.forEach((child) => collectCode(child, depth + 1));
  else if (element.props && element.props.children !== undefined) collectCode(element.props.children, depth + 1);
};
collectCode(card, 0);
check(previewCode.includes('return x + 1;'), '固定卡片显示节点完整代码', previewCode);

// —— 固定卡片：代码区在选区结束时快照行范围，点击输入框写意见不会把标注退回整个节点 ——
let codeWrap = null;
const findCodeWrap = (element, depth) => {
  if (codeWrap || !element || typeof element !== 'object' || depth > 30) return;
  if (element.props && typeof element.props.className === 'string' && element.props.className.includes('dshcv-flowcodewrap')) {
    codeWrap = element;
    return;
  }
  const children = element.props ? element.props.children : null;
  if (Array.isArray(children)) children.forEach((child) => findCodeWrap(child, depth + 1));
  else if (children && typeof children === 'object') findCodeWrap(children, depth + 1);
};
findCodeWrap(card, 0);
check(
  Boolean(codeWrap) && typeof codeWrap.props.onMouseUp === 'function' && typeof codeWrap.props.onKeyUp === 'function',
  '固定卡片的代码区在选区结束时快照行范围',
);
const hoverCard = exported.FlowCard({
  node,
  pinned: false,
  currentPath: 'demo/app.js',
  sourceLines: [],
  granularity: 'function',
  left: 0,
  top: 0,
  width: 360,
  maxHeight: 500,
  maxCodeHeight: 200,
  leaving: false,
  side: 'right',
  onHoverEnter: noop,
  onHoverLeave: noop,
  onNoteFocus: noop,
});
check(Boolean(hoverCard && typeof hoverCard.props.onPointerEnter === 'function' && typeof hoverCard.props.onPointerLeave === 'function'), '悬停卡片可接收指针以支持内部滚动');
cardText = '';
collectText(hoverCard, 0);
check(!cardText.includes('固定并标注'), '悬停卡片不再提供固定并标注按钮', cardText.slice(0, 160));
check(cardText.includes('添加并发送') && cardText.includes('添加标注'), '悬停卡片直接带标注区', cardText.slice(0, 160));
let hoverNote = null;
const findNote = (element, depth) => {
  if (hoverNote || !element || typeof element !== 'object' || depth > 30) return;
  if (element.props && element.props.className === 'dshcv-flowcardnote') {
    hoverNote = element;
    return;
  }
  const children = element.props ? element.props.children : null;
  if (Array.isArray(children)) children.forEach((child) => findNote(child, depth + 1));
  else if (children && typeof children === 'object') findNote(children, depth + 1);
};
findNote(hoverCard, 0);
check(Boolean(hoverNote) && typeof hoverNote.props.onFocus === 'function', '悬停卡片的意见输入框在聚焦时固定该节点');

// —— 小地图：按下视窗框内不跳动，拖动按指针位移平移，按下框外才把中心移过去 ——
const minimapStage = { w: 400, h: 300 };
const minimapView = { current: { zoom: 1, x: -100, y: -50 } };
let minimapApplied = null;
const minimap = exported.useFlowMinimap({
  layout: { nodes: [{ x: 0, y: 0, w: 100, h: 50 }, { x: 400, y: 200, w: 100, h: 50 }] },
  stage: minimapStage,
  viewRef: minimapView,
  applyView: (next) => { minimapApplied = next; },
  enabled: true,
  stateRef: { current: null },
});
// The frame covers world (100,50)-(500,350); its centre is (300,200).
minimap.jump(320, 210, 'grab');
check(minimapApplied && minimapApplied.x === -100 && minimapApplied.y === -50, '在小地图视窗框内按下不会跳动视图', JSON.stringify(minimapApplied));
minimap.jump(340, 230, 'move');
check(minimapApplied && minimapApplied.x === -120 && minimapApplied.y === -70, '拖动视窗框时视图按指针位移平移', JSON.stringify(minimapApplied));
minimap.jump(50, 20, 'grab');
check(minimapApplied && minimapApplied.x === 150 && minimapApplied.y === 130, '在视窗框外按下才把视窗中心移到该处', JSON.stringify(minimapApplied));

// —— 小地图停靠区吞掉按下/抬起/点击，不穿透到后面的节点 ——
let dockStopped = 0;
let dockToggled = 0;
const dock = exported.FlowMinimapDock({
  layout: { nodes: [{ x: 0, y: 0, w: 100, h: 50 }] },
  geometry: { x: 0, y: 0, w: 100, h: 50, scale: 1, width: 100, height: 50 },
  frameRef: { current: null },
  onJump: noop,
  expanded: false,
  onToggle: () => { dockToggled += 1; },
});
const dockProps = dock && dock.props ? dock.props : {};
for (const name of ['onPointerDown', 'onPointerUp', 'onClick']) {
  if (typeof dockProps[name] === 'function') dockProps[name]({ stopPropagation: () => { dockStopped += 1; } });
}
check(dockStopped === 3 && String(dockProps.className || '').includes('dshcv-flowminimapdock'), '小地图停靠区吞掉按下/抬起/点击，不穿透到后面的节点', String(dockStopped));
const dockButton = Array.isArray(dockProps.children) ? dockProps.children.find((child) => child && child.props && child.props.type === 'button') : null;
let buttonStopped = 0;
if (dockButton) dockButton.props.onClick({ stopPropagation: () => { buttonStopped += 1; } });
check(
  Boolean(dockButton) && buttonStopped === 1 && dockToggled === 1 && dockButton.props['aria-pressed'] === 'false',
  '展开按钮自己吞掉点击并切换尺寸',
  JSON.stringify({ buttonStopped, dockToggled, pressed: dockButton && dockButton.props['aria-pressed'] }),
);
const decision = exported.flowShapeElement({ kind: 'decision', w: 200, h: 80, label: 'if' }, 'n1');
const decisionShape = decision && decision.props && decision.props.children ? decision.props.children[0] : null;
check(Boolean(decisionShape && decisionShape.type === 'polygon' && String(decisionShape.props.className).includes('dshcv-flowshape')), '判断节点使用菱形形状');
const functionShape = exported.flowShapeElement({ kind: 'function', w: 200, h: 60, label: 'f' }, 'n2');
check(Boolean(functionShape && functionShape.props.children.some((child) => child.type === 'line')), '函数节点使用子流程双竖线样式');

const initial = exported.flowInitialView(
  { nodes: [{ id: 'a', x: 0, y: 0, w: 160, h: 60, kind: 'function' }], width: 160, height: 60 },
  { w: 900, h: 600 },
  'function',
);
check(initial.zoom > 0 && Number.isFinite(initial.x) && Number.isFinite(initial.y), '初始视图给出有效的平移缩放');
const fit = exported.flowFitView(
  { nodes: [{ id: 'a', x: 0, y: 0, w: 160, h: 60, kind: 'function' }], width: 160, height: 60 },
  { w: 900, h: 600 },
);
check(fit.zoom > 0 && fit.zoom <= 1.2, '适应窗口视图有效');

// —— 密度档：可见节点仍然产出无标签的命中区，悬停与点击都能到达 ——
const densityLayout = {
  nodes: [{ id: 'fn:1:f', kind: 'function', label: 'f', x: 0, y: 0, w: 160, h: 60, interactive: true, synthetic: false }],
  edges: [],
  groups: [],
};
const densityOptions = {
  currentPath: 'demo/app.js',
  marks: [],
  hoverMark: null,
  pinnedId: null,
  hoverId: '',
  showNotes: false,
  handlers: { onEnter: noop, onLeave: noop, onPin: noop, onToggleClass: noop, onToggleGroup: noop },
  lod: 'density',
  focusId: '',
  onFocus: noop,
  chainNodes: null,
  groupOnly: false,
  lang: 'js',
  textReady: true,
};
const densityWorld = exported.flowWorldChildren(densityLayout, { nodes: densityLayout.nodes, edges: [] }, densityOptions);
check(densityWorld.worldChildren.length === 1, '密度档仍然为可见节点产出命中元素', String(densityWorld.worldChildren.length));
const hitElement = densityWorld.worldChildren[0];
const hitDiv = hitElement && typeof hitElement.type === 'function' ? hitElement.type(hitElement.props) : null;
const hitProps = hitDiv && hitDiv.props ? hitDiv.props : {};
check(hitProps['data-flow-node'] === 'fn:1:f', '密度档命中元素带节点标识（点击固定与键盘导航都靠它）', String(hitProps['data-flow-node']));
check(typeof hitProps.onPointerEnter === 'function' && typeof hitProps.onPointerLeave === 'function', '密度档命中元素带悬停回调');
check(!hitProps.children || (Array.isArray(hitProps.children) && hitProps.children.length === 0), '密度档命中元素不带标签', JSON.stringify(hitProps.children));
check(densityWorld.shapeChildren.some((child) => child && child.props && String(child.props.className || '').includes('dshcv-flowoverviewpath')), '密度档仍然画概览剪影');
check(!densityWorld.shapeChildren.some((child) => child && child.props && String(child.props.className || '').includes('is-hovered')), '密度档不为单个节点画自身形状');
// 逐行超预算（groupOnly）什么都不画，命中区会变成看不见的陷阱，所以那里仍然不产出。
const groupOnlyWorld = exported.flowWorldChildren(densityLayout, { nodes: densityLayout.nodes, edges: [] }, Object.assign({}, densityOptions, { groupOnly: true }));
check(groupOnlyWorld.worldChildren.length === 0, '逐行超预算时仍然不产出节点命中区', String(groupOnlyWorld.worldChildren.length));
const fullWorld = exported.flowWorldChildren(densityLayout, { nodes: densityLayout.nodes, edges: [] }, Object.assign({}, densityOptions, { lod: 'full' }));
const fullElement = fullWorld.worldChildren[0];
const fullDiv = fullElement && typeof fullElement.type === 'function' ? fullElement.type(fullElement.props) : null;
check(Boolean(fullDiv && Array.isArray(fullDiv.props.children) && fullDiv.props.children.length > 0), '可读档位仍然带标签');

// —— 节点动作拿到的是悬停接口对象：传成悬停状态会让进入、离开与点击固定全部抛错，卡片永远不会出现 ——
const hoverApiForActions = exported.useFlowHover({ current: null });
check(
  ['maybeOpenHover', 'leaveHoverNode', 'holdHoverOpen', 'hideHoverNow', 'clearEnterTimer'].every(
    (name) => typeof hoverApiForActions[name] === 'function',
  ),
  '悬停接口对象提供节点动作需要的全部方法',
);
const nodeActions = exported.useFlowNodeActions({
  layout: { nodes: [{ id: 'fn:1:f', kind: 'function', label: 'f', interactive: true, synthetic: false }] },
  docPath: 'demo/app.js',
  pinnedRef: { current: null },
  setPinnedId: noop,
  setCollapsedClasses: noop,
  setCollapsedGroups: noop,
  hover: hoverApiForActions,
  keyPinRef: { current: false },
});
let actionError = '';
try {
  nodeActions.handlers.onEnter('fn:1:f');
  nodeActions.handlers.onLeave('fn:1:f');
  nodeActions.pinNode('fn:1:f');
} catch (error) {
  actionError = error && error.message ? error.message : String(error);
}
hoverApiForActions.hideHoverNow();
check(actionError === '', '节点动作的悬停回调与点击固定不抛错', actionError);

// —— 悬停时序：等待 0.8 秒；离开节点后由软缓冲区决定卡片去留 ——
check(
  exported.flowSoftBufferVerdict(10, null) === 'keep' && exported.flowSoftBufferVerdict(120, 200) === 'keep',
  '指针在缓冲区内或朝卡片移动时卡片保持',
);
check(exported.flowSoftBufferVerdict(200, 120) === 'close', '指针远离卡片并超出缓冲距离时卡片收起');
check(
  exported.flowCardRectDistance({ left: 400, top: 100, right: 760, bottom: 400 }, 300, 300) === 100,
  '卡片距离按矩形外沿计算',
);
const realSetTimeout = global.setTimeout;
const realQuery = global.document.querySelector;
const realAdd = windowStub.addEventListener;
const realRemove = windowStub.removeEventListener;
let scheduled = null;
const moves = [];
global.setTimeout = (fn, ms) => { scheduled = { fn, ms }; return 0; };
global.document.querySelector = (selector) =>
  String(selector).includes('flowcard') ? { getBoundingClientRect: () => ({ left: 400, top: 100, right: 760, bottom: 400 }) } : null;
windowStub.addEventListener = (type, fn) => { if (type === 'pointermove') moves.push(fn); };
windowStub.removeEventListener = (type, fn) => {
  const index = moves.indexOf(fn);
  if (type === 'pointermove' && index >= 0) moves.splice(index, 1);
};
const hoverTiming = exported.useFlowHover({ current: null });
hoverTiming.maybeOpenHover('fn:1:f');
const hoverDelay = scheduled ? scheduled.ms : 0;
if (scheduled) scheduled.fn();
hoverTiming.leaveHoverNode('fn:1:f');
const armed = moves.length === 1;
moves[0]({ clientX: 300, clientY: 300 });
moves[0]({ clientX: 380, clientY: 300 });
const keptWhileApproaching = moves.length === 1;
moves[0]({ clientX: 200, clientY: 300 });
const closedWhenLeaving = moves.length === 0;
hoverTiming.maybeOpenHover('fn:1:f');
if (scheduled) scheduled.fn();
hoverTiming.leaveHoverNode('fn:1:f');
const rearmed = moves.length === 1;
hoverTiming.holdHoverOpen('fn:1:f');
const held = moves.length === 0;
scheduled = null;
hoverTiming.maybeOpenHover('fn:1:f');
const noRetimer = scheduled === null;
global.setTimeout = realSetTimeout;
global.document.querySelector = realQuery;
windowStub.addEventListener = realAdd;
windowStub.removeEventListener = realRemove;
check(hoverDelay === 800, '悬停等待 0.8 秒', String(hoverDelay));

// —— 拖动：越过阈值那一刻按当前视图重新取基准，按下期间视图被别处改过也不会瞬移回旧位置 ——
const dragView = { current: { zoom: 1, x: 0, y: 0 } };
const dragApplied = [];
const stageDrag = exported.useFlowStageDrag({
  viewRef: dragView,
  applyView: (next) => { dragView.current = next; dragApplied.push(next); },
  onPress: noop,
  onDragStart: noop,
  onTapNode: noop,
  onTapBlank: noop,
});
const stageEvent = (x, y) => ({
  pointerId: 1,
  button: 0,
  clientX: x,
  clientY: y,
  target: { closest: () => null },
  currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture: noop, releasePointerCapture: noop },
  preventDefault: noop,
});
stageDrag.handlers.onPointerDown(stageEvent(100, 100));
// 按下期间视图被别处移动了 30px（滚轮 / 补间 / 跟随标记）。
dragView.current = { zoom: 1, x: 30, y: 0 };
stageDrag.handlers.onPointerMove(stageEvent(110, 100));
const firstFrame = dragApplied.length ? dragApplied[dragApplied.length - 1] : null;
stageDrag.handlers.onPointerMove(stageEvent(120, 100));
const secondFrame = dragApplied.length ? dragApplied[dragApplied.length - 1] : null;
stageDrag.handlers.onPointerUp(stageEvent(120, 100));
check(
  Boolean(firstFrame) && firstFrame.x === 40 && Boolean(secondFrame) && secondFrame.x === 50,
  '拖动开始时按当前视图重新取基准：位移照算，但不会瞬移回按下时的位置',
  JSON.stringify({ firstFrame, secondFrame }),
);
check(armed, '离开节点后卡片不立即收起，软缓冲区接管');
check(keptWhileApproaching, '指针朝卡片移动时卡片保持打开');
check(closedWhenLeaving, '指针远离卡片并超出缓冲距离后卡片收起');
check(rearmed && held, '指针到达卡片后缓冲区关闭，卡片保持');
check(noRetimer, '卡片已打开时再次进入同一节点不重新计时');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
