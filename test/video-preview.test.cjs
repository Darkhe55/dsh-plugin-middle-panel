const { readSource } = require('./_source.cjs');
// 预览与落定分离、右键菜单定位、Shift 平移、悬停虚线。
const fs = require('fs');
const src = readSource();

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};
const has = (text) => src.includes(text);

// —— 预览不再移动落定位置 ——
check(has('const preview = React.useRef({ active: false, origin: 0 });'), '有显式的预览会话');
check(has('preview.current.active = true;'), '预览时置位');
check(
  !/previewFrame\.current = requestAnimationFrame\(\(\) => \{[\s\S]{0,400}setInfo\(/.test(src),
  '预览的 rAF 里不再写 info',
);
check(has('if (preview.current.active) return;'), 'timeupdate 在预览时被忽略');
check(has('const endPreview = (restore) => {') && has('preview.current.active = false;'), '落定或离开时结束预览会话');
check(!has('node.currentTime = Math.max(0, hoverBase.current);'), '离开轨道不再把画面拉回去');

// —— 实心滑块只跟落定值 ——
check(has("h('div', { className: 'dshcv-trackhead', style: { left: headPercent + '%' } })"), '实心滑块用 headPercent');
check(has("className: 'dshcv-hoverhead'"), '悬停虚线单独一层');
check(has('.dshcv-hoverhead{position:absolute'), '虚线有样式');
check(has('border-left:1px dashed rgba(79,140,255,.85)'), '淡蓝虚线');
check(/hover !== null && !drag/.test(src), '拖动时不画悬停虚线');

// —— 右键菜单定位 ——
check(has('const rect = root ? root.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };'), '按面板矩形换算坐标');
check(has('const localX = event.clientX - rect.left;'), '菜单坐标是面板内坐标');
check(has("position:absolute;z-index:60"), '菜单为绝对定位');
check(has('padding:10px 12px 12px;position:relative}'), '视频面板是定位上下文');

// —— Shift+滚轮平移 ——
check(has('if (event.shiftKey) {'), '滚轮支持 Shift');
check(has('const step = (event.deltaY !== 0 ? Math.sign(event.deltaY) : 0) * span * 0.12;'), '平移步长随窗口宽度');
check(
  has('setView({ start: Math.max(0, Math.min(fullSpan - span, viewStart + step)), span });'),
  '平移不改变窗口宽度且夹在片长内',
);
const wheelStart = src.indexOf('wheelRef.current = (event) => {');
const wheelBody = src.slice(wheelStart, src.indexOf('};', wheelStart));
check(
  wheelBody.indexOf('if (event.altKey) {') >= 0 &&
    wheelBody.indexOf('if (event.altKey) {') < wheelBody.indexOf('if (event.shiftKey) {'),
  '滚轮处理里 Alt 优先于 Shift',
);
// —— 回车跳转仍然走 seekTo ——
check(has('seekTo(target);'), '回车调用 seekTo');
check(has('endPreview(false);') && has('const target = applySeek(node, time);'), 'seekTo 先结束预览再定位');

// —— 防回滚 ——
check(has('const committedAt = React.useRef(0);'), '记录落定时刻');
check(has('if (Date.now() - committedAt.current < 200) return;'), '落定后 200ms 内预览不接管');
check(has('const verifySeek = (node, target, attempt) => {'), '定位带校验与重试');
check(has('if (attempt >= 3) {'), '最多重试三次');
check(has("devlog('seek-failed'"), '失败时把诊断写进调试日志');
check(has('这次没能跳到那个位置'), '界面只给下一步，不给诊断数字');
check(has('const lastSeekStamp = React.useRef('), '外部跳转带时间戳去重');
check(has('if (seek.stamp && seek.stamp <= lastSeekStamp.current) return;'), '旧请求不会重播');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
