// The 「常用意见」 menu lives inside the marks rail, which scrolls and clips (max-height 38%).
// Opened from the last row it used to hang below the rail's edge and could not be clicked.
// The menu now stays absolute inside its row and is measured against the rail's own box;
// this pins that arithmetic.
const { readSource } = require('./_source.cjs');

const src = readSource();
const start = src.indexOf('const TEMPLATE_MENU_WIDTH = 264;');
const end = src.indexOf('function MarksRail(props) {');
if (start < 0 || end <= start) {
  console.log('anchors missing');
  process.exit(1);
}
const body = src.slice(start, end);
const placeTemplateMenu = new Function(body + '\nreturn placeTemplateMenu;')();

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

const rail = { top: 100, bottom: 400, left: 0, right: 300 };
// Where the menu ends up on screen: the row is the positioning origin.
const absolute = (at, wrapper) => ({ top: wrapper.top + at.top, bottom: wrapper.top + at.top + at.maxHeight, left: wrapper.left + at.left });
const fitsRail = (at, wrapper) => {
  const box = absolute(at, wrapper);
  return box.top >= rail.top - 0.5 && box.bottom <= rail.bottom + 0.5 && box.left >= -0.5 && box.left + 264 <= rail.right + 0.5;
};

// —— 靠近顶部：向下展开 ——
const upperWrapper = { top: 114, left: 10 };
const upper = placeTemplateMenu({
  trigger: { top: 120, bottom: 146, left: 10 },
  wrapper: upperWrapper,
  rail,
});
check(upper.top > 0, '上方有空间时向下展开', JSON.stringify(upper));
check(upper.maxHeight === 220, '空间足够时用满高度', String(upper.maxHeight));
check(fitsRail(upper, upperWrapper), '顶部触发的菜单留在标注栏内', JSON.stringify(absolute(upper, upperWrapper)));

// —— 最下面一行：向上展开（就是这个 bug） ——
const lowerWrapper = { top: 360, left: 10 };
const lower = placeTemplateMenu({
  trigger: { top: 366, bottom: 392, left: 10 },
  wrapper: lowerWrapper,
  rail,
});
check(lower.top < 0, '底部触发时向上展开（负偏移）', JSON.stringify(lower));
check(fitsRail(lower, lowerWrapper), '向上展开的菜单仍留在标注栏内', JSON.stringify(absolute(lower, lowerWrapper)));
check(absolute(lower, lowerWrapper).bottom <= 366, '不压住触发按钮', String(absolute(lower, lowerWrapper).bottom));

// —— 栏很矮：压缩高度而不是溢出 ——
const shortRail = { top: 100, bottom: 250, left: 0, right: 300 };
const shortWrapper = { top: 230, left: 10 };
const short = placeTemplateMenu({
  trigger: { top: 236, bottom: 250, left: 10 },
  wrapper: shortWrapper,
  rail: shortRail,
});
check(short.maxHeight <= 220 && short.maxHeight >= 96, '矮栏里压缩高度', String(short.maxHeight));
check(short.top + shortWrapper.top >= shortRail.top - 0.5, '矮栏里不越出上边界', String(shortWrapper.top + short.top));

// —— 水平夹取 ——
const right = placeTemplateMenu({
  trigger: { top: 120, bottom: 146, left: 200 },
  wrapper: { top: 114, left: 0 },
  rail,
});
check(right.left + 264 <= rail.right - 8, '右侧不越界', String(right.left + 264));
const leftEdge = placeTemplateMenu({
  trigger: { top: 120, bottom: 146, left: -20 },
  wrapper: { top: 114, left: 0 },
  rail,
});
check(leftEdge.left === 0, '左侧不越出标注栏', String(leftEdge.left));

// —— 兜底 ——
const noTrigger = placeTemplateMenu(null);
check(noTrigger.top === 6 && noTrigger.left === 0 && noTrigger.maxHeight === 220, '拿不到尺寸时给出可用的默认位置', JSON.stringify(noTrigger));
const noRail = placeTemplateMenu({ trigger: { top: 20, bottom: 46, left: 10 }, wrapper: { top: 14, left: 10 }, rail: null });
check(noRail.top === 38, '没有标注栏时按向下展开', JSON.stringify(noRail));

// —— 实现契约 ——
check(/\.dshcv-template-menu\{position:absolute;z-index:30;width:264px;max-height:220px/.test(src), '菜单仍是行内绝对定位（随内容滚动）');
check(!/\.dshcv-template-menu\{position:fixed/.test(src), '不再用 fixed（会再被 pane 的容器查询裁掉）');
check(!src.includes('window.innerHeight'), '位置计算不再依赖视口高度');
check(src.includes("trigger.closest('.dshcv-marks')"), '以标注栏的盒子为准');
check(src.includes('style: menuAt ? { top: menuAt.top, left: menuAt.left, maxHeight: menuAt.maxHeight } : undefined'), '渲染时套用计算出的位置');
check(src.includes("'data-menu-trigger': mark.id"), '保留外部点击排除用的触发器标记');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
