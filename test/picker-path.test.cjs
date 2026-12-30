// 文件选择器的「记住路径」开关：默认关闭、按会话记录、失效时回落根目录。
const { readSource } = require('./_source.cjs');
const src = readSource();

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

// 开关本身是一个持久化偏好，默认关闭
check(/const pickerPrefs = \{ remember: false \}/.test(src), '默认不记忆');
check(/dsh\.canvas\.picker\.remember/.test(src), '开关状态持久化');
check(/pickerPrefs\.remember = localStorage\.getItem\('dsh\.canvas\.picker\.remember'\) === '1'/.test(src), '读取开关状态');

// 路径按会话存放，避免跨工作区
check(/const pickerPathKey = \(sessionId\) => 'dsh\.canvas\.picker\.path\.' \+ String\(sessionId \|\| ''\)/.test(src), '路径按会话分键');
check(/const readPickerPath = \(sessionId\) =>/.test(src), '有读取函数');
check(/const writePickerPath = \(sessionId, path\) =>/.test(src), '有写入函数');

// 打开时回到上次路径
check(/const resume = remember \? readPickerPath\(sessionId\) : ''/.test(src), '仅开关打开时恢复');
check(/load\(resume\)/.test(src), '打开时用记住的路径加载');

// 成功加载后写回
check(/if \(pickerRemember\(\)\) writePickerPath\(sessionId, resolved\)/.test(src), '加载成功后记录当前路径');

// 目录被删/改名时回落根目录，而不是卡在报错
check(/if \(allowFallback !== false && target !== '\.'\)/.test(src), '失败时允许回落');
check(/writePickerPath\(sessionId, ''\);/.test(src), '清除失效的记住路径');
check(/load\('', false\)/.test(src), '回落到根目录且不再递归回落');

// 工具栏上的开关（可点击、有可见状态）
check(/const \[remember, setRemember\] = React\.useState\(\(\) => pickerRemember\(\)\)/.test(src), '组件持有开关状态');
check(/const toggleRemember = \(\) =>/.test(src), '有切换函数');
check(/if \(next\) writePickerPath\(sessionId, state\.path \|\| ''\)/.test(src), '打开开关时立刻记录当前目录');
check(/'aria-pressed': remember \? 'true' : 'false'/.test(src), '开关有无障碍状态');
check(/className: 'dshcv-toggle'/.test(src), '沿用红绿开关样式');
check(/t\('记住路径'\),/.test(src), '标签固定，状态由颜色表达');
check(/\.dshcv-tools>\.dshcv-toggle\{flex:0 0 auto;margin-left:auto\}/.test(src), '开关固定在工具栏右侧');

// 记住路径开启时，关闭最后一个标签后回到选择器（它会读取该会话记住的目录），而不是导引页
check(/const sawDocsRef = React\.useRef\(store\.docs\.length > 0\)/.test(src), '记录此前是否打开过标签');
check(
  /if \(hadDocs && !store\.docs\.length && pickerRemember\(\)\) \{\s*\n\s*setMenuOpen\(false\);\s*\n\s*setHelpOpen\(false\);\s*\n\s*setPickerOpen\(true\);\s*\n\s*\}/.test(src),
  '全部标签关闭且记住路径开启时自动打开选择器，并收起菜单与帮助',
);
check(/React\.useEffect\(\(\) => \{[\s\S]*?sawDocsRef\.current = store\.docs\.length > 0;[\s\S]*?\}, \[store\.docs\.length\]\);/.test(src), '仅随标签数量变化检查关闭最后一个标签的转换');
check(!/if \(!store\.docs\.length && pickerRemember\(\)\)/.test(src), '首次空画布／手动返回导引页不会被自动弹回选择器');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
