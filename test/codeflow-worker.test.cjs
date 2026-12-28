// The generated analysis worker: it must match src/parts, stay free of DOM / React / locale access,
// answer all three granularities with a usable layout, and the main-thread client must fall back
// cleanly when a worker cannot start, runs too long or is cancelled.
const fs = require('fs');
const path = require('path');
const { flowWorkerSource } = require('../scripts/build.cjs');

const root = path.join(__dirname, '..');
const partsDir = path.join(root, 'src', 'parts');
const workerFile = path.join(root, 'vendor', 'flow-worker', 'flow-worker.js');

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

// —— the shipped file ——
const committed = fs.readFileSync(workerFile, 'utf8');
check(committed === flowWorkerSource(), '提交的 worker 与 src/parts 同步');
check(committed.includes('function flowComputeLayout') && committed.includes('self.onmessage'), 'worker 带任务入口');
check(!committed.includes('React') && !committed.includes('addEventListener') && !committed.includes('document.createElement'), 'worker 不接触 DOM 与 React');
check(!/[^a-zA-Z_.]t\('/.test(committed), 'worker 不调用文案函数');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
check(pkg.files.includes('vendor/'), 'worker 随 vendor 目录打包');

// —— tasks ——
const messages = [];
const scope = { postMessage: (message) => messages.push(message) };
new Function('self', committed)(scope);
const labels = {
  top: 'TOP', start: 'START', end: 'END', trueLabel: 'YES', falseLabel: 'NO', loopLabel: 'LOOP',
  errorLabel: 'ERR', breakLabel: 'BREAK', continueLabel: 'CONT', loopElseLabel: 'LOOP ELSE',
  fallthroughLabel: 'FALL', earlyLabel: 'EARLY', recursiveLabel: 'REC',
  functionsCount: '{count} functions', linesRange: 'Lines {from}-{to}',
};
const source = [
  'function run(items) {',
  '  for (const item of items) {',
  '    if (item.skip) {',
  '      continue;',
  '    }',
  '    handle(item);',
  '  }',
  '  return done();',
  '}',
].join('\n');
const ask = (id, task) => {
  scope.onmessage({ data: { id, task } });
  return messages[messages.length - 1];
};

const line = ask(1, { kind: 'line', lines: source.split('\n'), lang: 'js', labels, docPath: 'demo/app.js', collapsed: {}, fitKey: 'k1' });
check(line && line.ok === true && line.id === 1, '逐行任务成功返回', JSON.stringify(line && line.error));
const layout = JSON.parse(line.layout);
check(Array.isArray(layout.nodes) && layout.nodes.length > 0 && layout.edges.length > 0, '布局带节点与连线');
check(layout.nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y) && node.w > 0 && node.h > 0), '节点带世界坐标与尺寸');
check(layout.edges.every((edge) => typeof edge.d === 'string' && Array.isArray(edge.bbox) && edge.bbox.length === 4), '连线带路径与包围盒');
check(layout.fitKey === 'k1' && layout.width > 0 && layout.height > 0 && typeof layout.effort === 'string', '布局带 fitKey、尺寸与排序档位');

const fn = ask(2, { kind: 'function', lines: source.split('\n'), lang: 'js', labels, docPath: 'demo/app.js', collapsed: {}, fitKey: 'k2' });
check(fn && fn.ok === true && JSON.parse(fn.layout).nodes.length > 0, '函数任务成功返回', JSON.stringify(fn && fn.error));

const mod = ask(3, {
  kind: 'module',
  files: [
    { path: 'a.js', text: source },
    { path: 'b.js', text: 'export function other() { return 1; }' },
  ],
  docPath: 'a.js',
  labels,
  fitKey: 'k3',
  langOverrides: { 'b.js': 'ts' },
});
const modLayout = mod && mod.ok ? JSON.parse(mod.layout) : null;
check(Boolean(modLayout) && modLayout.nodes.length >= 2, '模块任务成功返回', JSON.stringify(mod && mod.error));

// A task the analysis cannot make sense of must come back as an answer, not as a dead worker.
const empty = ask(4, {});
check(Boolean(empty) && empty.id === 4 && typeof empty.ok === 'boolean', '无法处理的任务有应答且不崩溃', JSON.stringify(empty));

// —— main-thread client ——
const clientSource = fs.readFileSync(path.join(partsDir, '85-codeflow-worker.js'), 'utf8');
const makeClient = (WorkerClass) => new Function('Worker', clientSource + '\nreturn { flowWorkerRun };')(WorkerClass);

class EchoWorker {
  constructor(url) {
    this.url = url;
    EchoWorker.urls.push(url);
    this.terminated = false;
  }
  postMessage(message) {
    setTimeout(() => {
      if (this.onmessage && !this.terminated) {
        this.onmessage({ data: { id: message.id, ok: true, layout: JSON.stringify({ nodes: [{ id: 'n' }], edges: [] }), ms: 7 } });
      }
    }, 0);
  }
  terminate() {
    this.terminated = true;
  }
}
EchoWorker.urls = [];

class SilentWorker {
  constructor(url) {
    this.url = url;
    SilentWorker.urls.push(url);
    this.terminated = false;
  }
  postMessage() {}
  terminate() {
    this.terminated = true;
  }
}
SilentWorker.urls = [];

class FailingWorker {
  constructor(url) {
    this.url = url;
    FailingWorker.urls.push(url);
    FailingWorker.last = this;
  }
  postMessage() {}
  terminate() {}
}
FailingWorker.urls = [];

(async () => {
  const withWorker = makeClient(EchoWorker);
  const answered = await withWorker.flowWorkerRun({ kind: 'line' }, { timeoutMs: 500 }).promise;
  check(answered.ok === true && answered.via === 'worker' && answered.ms === 7 && answered.layout.nodes.length === 1, 'worker 的布局被解析并返回', JSON.stringify(answered));
  check(EchoWorker.urls[0] === '/dsh-canvas/vendor/flow-worker/flow-worker.js', 'worker 地址指向随插件分发的文件', EchoWorker.urls[0]);

  const silent = makeClient(SilentWorker);
  const slow = await silent.flowWorkerRun({ kind: 'line' }, { timeoutMs: 20 }).promise;
  check(slow.ok === false && slow.reason === 'timeout', '超时的任务报告 timeout', JSON.stringify(slow));

  const cancelled = silent.flowWorkerRun({ kind: 'line' }, { timeoutMs: 500 });
  cancelled.cancel();
  const cancelledResult = await cancelled.promise;
  check(cancelledResult.ok === false && cancelledResult.reason === 'cancelled', '取消的任务报告 cancelled', JSON.stringify(cancelledResult));

  const failing = makeClient(FailingWorker);
  const retry = failing.flowWorkerRun({ kind: 'line' }, { timeoutMs: 500 });
  FailingWorker.last.onerror();
  check(FailingWorker.urls.length === 2 && FailingWorker.urls[1].startsWith('/dsh-canvas/vendor?f='), '首条路由失败后改用精确路由', FailingWorker.urls[1]);
  FailingWorker.last.onerror();
  const givenUp = await retry.promise;
  check(givenUp.ok === false && givenUp.reason === 'unavailable', '两条路由都失败后回退主线程', JSON.stringify(givenUp));

  const noWorker = makeClient(undefined);
  const fell = await noWorker.flowWorkerRun({ kind: 'line' }, { timeoutMs: 500 }).promise;
  check(fell.ok === false && fell.reason === 'unavailable', '没有 Worker 时回退主线程', JSON.stringify(fell));

  if (failures) {
    console.log('失败 ' + failures + ' 项');
    process.exit(1);
  }
})();
