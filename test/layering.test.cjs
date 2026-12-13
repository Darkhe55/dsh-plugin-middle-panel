// The panel hosts the app's conversation, and some message content carries its own
// z-index/transform (code blocks, copy affordances). Without a stacking context of its own,
// that content competes with the app chrome directly: DSH's composer seat is
// `position:sticky; z-index:9`, and a code block could paint over it. The panel therefore
// lives in one layer of its own, below the chrome, and the conversation is isolated inside.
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
  if (at < 0) return '';
  return text.slice(at, text.indexOf('}', at));
};

const root = rule('.dshcv-root', src);
check(root.includes('position:relative'), '面板根节点建立定位上下文', root);
check(/z-index:0(;|$)/.test(root.replace(/\s/g, '')), '面板整体压在自己的层级（z-index:0，低于宿主的 composer z-index:9）', root);
check(root.includes('isolation:isolate'), '面板根节点隔离内部层级', root);
check(root.includes('overflow:hidden'), '面板仍然裁剪外部溢出');

const conv = rule('.dshcv-conv', src);
check(conv.includes('isolation:isolate'), '对话容器是独立的层', conv);
check(/z-index:0(;|$)/.test(conv.replace(/\s/g, '')), '对话层不越过面板自身的浮层', conv);

// Our own overlays stay inside the panel layer and above the hosted conversation.
const help = rule('.dshcv-help', src);
check(/z-index:60/.test(help), '帮助浮层在对话之上（60）', help);
check(/z-index:59/.test(rule('.dshcv-helpbackdrop', src)), '帮助遮罩在对话之上（59）');
check(/z-index:50/.test(rule('.dshcv-toast', src)), '浮动提示在对话之上（50）');

// 输入框的层级由宿主自己的阶段规则决定（[data-content-phase=active] → z-index:9），
// 面板不读取宿主对话的内部属性来做布局（官方规范：不要用别的插件的 DOM 估算位置）。
check(!/data-composer-overlay|data-conversation-scroll|data-chain-overlay/.test(src), '不依赖宿主对话的内部属性做布局');
check(/z-index:30/.test(rule('.dshcv-template-menu', src)), '常用意见菜单在对话之上（30）');

// The build carries the same rules, so the shipped bundle is what was reviewed.
check(built.includes('.dshcv-root{position:relative;z-index:0;isolation:isolate;'), '构建产物保留面板层级规则');
check(built.includes('.dshcv-conv{position:relative;z-index:0;isolation:isolate;'), '构建产物保留对话隔离规则');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
