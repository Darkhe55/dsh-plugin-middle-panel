// Video playback: the viewer streams the file instead of reading it into a Blob, so the
// size cap disappears and seeking is the browser's job. These checks pin the contract that
// makes that true, plus the fallbacks for containers the browser cannot decode.
const fs = require('fs');
const path = require('path');
const { readSource } = require('./_source.cjs');

const src = readSource();
const built = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8');
const host = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

const slice = (from, to, label) => {
  const start = src.indexOf(from);
  const end = to ? src.indexOf(to, start) : src.length;
  if (start < 0 || end <= start) {
    console.log('anchor missing: ' + label);
    process.exit(1);
  }
  return src.slice(start, end);
};

// —— 地址与外部播放 ——
check(src.includes("const mediaUrl = () => '/dsh-canvas/media';"), '客户端有流式地址');
check(src.includes("const openExternalUrl = () => '/dsh-canvas/open-external';"), '客户端有外部播放地址');
check(/const openExternally = async \(sessionId, path\)/.test(src), '外部播放调用封装存在');

// —— 加载：走 URL，不再整文件读成 Blob ——
const loader = slice('const source = mediaUrl()', 'return () => {\n          cancelled = true;', 'video loader');
check(loader.includes("new URLSearchParams({ sessionId, path: doc.path })"), '地址带上会话与路径');
check(src.includes("'&v=' + encodeURIComponent("), '地址带文件版本戳（重新导出不吃旧窗口）');
check(!loader.includes('new Blob'), '视频不再整文件读成 Blob', loader.slice(0, 120));
check(!/readBytesFile\(sessionId, doc\.path, undefined\)\n\s*\.then\(\(bytes\) => \{\n\s*if \(cancelled \|\| !bytes\) return;\n\s*objectUrl/.test(loader), '视频加载路径里没有整文件读取');
check(src.includes('const FRAME_PROBE_BYTES = 8 * 1024 * 1024;'), '帧率探测有大小预算');
const probe = slice('readFileInfo(sessionId, doc.path, undefined)', 'catch(() => {', 'frame probe');
check(probe.includes('info.size > FRAME_PROBE_BYTES'), '大文件跳过整文件帧率探测', probe.slice(0, 80));

// —— 元素：按需拉取 + 解码失败有说明 ——
check(!src.includes("preload: 'auto'"), '不再无条件预加载整段');
check(src.includes("preload: 'metadata'"), '只用 metadata 预加载');
const element = slice("h('video', {", "onLoadedMetadata: (event) => {", 'video element');
check(element.includes('onError:'), '播放器注册了错误处理');
check(element.includes('code === 1'), '中止（换源）不算失败');
check(element.includes("devlog('video-retry'"), '首次失败先重试一次');
check(element.includes('retry: (current.retry || 0) + 1'), '重试通过换 URL 重载');
check(!element.includes('readyState') && !element.includes('代码'), '界面不暴露诊断码');
check(element.includes("setState({ status: 'failed'"), '两次失败才切失败态');

// —— 失败/不支持的界面：原因 + 命令 + 外部播放按钮 ——
const fallback = slice("const externalButton = h(", 'const ratio = duration', 'fallback screens');
check(fallback.includes('用系统播放器打开'), '兜底界面提供系统播放器入口');
check(fallback.includes('openExternally(sessionId, doc.path)'), '按钮调用外部播放');
check(fallback.includes('这个视频浏览器放不了'), '不支持的格式用人话说明');
check(fallback.includes('这个视频没能打开'), '打开失败用人话说明');
check(fallback.includes('换成 mp4'), '给出可执行的下一步');
check(!fallback.includes('ffmpeg'), '界面不再塞命令行');
check(!fallback.includes('hint'), '不再展示诊断字段');

// —— 跳转：可跳转范围未就绪时说清楚，而不是默默无效 ——
check(src.includes('视频还在准备，稍等一下再点'), '可跳转范围未就绪时给出提示');

// —— 构建产物与宿主一致 ——
check(built.includes("const mediaUrl = () => '/dsh-canvas/media';"), '构建产物含流式地址');
check(built.includes("preload: 'metadata'"), '构建产物含 metadata 预加载');
check(built.includes('用系统播放器打开'), '构建产物含外部播放按钮');
check(host.includes("path: '/dsh-canvas/media'"), '宿主提供流式路由');
check(host.includes("path: '/dsh-canvas/open-external'"), '宿主提供外部播放路由');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
