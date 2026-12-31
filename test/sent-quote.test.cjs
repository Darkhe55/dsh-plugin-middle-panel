// Sent-annotation quotes: headings + quotes already in the sent Markdown are enough
// to make the blue quote clickable, without changing what the user types or sends.
// Clicking asks the canvas to open the file at a transient focus target.
const fs = require('fs');
const path = require('path');

const partsDir = path.join(__dirname, '..', 'src', 'parts');
const sentQuote = fs.readFileSync(path.join(partsDir, '00h-sent-quote.js'), 'utf8');
const calls = [];
const api = new Function(
  'h', 'normalizePath', 'selectPanel', 'openDoc', 'focusCanvasMark', 'PANEL_KEY',
  sentQuote +
    '\nreturn { canvasAnnotationQuoteRule, flowFallbackAnnotationTarget, flowTargetMarkFromLocator, openCanvasAnnotation, CanvasAnnotationQuote, CANVAS_QUOTE_NODE };',
)(
  (type, props, ...children) => ({ type, props: Object.assign({}, props || {}, children.length ? { children: children.length === 1 ? children[0] : children } : {}), children }),
  (value) => String(value || '').replace(/\\/g, '/').replace(/^\.\//, ''),
  (id) => calls.push(['selectPanel', id]),
  (input) => calls.push(['openDoc', input.path]),
  (mark) => calls.push(['focus', mark]),
  'canvas',
);

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

const text = '以下是我在画布面板中的标注（共 1 条）：\n\n### `目录/src/a.js`\n\n1. `目录/src/a.js` — 第 5-7 行\n   > const total = 1;\n   > return total;\n   意见：改名\n';
const node = api.canvasAnnotationQuoteRule.match(text, 0);
check(node && node.id === api.CANVAS_QUOTE_NODE, '带编号路径标题的引用被识别为可点击引用', JSON.stringify(node));
check(node && node.data.text === 'const total = 1;\nreturn total;' && node.data.target.p === '目录/src/a.js' && node.data.target.k === 'text', '引用文字保持原文，Unicode 路径可还原', JSON.stringify(node && node.data));
check(node && node.data.target.ln[0] === 5 && node.data.target.ln[1] === 7, '文本引用解析精确行号范围', JSON.stringify(node && node.data.target));
check(node && text.slice(node.start, node.end).startsWith('   > const total = 1;') && !text.slice(node.start, node.end).includes('意见'), '节点范围只覆盖引用块，不吞掉意见行', node ? JSON.stringify(text.slice(node.start, node.end)) : '');
check(node && api.canvasAnnotationQuoteRule.match(text, node.end) === undefined, '消费过的引用不会再次匹配');
check(api.canvasAnnotationQuoteRule.match('普通对话：\n   > 只是一段引用\n', 0) === undefined, '普通引用块仍交给 DSH 自带引用渲染');
check(api.canvasAnnotationQuoteRule.match('1. `a.js` — 某个无法解析的位置\n   > quote\n', 0) !== undefined, '位置描述无法精确解析时仍识别为可点击引用');

const pdfRegion = api.canvasAnnotationQuoteRule.match('2. `doc.pdf` — 第 3 页 · 中部 · 距左 12%、距上 13% · 20% × 30%\n   > 第 3 页区域\n', 0);
check(pdfRegion && pdfRegion.data.target.k === 'region' && pdfRegion.data.target.pg === 3 && pdfRegion.data.target.nm === true && Math.abs(pdfRegion.data.target.rc[0] - 0.12) < 1e-9 && Math.abs(pdfRegion.data.target.rc[3] - 0.3) < 1e-9, 'PDF 区域引用解析页码与百分比矩形', JSON.stringify(pdfRegion && pdfRegion.data.target));
const pdfText = api.canvasAnnotationQuoteRule.match('3. `doc.pdf` — 第 4 页 · 引用文字（2 行）\n   > quoted text\n', 0);
check(pdfText && pdfText.data.target.k === 'region' && pdfText.data.target.pg === 4 && pdfText.data.target.tx === true && !pdfText.data.target.rc, 'PDF 文字引用解析页码并走页面聚焦', JSON.stringify(pdfText && pdfText.data.target));
const video = api.canvasAnnotationQuoteRule.match('4. `clip.mp4` — 00:12.4–00:18.7 · 画面区域\n   > 转场\n', 0);
check(video && video.data.target.k === 'video' && Math.abs(video.data.target.st - 12.4) < 1e-9 && Math.abs(video.data.target.en - 18.7) < 1e-9, '视频引用解析起止时间', JSON.stringify(video && video.data.target));
const element = api.canvasAnnotationQuoteRule.match('5. `page.html` — 元素 `div.hero`\n   > hero\n', 0);
check(element && element.data.target.k === 'element' && element.data.target.sl === 'div.hero', '元素引用解析选择器', JSON.stringify(element && element.data.target));
const layer = api.canvasAnnotationQuoteRule.match('6. `art.svg` — 图层 `#glyph`\n   > glyph\n', 0);
check(layer && layer.data.target.k === 'layer' && layer.data.target.sl === '#glyph', 'SVG 图层引用解析选择器', JSON.stringify(layer && layer.data.target));
const paragraph = api.canvasAnnotationQuoteRule.match('7. `a.docx` — 第 2 段\n   > 段落\n', 0);
check(paragraph && paragraph.data.target.k === 'paragraph' && paragraph.data.target.pa === 2, 'Office 段落引用解析段落号', JSON.stringify(paragraph && paragraph.data.target));
const triangle = api.canvasAnnotationQuoteRule.match('8. `m.stl` — 三角面 #7（共 100 面）\n   > 0.1, 0.2\n', 0);
check(triangle && triangle.data.target.k === 'spot' && triangle.data.target.tr === 7, '3D 引用解析三角面编号', JSON.stringify(triangle && triangle.data.target));
const imageRegion = api.canvasAnnotationQuoteRule.match('9. `shot.png` — 区域 (12, 34, 56, 78)\n   > 图上区域\n', 0);
check(imageRegion && imageRegion.data.target.k === 'region' && imageRegion.data.target.rc[0] === 12 && imageRegion.data.target.rc[3] === 78 && !imageRegion.data.target.nm, '图片区域引用解析原始像素矩形', JSON.stringify(imageRegion && imageRegion.data.target));
const cell = api.canvasAnnotationQuoteRule.match('10. `book.xlsx` — Sheet1 · B3\n   > value\n', 0);
check(cell && cell.data.target.k === 'spot' && cell.data.target.sh === 'Sheet1' && cell.data.target.rw === 2 && cell.data.target.cl === 1, '表格单元格引用解析 sheet、行与列', JSON.stringify(cell && cell.data.target));
const slide = api.canvasAnnotationQuoteRule.match('11. `deck.pptx` — 第 3 页\n   > slide text\n', 0);
check(slide && slide.data.target.k === 'spot' && slide.data.target.sd === 2, '幻灯片引用解析页码为 slide 索引', JSON.stringify(slide && slide.data.target));
const pixel = api.canvasAnnotationQuoteRule.match('12. `design.psd` — 像素 (120, 80)\n   > rgb(1, 2, 3)\n', 0);
check(pixel && pixel.data.target.k === 'spot' && pixel.data.target.px[0] === 120 && pixel.data.target.px[1] === 80, '设计稿引用解析像素坐标', JSON.stringify(pixel && pixel.data.target));
const generic = api.canvasAnnotationQuoteRule.match('13. `misc.dxf` — 某图层 · LINE\n   > shape\n', 0);
check(generic && generic.data.target.k === 'text' && generic.data.target.ln[0] === 1, '无法精确解析位置时仍打开对应文件到顶部', JSON.stringify(generic && generic.data.target));

const decoded = { v: 1, p: '目录/src/a.js', k: 'text', ln: [5, 7] };
const target = api.flowTargetMarkFromLocator(decoded, node.data.text);
check(target && target.focus === true && target.path === '目录/src/a.js' && target.kind === 'text' && target.lines[0] === 5 && target.lines[1] === 7 && target.quote === node.data.text && /^focus:/.test(target.id), '解析结果转换为临时聚焦目标', JSON.stringify(target));
const pdfTarget = api.flowTargetMarkFromLocator({ v: 1, p: 'doc.pdf', k: 'region', pg: 3, nm: true, rc: [0.12, 0.13, 0.2, 0.3] }, '第 3 页区域');
check(pdfTarget && pdfTarget.kind === 'region' && pdfTarget.norm === true && pdfTarget.page === 3 && pdfTarget.rect[2] === 0.2, 'PDF 定位字段完整映射', JSON.stringify(pdfTarget));
const cellTarget = api.flowTargetMarkFromLocator({ v: 1, p: 'book.xlsx', k: 'spot', sh: 'Sheet1', rw: 2, cl: 1 }, 'value');
check(cellTarget && cellTarget.sheet === 'Sheet1' && cellTarget.row === 2 && cellTarget.column === 1, '表格定位字段完整映射', JSON.stringify(cellTarget));

calls.length = 0;
const opened = api.openCanvasAnnotation(decoded, node.data.text);
check(opened === true && calls.length === 3 && calls[0][0] === 'selectPanel' && calls[0][1] === 'canvas' && calls[1][0] === 'openDoc' && calls[1][1] === '目录/src/a.js' && calls[2][0] === 'focus' && calls[2][1].focus === true, '点击依次展开画布、打开文件并设置聚焦目标', JSON.stringify(calls));

const viewNode = { id: node.id, data: { text: node.data.text, target: decoded } };
const button = api.CanvasAnnotationQuote({ node: viewNode, interactive: true });
check(button && button.type === 'button' && button.props.className === 'dshcv-sentquote' && button.props.children.some((child) => child.props && child.props.className === 'dshcv-sentquote-text'), '可点击引用渲染为蓝色按钮并保留引用文字');
calls.length = 0;
let prevented = 0;
let stopped = 0;
button.props.onClick({ preventDefault: () => (prevented += 1), stopPropagation: () => (stopped += 1) });
check(prevented === 1 && stopped === 1 && calls.length === 3 && calls[0][1] === 'canvas' && calls[1][1] === '目录/src/a.js', '引用按钮点击事件阻止冒泡并打开画布定位', JSON.stringify(calls));
const staticNode = api.CanvasAnnotationQuote({ node: viewNode, interactive: false });
check(staticNode && staticNode.type === 'span' && staticNode.props.className.includes('is-static') && !staticNode.props.onClick, '非交互引用预览保持静态');

const full = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8');
check(full.includes('canvas-annotation-quote') && full.includes('dshcv-sentquote') && full.includes('conversation.user.text.node'), '构建产物包含可点击引用规则与样式');
check(!full.includes('dsh-canvas-quote:') && !full.includes('<!--dsh-canvas-quote'), '发送文本不夹带隐藏定位标记，输入框保持干净');
const tail = fs.readFileSync(path.join(partsDir, '90-tail.js'), 'utf8');
check(
  tail.includes("'uiConversation'") &&
    tail.includes('ctx.uiConversation.userText.register(canvasAnnotationQuoteRule)') &&
    tail.includes("ctx.slots.inject('conversation.user.text.node'"),
  '客户端注入 uiConversation，并注册用户文本规则与引用节点渲染器',
);
const scheduler = fs.readFileSync(path.join(partsDir, '00b-scheduler.js'), 'utf8');
check(
  scheduler.includes('const focusCanvasMark = (mark) =>') && scheduler.includes('store.focusMark = mark || null') && scheduler.includes('store.focusTick = (Number(store.focusTick) || 0) + 1'),
  '聚焦目标是临时状态，不进入标注列表或持久化',
);
check(
  scheduler.includes('const FOCUS_HIGHLIGHT_MS = 3000') &&
    scheduler.includes('const clearFocusMark = () =>') &&
    scheduler.includes('clearFocusTimer()') &&
    scheduler.includes('setTimeout(() =>') &&
    scheduler.includes('store.focusMark = null'),
  '点击聚焦高亮在 3 秒后自动清除，重复聚焦会重置定时器',
);
const marks = fs.readFileSync(path.join(partsDir, '00d-marks.js'), 'utf8');
check(
  ['openDoc', 'focusDoc', 'toggleSplit', 'closeDoc', 'activateDoc'].every((name) => {
    const start = marks.indexOf('const ' + name + ' = (');
    return start >= 0 && marks.slice(start, start + 700).includes('clearFocusMark();');
  }) && marks.includes('clearFocusMark();\n      store.focusTick = 0;'),
  '打开/切换/关闭文件以及分屏或会话切换会清除聚焦高亮',
);
const panel = fs.readFileSync(path.join(partsDir, '89l-canvas-panel.js'), 'utf8');
check(
  panel.includes("node.addEventListener('pointerdown', dismiss, true)") &&
    panel.includes("node.addEventListener('wheel', dismiss, { capture: true, passive: true })") &&
    panel.includes("node.addEventListener('keydown', dismiss, true)") &&
    panel.includes("window.addEventListener('keydown', onKey, true)") &&
    panel.includes("if (event.key === 'Escape') dismiss();"),
  '画布内指针、滚轮、键盘交互及 Esc 会立即清除聚焦高亮',
);

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
