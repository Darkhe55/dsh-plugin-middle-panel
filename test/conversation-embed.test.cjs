// DSH 0.3 changed the factory-slot contract for `conversation.content`: the content area is
// rendered through the caller-supplied `views` injection, and the caller must also name the
// embedded variant. The panel used to call it with no props, so the transcript area was empty.
// These checks pin the embedded occurrence shape the shipped sidebar chat uses.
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

const view = "const EmbeddedConversationView = (viewProps) => viewProps.renderSlot('conversation.session', { view: 'chat' });";
check(src.includes(view), '嵌入对话提供自己的视图（渲染 conversation.session）');

const viewAt = src.indexOf(view);
const panelAt = src.indexOf('function CanvasPanel(props) {');
check(viewAt > 0 && panelAt > viewAt, '视图组件定义在面板之外（避免每次渲染换类型）', viewAt + ' / ' + panelAt);

check(src.includes("'conversation.content',"), '渲染 conversation.content 工厂槽');
check(/variant:\s*'embedded'/.test(src), '声明 embedded 变体');
check(/phase:\s*'active'/.test(src), '声明对话阶段（输入框与布局依赖它）');
check(/slots:\s*\{\s*views:\s*EmbeddedConversationView\s*\}/.test(src), '把视图作为 slots.views 注入');
check(src.includes('onWorkspaceSelected'), '工作区选择回调透传（存在时）');
check(src.includes("'此窗口不支持嵌入对话'"), '缺少渲染助手时仍有明确提示');

check(built.includes(view), '构建产物包含视图组件');
check(/variant:\s*'embedded'/.test(built), '构建产物声明 embedded 变体');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
