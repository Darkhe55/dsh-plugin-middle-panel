// Byte-range media: the viewer streams the file instead of reading it whole, so the range
// parser and the streaming answer decide whether playback **and seeking** work. The answer
// must be cacheable (a media element only seeks when it can keep fetched ranges) and it must
// honour If-Range in both forms (tag and date), because a "validator mismatch" answer of the
// whole file is what turns a working stream into a playback failure.
// The file under test is this test file itself — no writes, no temporary directories.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const media = await import(pathToFileURL(path.join(here, '..', 'media-route.js')).href);
const { parseByteRange, etagOf, ifRangeMatches, mediaTypeOf, isOpenableMedia, serveMedia, OPENABLE_MEDIA } = media;

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

// —— 解析 Range ——
const rangeSize = 1000;
check(parseByteRange('', rangeSize) === null, '没有 Range 时整文件');
check(parseByteRange(undefined, rangeSize) === null, '没有 header 时整文件');
const full = parseByteRange('bytes=0-99', rangeSize);
check(full && full.start === 0 && full.end === 99, '闭区间 bytes=0-99', JSON.stringify(full));
const open = parseByteRange('bytes=500-', rangeSize);
check(open && open.start === 500 && open.end === 999, '开区间读到末尾', JSON.stringify(open));
const suffix = parseByteRange('bytes=-100', rangeSize);
check(suffix && suffix.start === 900 && suffix.end === 999, '后缀区间取最后 N 字节', JSON.stringify(suffix));
const clamped = parseByteRange('bytes=0-99999', rangeSize);
check(clamped && clamped.end === 999, '结束位置按文件大小夹取', JSON.stringify(clamped));
check(parseByteRange('bytes=abc', rangeSize).invalid === true, '非法 Range 报 invalid');
const multi = parseByteRange('bytes=0-1,3-4', rangeSize);
check(multi && multi.start === 0 && multi.end === 1, '多段 Range 只服务第一段', JSON.stringify(multi));
check(parseByteRange('bytes=1000-', rangeSize).unsatisfiable === true, '起点越界报 unsatisfiable', JSON.stringify(parseByteRange('bytes=1000-', rangeSize)));
check(parseByteRange('bytes=-0', rangeSize).invalid === true, '后缀为 0 报 invalid');
check(parseByteRange('bytes=9-3', rangeSize).unsatisfiable === true, '起止颠倒报 unsatisfiable');
check(parseByteRange('bytes=0-0', 1) && parseByteRange('bytes=0-0', 1).end === 0, '1 字节文件可服务');

// —— If-Range：播放器会用 ETag 或 HTTP 日期两种形式 ——
const tag = etagOf(1000, 1700000000000);
const stamp = new Date(1700000000000).toUTCString();
check(ifRangeMatches('', tag, stamp) === true, '没有 If-Range 时不改变区间');
check(ifRangeMatches(tag, tag, stamp) === true, 'ETag 匹配时继续按区间返回');
check(ifRangeMatches('"stale"', tag, stamp) === false, 'ETag 不匹配时忽略区间');
check(ifRangeMatches(stamp, tag, stamp) === true, '日期相同视为未修改（Chromium 常用这种形式）');
check(ifRangeMatches(new Date(1700000000000 + 5000).toUTCString(), tag, stamp) === true, '日期晚于修改时间也按区间返回');
check(ifRangeMatches(new Date(1700000000000 - 5000).toUTCString(), tag, stamp) === false, '日期早于修改时间时从头开始');
check(ifRangeMatches('not a date', tag, stamp) === true, '无法解析的校验器不影响区间');

// —— 校验器 ——
check(etagOf(100, 2000) !== etagOf(100, 2001), 'ETag 随 mtime 变化');
check(etagOf(100, 2000) !== etagOf(101, 2000), 'ETag 随大小变化');
check(etagOf(100, 2000).startsWith('"') && etagOf(100, 2000).endsWith('"'), 'ETag 带引号');

// —— MIME 与外部播放白名单 ——
check(mediaTypeOf('a.mp4') === 'video/mp4', 'mp4 → video/mp4');
check(mediaTypeOf('a.mkv') === 'video/x-matroska', 'mkv 仍给出真实类型供客户端判断');
check(mediaTypeOf('a.txt') === 'application/octet-stream', '未知扩展名不猜类型');
check(isOpenableMedia('a.mkv') && isOpenableMedia('b.flac'), '媒体扩展名可外部打开');
check(!isOpenableMedia('a.exe') && !isOpenableMedia('a.bat') && !isOpenableMedia('a.ps1'), '可执行文件不在白名单里');
check(!OPENABLE_MEDIA.includes('exe'), '白名单里没有可执行文件');

// —— 真实 HTTP ——
const source = fileURLToPath(import.meta.url);
const size = fs.statSync(source).size;
const original = fs.readFileSync(source);
const etag = etagOf(size, 1700000000000);
const lastModified = new Date(1700000000000).toUTCString();

const startServer = () =>
  new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const head = (request.method || 'GET').toUpperCase() === 'HEAD';
      serveMedia({
        absolutePath: source,
        size,
        type: 'text/javascript',
        rangeHeader: String((request.headers && request.headers.range) || ''),
        ifRange: String((request.headers && request.headers['if-range']) || ''),
        etag,
        lastModified,
        head,
        response,
        nodeStyle: true,
        cors: { 'access-control-allow-origin': '*' },
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });

const request = (port, headers, method) =>
  new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, method: method || 'GET', path: '/dsh-canvas/media', headers: headers || {} }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', (error) => resolve({ status: 0, error: error.code || error.message }));
    req.end();
  });

const server = await startServer();
const port = server.address().port;
try {
  const whole = await request(port, {});
  check(whole.status === 200, '无 Range 返回 200', String(whole.status));
  check(whole.headers['accept-ranges'] === 'bytes', '声明 Accept-Ranges: bytes', String(whole.headers['accept-ranges']));
  check(whole.body.length === size && whole.body.equals(original), '整文件字节一致', whole.body.length + ' vs ' + size);
  const cache = String(whole.headers['cache-control'] || '');
  check(cache.includes('must-revalidate') && !cache.includes('no-store'), '响应可缓存（媒体元素靠它建立可跳转范围）', cache);
  check(String(whole.headers.etag || '') === etag, '返回 ETag', String(whole.headers['etag']));
  check(String(whole.headers['last-modified'] || '') === lastModified, '返回 Last-Modified', String(whole.headers['last-modified']));

  const openEnded = await request(port, { range: 'bytes=0-' });
  check(openEnded.status === 206 && openEnded.body.length === size, '开区间请求返回整段（与普通媒体服务器一致）', String(openEnded.status) + ' ' + openEnded.body.length);
  check(openEnded.headers['content-range'] === 'bytes 0-' + (size - 1) + '/' + size, '开区间 Content-Range 正确', String(openEnded.headers['content-range']));

  const window = await request(port, { range: 'bytes=10-19' });
  check(window.status === 206, 'Range 返回 206', String(window.status));
  check(window.headers['content-range'] === 'bytes 10-19/' + size, 'Content-Range 正确', String(window.headers['content-range']));
  check(window.body.equals(original.subarray(10, 20)), '区间字节一致');

  const tail = await request(port, { range: 'bytes=-32' });
  check(tail.status === 206 && tail.body.equals(original.subarray(size - 32)), '后缀区间返回文件末尾');

  const multiRange = await request(port, { range: 'bytes=0-1,4-5' });
  check(multiRange.status === 206 && multiRange.body.equals(original.subarray(0, 2)), '多段请求服务第一段', String(multiRange.status));

  const head = await request(port, {}, 'HEAD');
  check(head.status === 200 && head.body.length === 0, 'HEAD 只给头部不给体', String(head.status));
  check(Number(head.headers['content-length']) === size, 'HEAD 报告 Content-Length', String(head.headers['content-length']));

  const beyond = await request(port, { range: 'bytes=' + (size + 10) + '-' });
  check(beyond.status === 416, '越界返回 416', String(beyond.status));
  check(beyond.headers['content-range'] === 'bytes */' + size, '416 带 Content-Range: bytes */size', String(beyond.headers['content-range']));

  // 文件被替换后，旧校验器不允许续读旧字节：按 RFC 忽略 Range，返回完整的新表示。
  const stale = await request(port, { range: 'bytes=10-19', 'if-range': '"stale"' });
  check(stale.status === 200 && stale.body.equals(original), 'If-Range 不匹配时忽略区间（返回完整内容）', String(stale.status));
  const fresh = await request(port, { range: 'bytes=10-19', 'if-range': etag });
  check(fresh.status === 206 && fresh.body.equals(original.subarray(10, 20)), 'If-Range 匹配时继续按区间返回', String(fresh.status));

  // 跳转的实质：中断一个响应后立刻请求另一个区间，必须成功——否则播放器跳不动。
  await new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/', headers: { range: 'bytes=0-' } }, (response) => {
      response.once('data', () => {
        req.destroy();
        resolve();
      });
    });
    req.on('error', resolve);
    req.end();
  });
  const afterAbort = await request(port, { range: 'bytes=100-149' });
  check(afterAbort.status === 206 && afterAbort.body.equals(original.subarray(100, 150)), '中断后可立即请求新区间（跳转）', String(afterAbort.status));
} finally {
  await new Promise((resolve) => server.close(resolve));
}

// —— 宿主接线：路由必须复用同一套会话约束 ——
const host = fs.readFileSync(path.join(here, '..', 'index.js'), 'utf8');
check(host.includes("path: '/dsh-canvas/media'"), '宿主注册了流式路由');
check(host.includes('serveMedia({') && host.includes('mediaResponse(result)'), '路由走 serveMedia');
check(host.includes('etagOf(stats.size, stats.mtimeMs)'), '路由传 ETag');
check(host.includes("ifRange: headerOf('if-range')"), '路由处理 If-Range');
check(host.includes("path: '/dsh-canvas/open-external'"), '宿主注册了外部播放路由');
check(host.includes('isOpenableMedia(absolute)'), '外部播放只接受媒体扩展名');
check(host.includes("if (!isInside(root, absolute)) return fail(403"), '流式路由校验会话边界');
check(host.includes("if (!isInside(root, absolute)) return reply(403"), '外部播放校验会话边界');
check(host.includes('openWithSystemPlayer(absolute)'), '外部播放走系统默认程序');
check(!host.includes("'cmd.exe'"), '外部播放不再经 cmd 解析路径');
const routeSource = fs.readFileSync(path.join(here, '..', 'media-route.js'), 'utf8');
check(routeSource.includes("'rundll32.exe'") && routeSource.includes('url.dll,FileProtocolHandler'), 'Windows 走 shell 的默认程序入口（参数不被二次解析）');
check(routeSource.includes("launch('explorer.exe'"), 'rundll32 不可用时回退到资源管理器');
check(routeSource.includes("replace(/\\//g, '\\\\')"), 'Windows 打开前把路径转成反斜杠');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
