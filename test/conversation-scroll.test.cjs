// The hosted conversation scrolls natively inside DSH 0.3: the body is `flex:1; min-height:0`
// and the scroll body is `overflow-y:auto`. That only works when the host is a flex column with a
// definite height, which is exactly what the app's own root and the shipped sidebar chat are.
// The panel used to be a plain block box and additionally patched the DOM with a 0.2-era
// workaround (forced overlay marker, second scroller), so the transcript could not move.
const fs = require('fs');
const path = require('path');
const { readSource } = require('./_source.cjs');

const src = readSource();
const built = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8');

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

const rule = (selector, text) => {
  const at = text.indexOf(selector + '{');
  return at < 0 ? '' : text.slice(at, text.indexOf('}', at));
};

const convfill = rule('.dshcv-convfill', src);
check(convfill.includes('display:flex'), '对话容器是 flex 宿主（与宿主 root / 官方侧栏一致）', convfill);
check(convfill.includes('flex-direction:column'), '对话容器是纵向 flex', convfill);
check(convfill.includes('min-height:0'), '对话容器允许内部滚动而不是撑高', convfill);
check(built.includes('.dshcv-convfill{position:absolute;inset:0;overflow:hidden;display:flex;flex-direction:column;min-height:0}'), '构建产物包含宿主布局');

// 0.3 already docks the composer and scrolls the transcript; the old patching must be gone.
check(!src.includes('data-conversation-composer-overlay'), '不再伪造 composer overlay 标记');
check(!src.includes('canvasScroller'), '不再把内层视图改成第二个滚动器');
check(!src.includes('canvasPad'), '不再给内层视图补 padding');
check(!src.includes("'--dsh-scrollbar-width'"), '不再改写滚动条宽度变量');
check(!src.includes('[data-conversation-scroll]'), '不再自己接管宿主的滚动容器');

// The factory still expects the width injection the original supplies.
check(src.includes('widthControls: NoopWidthControls'), '补上原版必定提供的 widthControls 注入');
check(src.includes('const NoopWidthControls = () => null;'), 'widthControls 是空实现（面板自带分隔条）');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
