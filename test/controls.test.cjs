const { readSource } = require('./_source.cjs');
// A3: the control vocabulary is a contract, so a refactor that quietly turns a
// switch back into a button should fail here instead of in a screenshot.
const fs = require('fs');

const src = readSource();
const built = fs.readFileSync('client.js', 'utf8');

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

// 取出每个 h('button', {...}) 的 props 对象
const pattern = /h\(\s*'button'\s*,\s*\{/g;
const buttonProps = () => {
  const blocks = [];
  let match;
  for (;;) {
    match = pattern.exec(src);
    if (!match) break;
    const open = match.index + match[0].length - 1;
    let depth = 0;
    let cursor = open;
    for (; cursor < src.length; cursor += 1) {
      const ch = src[cursor];
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          cursor += 1;
          break;
        }
      }
    }
    blocks.push(src.slice(open, cursor));
    pattern.lastIndex = cursor;
  }
  return blocks;
};

const blocks = buttonProps();
check(blocks.length > 20, '扫描到足够多的按钮', String(blocks.length));

const toggles = blocks.filter((block) => block.includes('dshcv-toggle'));
const primary = blocks.filter((block) => block.includes("'data-kind': 'primary'"));
const quiet = blocks.filter((block) => block.includes("'data-kind': 'quiet'"));

check(toggles.length >= 10, '开关数量合理', String(toggles.length));
check(primary.length >= 3, '主按钮数量合理', String(primary.length));
check(quiet.length >= 8, '次要按钮数量合理', String(quiet.length));

const noPressed = toggles.filter((block) => !block.includes("'aria-pressed'"));
check(noPressed.length === 0, '每个开关都声明 aria-pressed', noPressed[0] ? noPressed[0].slice(0, 90) : '');

// 页签是「换页」，不是「开关」：必须 role=tab + aria-selected，不能借用开关的样式与状态。
const tabs = blocks.filter((block) => block.includes("role: 'tab'"));
check(tabs.length >= 2, '存在页签按钮', String(tabs.length));
const tabsAsToggle = tabs.filter((block) => block.includes('dshcv-toggle'));
check(tabsAsToggle.length === 0, '页签不使用开关样式', tabsAsToggle[0] ? tabsAsToggle[0].slice(0, 90) : '');
const tabsPressed = tabs.filter((block) => block.includes("'aria-pressed'"));
check(tabsPressed.length === 0, '页签不使用 aria-pressed', tabsPressed[0] ? tabsPressed[0].slice(0, 90) : '');
const tabsUnselected = tabs.filter((block) => !block.includes("'aria-selected'"));
check(tabsUnselected.length === 0, '每个页签都声明 aria-selected', tabsUnselected[0] ? tabsUnselected[0].slice(0, 90) : '');
const tabsConstSelected = tabs.filter((block) => /'aria-selected': (?![\s\S]*\?)/.test(block));
check(tabsConstSelected.length === 0, 'aria-selected 由状态表达式驱动', tabsConstSelected[0] ? tabsConstSelected[0].slice(0, 90) : '');
const tablists = (src.match(/role: 'tablist'/g) || []).length;
check(tablists >= 2, '帮助与交付物标签栏都是 tablist', String(tablists));
check(!/dshcv-helptabs/.test(src), '帮助页签不再使用旧的开关容器');
// 防止回潮：页签容器里出现开关，就说明又把「换页」画成了「开关」。
const stripAt = src.indexOf("className: 'dshcv-tabs'");
const stripBlock = stripAt >= 0 ? src.slice(stripAt, stripAt + 2600) : '';
check(stripAt >= 0 && !stripBlock.includes('dshcv-toggle'), '帮助页签容器里没有开关');

const wrongPressed = toggles.filter((block) => /'aria-pressed': (?![\s\S]*\?)/.test(block));
check(wrongPressed.length === 0, 'aria-pressed 由状态表达式驱动，而不是常量', wrongPressed[0] ? wrongPressed[0].slice(0, 90) : '');

const toggleWithKind = toggles.filter((block) => block.includes("'data-kind'"));
check(toggleWithKind.length === 0, '开关不使用 data-kind（语义不混用）', toggleWithKind[0] ? toggleWithKind[0].slice(0, 90) : '');

const primaryAsToggle = primary.filter((block) => block.includes('dshcv-toggle'));
check(primaryAsToggle.length === 0, '主按钮不是开关', primaryAsToggle[0] ? primaryAsToggle[0].slice(0, 90) : '');

check(!/['"]data-primary['"]/.test(src), '代码里没有遗留的 data-primary');
check(!/['"]data-quiet['"]/.test(src), '代码里没有遗留的 data-quiet');

// 样式契约：这四条是"开关可辨识"的基础
const required = [
  '.dshcv-toggle[aria-pressed="true"]',
  '.dshcv-toggle:focus-visible',
  '.dshcv-btn[data-kind="primary"]',
  '.dshcv-btn[data-kind="quiet"]',
  '.dshcv-seg',
  'prefers-reduced-motion: reduce',
];
for (const selector of required) {
  check(src.includes(selector), '样式包含 ' + selector);
  check(built.includes(selector), '构建产物保留 ' + selector);
}

// 开关必须有可见的两种形态：关闭与打开各自的规则都要在
check(/\.dshcv-toggle\{[^}]*radial-gradient/.test(src), '关闭态使用径向渐变');
check(/\.dshcv-toggle\[aria-pressed="true"\]\{[^}]*radial-gradient/.test(src), '打开态使用径向渐变');
check(/\.dshcv-toggle\[aria-pressed="true"\]\{[^}]*border-radius:14px/.test(src), '打开态圆角更大');

// 主按钮必须自包含：颜色写成字面量，因为令牌或 color-mix 一旦解析失败，
// 整条声明会被丢弃，按钮就变成"没有样式"的样子。
const primaryRule = src.split('\n').find((line) => line.includes('data-kind="primary"]{'));
check(Boolean(primaryRule), '存在主按钮规则');
check(primaryRule.includes('background-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent)'), '主按钮底色取自品牌令牌（12%）');
check(!primaryRule.includes('background-image:'), '圆环不在按钮本体的背景里');
check(!primaryRule.includes('animation:'), '按钮本体不做动画（动画在圆环层）');
check(!/var\(--dshcv-primary/.test(primaryRule), '主按钮不依赖自定义属性');
check(src.includes('@keyframes dshcv-drift-a') && src.includes('@keyframes dshcv-drift-b'), '定义了两层圆环动画');
check(src.includes('prefers-reduced-motion: reduce){.dshcv-btn[data-kind="primary"]::before'), '减少动态效果时关闭圆环动画');

// 每个分段控件里的按钮都应有 aria-pressed
const segCount = (src.match(/className: 'dshcv-seg'/g) || []).length;
const segPressed = blocks.filter((block) => block.includes("'aria-pressed'")).length;
check(segCount >= 1, '存在分段控件', String(segCount));
check(segPressed >= segCount * 2, '分段控件里的按钮都有状态', segPressed + ' 个');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}

