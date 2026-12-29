// Entering and leaving the text editor swaps the whole body (rendered markdown / source rows /
// textarea), and every body has its own scroll container — so the fresh one used to start at
// the top. The viewer remembers the top source line and puts it back after the swap.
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

const text = src.slice(src.indexOf('function TextDoc(props) {'), src.indexOf('function HtmlDoc(props) {'));
const has = (needle) => text.includes(needle);

check(has('const editorRef = React.useRef(null);'), '编辑器有自己的引用');
check(has('const anchorRef = React.useRef(null);'), '记录阅读位置的锚点');
check(has('const rememberPosition = () => {'), '有保存位置的函数');
check(has("node.querySelectorAll('[data-line]')"), '按源码行定位（渲染块与源码行都带 data-line）');
check(has('anchor.line'), '锚点记录行号');
check(has('lineHeightOf(node)'), '进入编辑器时按行高换算滚动位置');
check(has('React.useLayoutEffect('), '在 DOM 更新后恢复位置');
check(has('[editing, rendered, flowMode]'), '进入/退出编辑、渲染切换与流程图切换都会恢复');
check(has('rememberPosition();\n              if (editing) cancelEdit();'), '编辑按钮两个方向都先记住位置');
check(has("rememberPosition();\n          setEditing(false);"), '保存后保持位置');
check(has("rememberPosition();\n        setEditing(false);"), '重新读取后保持位置');
check(has("ref: editorRef,"), 'textarea 挂了引用');
check(!has('scrollPos.current'), '旧的按像素记录已由行锚点取代');

check(built.includes('const rememberPosition = () => {'), '构建产物包含位置记忆');
check(built.includes('[editing, rendered, flowMode]'), '构建产物包含恢复逻辑');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
