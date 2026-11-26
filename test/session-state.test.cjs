// Session switching and persistence: the store is one module-level object shared by every
// session, so a switch has to flush the outgoing session first, and every change to a
// persisted field has to schedule a write. Both used to be missed, which is why the panel
// restored stale tabs and "randomly" reopened or dropped documents.
const { readSource } = require('./_source.cjs');

const src = readSource();

const slice = (from, to, label) => {
  const start = src.indexOf(from);
  const end = to ? src.indexOf(to, start) : src.length;
  if (start < 0 || end <= start) {
    console.log('anchor missing: ' + label);
    process.exit(1);
  }
  return src.slice(start, end);
};

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

// —— mutate 必须为快照字段安排一次写入 ——
const mutateBody = slice('const PERSISTED_FIELDS', 'const storageKey =', 'mutate');
const calls = [];
const store = {};
const mutate = new Function('store', 'notify', 'persist', mutateBody + '\nreturn mutate;')(
  store,
  () => calls.push('notify'),
  () => calls.push('persist'),
);

const reset = () => {
  calls.length = 0;
};
reset();
mutate({ activeId: 'd2' });
check(calls.includes('persist'), '切换激活标签会持久化', JSON.stringify(calls));
reset();
mutate({ split: { on: true } });
check(calls.includes('persist'), '并排状态会持久化', JSON.stringify(calls));
reset();
mutate({ docs: [{ id: 'd1', path: 'a.md' }] });
check(calls.includes('persist'), '文档列表会持久化', JSON.stringify(calls));
reset();
mutate({ flash: '已复制' });
check(!calls.includes('persist'), '瞬时状态不触发写入', JSON.stringify(calls));
check(calls.includes('notify'), '任何 mutate 都通知渲染', JSON.stringify(calls));

// —— 队列按会话分区 ——
const queueBody = slice('const sessionQueueFilter', 'const applySessionSwitch', 'sessionQueueFilter');
const sessionQueueFilter = new Function(queueBody + '\nreturn sessionQueueFilter;')();
const queue = [
  { path: 'a.md', session: 's1' },
  { path: 'b.md', session: 's2' },
  { path: 'c.md' },
  { path: 'd.md', session: 's2' },
];
const { mine, rest } = sessionQueueFilter(queue, 's2');
check(mine.map((item) => item.path).join(',') === 'b.md,c.md,d.md', '取回属于当前会话与未标注的项', mine.map((item) => item.path).join(','));
check(rest.map((item) => item.path).join(',') === 'a.md', '其它会话的项留在队列里', rest.map((item) => item.path).join(','));
const empty = sessionQueueFilter(undefined, 's1');
check(empty.mine.length === 0 && empty.rest.length === 0, '空队列安全');

// —— 切换顺序：先冲刷旧会话，再换身份，再恢复，最后排空队列 ——
const switchBody = slice('const applySessionSwitch', 'const atLeastTwoDocs', 'applySessionSwitch');
const at = (needle) => switchBody.indexOf(needle);
check(at('flushPersist()') >= 0, '切换时冲刷待写数据');
check(at('flushPersist()') < at('store.sessionId = target'), '先冲刷旧会话再换身份', String(at('flushPersist()')) + ' vs ' + String(at('store.sessionId = target')));
check(at("persistDigest = ''") > at('flushPersist()') && at("persistDigest = ''") < at('store.sessionId = target'), '重置摘要后再换身份');
check(at('restore()') > at('store.sessionId = target'), '换身份之后再恢复');
check(at('sessionQueueFilter(store.pendingList, target)') > at('restore()'), '恢复之后才排空队列');
check(at('openDocs(mine)') > at('sessionQueueFilter'), '只打开属于新会话的项');
check(switchBody.includes('store.pendingSession = undefined'), '切换完成后清掉 pending 标记');
check(switchBody.includes("meshCacheClear('session-switch')"), '切换时释放网格缓存');

// —— 桥在渲染期就宣告目标会话，避免同一提交里打开的文档写进旧会话 ——
const bridgeBody = slice('function Bridge(props)', '// ---------------- tool card', 'Bridge');
const pendingAt = bridgeBody.indexOf('store.pendingSession = sessionId');
const effectAt = bridgeBody.indexOf('React.useEffect');
check(pendingAt >= 0 && pendingAt < effectAt, '渲染期就标记目标会话（早于 effect）');
check(bridgeBody.includes('applySessionSwitch(sessionId)'), '桥复用统一的切换例程');
check(!bridgeBody.includes('store.docs = []'), '桥里不再重复清空状态');

// —— 打开文档：切换期间入队并盖会话戳，队列有界，必要时先恢复 ——
const openDocBody = slice('const openDoc = (input) => {', 'const atLeastTwoDocs', 'openDoc');
check(openDocBody.includes('!store.sessionId || store.pendingSession'), '会话未知或切换中时入队');
check(openDocBody.includes("session: belongsTo"), '入队项带上会话戳');
check(openDocBody.includes('queue.slice(-20)'), '队列有上限');
check(openDocBody.includes('!store.restored && !store.pendingSession) restore()'), '已知会话未恢复时先恢复');
check(openDocBody.includes('store.pendingSession === store.sessionId'), '陈旧 pending 标记会被清掉');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
