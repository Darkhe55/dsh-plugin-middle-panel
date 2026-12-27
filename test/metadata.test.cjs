// 展示元数据：详情页文档、图标、本地化与打包清单。DSH 详情页只渲染 meta 与一张图，
// 不渲染插件运行时的开关，所以描述必须自己说清开关在哪。
// 官方规范：每种受支持语言都应提供 meta.title / meta.description；meta.detail 可选，
// 其它语言不写时沿语言回退链落到英文文档。
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const pkg = readJson('package.json');
const localeFiles = fs.readdirSync(path.join(root, 'locale')).filter((name) => name.endsWith('.json')).sort();
const metas = localeFiles.map((file) => [file, readJson('locale/' + file).meta]);
const metaOf = (file) => metas.find(([name]) => name === file)[1];
const en = metaOf('en.json');
const zh = metaOf('zh.json');

// 1) 每种语言都声明了标题与描述（DSH 的八种语言都有对应文件）
const languages = ['en.json', 'zh.json', 'ja.json', 'es.json', 'fr.json', 'de.json', 'ru.json', 'pt.json'];
for (const file of languages) {
  check(localeFiles.includes(file), file + '：文件存在');
  const meta = metaOf(file);
  check(typeof meta.title === 'string' && meta.title.length > 0, file + '：有标题');
  check(typeof meta.description === 'string' && meta.description.length > 40, file + '：有描述');
}
check(!/[\u4e00-\u9fff]/.test(en.description), '英文描述里没有中文标签');
check(!/[\u4e00-\u9fff]/.test(en.title), '英文标题里没有中文');

// 2) 声明了 meta.detail 的语言：路径合法、文档存在
for (const [file, meta] of metas) {
  if (meta.detail === undefined) continue;
  check(typeof meta.detail === 'string' && meta.detail.endsWith('.md'), file + '：声明了详情文档', String(meta.detail));
  const target = path.join(root, meta.detail);
  check(fs.existsSync(target), file + '：详情文档存在', meta.detail);
  check(!meta.detail.includes('\\') && !meta.detail.startsWith('/') && !meta.detail.includes('..'), file + '：路径合法', meta.detail);
}

// 3) 详情文档只含一行图片，不含标题或说明文字
for (const [file, meta] of metas) {
  if (meta.detail === undefined) continue;
  const lines = fs.readFileSync(path.join(root, meta.detail), 'utf8').split('\n').filter((line) => line.trim());
  check(lines.length === 1, file + '：只有一行内容', String(lines.length));
  check(/^!\[[^\]]+\]\([^)]+\.svg\)$/.test(lines[0] || ''), file + '：那一行是图片引用', String(lines[0]).slice(0, 60));
  check(!/^#/m.test(lines[0] || ''), file + '：没有标题');
}

// 4) 图片存在且符合约束：16:9 640×360、无脚本、无字体、无文字
{
  const svgPath = path.join(root, 'docs/preview.svg');
  check(fs.existsSync(svgPath), '预览图存在');
  const svg = fs.readFileSync(svgPath, 'utf8');
  check(/width="640"/.test(svg) && /height="360"/.test(svg) && /viewBox="0 0 640 360"/.test(svg), '预览图尺寸 640×360（16:9）');
  check(!/<script|<foreignObject|<style|on\w+=/i.test(svg), '预览图没有脚本或样式表');
  check(!/<text|<font|@font-face/i.test(svg), '预览图没有文字');
  // xmlns 只是命名空间标识，不算远程引用；要排除的是 href/src/url() 里的远程地址
  const remote = /(?:href|src|url)\(?['"]?https?:\/\//i.test(svg);
  check(!remote, '预览图不引用远程资源');
  check(Buffer.byteLength(svg) < 1024 * 1024, '预览图小于 1 MiB', String(Buffer.byteLength(svg)));
}

// 5) 描述必须说清「在哪打开」与「开关在哪」，这是详情页唯一的说明渠道
{
  const mentionsButton = /画布/.test(zh.description) && /canvas/i.test(en.description);
  const mentionsSettings = /设置/.test(zh.description) && /settings/i.test(en.description);
  const mentionsSwitch = /新产物自动打开/.test(zh.description) && /new/i.test(en.description);
  check(mentionsButton, '描述说明了打开入口');
  check(mentionsSettings, '描述说明了设置在哪');
  check(mentionsSwitch, '描述提到了自动打开开关');
  check(/192/.test(zh.description) && /192/.test(en.description), '描述说明了体积上限');
}

// 6) 打包清单覆盖详情文档与预览图，并包含本地化资源。
// 详情文档要具名列出或由目录条目覆盖：只写一个 docs 目录会把 docs/internal 一起带进包。
const shipped = (relative) =>
  (Array.isArray(pkg.files) ? pkg.files : []).some((entry) => {
    const clean = entry.replace(/^\.\//, '');
    if (clean === relative) return true;
    return clean.endsWith('/') && relative.startsWith(clean);
  });
for (const [file, meta] of metas) {
  if (meta.detail === undefined) continue;
  const detail = String(meta.detail || '').replace(/^\.\//, '');
  check(shipped(detail), file + '：详情文档随包发布', detail);
}
check(shipped('docs/preview.svg'), '预览图随包发布');
check(pkg.files.some((item) => item.startsWith('locale/')), 'files 包含 locale');
check(pkg.exports['./locale/*.json'] === './locale/*.json', '导出 locale');
check(pkg.exports['./icon'] === './icon.svg', '导出 icon');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
