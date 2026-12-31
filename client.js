window.__ModuleLoader__.load({
id: 'dsh-plugin-middle-panel',
factory(require) {
const React = require('react');
const h = React.createElement;
const PANEL_KEY = 'canvas';
const STORAGE_PREFIX = 'dsh.canvas.v1.';
const errText = (error) => (error && error.message ? error.message : String(error));
const netText = (error, action) => {
const raw = errText(error);
if (/failed to fetch|networkerror|load failed/i.test(raw)) {
return t('{action}失败：请求没有到达本机服务（{origin}）。请确认 DSH 仍在运行，然后刷新页面重试。', { action, origin: location.origin });
}
return t('{action}失败：{message}', { action, message: raw });
};
const basename = (path) => String(path || '').split(/[\\/]/).pop() || String(path || '');
const shortenPath = (path, max) => {
const value = String(path || '');
const limit = max || 30;
if (value.length <= limit) return value;
const parts = value.split('/');
const name = parts[parts.length - 1] || value;
const head = parts.length > 1 ? parts[0] : '';
if (head && name.length + head.length + 4 <= limit) return head + '/…/' + name;
if (name.length + 2 <= limit) return '…/' + name;
return '…' + value.slice(-(limit - 1));
};
const normalizePath = (path) => {
let value = String(path || '').trim().replace(/\\/g, '/');
while (value.startsWith('./')) value = value.slice(2);
value = value.replace(/\/{2,}/g, '/');
if (value.length > 1 && value.endsWith('/')) value = value.slice(0, -1);
return value;
};
const pathKey = (path) => normalizePath(path).replace(/^[a-z]:/i, (drive) => drive.toLowerCase());
const isAbsolutePath = (path) => /^[a-z]:\//i.test(path) || path.startsWith('/');
const sameFile = (left, right) => {
const a = pathKey(left);
const b = pathKey(right);
if (!a || !b) return false;
if (a === b) return true;
if (isAbsolutePath(a) === isAbsolutePath(b)) return false;
const absolute = isAbsolutePath(a) ? a : b;
const relative = isAbsolutePath(a) ? b : a;
return absolute.endsWith('/' + relative);
};
const devlogState = { on: false };
try {
devlogState.on = localStorage.getItem('dsh.canvas.debug') === '1';
} catch {
}
const devlog = (...args) => {
if (!devlogState.on) return;
try {
console.debug('[canvas]', ...args);
} catch {
}
};
const listeners = new Set();
let version = 0;
const autoOpened = new Set();
const AUTO_OPENED_LIMIT = 200;
const openPrefs = { autoOpenNew: true, persisted: 'unknown' };
try {
const saved = localStorage.getItem('dsh.canvas.autoopen');
if (saved === '0' || saved === '1') openPrefs.autoOpenNew = saved === '1';
} catch {
}
const autoOpenNew = () => openPrefs.autoOpenNew;
const prefsUrl = '/dsh-canvas/prefs';
const rememberAutoOpenLocal = (on) => {
try {
localStorage.setItem('dsh.canvas.autoopen', on ? '1' : '0');
} catch {
}
};
const setAutoOpenNew = (on) => {
const next = Boolean(on);
openPrefs.autoOpenNew = next;
rememberAutoOpenLocal(next);
notify();
try {
fetch(prefsUrl, {
method: 'POST',
headers: { 'content-type': 'application/json' },
body: JSON.stringify({ autoOpenNew: next }),
credentials: 'same-origin',
})
.then((response) => (response.ok ? response.json() : null))
.then((body) => {
if (!body || !body.ok) return;
openPrefs.persisted = body.persisted ? 'yes' : 'memory';
notify();
})
.catch(() => {
openPrefs.persisted = 'offline';
notify();
});
} catch {
openPrefs.persisted = 'offline';
notify();
}
};
const loadHostPrefs = () => {
try {
fetch(prefsUrl, { credentials: 'same-origin' })
.then((response) => (response.ok ? response.json() : null))
.then((body) => {
if (!body || typeof body.autoOpenNew !== 'boolean') return;
openPrefs.persisted = 'yes';
if (body.autoOpenNew === openPrefs.autoOpenNew) return;
openPrefs.autoOpenNew = body.autoOpenNew;
rememberAutoOpenLocal(body.autoOpenNew);
notify();
})
.catch(() => {
});
} catch {
}
};
loadHostPrefs();
const syncHostPrefs = (value) => {
try {
const url = '/dsh-canvas/prefs';
fetch(url, {
method: 'POST',
headers: { 'content-type': 'application/json' },
body: JSON.stringify({ autoOpenNew: Boolean(value) }),
credentials: 'same-origin',
}).catch(() => {});
} catch {
}
};
const decideAutoOpen = (input) => {
const targets = Array.isArray(input.targets) ? input.targets : [];
if (!input.enabled) return { action: 'skip', reason: 'off', fresh: [] };
if (!targets.length) return { action: 'skip', reason: 'nopath', fresh: [] };
if (input.seen && input.seen.has(input.callKey)) return { action: 'skip', reason: 'dup', fresh: [] };
const openPaths = Array.isArray(input.openPaths) ? input.openPaths : [];
const fresh = targets.filter((target) => !openPaths.some((open) => sameFile(open, target)));
if (!fresh.length) return { action: 'skip', reason: 'unchanged', fresh: [] };
return { action: 'open', reason: 'new', fresh };
};
const rememberAutoOpened = (key) => {
autoOpened.add(key);
while (autoOpened.size > AUTO_OPENED_LIMIT) {
const oldest = autoOpened.values().next().value;
if (oldest === undefined) break;
autoOpened.delete(oldest);
}
};
const store = {
sessionId: undefined,
actions: undefined,
docs: [],
activeId: undefined,
pendingList: undefined,
split: { on: false, secondId: null, ratio: 0.5, dir: 'row' },
splitFocus: 'a',
marks: [],
focusMark: null,
focusTick: 0,
seq: 0,
restored: false,
pendingSession: undefined,
reportedBridge: false,
reportedBlock: false,
storageIssue: '',
flash: '',
};
const notify = () => {
version += 1;
for (const listener of Array.from(listeners)) listener();
};
const SLICE_BUDGET_MS = 8;
const SLICE_HARD_CAP_MS = 16;
const sliceNow = () =>
typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
const runSliced = (total, each, options) => {
const opts = options || {};
const signal = opts.signal;
const budgetMs = Math.min(SLICE_HARD_CAP_MS, Math.max(1, opts.budgetMs || SLICE_BUDGET_MS));
const chunk = Math.max(1, opts.chunk || 4096);
const yieldTo = opts.yieldTo || ((run) => setTimeout(run, 0));
const shouldStop = typeof opts.shouldStop === 'function' ? opts.shouldStop : null;
const nowAt = typeof opts.now === 'function' ? opts.now : sliceNow;
return new Promise((resolve) => {
let index = 0;
let slices = 0;
let maxSliceMs = 0;
const finish = (cancelled) => resolve({ cancelled, processed: index, slices, maxSliceMs });
const step = () => {
if (signal && signal.aborted) {
finish(true);
return;
}
if (shouldStop && shouldStop()) {
finish(false);
return;
}
const started = nowAt();
while (index < total) {
const end = Math.min(total, index + chunk);
each(index, end);
index = end;
if (nowAt() - started >= budgetMs) break;
}
const spent = nowAt() - started;
if (spent > maxSliceMs) maxSliceMs = spent;
slices += 1;
if (index < total) {
if (signal && signal.aborted) {
finish(true);
return;
}
yieldTo(step);
return;
}
finish(false);
};
step();
});
};
const counters = {
objectUrls: 0,
pdfTasks: 0,
observers: 0,
rafs: 0,
webglContexts: 0,
canvasPixels: 0,
modelTasks: 0,
analysisTasks: 0,
relocationTasks: 0,
};
const count = (key, delta) => {
counters[key] = Math.max(0, (counters[key] || 0) + delta);
return counters[key];
};
const createObjectUrl = (blob) => {
const url = URL.createObjectURL(blob);
count('objectUrls', 1);
return url;
};
const revokeObjectUrl = (url) => {
if (!url) return;
try {
URL.revokeObjectURL(url);
} finally {
count('objectUrls', -1);
}
};
const makeObserver = (Observer, handler) => {
const observer = new Observer(handler);
count('observers', 1);
let closed = false;
return {
observe: (...args) => observer.observe(...args),
disconnect: () => {
if (closed) return;
closed = true;
count('observers', -1);
observer.disconnect();
},
raw: observer,
};
};
const requestFrameTracked = (fn) => {
const id = requestAnimationFrame((time) => {
count('rafs', -1);
fn(time);
});
count('rafs', 1);
return id;
};
const cancelFrameTracked = (id) => {
if (!id) return;
count('rafs', -1);
cancelAnimationFrame(id);
};
const perFrame = (run, label) => {
let frame = 0;
let calls = 0;
let windowStart = Date.now();
let reported = false;
const schedule = () => {
calls += 1;
const now = Date.now();
if (now - windowStart >= 1000) {
if (calls > 240 && !reported) {
reported = true;
devlog('observer-rate', [label + '=' + calls + '/s']);
}
calls = 0;
windowStart = now;
}
if (frame) return;
frame = requestAnimationFrame(() => {
frame = 0;
run();
});
};
schedule.cancel = () => {
if (frame) {
cancelAnimationFrame(frame);
frame = 0;
}
};
return schedule;
};
const subscribe = (listener) => {
listeners.add(listener);
return () => listeners.delete(listener);
};
const useVersion = () => React.useSyncExternalStore(subscribe, () => version);
const PERSISTED_FIELDS = new Set(['docs', 'activeId', 'marks', 'seq', 'split', 'splitFocus']);
const mutate = (patch) => {
Object.assign(store, patch);
notify();
if (Object.keys(patch || {}).some((key) => PERSISTED_FIELDS.has(key))) persist();
};
const storageKey = () => STORAGE_PREFIX + (store.sessionId || 'none');
const fileVersions = new Map();
const FILE_VERSION_LIMIT = 400;
const noteFileVersion = (path, version) => {
const key = pathKey(path);
const stamp = Number(version) || 0;
if (!key || !stamp) return;
if (fileVersions.get(key) === stamp) return;
fileVersions.set(key, stamp);
if (fileVersions.size > FILE_VERSION_LIMIT) {
const keep = new Set();
for (const doc of store.docs) keep.add(pathKey(doc.path));
for (const mark of store.marks) keep.add(pathKey(mark.path));
for (const existing of Array.from(fileVersions.keys())) {
if (fileVersions.size <= FILE_VERSION_LIMIT) break;
if (!keep.has(existing)) fileVersions.delete(existing);
}
devlog('file-versions-evicted', [String(fileVersions.size)]);
}
notify();
};
const fileVersionOf = (path) => fileVersions.get(pathKey(path)) || 0;
const hoverListeners = new Set();
let hoverVersion = 0;
const notifyHover = () => {
hoverVersion += 1;
for (const listener of Array.from(hoverListeners)) listener();
};
const subscribeHover = (listener) => {
hoverListeners.add(listener);
return () => hoverListeners.delete(listener);
};
const useHoverVersion = () => React.useSyncExternalStore(subscribeHover, () => hoverVersion);
const FOCUS_HIGHLIGHT_MS = 3000;
let focusTimer = 0;
const clearFocusTimer = () => {
if (focusTimer) clearTimeout(focusTimer);
focusTimer = 0;
};
const clearFocusMark = () => {
clearFocusTimer();
if (!store.focusMark) return;
store.focusMark = null;
notifyHover();
};
const setHoverMark = (id) => {
const clearedFocus = Boolean(id) && Boolean(store.focusMark);
if (clearedFocus) {
clearFocusTimer();
store.focusMark = null;
}
if (store.hoverId === id && !clearedFocus) return;
store.hoverId = id;
notifyHover();
};
const hoveredMarkFor = (path) => {
if (store.hoverId) {
const mark = store.marks.find((candidate) => candidate.id === store.hoverId);
return mark && sameFile(mark.path, path) ? mark : null;
}
const focused = store.focusMark;
return focused && sameFile(focused.path, path) ? focused : null;
};
const focusCanvasMark = (mark) => {
clearFocusTimer();
store.hoverId = undefined;
store.focusMark = mark || null;
store.focusTick = (Number(store.focusTick) || 0) + 1;
if (mark) {
focusTimer = setTimeout(() => {
focusTimer = 0;
if (!store.focusMark) return;
store.focusMark = null;
notifyHover();
}, FOCUS_HIGHLIGHT_MS);
}
notifyHover();
notify();
};
const useHoverMark = (path) => {
useHoverVersion();
return hoveredMarkFor(path);
};
const followHover = { on: true };
try {
const saved = localStorage.getItem('dsh.canvas.follow');
if (saved === '0' || saved === '1') followHover.on = saved === '1';
} catch {
}
const followHoverOn = () => followHover.on;
const sendPrefs = { autoClear: false };
try {
sendPrefs.autoClear = localStorage.getItem('dsh.canvas.autoclear') === '1';
} catch {
}
const autoClearAfterSend = () => sendPrefs.autoClear;
const toggleAutoClear = () => {
sendPrefs.autoClear = !sendPrefs.autoClear;
try {
localStorage.setItem('dsh.canvas.autoclear', sendPrefs.autoClear ? '1' : '0');
} catch {
}
notify();
};
const pickerPrefs = { remember: false };
try {
pickerPrefs.remember = localStorage.getItem('dsh.canvas.picker.remember') === '1';
} catch {
}
const pickerRemember = () => pickerPrefs.remember;
const setPickerRemember = (on) => {
pickerPrefs.remember = Boolean(on);
try {
localStorage.setItem('dsh.canvas.picker.remember', pickerPrefs.remember ? '1' : '0');
} catch {
}
};
const togglePickerRemember = () => {
setPickerRemember(!pickerPrefs.remember);
notify();
};
const pickerPathKey = (sessionId) => 'dsh.canvas.picker.path.' + String(sessionId || '');    const readPickerPath = (sessionId) => {
try {
return localStorage.getItem(pickerPathKey(sessionId)) || '';
} catch {
return '';
}
};
const writePickerPath = (sessionId, path) => {
try {
localStorage.setItem(pickerPathKey(sessionId), String(path || ''));
} catch {
}
};
const setFollowHover = (on) => {
followHover.on = Boolean(on);
try {
localStorage.setItem('dsh.canvas.follow', followHover.on ? '1' : '0');
} catch {
}
notify();
};
const markStale = (mark) => {
if (mark.spotStale) return true;
const current = fileVersionOf(mark.path);
return Boolean(mark.mtimeMs && current && Math.abs(mark.mtimeMs - current) > 1);
};
const PERSIST_QUIET_MS = 350;
const PERSIST_MAX_WAIT_MS = 2500;
const PERSIST_MAX_RETRIES = 3;
const PERSIST_RESTORE_LIMIT = 4 * 1024 * 1024;
const markLimit = { max: 5000 };
const persistMetrics = {
revision: 0,
writes: 0,
skipped: 0,
coalesced: 0,
serializedBytes: 0,
stringifyDurationMs: 0,
writeDurationMs: 0,
pending: false,
lastError: '',
retryCount: 0,
};
let persistTimer = null;
let persistQueuedAt = 0;
let persistDigest = '';
let persistErrorAt = 0;
const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
const digestOf = (text) => {
let hash = 0x811c9dc5;
for (let index = 0; index < text.length; index += 1) {
hash ^= text.charCodeAt(index);
hash = Math.imul(hash, 0x01000193) >>> 0;
}
return hash.toString(36) + ':' + text.length;
};
const persistSnapshot = () => ({
docs: store.docs,
activeId: store.activeId,
marks: store.marks,
seq: store.seq,
split: splitState(),
splitFocus: store.splitFocus,
});
const writePersisted = () => {
if (!store.sessionId) return;
let text;
const stringifyAt = clock();
try {
text = JSON.stringify(persistSnapshot());
} catch (error) {
persistMetrics.lastError = 'stringify: ' + errText(error);
devlog('persist-failed', [persistMetrics.lastError]);
return;
}
persistMetrics.stringifyDurationMs = Math.round(clock() - stringifyAt);
const digest = digestOf(text);
if (digest === persistDigest) {
persistMetrics.skipped += 1;
return;
}
const writeAt = clock();
try {
localStorage.setItem(storageKey(), text);
persistDigest = digest;
persistMetrics.revision += 1;
persistMetrics.writes += 1;
persistMetrics.serializedBytes = text.length;
persistMetrics.retryCount = 0;
persistMetrics.lastError = '';
persistErrorAt = 0;
} catch (error) {
persistMetrics.lastError = errText(error);
persistMetrics.retryCount += 1;
persistErrorAt = Date.now();
devlog('persist-failed', [persistMetrics.lastError, 'retry=' + persistMetrics.retryCount]);
if (persistMetrics.retryCount <= PERSIST_MAX_RETRIES) {
const backoff = 500 * Math.pow(2, persistMetrics.retryCount - 1);
if (persistTimer) clearTimeout(persistTimer);
persistMetrics.pending = true;
persistTimer = setTimeout(() => {
persistTimer = null;
persistMetrics.pending = false;
writePersisted();
}, backoff);
}
} finally {
persistMetrics.writeDurationMs = Math.round(clock() - writeAt);
}
};
const flushPersist = () => {
if (persistTimer) {
clearTimeout(persistTimer);
persistTimer = null;
}
persistMetrics.pending = false;
persistQueuedAt = 0;
writePersisted();
};
const persist = () => {
persistMetrics.coalesced += 1;
if (!store.sessionId) return;
const now = Date.now();
if (!persistQueuedAt) persistQueuedAt = now;
const waited = now - persistQueuedAt;
const delay = Math.max(0, Math.min(PERSIST_QUIET_MS, PERSIST_MAX_WAIT_MS - waited));
if (persistTimer) clearTimeout(persistTimer);
persistMetrics.pending = true;
persistTimer = setTimeout(() => {
persistTimer = null;
persistMetrics.pending = false;
persistQueuedAt = 0;
writePersisted();
}, delay);
};
const lifecycle = { installed: false, target: null, onPageHide: null, onVisibility: null };
const installLifecycle = () => {
if (lifecycle.installed) return false;
if (typeof window === 'undefined' || !window.addEventListener) return false;
lifecycle.onPageHide = () => {
flushPersist();
meshCacheClear('pagehide');
};
lifecycle.onVisibility = () => {
if (typeof document === 'undefined') return;
if (document.visibilityState === 'hidden') flushPersist();
};
window.addEventListener('pagehide', lifecycle.onPageHide);
if (typeof document !== 'undefined' && document.addEventListener) {
document.addEventListener('visibilitychange', lifecycle.onVisibility);
}
lifecycle.target = window;
lifecycle.installed = true;
return true;
};
const uninstallLifecycle = () => {
if (!lifecycle.installed) return false;
try {
window.removeEventListener('pagehide', lifecycle.onPageHide);
if (typeof document !== 'undefined' && document.removeEventListener) {
document.removeEventListener('visibilitychange', lifecycle.onVisibility);
}
} catch {
}
lifecycle.installed = false;
lifecycle.target = null;
return true;
};
installLifecycle();
const restoreBounds = { docs: 200, marks: markLimit.max, quote: 4000, path: 1024, note: 20000 };
const resourceReport = () => ({
docs: store.docs.length,
marks: store.marks.length,
fileVersions: fileVersions.size,
autoOpened: autoOpened.size,
persist: {
revision: persistMetrics.revision,
writes: persistMetrics.writes,
skipped: persistMetrics.skipped,
coalesced: persistMetrics.coalesced,
serializedBytes: persistMetrics.serializedBytes,
stringifyDurationMs: persistMetrics.stringifyDurationMs,
writeDurationMs: persistMetrics.writeDurationMs,
pending: persistMetrics.pending,
retryCount: persistMetrics.retryCount,
lastError: persistMetrics.lastError,
},
relocation: {
runs: relocationMetrics.runs,
scannedTriangles: relocationMetrics.scannedTriangles,
totalTriangles: relocationMetrics.totalTriangles,
elapsedMs: relocationMetrics.elapsedMs,
cancelled: relocationMetrics.cancelled,
matched: relocationMetrics.matched,
lastSliceMs: relocationMetrics.lastSliceMs,
},
storageIssue: Boolean(store.storageIssue),
meshCache: meshCacheReport(),
modelBudget: typeof modelBudgetReport === 'function' ? modelBudgetReport() : null,
active: {
modelTasks: counters.modelTasks,
analysisTasks: counters.analysisTasks,
relocationTasks: counters.relocationTasks,
objectUrls: counters.objectUrls,
pdfTasks: counters.pdfTasks,
observers: counters.observers,
raf: counters.rafs,
webglContexts: counters.webglContexts,
canvasBackingPixels: counters.canvasPixels,
},
});
const pressure = { docsWarn: 12, docsHard: 24, marksWarn: 1500, marksHard: markLimit.max, once: new Set() };
const noteOnce = (key, message) => {
if (pressure.once.has(key)) return;
pressure.once.add(key);
devlog('pressure', [key, message]);
};
const pressureState = () => {
const docs = store.docs.length;
const marks = store.marks.length;
if (marks >= pressure.marksWarn) noteOnce('marks-warn', String(marks));
if (docs >= pressure.docsWarn) noteOnce('docs-warn', String(docs));
return {
docs,
marks,
docsHard: docs >= pressure.docsHard,
docsWarn: docs >= pressure.docsWarn,
marksHard: marks >= pressure.marksHard,
marksWarn: marks >= pressure.marksWarn,
};
};
const restoreIssue = (rawLength) => {
store.storageIssue = t('本地状态过大（{kb} KB），已跳过加载以免卡顿。原有数据未被删除，请先导出或清理后再打开面板。', {
kb: Math.round(rawLength / 1024),
});
devlog('restore-too-large', [String(rawLength)]);
};
if (devlogState.on && typeof window !== 'undefined') {
try {
window.__dshCanvasReport = () => resourceReport();
window.__dshCanvasClearMeshCache = () => meshCacheClear('manual');
} catch {
}
}
const dedupeDocs = (docs) => {
const kept = [];
for (const doc of docs) {
if (!doc || typeof doc.path !== 'string') continue;
if (kept.some((existing) => sameFile(existing.path, doc.path))) continue;
kept.push(doc);
}
return kept;
};
const dedupeMarks = (marks) => {
const kept = [];
for (const mark of marks) {
if (!mark || typeof mark.path !== 'string') continue;
if (kept.some((existing) => sameLocator(existing, mark))) continue;
kept.push(mark);
}
return kept;
};
const restore = () => {
if (store.restored || !store.sessionId) return;
store.restored = true;
try {
const raw = localStorage.getItem(storageKey());
if (!raw) return;
if (raw.length > PERSIST_RESTORE_LIMIT) {
restoreIssue(raw.length);
return;
}
const data = JSON.parse(raw);
const docsOk = Array.isArray(data.docs) ? data.docs.filter((doc) => doc && typeof doc.path === 'string' && doc.path.length <= restoreBounds.path) : [];
const marksOk = Array.isArray(data.marks)
? data.marks.filter(
(mark) =>
mark &&
typeof mark.path === 'string' &&
mark.path.length <= restoreBounds.path &&
(!mark.quote || String(mark.quote).length <= restoreBounds.quote) &&
(!mark.note || String(mark.note).length <= restoreBounds.note),
)
: [];
if (Array.isArray(data.docs) && docsOk.length === data.docs.length) store.docs = dedupeDocs(docsOk);
else store.docs = dedupeDocs(docsOk);
store.marks = dedupeMarks(marksOk);
if (docsOk.length > restoreBounds.docs) {
store.storageIssue = t('打开的文档较多（{count} 个），可能影响性能；可关闭部分标签。', { count: docsOk.length });
}
if (marksOk.length > restoreBounds.marks) {
store.storageIssue = t('标注数量已超过上限（{count}/{max}），仍全部保留，但不会再新增。', { count: marksOk.length, max: restoreBounds.marks });
}
if (typeof data.activeId === 'string') store.activeId = data.activeId;
if (data.split && typeof data.split === 'object') {
store.split = {
on: Boolean(data.split.on),
secondId: typeof data.split.secondId === 'string' ? data.split.secondId : null,
ratio: Math.min(0.8, Math.max(0.2, Number(data.split.ratio) || 0.5)),
dir: data.split.dir === 'column' ? 'column' : 'row',
};
if (store.split.on && !store.docs.some((doc) => doc.id === store.split.secondId)) {
store.split = { on: false, secondId: null, ratio: store.split.ratio, dir: store.split.dir };
}
}
if (data.splitFocus === 'b') store.splitFocus = 'b';
const highest = store.marks.reduce((max, mark) => Math.max(max, Number(mark.n) || 0), 0);
store.seq = Math.max(Number(data.seq) || 0, highest);
if (!store.docs.some((doc) => doc.id === store.activeId)) store.activeId = store.docs.length ? store.docs[0].id : undefined;
devlog('restored', ['docs=' + store.docs.length, 'marks=' + store.marks.length]);
} catch (error) {
devlog('restore-failed', [errText(error)]);
}
};
const fileKind = (path) => {
const match = /\.([a-z0-9]+)$/i.exec(String(path || ''));
const ext = match ? match[1].toLowerCase() : '';
if (['html', 'htm', 'xhtml'].includes(ext)) return 'html';
if (['md', 'markdown'].includes(ext)) return 'markdown';
if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'apng'].includes(ext)) return 'image';
if (['mp4', 'm4v', 'webm', 'ogv', 'ogg', 'mov', 'avi', 'mkv', 'wmv', 'flv', 'mpg', 'mpeg', '3gp', 'ts', 'mts', 'm2ts'].includes(ext)) return 'video';
if (ext === 'pdf') return 'pdf';
if (['stl', 'obj', 'glb', 'gltf', 'ply', 'off', 'noff', 'coff', 'cnoff', '3mf', 'dae'].includes(ext)) return 'model';
if (ext === 'dxf') return 'cad';
if (['psd', 'ai', 'sketch', 'xd', 'fig', 'eps', 'afdesign'].includes(ext)) return 'design';
if (['step', 'stp', 'iges', 'igs', 'dwg', 'fbx', '3ds', 'blend', 'skp', 'sldprt', 'ipt'].includes(ext)) return 'unsupported';
if (['docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt', 'odt', 'ods', 'odp'].includes(ext)) return 'office';
if (['csv', 'tsv'].includes(ext)) return 'sheet';
return 'text';
};
const PAGE = ['M4.1 2.6h5.1l3.2 3.2v7.6H4.1z', 'M9.2 2.7v3.1h3.2'];
const MARK = 'mark';
const ICON_SHAPES = {
folder: [
['path', { d: 'M2.1 5.1a1.1 1.1 0 0 1 1.1-1.1h2.4l1.2 1.5h5a1.1 1.1 0 0 1 1.1 1.1v5.1a1.1 1.1 0 0 1-1.1 1.1H3.2a1.1 1.1 0 0 1-1.1-1.1V5.1z' }, MARK],
],
text: [
['path', { d: PAGE[0] }],
['path', { d: PAGE[1] }],
['path', { d: 'M6 8.9h4' }, MARK],
['path', { d: 'M6 11.1h2.6' }, MARK],
],
markdown: [
['path', { d: PAGE[0] }],
['path', { d: PAGE[1] }],
['path', { d: 'M5.7 8.4l1.6 1.9 1.6-1.9' }, MARK],
],
html: [
['path', { d: PAGE[0] }],
['path', { d: PAGE[1] }],
['path', { d: 'M6.9 9.1 5.5 10.6l1.4 1.5' }, MARK],
['path', { d: 'M9.4 9.1l1.4 1.5-1.4 1.5' }, MARK],
],
pdf: [
['path', { d: PAGE[0] }],
['path', { d: PAGE[1] }],
['path', { d: 'M5.9 8.7h4.3' }, MARK],
['path', { d: 'M5.9 11.2h2.1' }, MARK],
['path', { d: 'M9.4 10.6v1.4' }, MARK],
],
office: [
['path', { d: PAGE[0] }],
['path', { d: PAGE[1] }],
['path', { d: 'M5.8 8.6h4.4v3.8H5.8z' }, MARK],
['path', { d: 'M5.8 10.5h4.4' }, MARK],
],
sheet: [
['path', { d: PAGE[0] }],
['path', { d: PAGE[1] }],
['path', { d: 'M5.8 8.6h4.4v3.8H5.8z' }, MARK],
['path', { d: 'M8 8.6v3.8' }, MARK],
],
image: [
['rect', { x: '2.6', y: '3.6', width: '10.8', height: '8.8', rx: '1.1' }, MARK],
['circle', { cx: '6', cy: '6.6', r: '1' }, MARK],
['path', { d: 'M3.4 11.5l2.6-2.9 1.9 2 1.3-1.3 2.4 2.2' }, MARK],
],
video: [
['rect', { x: '2.6', y: '3.9', width: '10.8', height: '8.2', rx: '1.6' }, MARK],
['path', { d: 'M6.8 6.4l2.7 1.7-2.7 1.7z' }, MARK],
],
model: [
['path', { d: 'M8 2.6l4.5 2.4v5.4L8 13.4 3.5 10.4V5z' }, MARK],
['path', { d: 'M3.5 5L8 7.4l4.5-2.4' }, MARK],
['path', { d: 'M8 7.4v6' }, MARK],
],
cad: [
['path', { d: 'M3.2 12.7h9.5V3.4z' }, MARK],
['path', { d: 'M5.6 10.3h2.4' }, MARK],
['path', { d: 'M8.6 12.7v-2.4' }, MARK],
],
design: [
['path', { d: 'M8 2.9a5.1 5.1 0 1 0 0 10.2c.9 0 1.2-.6 1.2-1.2 0-.9.7-1.2 1.4-1.2h.9a1.6 1.6 0 0 0 1.6-1.6A5.1 5.1 0 0 0 8 2.9z' }, MARK],
['circle', { cx: '6.1', cy: '6.6', r: '.7' }, MARK],
['circle', { cx: '9.4', cy: '6.2', r: '.7' }, MARK],
],
unsupported: [
['path', { d: PAGE[0] }],
['path', { d: PAGE[1] }],
['path', { d: 'M6.7 9.3c0-1 .8-1.6 1.7-1.6 1 0 1.7.6 1.7 1.5 0 1.2-1.6 1.3-1.6 2.4' }, MARK],
['circle', { cx: '8.5', cy: '12.6', r: '.55', fill: 'currentColor', stroke: 'none' }, MARK],
],
};
const ICON_COLORS = {
folder: '#c08a2e',
text: '#8a8f98',
markdown: '#2f7bd6',
html: '#d9553a',
pdf: '#cf3d33',
office: '#2b6cb0',
sheet: '#2f8f5b',
image: '#8a5cd6',
video: '#c94a86',
model: '#1f96a4',
cad: '#b8791f',
design: '#b8449a',
unsupported: '#a4791f',
};
const fileIcon = (kind, isDir) => {
const key = isDir ? 'folder' : kind;
const shapes = ICON_SHAPES[key] || ICON_SHAPES.text;
const accent = ICON_COLORS[key] || ICON_COLORS.text;
return h(
'svg',
{
className: 'dshcv-rowicon',
viewBox: '0 0 16 16',
fill: 'none',
stroke: 'currentColor',
strokeWidth: 1.25,
strokeLinecap: 'round',
strokeLinejoin: 'round',
'aria-hidden': 'true',
focusable: 'false',
},
shapes.map(([tag, props, role], index) => {
const merged = Object.assign({ key: tag + index }, props);
if (role === MARK) {
merged.stroke = accent;
if (merged.fill === 'currentColor') merged.fill = accent;
}
return h(tag, merged);
}),
);
};
const resolveView = (requested, path) =>
!requested || requested === 'auto' ? fileKind(path) : requested;
const findMark = (id) => store.marks.find((mark) => mark.id === id);
const sameLocator = (left, right) => {
if (left.kind !== right.kind || !sameFile(left.path, right.path)) return false;
if (left.kind === 'text') return Boolean(left.lines && right.lines) && left.lines[0] === right.lines[0] && left.lines[1] === right.lines[1];
if (left.kind === 'element' || left.kind === 'layer') return left.selector === right.selector;
if (left.kind === 'paragraph') return left.paragraph === right.paragraph;
if (left.kind === 'video') {
return Math.abs(Number(left.start) - Number(right.start)) <= 0.2 && Math.abs(Number(left.end) - Number(right.end)) <= 0.2;
}
if (left.kind === 'spot') return left.label === right.label;
if (left.kind === 'region') {
if (left.text || right.text) {
if (String(left.quote || '') !== String(right.quote || '')) return false;
}
if (Boolean(left.norm) !== Boolean(right.norm)) return false;
if (left.norm && Number(left.page || 0) !== Number(right.page || 0)) return false;
const a = left.rect || [];
const b = right.rect || [];
const tolerance = left.norm ? 0.01 : 2;
return (
a.length === b.length &&
a.every((value, index) => Math.abs(Number(value) - Number(b[index])) <= tolerance)
);
}
return false;
};
const upsertMark = (mark) => {
const existing = store.marks.find((candidate) => sameLocator(candidate, mark));
if (existing) {
mutate({
marks: store.marks.map((candidate) =>
candidate.id === existing.id ? Object.assign({}, candidate, { quote: mark.quote || candidate.quote }) : candidate,
),
});
persist();
devlog('mark-reused', ['n=' + existing.n]);
return existing.n;
}
if (store.marks.length >= markLimit.max) {
store.storageIssue = t('标注数量已达上限（{max}），本次没有新增。请先导出或清理一部分。', { max: markLimit.max });
notify();
devlog('mark-limit', [String(store.marks.length)]);
return 0;
}
const highest = store.marks.reduce((max, candidate) => Math.max(max, Number(candidate.n) || 0), 0);
const n = highest + 1;
const created = Object.assign({ id: 'm' + Date.now().toString(36) + n, n, note: '' }, mark);
mutate({ marks: store.marks.concat(created), seq: n });
persist();
devlog('mark-added', ['n=' + n, 'kind=' + created.kind]);
return n;
};
const addTextMark = (path, startLine, endLine, quote, context) => {
if (!path) return 0;
const created = {
kind: 'text',
path: normalizePath(path),
lines: [startLine, endLine],
quote: String(quote || '').slice(0, 1200),
};
if (context) created.context = context;
return upsertMark(created);
};
const similarChars = (left, right) => {
const a = String(left || '');
const b = String(right || '');
let score = 0;
const limit = Math.min(a.length, b.length);
for (let index = 0; index < limit; index += 1) {
if (a[a.length - 1 - index] === b[b.length - 1 - index]) score += 1;
else break;
}
return score;
};
const similarCharsForward = (left, right) => {
const a = String(left || '');
const b = String(right || '');
let score = 0;
const limit = Math.min(a.length, b.length);
for (let index = 0; index < limit; index += 1) {
if (a[index] === b[index]) score += 1;
else break;
}
return score;
};
const relocateOne = (text, mark) => {
const needle = String(mark.quote || '').split('\n')[0].trim().slice(0, 80);
if (!needle) return null;
const context = mark.context || {};
let best = { index: -1, score: -1 };
let from = text.indexOf(needle);
let guard = 0;
while (from >= 0 && guard < 200) {
guard += 1;
let score = 0;
if (context.before) score += 2 * similarChars(text.slice(Math.max(0, from - context.before.length), from), context.before);
if (context.after) score += similarCharsForward(text.slice(from + needle.length, from + needle.length + context.after.length), context.after);
if (score > best.score) best = { index: from, score };
if (best.score >= 24) break;
from = text.indexOf(needle, from + 1);
}
return best.index >= 0 ? best : null;
};
const relocateMarks = (path, text, version) => {
if (!text || !version) return;
const lineOf = (index) => text.slice(0, index).split('\n').length;
let changed = 0;
const next = store.marks.map((mark) => {
if (!sameFile(mark.path, path) || mark.kind !== 'text' || !mark.quote || !mark.context) return mark;
if (mark.mtimeMs && Math.abs(mark.mtimeMs - version) < 2) return mark;
const found = relocateOne(text, mark);
if (!found) return mark;
const start = lineOf(found.index);
const span = String(mark.quote).split('\n').length;
const end = Math.max(start, start + span - 1);
const already = mark.lines && mark.lines[0] === start && mark.lines[1] === end;
if (already && Math.abs((mark.mtimeMs || 0) - version) < 2) return mark;
changed += 1;
return Object.assign({}, mark, { lines: [start, end], mtimeMs: version, relocated: true });
});
if (changed) {
mutate({ marks: next });
persist();
devlog('marks-relocated', ['count=' + changed]);
}
};
const relocationMetrics = {
runs: 0,
scannedTriangles: 0,
totalTriangles: 0,
elapsedMs: 0,
cancelled: 0,
matched: 0,
lastSliceMs: 0,
};
const RELOCATE_SLICE_MS = 8;
const RELOCATE_SLICE_TRIANGLES = 20000;
let relocationGeneration = 0;
const relocateSpotMarks = (path, positions, radius, options) => {
if (!positions || !positions.length) return Promise.resolve(null);
const total = Math.floor(positions.length / 9);
if (!total) return Promise.resolve(null);
const opts = options || {};
const yieldTo = opts.yieldTo || ((run) => setTimeout(run, 0));
const nowAt = opts.now || clock;
const sliceMs = opts.sliceMs || RELOCATE_SLICE_MS;
const sliceTriangles = opts.sliceTriangles || RELOCATE_SLICE_TRIANGLES;
const tolerance = Math.max(1e-9, Number(radius || 1) * 0.01);
const limit = tolerance * tolerance;
const generation = ++relocationGeneration;
const signal = opts.signal;
relocationMetrics.runs += 1;
count('relocationTasks', 1);
const cancelledResult = (scanned) => ({
cancelled: true,
scannedTriangles: scanned,
totalTriangles: total,
elapsedMs: Math.round((opts.now || clock)() - startedAt),
matched: 0,
});
const startedAt = (opts.now || clock)();
const next = store.marks.slice();
const targets = [];
let changed = 0;
store.marks.forEach((mark, index) => {
if (!sameFile(mark.path, path) || mark.kind !== 'spot') return;
if (typeof mark.triangle !== 'number') return;
if (!Array.isArray(mark.centroid) || mark.centroid.length !== 3) return;
const centerX = Number(mark.centroid[0]) || 0;
const centerY = Number(mark.centroid[1]) || 0;
const centerZ = Number(mark.centroid[2]) || 0;
if (mark.triangle >= 0 && mark.triangle < total) {
const base = mark.triangle * 9;
const dx = (positions[base] + positions[base + 3] + positions[base + 6]) / 3 - centerX;
const dy = (positions[base + 1] + positions[base + 4] + positions[base + 7]) / 3 - centerY;
const dz = (positions[base + 2] + positions[base + 5] + positions[base + 8]) / 3 - centerZ;
if (dx * dx + dy * dy + dz * dz <= limit) {
if (mark.spotStale) {
changed += 1;
next[index] = Object.assign({}, mark, { spotStale: false });
}
return;
}
}
targets.push({ index, centerX, centerY, centerZ, best: -1, bestDistance: Infinity });
});
const commit = (summary) => {
if ((signal && signal.aborted) || generation !== relocationGeneration) {
return Object.assign({}, summary, { cancelled: true, matched: 0 });
}
if (changed) {
mutate({ marks: next });
persist();
devlog('spot-marks-relocated', ['changed=' + changed, 'scanned=' + summary.scannedTriangles]);
}
return summary;
};
if (!targets.length) {
count('relocationTasks', -1);
if (signal && signal.aborted) return Promise.resolve(cancelledResult(0));
return Promise.resolve(commit({ scannedTriangles: 0, totalTriangles: total, elapsedMs: 0, cancelled: false, matched: 0 }));
}
const started = nowAt();
let scanned = 0;
let triangle = 0;
return new Promise((resolve) => {
const finish = () => {
for (const target of targets) {
const mark = store.marks[target.index];
if (target.best >= 0 && target.bestDistance <= limit * 4) {
next[target.index] = Object.assign({}, mark, {
triangle: target.best,
spotStale: false,
relocated: true,
});
changed += 1;
relocationMetrics.matched += 1;
} else if (!mark.spotStale) {
next[target.index] = Object.assign({}, mark, { spotStale: true });
changed += 1;
}
}
const elapsedMs = Math.round(nowAt() - started);
relocationMetrics.scannedTriangles = scanned;
relocationMetrics.totalTriangles = total;
relocationMetrics.elapsedMs = elapsedMs;
resolve(commit({ scannedTriangles: scanned, totalTriangles: total, elapsedMs, cancelled: false, matched: relocationMetrics.matched }));
};
const step = () => {
if (signal && signal.aborted) {
count('relocationTasks', -1);
relocationMetrics.cancelled += 1;
resolve(cancelledResult(scanned));
return;
}
if (generation !== relocationGeneration) {
count('relocationTasks', -1);
relocationMetrics.cancelled += 1;
resolve({ scannedTriangles: scanned, totalTriangles: total, elapsedMs: Math.round(nowAt() - started), cancelled: true, matched: 0 });
return;
}
const sliceStart = nowAt();
let processed = 0;
while (triangle < total && processed < sliceTriangles && nowAt() - sliceStart < sliceMs) {
const base = triangle * 9;
const cx = (positions[base] + positions[base + 3] + positions[base + 6]) / 3;
const cy = (positions[base + 1] + positions[base + 4] + positions[base + 7]) / 3;
const cz = (positions[base + 2] + positions[base + 5] + positions[base + 8]) / 3;
for (const target of targets) {
const dx = cx - target.centerX;
const dy = cy - target.centerY;
const dz = cz - target.centerZ;
const value = dx * dx + dy * dy + dz * dz;
if (value < target.bestDistance) {
target.bestDistance = value;
target.best = triangle;
}
}
triangle += 1;
processed += 1;
}
scanned += processed;
relocationMetrics.lastSliceMs = Math.round(nowAt() - sliceStart);
if (triangle < total) {
yieldTo(step);
return;
}
finish();
};
step();
});
};
const addMark = (partial) => {
if (!partial || !partial.path) return 0;
const path = normalizePath(partial.path);
const known = fileVersionOf(path);
const stamped = Object.assign({}, partial, { path });
if (known && !stamped.mtimeMs) stamped.mtimeMs = known;
return upsertMark(stamped);
};
const setMarkNote = (id, note) => {
mutate({
marks: store.marks.map((mark) => (mark.id === id ? Object.assign({}, mark, { note }) : mark)),
});
persist();
};
const toggleDone = (id) => {
mutate({
marks: store.marks.map((mark) => (mark.id === id ? Object.assign({}, mark, { done: !mark.done }) : mark)),
});
persist();
};
const pendingMarks = () => store.marks.filter((mark) => !mark.done);
const removeMark = (id) => {
mutate({ marks: store.marks.filter((mark) => mark.id !== id) });
persist();
};
const clearMarks = () => {
mutate({ marks: [], seq: 0 });
persist();
};
const openDocs = (inputs) => {
if (!Array.isArray(inputs) || !inputs.length) return '';
let firstPath = '';
for (const input of inputs) {
const target = normalizePath(input && input.path);
if (!target) continue;
if (!firstPath) firstPath = target;
openDoc(input);
}
if (firstPath) {
const target = store.docs.find((doc) => sameFile(doc.path, firstPath));
if (target && target.id !== store.activeId) mutate({ activeId: target.id });
}
return firstPath;
};
const openDoc = (input) => {
const path = normalizePath(input && input.path);
if (!path) return;
clearFocusMark();
const view = resolveView(input && input.view, path);
if (store.pendingSession === store.sessionId) store.pendingSession = undefined;
if (store.sessionId && !store.restored && !store.pendingSession) restore();
if (!store.sessionId || store.pendingSession) {
const queue = Array.isArray(store.pendingList) ? store.pendingList : [];
const belongsTo = store.pendingSession || store.sessionId || '';
queue.push({ path, view: input && input.view, note: input && input.note, line: input && input.line, session: belongsTo });
store.pendingList = queue.slice(-20);
devlog('doc-pending', ['path=' + path, 'session=' + String(belongsTo)]);
return;
}
const existing = store.docs.find((doc) => sameFile(doc.path, path));
let docs;
let activeId;
if (existing) {
docs = store.docs.map((doc) =>
doc.id === existing.id
? Object.assign({}, doc, { view, note: input && input.note, line: input && input.line })
: doc,
);
activeId = existing.id;
} else {
const limit = pressureState();
if (limit.docsHard) {
store.storageIssue =
t('已打开 {count} 个文档，达到同时预览上限（{limit}）。请先关闭一些再打开新文件。', { count: limit.docs, limit: pressure.docsHard });
notify();
devlog('doc-limit', [String(limit.docs)]);
return;
}
if (limit.docsWarn) {
store.storageIssue = t('已打开 {count} 个文档，占用较多内存；建议关闭不用的标签。', { count: limit.docs });
notify();
}
const kept = store.docs.filter((doc) => !sameFile(doc.path, path));
const id = 'd' + Date.now().toString(36);
docs = kept.concat({ id, path, view, note: input && input.note, line: input && input.line });
activeId = id;
}
mutate({ docs, activeId });
persist();
};
const sessionQueueFilter = (queue, session) => {
const items = Array.isArray(queue) ? queue : [];
const mine = items.filter((item) => !item || !item.session || item.session === session);
const rest = items.filter((item) => mine.indexOf(item) === -1);
return { mine, rest };
};
const applySessionSwitch = (target) => {
if (!target || store.sessionId === target) return false;
flushPersist();
persistDigest = '';
store.sessionId = target;
store.pendingSession = undefined;
store.docs = [];
store.activeId = undefined;
store.marks = [];
store.hoverId = undefined;
clearFocusMark();
store.focusTick = 0;
store.seq = 0;
store.restored = false;
meshCacheClear('session-switch');
restore();
const { mine, rest } = sessionQueueFilter(store.pendingList, target);
store.pendingList = rest.length ? rest : undefined;
if (mine.length) {
devlog('doc-queue', ['session=' + target, 'n=' + mine.length]);
openDocs(mine);
}
return true;
};
const atLeastTwoDocs = () => store.docs.length > 1;
const splitState = () => store.split || { on: false, secondId: null, ratio: 0.5, dir: 'row' };
const secondDoc = () => {
const state = splitState();
if (!state.secondId) return null;
return store.docs.find((doc) => doc.id === state.secondId) || null;
};
const setSplit = (patch) => mutate({ split: Object.assign({}, splitState(), patch) });
const focusDoc = (doc) => {
if (!doc) return;
clearFocusMark();
const state = splitState();
if (!state.on) {
mutate({ activeId: doc.id });
return;
}
if (doc.id === store.activeId) {
mutate({ splitFocus: 'a' });
return;
}
if (doc.id === state.secondId) {
mutate({ splitFocus: 'b' });
return;
}
if ((store.splitFocus || 'a') === 'b') {
mutate({ activeId: doc.id, splitFocus: 'a' });
} else {
mutate({ split: Object.assign({}, state, { secondId: doc.id }), splitFocus: 'b' });
}
};
const toggleSplit = () => {
clearFocusMark();
const state = splitState();
if (state.on) {
mutate({ split: Object.assign({}, state, { on: false, secondId: null }), splitFocus: 'a' });
return;
}
const other = store.docs.find((doc) => doc.id !== store.activeId);
if (!other) {
flash(t('再打开一个交付物，就能并排对比'));
return;
}
mutate({ split: Object.assign({}, state, { on: true, secondId: other.id }), splitFocus: 'a' });
};
const closeDoc = (id) => {
clearFocusMark();
const state = splitState();
if (state.on && state.secondId === id) {
const fallback = store.docs.find((doc) => doc.id !== id && doc.id !== store.activeId);
mutate({
split: Object.assign({}, state, { on: Boolean(fallback), secondId: fallback ? fallback.id : null }),
splitFocus: 'a',
});
if (fallback) return;
}
const docs = store.docs.filter((doc) => doc.id !== id);
const activeId = store.activeId === id ? (docs.length ? docs[docs.length - 1].id : undefined) : store.activeId;
mutate({ docs, activeId });
persist();
};
const activateDoc = (id) => {
if (!id || id === store.activeId) return;
clearFocusMark();
mutate({ activeId: id });
persist();
};
const cycleDoc = (delta) => {
const docs = store.docs;
if (docs.length < 2) return;
const index = docs.findIndex((doc) => doc.id === store.activeId);
const next = ((index < 0 ? 0 : index) + delta + docs.length) % docs.length;
activateDoc(docs[next].id);
};
const formatTime = (value) => {
const total = Math.max(0, Number(value) || 0);
const minutes = Math.floor(total / 60);
const seconds = Math.round((total - minutes * 60) * 10) / 10;
return String(minutes).padStart(2, '0') + ':' + (seconds < 10 ? '0' : '') + seconds.toFixed(1);
};
const timeLabel = (mark) => formatTime(mark && mark.start) + '–' + formatTime(mark && mark.end);
const seekVideoMark = (mark) => {
mutate({ seek: { path: mark.path, time: Number(mark.start) || 0, stamp: Date.now() } });
};
const markPlace = (mark) =>
mark.kind === 'video'
? h(
'button',
{
key: 'where',
type: 'button',
className: 'dshcv-timecode',
title: t('跳到这一时刻'),
onClick: () => seekVideoMark(mark),
},
timeLabel(mark) + (Array.isArray(mark.rect) ? t(' · 画面区域') : ''),
)
: markWhere(mark);
const CODE_LANG = {
js: 'js', mjs: 'js', cjs: 'js', jsx: 'js',
ts: 'ts', tsx: 'ts', mts: 'ts', cts: 'ts',
json: 'json', jsonc: 'json', json5: 'json',
html: 'html', htm: 'html', xml: 'html', xsl: 'html', vue: 'html',
css: 'css', scss: 'css', sass: 'css', less: 'css', styl: 'css',
py: 'py', pyw: 'py',
rs: 'rs', go: 'go',
java: 'java', kt: 'java', kts: 'java', scala: 'java', groovy: 'java',
c: 'c', h: 'c', cc: 'c', cpp: 'c', cxx: 'c', hpp: 'c', cs: 'c',
php: 'php', rb: 'rb', lua: 'lua',
sh: 'sh', bash: 'sh', zsh: 'sh', fish: 'sh', ps1: 'sh', bat: 'sh', cmd: 'sh',
yml: 'yaml', yaml: 'yaml', toml: 'yaml', ini: 'yaml', cfg: 'yaml', conf: 'yaml',
sql: 'sql',
graphql: 'js', gql: 'js', prisma: 'js',
};
const codeLangOf = (path) => {
const match = /\.([a-z0-9]+)$/i.exec(String(path || ''));
return match ? CODE_LANG[match[1].toLowerCase()] || '' : '';
};
const CODE_KEYWORDS = {
js: 'const let var function return if else for while do switch case break continue new class extends super this import export from default async await try catch finally throw typeof instanceof in of delete void yield static null undefined true false',
ts: 'const let var function return if else for while do switch case break continue new class extends super this import export from default async await try catch finally throw typeof instanceof in of delete void yield static null undefined true false interface type enum implements declare readonly public private protected abstract as satisfies namespace keyof infer never unknown any',
json: 'true false null',
css: 'important media supports keyframes import font-face root',
py: 'def class return if elif else for while break continue import from as pass raise try except finally with lambda yield global nonlocal assert del in is not and or None True False async await self match case',
rs: 'fn let mut const struct enum impl trait for while loop if else match return use mod pub crate self super as where async await move ref dyn box unsafe true false Some None Ok Err',
go: 'func var const type struct interface map chan go defer select case switch default for range if else return break continue package import nil true false make new len cap append',
java: 'public private protected class interface extends implements new return if else for while do switch case break continue static final void int long double float boolean char byte short this super try catch finally throw throws import package abstract synchronized volatile transient native enum record true false null instanceof var',
c: 'int char float double void long short unsigned signed struct union enum typedef static const volatile extern return if else for while do switch case break continue sizeof goto class namespace template public private protected virtual override new delete this nullptr true false using include define',
php: 'function class return if else elseif foreach for while switch case break continue new echo print public private protected static const use namespace try catch finally throw true false null array isset unset',
rb: 'def end class module return if elsif else unless while until for in do begin rescue ensure raise yield lambda proc true false nil self require include attr_accessor',
lua: 'function local return if then elseif else end for while repeat until do break in pairs ipairs true false nil and or not require',
sh: 'if then else elif fi for while do done case esac function return export local set unset echo cd exit source alias read shift',
yaml: 'true false null yes no on off',
sql: 'select from where insert into values update set delete create table alter drop index join left right inner outer on group by order having limit offset union all distinct as and or not null is in like between case when then else end primary key foreign references default',
};
const CODE_BACKTICK = '\x60';
const CODE_SINGLE = String.fromCharCode(39);
const CODE_DOUBLE = String.fromCharCode(34);
const CODE_COMMENT = {
js: '//', ts: '//', css: '', json: '', html: '',
py: '#', rs: '//', go: '//', java: '//', c: '//', php: '//',
rb: '#', lua: '--', sh: '#', yaml: '#', sql: '--',
};
const CODE_BLOCK = {
js: ['/*', '*/'], ts: ['/*', '*/'], css: ['/*', '*/'], c: ['/*', '*/'],
java: ['/*', '*/'], php: ['/*', '*/'], rs: ['/*', '*/'], go: ['/*', '*/'],
sql: ['/*', '*/'], html: ['<!--', '-->'],
};
const CODE_TYPE_LANGS = { ts: true, rs: true, go: true, java: true, c: true };
const codeQuotes = (lang) => {
const base = CODE_SINGLE + CODE_DOUBLE;
if (lang === 'js' || lang === 'ts' || lang === 'go') return base + CODE_BACKTICK;
if (lang === 'json') return CODE_DOUBLE;
if (lang === 'rs' || lang === 'yaml' || lang === 'py') return base;
if (lang === 'sql') return base;
return base;
};
const codeKeywords = (lang) => new Set(String(CODE_KEYWORDS[lang] || '').split(' ').filter(Boolean));
const tokensOf = (tokens) => {
const push = (text, cls) => {
if (!text) return;
const last = tokens[tokens.length - 1];
if (last && last[1] === cls) last[0] += text;
else tokens.push([text, cls]);
};
return push;
};
const tokenizeCodeLine = (line, lang, state) => {
const tokens = [];
const push = tokensOf(tokens);
const comment = CODE_COMMENT[lang] || '';
const block = CODE_BLOCK[lang];
const quotes = codeQuotes(lang);
const keywords = codeKeywords(lang);
let open = state && state.block ? state.block : '';
let i = 0;
while (i < line.length) {
if (open) {
const close = line.indexOf(open, i);
if (close < 0) {
push(line.slice(i), 'com');
return { tokens, state: { block: open } };
}
push(line.slice(i, close + open.length), 'com');
i = close + open.length;
open = '';
continue;
}
if (block && line.startsWith(block[0], i)) {
open = block[1];
i += block[0].length;
continue;
}
if (comment && line.startsWith(comment, i)) {
push(line.slice(i), 'com');
return { tokens, state: { block: '' } };
}
const char = line[i];
if (quotes.includes(char)) {
let j = i + 1;
while (j < line.length) {
if (line[j] === '\\') {
j += 2;
continue;
}
if (line[j] === char) {
j += 1;
break;
}
j += 1;
}
push(line.slice(i, j), 'str');
i = j;
continue;
}
if (char >= '0' && char <= '9') {
let j = i + 1;
while (j < line.length && /[0-9a-fA-FxX._]/.test(line[j])) j += 1;
push(line.slice(i, j), 'num');
i = j;
continue;
}
if (/[A-Za-z_$@]/.test(char)) {
let j = i + 1;
while (j < line.length && /[A-Za-z0-9_$-]/.test(line[j])) j += 1;
const word = line.slice(i, j);
const lower = word.toLowerCase();
const isCall = /^\s*\(/.test(line.slice(j));
let cls = '';
if (keywords.has(word) || keywords.has(lower)) cls = 'kw';
else if (isCall) cls = 'fn';
else if (CODE_TYPE_LANGS[lang] && /^[A-Z]/.test(word)) cls = 'type';
push(word, cls);
i = j;
continue;
}
if ('{}()[];,.:=+-*/%<>!&|^~?'.includes(char)) {
push(char, 'punc');
i += 1;
continue;
}
push(char, '');
i += 1;
}
return { tokens, state: { block: open } };
};
const tokenizeHtmlLine = (line, state) => {
const tokens = [];
const push = tokensOf(tokens);
let open = state && state.block ? state.block : '';
let i = 0;
while (i < line.length) {
if (open) {
const close = line.indexOf('-->', i);
if (close < 0) {
push(line.slice(i), 'com');
return { tokens, state: { block: open } };
}
push(line.slice(i, close + 3), 'com');
i = close + 3;
open = '';
continue;
}
if (line.startsWith('<!--', i)) {
open = '-->';
i += 4;
continue;
}
const char = line[i];
if (char === '<') {
const close = line.indexOf('>', i);
const end = close < 0 ? line.length : close + 1;
const chunk = line.slice(i, end);
const match = /^(<\/?)([A-Za-z0-9:-]+)/.exec(chunk);
if (match) {
push(match[1], 'punc');
push(match[2], 'tag');
let rest = chunk.slice(match[0].length);
let at = 0;
while (at < rest.length) {
const attr = /^\s*([A-Za-z_:@][-A-Za-z0-9_:.]*)(=)("[^"]*"|'[^']*')?/.exec(rest.slice(at));
if (!attr) break;
push(attr[1], 'attr');
push(attr[2], 'punc');
if (attr[3]) push(attr[3], 'str');
at += attr[0].length;
}
push(rest.slice(at), 'punc');
} else {
push(chunk, 'punc');
}
i = end;
continue;
}
if (char === CODE_DOUBLE || char === CODE_SINGLE) {
const close = line.indexOf(char, i + 1);
const end = close < 0 ? line.length : close + 1;
push(line.slice(i, end), 'str');
i = end;
continue;
}
let j = i;
while (j < line.length && line[j] !== '<' && line[j] !== CODE_DOUBLE && line[j] !== CODE_SINGLE) j += 1;
push(line.slice(i, j), '');
i = j;
}
return { tokens, state: { block: open } };
};
const HIGHLIGHT_LINE_BUDGET = 4000;
const buildCodeLines = (text, lang) => {
if (!lang) return null;
const lines = String(text || '').split('\n');
const out = [];
let state = { block: '' };
for (let index = 0; index < lines.length; index += 1) {
if (index >= HIGHLIGHT_LINE_BUDGET) {
out.push([[lines[index], '']]);
continue;
}
const result =
lang === 'html' ? tokenizeHtmlLine(lines[index], state) : tokenizeCodeLine(lines[index], lang, state);
state = result.state || { block: '' };
out.push(result.tokens.length ? result.tokens : [['', '']]);
}
return out;
};
const parseTime = (text) => {
const raw = String(text === undefined || text === null ? '' : text).replace(/\s+/g, '');
if (!raw) return NaN;
const parts = raw.split(':');
if (parts.length > 3) return NaN;
let total = 0;
for (const part of parts) {
if (part === '') {
total *= 60;
continue;
}
if (!/^\d+(\.\d+)?$/.test(part)) return NaN;
total = total * 60 + Number(part);
}
return total;
};
const regionWhere = (rect) => {
const values = (rect || []).map((value) => Number(value) || 0);
const x = values[0];
const y = values[1];
const w = values[2];
const h = values[3];
const centerX = x + w / 2;
const centerY = y + h / 2;
const column = centerX < 0.34 ? t('左') : centerX > 0.66 ? t('右') : t('中');
const row = centerY < 0.34 ? t('上') : centerY > 0.66 ? t('下') : t('中');
const anchor = row === t('中') && column === t('中') ? t('中部') : row + column;
return t('{anchor} · 距左 {left}%、距上 {top}% · {width}% × {height}%', {
anchor,
left: Math.round(x * 100),
top: Math.round(y * 100),
width: Math.round(w * 100),
height: Math.round(h * 100),
});
};
const markWhere = (mark) =>
mark.kind === 'text'
? mark.flowLevel === 'module'
? t('整文件')
: mark.lines && mark.lines[0] === mark.lines[1]
? t('第 {line} 行', { line: mark.lines[0] })
: t('第 {from}-{to} 行', { from: mark.lines[0], to: mark.lines[1] })
: mark.kind === 'paragraph'
? t('第 {index} 段', { index: mark.paragraph })
: mark.kind === 'spot'
? mark.label || t('选取')
: mark.kind === 'element'
? t('元素 `{selector}`', { selector: mark.selector })
: mark.kind === 'layer'
? t('图层 `{selector}`', { selector: mark.selector })
: mark.kind === 'video'
? timeLabel(mark) + (Array.isArray(mark.rect) ? t(' · 画面区域') : '')
: mark.text && Array.isArray(mark.bands)
? t('第 {page} 页 · 引用文字（{lines} 行）', { page: mark.page || 1, lines: mark.bands.length })
: mark.norm && Array.isArray(mark.rect)
? t('第 {page} 页 · {where}', { page: mark.page || 1, where: regionWhere(mark.rect) })
: t('区域 ({rect})', { rect: (mark.rect || []).join(', ') });
const markToBlock = (mark) => {
const lines = [mark.n + '. `' + mark.path + '` — ' + markWhere(mark)];
if (mark.quote) {
for (const quoteLine of String(mark.quote).split('\n').slice(0, 6)) lines.push('   > ' + quoteLine);
}
if (mark.kind === 'spot' && Array.isArray(mark.vertices) && mark.vertices.length === 3) {
const point = (value) => '(' + value.map((item) => Number(item).toFixed(3)).join(', ') + ')';
lines.push('   > ' + t('顶点 {points}', { points: mark.vertices.map(point).join(' ') }));
const bits = [];
if (Array.isArray(mark.normal)) bits.push(t('法线 {normal}', { normal: point(mark.normal) }));
if (typeof mark.area === 'number') bits.push(t('面积 {area}', { area: mark.area.toFixed(3) }));
if (mark.place) bits.push(t('位于模型 {place}', { place: mark.place }));
if (typeof mark.triangles === 'number') bits.push(t('该模型共 {count} 个三角面', { count: Number(mark.triangles).toLocaleString() }));
if (bits.length) lines.push('   > ' + bits.join(' · '));
}
lines.push(t('   意见：{note}', { note: mark.note && mark.note.trim() ? mark.note.trim() : t('（未填写，请按引用判断）') }));
return lines.join('\n');
};
const buildMarkdown = () => {
const marks = store.marks.filter((mark) => !mark.done).sort((a, b) => a.n - b.n);
if (!marks.length) return '';
const lines = [t('以下是我在画布面板中的标注（共 {count} 条），请按编号逐条处理：', { count: marks.length }), ''];
let currentFile = '';
for (const mark of marks) {
if (mark.path !== currentFile) {
currentFile = mark.path;
lines.push('### `' + currentFile + '`');
lines.push('');
}
lines.push(markToBlock(mark));
lines.push('');
}
return lines.join('\n').slice(0, 12000);
};
const insertIntoComposer = (text) => {
const actions = store.actions;
if (actions && typeof actions.captureInsertion === 'function' && typeof actions.insertText === 'function') {
try {
const captured = actions.captureInsertion();
const span = captured && captured.span !== undefined ? captured.span : captured;
actions.insertText(text, span);
return 'ok';
} catch (error) {
devlog('insert-failed', [errText(error)]);
}
}
if (actions && typeof actions.setDraft === 'function') {
try {
actions.setDraft(text);
return 'ok';
} catch (error) {
devlog('insert-draft-failed', [errText(error)]);
}
}
return 'failed';
};
const sendOneMark = (mark) => {
const result = insertIntoComposer(markToBlock(mark) + '\n');
if (result !== 'ok') {
copyMark(mark);
return result;
}
if (sendPrefs.autoClear) {
mutate({ marks: store.marks.filter((item) => item.id !== mark.id) });
persist();
}
return result;
};
const exportMarks = () => {
if (!store.marks.length) return t('空标注');
const payload = {
kind: 'dsh-canvas-marks',
version: 1,
exportedAt: new Date().toISOString(),
marks: store.marks,
};
const text = JSON.stringify(payload, null, 2);
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
try {
const blob = new Blob([text], { type: 'application/json' });
const url = createObjectUrl(blob);
const anchor = document.createElement('a');
anchor.href = url;
anchor.download = 'canvas-marks-' + stamp + '.json';
document.body.appendChild(anchor);
anchor.click();
document.body.removeChild(anchor);
setTimeout(() => revokeObjectUrl(url), 1000);
return 'ok';
} catch {
return 'failed';
}
};
const importMarks = async (file) => {
const text = await file.text();
let payload;
try {
payload = JSON.parse(text);
} catch {
return { ok: false, reason: t('不是有效的 JSON') };
}
const incoming = Array.isArray(payload) ? payload : payload && Array.isArray(payload.marks) ? payload.marks : null;
if (!incoming) return { ok: false, reason: t('文件里没有 marks 数组') };
let added = 0;
let updated = 0;
for (const raw of incoming) {
if (!raw || !raw.path) continue;
const candidate = Object.assign({}, raw, { path: normalizePath(raw.path) });
delete candidate.n;
const existing = store.marks.find((mark) => sameLocator(mark, candidate));
if (existing) {
if (candidate.note && candidate.note !== existing.note) {
setMarkNote(existing.id, candidate.note);
updated += 1;
}
continue;
}
addMark(candidate);
added += 1;
}
return { ok: true, added, updated };
};
const sendMarks = () => {
const text = buildMarkdown();
if (!text) return t('空标注');
const actions = store.actions;
if (actions && typeof actions.captureInsertion === 'function' && typeof actions.insertText === 'function') {
try {
const captured = actions.captureInsertion();
const span = captured && captured.span !== undefined ? captured.span : captured;
actions.insertText(text + '\n', span);
devlog('send', ['ok-insertText', 'capture=' + (captured ? Object.keys(captured).join(',') : 'none')]);
return 'ok';
} catch (error) {
devlog('send-insertText-failed', [errText(error)]);
}
}
if (actions && typeof actions.setDraft === 'function') {
try {
actions.setDraft(text + '\n');
devlog('send', ['ok-setDraft']);
return 'ok';
} catch (error) {
devlog('send-setDraft-failed', [errText(error)]);
}
}
if (!actions) devlog('send', ['no-actions']);
try {
navigator.clipboard.writeText(text);
return 'copied';
} catch (error) {
return 'failed';
}
};
const CSS_BASE = [
':root{--dshcv-ink:var(--dsw-alias-label-primary);--dshcv-guide:color-mix(in srgb,var(--dsw-alias-label-primary) 14%,transparent);--dshcv-ink-2:var(--dsw-alias-label-secondary);--dshcv-line:color-mix(in srgb,var(--dsw-alias-label-primary) 12%,transparent);--dshcv-line-strong:color-mix(in srgb,var(--dsw-alias-label-primary) 24%,transparent);--dshcv-tint:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);--dshcv-wash:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);--dshcv-off-mid:#e9a6ab;--dshcv-off-edge:#d88b92;--dshcv-on-mid:#8ec9a3;--dshcv-on-edge:#cdead8}',
'.dshcv-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;padding:0 10px;border:1px solid var(--dshcv-line);border-radius:8px;background:transparent;color:var(--dshcv-ink);font:inherit;font-size:12px;line-height:1;cursor:pointer;white-space:nowrap;overflow:hidden;transition:background-color .12s ease,color .12s ease,border-color .12s ease,box-shadow .16s ease}',
'.dshcv-btn:hover{background:var(--dshcv-wash);border-color:var(--dshcv-line-strong)}',
'.dshcv-btn:active{background:var(--dshcv-tint)}',
'.dshcv-btn:focus-visible{outline:2px solid var(--dshcv-ink);outline-offset:1px}',
'.dshcv-btn[data-kind="quiet"]{border-color:transparent;color:var(--dshcv-ink-2);height:26px;padding:0 7px}',
'.dshcv-btn[data-kind="quiet"]:hover{background:var(--dshcv-wash);color:var(--dshcv-ink)}',
'.dshcv-btn[data-kind="quiet"][data-danger="1"]:hover{color:var(--dshcv-off-edge);background:color-mix(in srgb,var(--dshcv-off-edge) 12%,transparent)}',
'.dshcv-btn[data-kind="primary"]{background-color:rgba(79,140,255,.12)!important;border:1px solid rgba(79,140,255,.45)!important;color:var(--dsw-alias-label-primary);font-weight:600!important;height:30px!important;padding:0 14px!important;isolation:isolate;backdrop-filter:blur(6px) saturate(1.15);-webkit-backdrop-filter:blur(6px) saturate(1.15);box-shadow:0 0 12px rgba(79,140,255,.22),inset 0 1px 0 rgba(255,255,255,.30)}',
'.dshcv-btn[data-kind="primary"]::before,.dshcv-btn[data-kind="primary"]::after{content:"";position:absolute;inset:-10px;z-index:-1;pointer-events:none;background-repeat:repeat;background-position:0 0}',
'.dshcv-btn[data-kind="primary"]::before{background-image:repeating-radial-gradient(circle at 50% 50%,rgba(255,255,255,.55) 0 4px,transparent 4px 12px,rgba(150,200,255,.50) 12px 16px,transparent 16px 24px);filter:blur(3px);opacity:.80;animation:dshcv-drift-a 12s linear infinite}',
'.dshcv-btn[data-kind="primary"]::after{background-image:repeating-radial-gradient(circle at 50% 50%,rgba(255,170,205,.45) 0 5px,transparent 5px 15px,rgba(255,255,255,.38) 15px 20px,transparent 20px 30px);filter:blur(4px);opacity:.62;animation:dshcv-drift-b 15s linear infinite}',
'@keyframes dshcv-drift-a{from{background-position:0 0}to{background-position:-240px -240px}}',
'@keyframes dshcv-drift-b{from{background-position:0 0}to{background-position:240px 240px}}',
'@media (prefers-reduced-motion: reduce){.dshcv-btn[data-kind="primary"]::before,.dshcv-btn[data-kind="primary"]::after{animation:none}}',
'.dshcv-btn[data-kind="primary"]:hover{filter:saturate(1.15) brightness(1.02)}',
'.dshcv-toggle{display:inline-flex;align-items:center;gap:0;height:26px;padding:0 11px;border:0;border-radius:8px;background:radial-gradient(68% 96% at 50% 42%,color-mix(in srgb,var(--dshcv-off-mid) 50%,transparent) 0%,color-mix(in srgb,var(--dshcv-off-mid) 50%,transparent) 16%,color-mix(in srgb,var(--dshcv-off-edge) 50%,transparent) 94%);color:color-mix(in srgb,var(--dshcv-ink) 88%,transparent);font:inherit;font-size:12px;font-weight:500;line-height:1;cursor:pointer;white-space:nowrap;box-shadow:0 1px 2px color-mix(in srgb,var(--dshcv-off-edge) 38%,transparent);transition:all .16s ease}',
'.dshcv-toggle:hover{filter:brightness(1.04) saturate(1.08)}',
'.dshcv-toggle[aria-pressed="true"]{border:0;border-radius:14px;background:radial-gradient(68% 96% at 50% 42%,color-mix(in srgb,var(--dshcv-on-mid) 50%,transparent) 0%,color-mix(in srgb,var(--dshcv-on-mid) 50%,transparent) 16%,color-mix(in srgb,var(--dshcv-on-edge) 50%,transparent) 94%);color:color-mix(in srgb,var(--dshcv-ink) 88%,transparent);box-shadow:0 1px 2px color-mix(in srgb,var(--dshcv-on-edge) 35%,transparent),0 0 9px color-mix(in srgb,var(--dshcv-on-edge) 30%,transparent)}',
'.dshcv-toggle:focus-visible{outline:2px solid var(--dshcv-ink);outline-offset:1px}',
'.dshcv-toggle[disabled]{opacity:.5;cursor:default}',
'.dshcv-seg{display:inline-flex;border:1px solid var(--dshcv-line);border-radius:8px;overflow:hidden}',
'.dshcv-seg .dshcv-btn{border:0;border-radius:0;height:26px;padding:0 10px;color:var(--dshcv-ink-2)}',
'.dshcv-seg .dshcv-btn+.dshcv-btn{border-left:1px solid var(--dshcv-line)}',
'.dshcv-seg .dshcv-btn[aria-pressed="true"]{background:var(--dshcv-tint);color:var(--dshcv-ink);font-weight:600}',
'.dshcv-btn[data-icon="1"]{width:26px;padding:0}',
'.dshcv-btn[disabled]{opacity:.45;cursor:default}',
'.dshcv-btn[disabled]:hover{background:transparent;border-color:var(--dshcv-line);color:var(--dshcv-ink-2)}',
'.dshcv-chip{display:inline-flex;align-items:center;height:24px;padding:0 9px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;cursor:pointer;white-space:nowrap;transition:background-color .12s ease,color .12s ease}',
'.dshcv-chip:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
'.dshcv-layers{display:inline-flex;gap:4px;flex-wrap:wrap;align-items:center;max-width:100%}',
'.dshcv-chip[data-on="0"]{opacity:.45;text-decoration:line-through}',
'.dshcv-help{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:60;min-width:300px;max-width:min(460px,calc(100% - 32px));max-height:calc(100% - 32px);overflow:auto;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:14px 18px;box-shadow:0 18px 48px rgba(0,0,0,.3);font-size:12px;line-height:2}',
'.dshcv-helpbackdrop{position:absolute;inset:0;z-index:59;background:color-mix(in srgb,var(--dsw-alias-bg-base) 55%,transparent)}',
'.dshcv-tabs{display:flex;gap:18px;margin:2px 0 8px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
'.dshcv-tab{position:relative;height:30px;padding:0 1px;border:0;background:transparent;color:color-mix(in srgb,var(--dshcv-ink) 62%,transparent);font:inherit;font-size:12.5px;font-weight:500;line-height:30px;cursor:pointer}',
'.dshcv-tab:hover{color:color-mix(in srgb,var(--dshcv-ink) 80%,transparent)}',
'.dshcv-tab[aria-selected="true"]{color:var(--dshcv-ink);font-weight:600}',
'.dshcv-tab::after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:2px;border-radius:1px;background:transparent;transition:background-color .14s cubic-bezier(.2,.8,.2,1)}',
'.dshcv-tab[aria-selected="true"]::after{background:var(--dsw-alias-brand-primary)}',
'.dshcv-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:4px}',
'@media (prefers-reduced-motion: reduce){.dshcv-tab::after{transition:none}}',
'.dshcv-helppanel{min-height:96px}',
'.dshcv-settingrow{display:flex;align-items:center;gap:8px;padding:5px 0;border-top:1px solid color-mix(in oklab, var(--dshcv-ink) 8%, transparent)}',
'.dshcv-settingrow:first-of-type{border-top:0}',
'.dshcv-settingrow kbd{min-width:52px;color:color-mix(in oklab, var(--dshcv-ink) 62%, transparent)}',
'.dshcv-settinghint{margin-left:auto;font-size:11px;color:color-mix(in oklab, var(--dshcv-ink) 55%, transparent)}',
'.dshcv-helphead{position:sticky;top:-14px;display:flex;align-items:center;gap:10px;margin:-14px -18px 6px;padding:12px 18px 8px;background:var(--dsw-alias-bg-overlay);border-bottom:1px solid var(--dsw-alias-border-l1);font-weight:600}',
'.dshcv-helphead>span{flex:1 1 auto}',
'.dshcv-help kbd{display:inline-block;min-width:52px;padding:0 6px;border-radius:5px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);font:inherit;text-align:center;margin-right:8px}',
'.dshcv-search{display:inline-flex;align-items:center;gap:6px}',
'.dshcv-searchinput{height:24px;width:140px;padding:0 8px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;outline:none}',
'.dshcv-searchinput:focus{border-color:var(--dsw-alias-brand-primary)}',
'.dshcv-code{font-variant-ligatures:none}',
'.dshcv-tok-kw{color:#a626a4;font-weight:600}',
'.dshcv-tok-str{color:#50a14f}',
'.dshcv-tok-num{color:#b76b01}',
'.dshcv-tok-com{color:#8b949e;font-style:italic}',
'.dshcv-tok-fn{color:#3a7bd5}',
'.dshcv-tok-type{color:#c18401}',
'.dshcv-tok-tag{color:#e45649}',
'.dshcv-tok-attr{color:#986801}',
'.dshcv-tok-punc{color:#7a8290}',
'@media (prefers-color-scheme:dark){',
'.dshcv-tok-kw{color:#c678dd}',
'.dshcv-tok-str{color:#98c379}',
'.dshcv-tok-num{color:#d19a66}',
'.dshcv-tok-com{color:#7d8590}',
'.dshcv-tok-fn{color:#61afef}',
'.dshcv-tok-type{color:#e5c07b}',
'.dshcv-tok-tag{color:#e06c75}',
'.dshcv-tok-attr{color:#d19a66}',
'.dshcv-tok-punc{color:#8b949e}',
'}',
'.dshcv-code{background-image:repeating-linear-gradient(to right,transparent 0,transparent calc(2ch - 1px),var(--dshcv-guide) calc(2ch - 1px),var(--dshcv-guide) 2ch);background-repeat:no-repeat;background-size:100% 100%}',
'.dshcv-linehit{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent)}',
'.dshcv-linehitcur{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent)}',
'.dshcv-line.dshcv-flowline{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}',
'.dshcv-hit{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,transparent);color:inherit;border-radius:3px;padding:0 1px}',
'::highlight(dshcv-hover){background-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 34%,transparent);color:inherit}',
'.dshcv-mdtable{border-collapse:collapse;margin:10px 0;font-size:12px}',
'.dshcv-mdtable th,.dshcv-mdtable td{border:1px solid var(--dsw-alias-border-l1);padding:4px 8px;text-align:left}',
'.dshcv-mdtable th{background:var(--dsw-alias-bg-layer-2);font-weight:600}',
'.dshcv-task{list-style:none;margin-left:-14px}',
'.dshcv-check{margin-right:6px;color:var(--dsw-alias-label-secondary)}',
'.dshcv-imgchip{display:inline-flex;align-items:center;gap:4px;padding:1px 6px;border-radius:5px;border:1px dashed var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:11px}',
'.dshcv-diff{display:flex;flex-direction:column;min-height:0;flex:1 1 auto;border-top:1px solid var(--dsw-alias-border-l1)}',
'.dshcv-difhead{display:flex;align-items:center;gap:8px;padding:6px 12px;font-size:12px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
'.dshcv-diffbody{overflow:auto;flex:1 1 auto;font:11px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;padding:4px 0}',
'.dshcv-difrow{display:flex;gap:8px;padding:0 12px;white-space:pre}',
'.dshcv-difnum{flex:0 0 34px;text-align:right;color:var(--dsw-alias-label-secondary);user-select:none}',
'.dshcv-difsign{flex:0 0 10px;user-select:none}',
'.dshcv-diftext{flex:1 1 auto;overflow-wrap:anywhere;white-space:pre-wrap}',
'.dshcv-dif-add{background:color-mix(in srgb,#2ea043 18%,transparent)}',
'.dshcv-dif-del{background:color-mix(in srgb,#d1242f 18%,transparent)}',
'.dshcv-dif-gap{color:var(--dsw-alias-label-secondary);opacity:.7}',
'.dshcv-md del{opacity:.65}',
'.dshcv-math-display{display:block;margin:10px 0;text-align:center;overflow-x:auto;overflow-y:hidden}',
'.dshcv-math-source{display:inline-block;padding:1px 6px;border-radius:5px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap}',
'.dshcv-math .katex{font-size:1.05em}',
'.dshcv-math-display .katex-display{margin:0}',
'.dshcv-badge{flex:0 0 auto;min-width:18px;height:18px;border-radius:9px;background:var(--dsw-alias-brand-primary);color:#fff;font-size:11px;line-height:18px;text-align:center;padding:0 5px;font-variant-numeric:tabular-nums}',
'.dshcv-note{width:100%;box-sizing:border-box;font:inherit;font-size:12px;line-height:1.5;padding:5px 8px;border-radius:7px;border:1px solid transparent;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);resize:vertical;transition:border-color .12s ease}',
'.dshcv-note:hover{border-color:var(--dsw-alias-border-l1)}',
'.dshcv-note:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}',
'.dshcv-card{display:flex;align-items:center;gap:10px;padding:8px 10px;margin:6px 0;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}',
'.dshcv-pick{position:fixed;z-index:60;transform:translate(-50%,-100%);box-shadow:0 8px 24px rgba(0,0,0,.2)}',
'.dshcv-toast-2{bottom:52px}', 
'.dshcv-toast{position:absolute;left:50%;bottom:18px;transform:translateX(-50%);z-index:50;pointer-events:none;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:8px 12px;font-size:12px;box-shadow:0 8px 24px rgba(0,0,0,.16);animation:dshcv-toast-in .16s ease-out both}',
'@keyframes dshcv-toast-in{from{opacity:0;transform:translate(-50%,4px)}to{opacity:1;transform:translate(-50%,0)}}',
'@media (prefers-reduced-motion: reduce){.dshcv-btn,.dshcv-chip,.dshcv-note{transition:none}}',
].join('\n');
const CSS_PANEL = [
'.dshcv-root{position:relative;z-index:0;isolation:isolate;display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}',
'.dshcv-head{display:flex;align-items:center;gap:6px;padding:0 8px 0 12px;min-height:40px;position:relative;border-bottom:1px solid var(--dsw-alias-border-l1)}',
'.dshcv-headmenu{position:absolute;top:calc(100% - 4px);right:8px;z-index:40;min-width:190px;padding:5px;border-radius:10px;border:1px solid color-mix(in srgb,var(--dsw-alias-border-l1) 90%,transparent);background:var(--dsw-alias-bg-layer-2);box-shadow:0 10px 30px rgba(15,17,21,.14);display:flex;flex-direction:column;gap:1px}',
'.dshcv-menuitem{display:flex;align-items:center;gap:8px;width:100%;padding:7px 9px;border:0;border-radius:7px;background:none;color:var(--dsw-alias-label-primary);font-size:12px;text-align:left;cursor:pointer}',
'.dshcv-menuitem:hover,.dshcv-menuitem:focus-visible{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);outline:none}',
'.dshcv-menukey{margin-left:auto;font-size:10px;color:var(--dsw-alias-label-tertiary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace}',
'.dshcv-menurule{height:1px;margin:4px 6px;background:var(--dsw-alias-border-l1)}',
'.dshcv-title{font-size:13px;font-weight:600;letter-spacing:-0.01em;white-space:nowrap}',
'.dshcv-path{font-size:12px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
'.dshcv-spacer{flex:1 1 auto;min-width:8px}',
'.dshcv-body{display:flex;flex:1 1 0;min-height:0;overflow:hidden}',
'.dshcv-slots{display:flex;flex:1 1 0;min-height:0;min-width:0;overflow:hidden}',
'.dshcv-video{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:8px;padding:10px 12px 12px;position:relative}',
'.dshcv-videostage{flex:1 1 auto;min-height:0;position:relative;display:flex;align-items:center;justify-content:center;background:#0b0c0e;border-radius:10px;overflow:hidden;touch-action:none}',
'.dshcv-videostage video{max-width:100%;max-height:100%;display:block;cursor:pointer}',
'.dshcv-videostage[data-boxing="1"]{cursor:crosshair}',
'.dshcv-marquee{position:absolute;border:1px solid rgba(79,140,255,.9);background:rgba(79,140,255,.18);pointer-events:none}',
'.dshcv-regionbox{position:absolute;border:1.5px solid rgba(79,140,255,.95);background:rgba(79,140,255,.12);border-radius:2px;pointer-events:none;box-shadow:0 0 0 9999px rgba(0,0,0,.18)}',
'.dshcv-videobar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
'.dshcv-videotime{font:12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
'.dshcv-track{position:relative;height:22px;border-radius:11px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 88%,transparent);cursor:pointer;touch-action:none;overflow:hidden}',
'.dshcv-trackfill{position:absolute;left:0;top:0;bottom:0;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent)}',
'.dshcv-trackhead{position:absolute;top:-2px;bottom:-2px;width:2px;margin-left:-1px;background:var(--dsw-alias-brand-primary)}',
'.dshcv-markband{position:absolute;top:-1px;bottom:-1px;background:rgba(79,140,255,.22);box-shadow:0 0 10px rgba(79,140,255,.55),inset 0 0 6px rgba(79,140,255,.35);pointer-events:none;border-radius:3px}',
'.dshcv-markhead{position:absolute;top:-3px;bottom:-3px;width:2px;margin-left:-1px;background:rgba(79,140,255,.95);box-shadow:0 0 8px rgba(79,140,255,.85);pointer-events:none}',
'.dshcv-pdftext{position:absolute;inset:0;overflow:hidden;line-height:1;pointer-events:auto;user-select:text}',
'.dshcv-pdftext span{position:absolute;white-space:pre;color:transparent;transform-origin:0 0;cursor:text}',
'.dshcv-pdftext[data-own="1"] span::selection{background:transparent;color:transparent}',
'.dshcv-pdftext span::-moz-selection{background:rgba(79,140,255,.34);color:transparent}',
'.dshcv-pdfdocwrap{overflow:hidden;display:flex;flex-direction:column;padding:6px 8px 0}',
'.dshcv-pdfdocwrap .dshcv-tools{flex:0 0 auto;position:sticky;top:0;z-index:5;background:var(--dsw-alias-bg-layer-2,#fff);padding-top:4px}',
'.dshcv-pdfdocwrap .dshcv-msg{position:static}',
'.dshcv-pdfnote{flex:0 0 auto;padding:4px 10px 6px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}',
'.dshcv-pdfunlock{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:6px 10px 8px;flex-wrap:wrap}',
'.dshcv-pdfunlocktitle{font-size:12px;color:var(--dsw-alias-label-secondary)}',
'.dshcv-pdfmain{display:flex;gap:10px;min-height:0;flex:1 1 auto;overflow:hidden}',
'.dshcv-pdfthumbs{flex:0 0 116px;min-height:0;overflow:auto;padding:4px;border-right:1px solid var(--dshcv-line)}',
'.dshcv-pdfthumb{display:block;width:100%;margin:0 0 8px;padding:3px;border:0;background:transparent;cursor:pointer;border-radius:6px}',
'.dshcv-pdfthumb canvas{display:block;width:100%;height:auto;background:#fff;border-radius:3px;box-shadow:0 1px 4px rgba(0,0,0,.18)}',
'.dshcv-pdfthumb-on canvas{box-shadow:0 0 0 2px rgba(79,140,255,.95),0 2px 8px rgba(0,0,0,.2)}',
'.dshcv-pdfthumbnum{display:block;font-size:10px;color:var(--dshcv-ink-2);margin-top:2px}',
'.dshcv-pdfpages{flex:1 1 auto;min-height:0;overflow:auto;display:flex;justify-content:center;padding:12px 0 24px}',
'.dshcv-pdfcolumn{display:flex;flex-direction:column;align-items:center;gap:14px;width:100%;flex:0 0 auto}',
'.dshcv-pdfhit{position:absolute;background:rgba(255,196,0,.34);border-radius:2px;pointer-events:none}',
'.dshcv-pdfhit[data-active="1"]{background:rgba(255,138,0,.55);box-shadow:0 0 0 1px rgba(255,138,0,.85)}',
'.dshcv-pdfregion-hot{background:rgba(79,140,255,.22)!important;box-shadow:0 0 12px rgba(79,140,255,.65)!important;border-style:solid!important}',
'.dshcv-pdfpagebox{position:relative;overflow:hidden;background:#fff;line-height:0;border-radius:2px;box-shadow:0 2px 14px rgba(0,0,0,.16);flex:0 0 auto}',
'.dshcv-pdfpagebox canvas{position:absolute;inset:0;width:100%;height:100%;display:block}',
'.dshcv-pdfpagebox{contain:paint}',
'.dshcv-pdfcanvasbox{position:relative;align-self:center;margin:0 auto;line-height:0}',
'.dshcv-pdfcanvas{display:block;background:#fff;box-shadow:0 2px 14px rgba(0,0,0,.16)}',
'.dshcv-scroll{overflow:auto}',
'.dshcv-pdfpage{position:absolute;overflow:hidden}',
'.dshcv-pdflayer{position:absolute;inset:0;cursor:crosshair;touch-action:none}',
'.dshcv-pdflayer:not(.dshcv-pdflayer-on){cursor:default}',
'.dshcv-pdfmarquee{position:absolute;border:1.5px solid rgba(79,140,255,.95);background:rgba(79,140,255,.16);box-shadow:0 0 10px rgba(79,140,255,.45);pointer-events:none;border-radius:2px}',
'.dshcv-pdftext[data-own="1"] ::selection{background:transparent;color:transparent}',
'.dshcv-pdftext[data-own="1"]::selection{background:transparent;color:transparent}',
'.dshcv-pdfsel{position:absolute;background:rgba(79,140,255,.24);border-radius:2px;pointer-events:none}',
'.dshcv-pdftexthit{position:absolute;background:rgba(79,140,255,.10);border-radius:2px;pointer-events:none}',
'.dshcv-pdftexthit-hot{background:rgba(79,140,255,.12);box-shadow:inset 0 -1px 0 rgba(79,140,255,.65)}',
'.dshcv-pdfregion{position:absolute;border:1.5px dashed rgba(79,140,255,.9);background:rgba(79,140,255,.10);box-shadow:0 0 12px rgba(79,140,255,.5);pointer-events:none;border-radius:2px}',
'.dshcv-hoverhead{position:absolute;top:-2px;bottom:-2px;width:0;margin-left:-0.5px;border-left:1px dashed rgba(79,140,255,.85);pointer-events:none}',
'.dshcv-trackband{position:absolute;top:0;bottom:0;background:rgba(79,140,255,.35);border-left:1px solid rgba(79,140,255,.8);border-right:1px solid rgba(79,140,255,.8)}',
'.dshcv-tracktip{position:absolute;bottom:calc(100% + 6px);transform:translateX(-50%);background:#0f1115;color:#fff;font:11px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;padding:3px 7px;border-radius:6px;white-space:nowrap;pointer-events:none;font-variant-numeric:tabular-nums}',
'.dshcv-timeinput{width:92px;height:24px;padding:0 7px;border-radius:7px;border:1px solid color-mix(in srgb,var(--dsw-alias-border-l1) 90%,transparent);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums;text-align:center}',
'.dshcv-timeinput:focus{outline:none;border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,transparent);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,transparent)}',
'.dshcv-track{overflow:visible}',
'.dshcv-videohint{font-size:11px;color:var(--dsw-alias-label-tertiary)}',
'.dshcv-track[data-zoomed="1"]{height:34px}',
'.dshcv-track[data-frame="1"]{height:42px}',
'.dshcv-tick{position:absolute;top:0;bottom:0;width:1px;background:color-mix(in srgb,var(--dsw-alias-border-l1) 80%,transparent);pointer-events:none}',
'.dshcv-tickmajor{background:color-mix(in srgb,var(--dsw-alias-label-tertiary) 45%,transparent)}',
'.dshcv-inmark,.dshcv-outmark{position:absolute;top:-3px;bottom:-3px;width:2px;pointer-events:none;background:rgba(79,140,255,.95)}',
'.dshcv-inmark::after,.dshcv-outmark::after{content:"";position:absolute;top:0;width:6px;height:6px;background:rgba(79,140,255,.95)}',
'.dshcv-inmark::after{left:0}',
'.dshcv-outmark::after{right:0}',
'.dshcv-inoutband{position:absolute;top:0;bottom:0;background:rgba(79,140,255,.20);pointer-events:none}',
'.dshcv-videomenu{position:absolute;z-index:60;min-width:200px;padding:5px;border-radius:10px;border:1px solid color-mix(in srgb,var(--dsw-alias-border-l1) 90%,transparent);background:var(--dsw-alias-bg-layer-2);box-shadow:0 12px 34px rgba(15,17,21,.18);display:flex;flex-direction:column;gap:1px}',
'.dshcv-videomenu .dshcv-menuitem[disabled]{opacity:.45;cursor:default}',
'.dshcv-videomenu .dshcv-menuitem[disabled]:hover{background:none}',
'.dshcv-timecode{font:inherit;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-decoration:underline dotted;text-underline-offset:2px}',
'.dshcv-timecode:hover{color:var(--dsw-alias-brand-primary)}',
'.dshcv-slots[data-dir="column"]{flex-direction:column}',
'.dshcv-slot{display:flex;flex-direction:column;flex:1 1 0;min-width:0;min-height:0;overflow:hidden;position:relative}',
'.dshcv-slots[data-split="1"] .dshcv-slot{box-shadow:inset 0 0 0 1px transparent;transition:box-shadow .18s ease,opacity .18s ease}',
'.dshcv-slots[data-split="1"] .dshcv-slot[data-active="1"]{box-shadow:inset 0 0 0 1px rgba(79,140,255,.42)}',
'.dshcv-slots[data-split="1"] .dshcv-slot[data-active="0"]{opacity:.9}',
'.dshcv-divider{flex:0 0 9px;position:relative;cursor:col-resize;touch-action:none;background:transparent}',
'.dshcv-slots[data-dir="column"] .dshcv-divider{cursor:row-resize}',
'.dshcv-divider::after{content:"";position:absolute;inset:0;margin:auto;width:1px;height:100%;background:var(--dsw-alias-border-l1);border-radius:2px;transition:background .15s ease,width .15s ease}',
'.dshcv-slots[data-dir="column"] .dshcv-divider::after{width:100%;height:1px}',
'.dshcv-divider:hover::after,.dshcv-divider:focus-visible::after{width:3px;background:rgba(79,140,255,.5)}',
'.dshcv-slots[data-dir="column"] .dshcv-divider:hover::after{width:100%;height:3px}',
'.dshcv-chip[data-second="1"]{box-shadow:inset 0 0 0 1px rgba(79,140,255,.5)}',
'.dshcv-pane{display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden;container-type:inline-size}',
'.dshcv-tools{flex-wrap:wrap;row-gap:2px}',
'.dshcv-head{flex-wrap:wrap;row-gap:2px}',
'.dshcv-more{display:none}',
'@container (max-width: 720px){ :is(.dshcv-tools,.dshcv-head):not(.dshcv-expanded) .dshcv-opt{display:none} .dshcv-more{display:inline-flex} }',
'@container (max-width: 620px){ :is(.dshcv-tools,.dshcv-head):not(.dshcv-expanded) .dshcv-opt2{display:none} }',
'.dshcv-conv{position:relative;z-index:0;isolation:isolate;flex:1 1 0;min-width:0;min-height:0;overflow:hidden}',
'.dshcv-conv :has([data-composer-overlay]):not(:has([data-slot])){z-index:20;background:linear-gradient(180deg,transparent 0,var(--dsw-alias-bg-base) 36px)}',
'.dshcv-convfill{position:absolute;inset:0;overflow:hidden;display:flex;flex-direction:column;min-height:0}',
'.dshcv-convfill>*{height:100%;min-height:0}',
'.dshcv-split{flex:0 0 9px;cursor:col-resize;position:relative;background:transparent}',
'.dshcv-split::after{content:"";position:absolute;top:0;bottom:0;left:4px;width:1px;background:var(--dsw-alias-border-l1);transition:background-color .12s ease}',
'.dshcv-split:hover::after{background:var(--dsw-alias-brand-primary)}',
'.dshcv-hsplit{flex:0 0 7px;cursor:row-resize;position:relative;background:transparent;z-index:2}',
'.dshcv-hsplit::after{content:"";position:absolute;left:12px;right:12px;top:3px;height:1px;background:var(--dsw-alias-border-l1);transition:background-color .12s ease}',
'.dshcv-hsplit:hover::after{background:var(--dsw-alias-brand-primary);height:2px;top:2px}',
'@keyframes dshcv-reveal{from{opacity:0;transform:translateX(-10px)}to{opacity:1;transform:none}}',
'@keyframes dshcv-hide{from{opacity:1;transform:none}to{opacity:0;transform:translateX(-10px)}}',
'.dshcv-reveal{animation:dshcv-reveal .19s cubic-bezier(.2,0,0,1) both}',
'.dshcv-closing{animation:dshcv-hide .15s cubic-bezier(.4,0,1,1) both;pointer-events:none}',
'.dshcv-animating{transition:flex-basis .2s cubic-bezier(.2,0,0,1)}',
'@media (prefers-reduced-motion: reduce){.dshcv-reveal,.dshcv-closing{animation:none}.dshcv-animating{transition:none}}',
'.dshcv-docs{display:flex;align-items:center;gap:2px;padding:6px 10px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}',
'.dshcv-doccount{flex:0 0 auto;margin-right:6px;padding:0 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;color:var(--dsw-alias-label-secondary);font-size:10.5px;line-height:16px}',
'.dshcv-doctabs{display:flex;gap:2px;min-width:0;overflow-x:auto;scrollbar-width:none}',
'.dshcv-doctabs::-webkit-scrollbar{display:none}',
'.dshcv-dtab{position:relative;display:inline-flex;align-items:center;gap:2px;height:30px;padding:0 6px 0 4px;border-radius:7px 7px 0 0;color:color-mix(in srgb,var(--dshcv-ink) 62%,transparent)}',
'.dshcv-dtab:hover{background:var(--dsw-alias-bg-layer-2);color:color-mix(in srgb,var(--dshcv-ink) 82%,transparent)}',
'.dshcv-dtab[data-active="1"]{background:var(--dsw-alias-bg-layer-2);color:var(--dshcv-ink);font-weight:600}',
'.dshcv-dtab[data-active="1"]::after{content:"";position:absolute;left:8px;right:8px;bottom:0;height:2px;border-radius:1px;background:var(--dsw-alias-brand-primary)}',
'.dshcv-dtab[data-second="1"]{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,transparent)}',
'.dshcv-dtab-label{min-width:0;max-width:168px;height:30px;padding:0 4px 0 6px;border:0;background:transparent;color:inherit;font:inherit;font-size:12px;line-height:1;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
'.dshcv-dtab-label:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;border-radius:5px}',
'.dshcv-dtab-badge{padding:0 3px;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,transparent);border-radius:4px;color:var(--dsw-alias-brand-primary);font-size:9.5px;font-weight:700;line-height:13px}',
'.dshcv-dtab-x{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border:0;border-radius:5px;background:transparent;color:color-mix(in srgb,var(--dshcv-ink) 45%,transparent);font:inherit;font-size:12px;line-height:1;cursor:pointer}',
'.dshcv-dtab:hover .dshcv-dtab-x,.dshcv-dtab[data-active="1"] .dshcv-dtab-x{color:color-mix(in srgb,var(--dshcv-ink) 85%,transparent)}',
'.dshcv-dtab-x:hover{background:color-mix(in srgb,var(--dshcv-ink) 12%,transparent)}',
'@media (prefers-reduced-motion: reduce){.dshcv-dtab{transition:none}}',
'.dshcv-crumbs{display:flex;align-items:center;gap:2px;min-width:0;flex:1 1 auto;overflow-x:auto}',
'.dshcv-tools>.dshcv-toggle{flex:0 0 auto;margin-left:auto}',
'.dshcv-row{display:flex;align-items:center;gap:8px;width:100%;height:28px;padding:0 10px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;text-align:left;cursor:pointer}',
'.dshcv-row:hover{background:var(--dsw-alias-bg-layer-2)}',
'.dshcv-rowname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
'.dshcv-notice{display:flex;align-items:flex-start;gap:8px;margin:6px 10px;padding:7px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}',
'.dshcv-notice>span{flex:1 1 auto;min-width:0}',
'.dshcv-rowicon{display:block;flex:0 0 auto;width:14px;height:14px;color:var(--dsw-alias-label-secondary);opacity:.9}',
'.dshcv-row:hover .dshcv-rowicon{color:var(--dsw-alias-label-primary);opacity:1}',
'.dshcv-scroll{flex:1 1 auto;min-height:0;overflow:auto}',
'.dshcv-tools{display:flex;align-items:center;gap:4px;min-height:34px;padding:0 8px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
'.dshcv-msg{font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
'.dshcv-range{flex:0 0 150px;min-width:80px;accent-color:var(--dsw-alias-brand-primary)}',
'.dshcv-editor{flex:1 1 auto;min-height:0;width:100%;box-sizing:border-box;border:0;outline:none;resize:none;padding:10px 12px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;tab-size:2}',
'.dshcv-docwrap{flex:1 1 auto;min-height:0;overflow:auto;padding:12px 16px 24px}',
'.dshcv-doc{font-size:13px;line-height:1.75;max-width:760px}',
'.dshcv-doc p{margin:0 0 6px;white-space:pre-wrap;overflow-wrap:anywhere}',
'.dshcv-docp{cursor:pointer;border-radius:4px;padding:2px 4px;margin-left:-4px}',
'.dshcv-docp:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent)}',
'.dshcv-docblank{height:6px;margin:0}',
'.dshcv-tablewrap{margin:10px 0 18px}',
'.dshcv-tcaption{font-size:11px;color:var(--dsw-alias-label-secondary);margin:0 0 6px}',
'.dshcv-table{border-collapse:collapse;font-size:12px;font-variant-numeric:tabular-nums}',
'.dshcv-table th,.dshcv-table td{border:1px solid var(--dsw-alias-border-l1);padding:4px 8px;text-align:left;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
'.dshcv-table th{position:sticky;top:0;background:var(--dsw-alias-bg-layer-2);font-weight:500;color:var(--dsw-alias-label-secondary)}',
'.dshcv-table tbody tr:nth-child(even){background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 55%,transparent)}',
'.dshcv-slide{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:10px 14px;margin:0 0 12px;max-width:760px}',
'.dshcv-slidehead{font-size:11px;color:var(--dsw-alias-label-secondary);margin:0 0 6px}',
'.dshcv-slide p{margin:0 0 4px;font-size:13px}',
'.dshcv-canvas3d{flex:1 1 auto;min-height:0;width:100%;height:100%;display:block;background:var(--dsw-alias-bg-layer-1);cursor:grab;touch-action:none}',
'.dshcv-3dwrap{flex:1 1 auto;min-height:0;display:flex;align-items:stretch;padding:0;overflow:hidden}',
'.dshcv-canvas3d:active{cursor:grabbing}',
'.dshcv-cadwrap{flex:1 1 auto;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base)}',
'.dshcv-cadwrap svg{width:100%;height:100%;display:block}',
'.dshcv-cadwrap svg line,.dshcv-cadwrap svg polyline,.dshcv-cadwrap svg polygon,.dshcv-cadwrap svg circle,.dshcv-cadwrap svg path{fill:none;stroke:var(--dsw-alias-label-primary);stroke-width:.6;vector-effect:non-scaling-stroke}',
'.dshcv-cadwrap svg polygon{fill:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent)}',
'.dshcv-cadwrap svg text{fill:var(--dsw-alias-label-secondary);stroke:none}',
'.dshcv-canvaswrap{flex:1 1 auto;min-height:0;overflow:auto;display:flex;align-items:flex-start;justify-content:center;padding:12px;background:var(--dsw-alias-bg-layer-1)}',
'.dshcv-bitmap{max-width:100%;height:auto;image-rendering:auto;box-shadow:0 6px 24px rgba(0,0,0,.22);border:1px solid var(--dsw-alias-border-l1)}',
'.dshcv-outline{margin:8px 0 0;padding:0;list-style:none;font-size:12px}',
'.dshcv-outline li{padding:5px 0;border-bottom:1px solid var(--dsw-alias-border-l1);display:flex;gap:8px;align-items:baseline}',
'.dshcv-outline .dshcv-tcaption{margin:0;flex:0 0 auto;min-width:70px}',
'.dshcv-md{font-size:13px;line-height:1.7;padding:12px 16px;overflow-wrap:anywhere}',
'.dshcv-guide{flex:1 1 auto;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:14px;padding:26px 24px}',
'.dshcv-guidehead{display:flex;flex-direction:column;gap:6px}',
'.dshcv-guidetitle{font-size:15px;font-weight:600;letter-spacing:-.2px}',
'.dshcv-guidesub{font-size:12px;line-height:1.7;color:var(--dsw-alias-label-secondary);max-width:52ch}',
'.dshcv-guideactions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
'.dshcv-guidehint{font-size:11px;color:var(--dsw-alias-label-secondary)}',
'.dshcv-steps{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px;max-width:62ch}',
'.dshcv-steps li{position:relative;padding:9px 12px 9px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);font-size:12px;line-height:1.75;color:var(--dsw-alias-label-secondary)}',
'.dshcv-steps b{color:var(--dsw-alias-label-primary);font-weight:600}',
'.dshcv-guidefoot{display:flex;gap:10px;align-items:flex-start;font-size:11px;max-width:62ch}',
'.dshcv-guidesec{flex:0 0 auto;color:var(--dsw-alias-label-secondary);padding-top:2px}',
'.dshcv-tags{display:flex;flex-wrap:wrap;gap:4px}',
'.dshcv-tag{padding:1px 6px;border-radius:5px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:10.5px;line-height:16px}',
'.dshcv-spot{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent);outline:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,transparent);border-radius:3px}',
'.dshcv-dim{opacity:.4;transition:opacity .14s ease}',
'.dshcv-cadhit{stroke:var(--dsw-alias-brand-primary) !important;stroke-width:3 !important;vector-effect:non-scaling-stroke}',
'.dshcv-line.dshcv-spot{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent);outline:none}',
'.dshcv-docp.dshcv-spot,.dshcv-slide.dshcv-spot{box-shadow:0 0 0 1px color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,transparent)}',
'.dshcv-table td.dshcv-spot,.dshcv-table th.dshcv-spot{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 26%,transparent);outline:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 60%,transparent)}',
'.dshcv-mark-done{opacity:.55}',
'.dshcv-badge-done{background:color-mix(in srgb,#2ea043 22%,transparent);color:color-mix(in srgb,#2ea043 82%,var(--dsw-alias-label-primary))}',
'.dshcv-mpath{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;letter-spacing:-.01em;white-space:nowrap}',
'.dshcv-railgroup{display:flex;align-items:center;gap:4px;min-width:0}',
'.dshcv-railgroup>.dshcv-mpath{min-width:0;overflow:hidden;text-overflow:ellipsis}',
'.dshcv-markrow-on{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);border-radius:6px}',
'.dshcv-template-menu{position:absolute;z-index:30;width:264px;max-height:220px;overflow:auto;overscroll-behavior:contain;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;box-shadow:0 10px 28px rgba(0,0,0,.24);padding:4px;display:flex;flex-direction:column;gap:4px}',
'.dshcv-template-list{display:flex;flex-direction:column;gap:2px}',
'.dshcv-template-save{justify-content:flex-start;text-align:left;height:32px;padding:0 10px;border:1px dashed color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,transparent);border-radius:7px;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent);font-size:12px;line-height:1.4}',
'.dshcv-template-rule{height:1px;background:var(--dsw-alias-border-l1);margin:2px 0}',
'.dshcv-template-row{display:flex;align-items:center;gap:4px}',
'.dshcv-template-tag{flex:0 0 auto;font-size:9px;line-height:14px;padding:0 3px;border-radius:3px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}',
'.dshcv-template-pick{flex:1 1 auto;justify-content:flex-start;text-align:left;height:26px;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
'.dshcv-template-remove{flex:0 0 auto;width:20px;padding:0}',
'.dshcv-stale{flex:0 0 auto;font-size:11px;color:var(--dsw-alias-warning,#c28b00);align-self:flex-start}',
'.dshcv-railhead{display:flex;gap:6px;align-items:center;padding:4px 0 6px;position:sticky;top:0;background:var(--dsw-alias-bg-layer-1);z-index:1}',
'.dshcv-railgroup{font-size:10.5px;color:var(--dsw-alias-label-secondary);padding:6px 0 2px;border-bottom:1px solid var(--dsw-alias-border-l1);margin-bottom:2px}',
'.dshcv-conflict{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:6px 12px;font-size:11px;background:color-mix(in srgb,var(--dsw-alias-warning,#c28b00) 14%,transparent);border-bottom:1px solid var(--dsw-alias-border-l1)}',
'.dshcv-md>:first-child{margin-top:0}',
'.dshcv-md h1{font-size:19px;margin:16px 0 8px}',
'.dshcv-md h2{font-size:16px;margin:14px 0 6px}',
'.dshcv-md h3,.dshcv-md h4,.dshcv-md h5,.dshcv-md h6{font-size:14px;margin:12px 0 6px}',
'.dshcv-md p{margin:8px 0}',
'.dshcv-md ul,.dshcv-md ol{margin:8px 0;padding-left:22px}',
'.dshcv-md li{margin:2px 0}',
'.dshcv-md code{font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--dsw-alias-bg-layer-2);padding:1px 5px;border-radius:5px}',
'.dshcv-md pre{margin:10px 0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);overflow:auto}',
'.dshcv-md pre code{background:none;padding:0;font-size:12px}',
'.dshcv-md blockquote{margin:10px 0;padding:2px 0 2px 12px;border-left:2px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}',
'.dshcv-md a{color:var(--dsw-alias-brand-primary);text-decoration:none}',
'.dshcv-md a:hover{text-decoration:underline}',
'.dshcv-md hr{margin:16px 0;border:0;border-top:1px solid var(--dsw-alias-border-l1)}',
'.dshcv-code{font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--dshcv-text-size,12px);padding:6px 0}',
'.dshcv-line{display:flex;gap:10px;padding:0 12px;white-space:pre}',
'.dshcv-line:hover{background:var(--dsw-alias-bg-layer-2)}',
'.dshcv-num{color:var(--dsw-alias-label-secondary);user-select:none;text-align:right;min-width:42px;flex:0 0 auto;opacity:.75}',
'.dshcv-text{white-space:pre}',
'.dshcv-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;height:100%;padding:24px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.7}',
'.dshcv-marks{flex:0 0 auto;max-height:38%;overflow:auto;border-top:1px solid var(--dsw-alias-border-l1);padding:4px 12px 8px}',
'.dshcv-mark{display:flex;gap:8px;padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}',
'.dshcv-mark:last-child{border-bottom:0}',
'.dshcv-markbody{flex:1 1 auto;min-width:0}',
'.dshcv-meta{font-size:11px;color:var(--dsw-alias-label-primary);opacity:.8;margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
'.dshcv-quote{font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dsw-alias-label-secondary);border-left:2px solid var(--dsw-alias-border-l1);padding-left:8px;margin:4px 0;max-height:56px;overflow:hidden}',
'.dshcv-sentquote{display:inline-flex;align-items:baseline;gap:4px;box-sizing:border-box;max-width:min(80%,300px);margin:0;padding:0;border:0;background:none;vertical-align:baseline;color:var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary));font:inherit;font-size:var(--dsh-content-font-size,14px);line-height:inherit;text-align:left;cursor:pointer}',
'.dshcv-sentquote:hover{text-decoration:underline;text-underline-offset:3px}',
'.dshcv-sentquote:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary));outline-offset:2px;border-radius:3px}',
'.dshcv-sentquote.is-static{cursor:default}',
'.dshcv-sentquote-mark{display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;height:16px;align-self:center;color:inherit;font-weight:700;line-height:1}',
'.dshcv-sentquote-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:inherit;font:inherit;line-height:inherit}',
'@media (prefers-reduced-motion: reduce){.dshcv-split::after{transition:none}}',
].join('\n');
const Styles = (props) => {
const baseCss = CSS_BASE + '\n' + FLOW_CSS;
return h(
'style',
{ 'data-dshcv': props && props.panel ? 'panel' : 'base' },
props && props.panel ? baseCss + '\n' + CSS_PANEL : baseCss,
);
};
function Bridge(props) {
const sessionId = props.sessionId;
const actions = props.inputActions;
if (sessionId && store.sessionId !== sessionId) store.pendingSession = sessionId;
React.useEffect(() => {
const sessionChanged = store.sessionId !== sessionId;
const actionsChanged = store.actions !== actions;
if (!sessionChanged && !actionsChanged) return;
store.actions = actions;
if (sessionChanged) applySessionSwitch(sessionId);
if (!store.reportedBridge) {
store.reportedBridge = true;
devlog('bridge', [
'session=' + String(sessionId),
'actions=' + (actions ? Object.keys(actions).join(',') : 'none'),
]);
}
notify();
}, [sessionId, actions]);
return null;
}
const CANVAS_QUOTE_NODE = 'canvas-annotation-quote';
let canvasQuoteFocusSeq = 0;
const flowSentQuoteText = (raw) =>
String(raw || '').replace(/\r\n?/g, '\n').replace(/^ {0,3}>[ \t]?/gmu, '');
const flowQuoteRunAt = (text, start) => {
const match = /^ {0,3}>[^\r\n]*(?:\r?\n {0,3}>[^\r\n]*)*/.exec(String(text).slice(start));
if (!match) return null;
return { start, end: start + match[0].length, text: flowSentQuoteText(match[0]) };
};
const flowNextQuoteRun = (text, from) => {
const pattern = /^ {0,3}>[^\r\n]*(?:\r?\n {0,3}>[^\r\n]*)*/gm;
pattern.lastIndex = from;
for (;;) {
const match = pattern.exec(text);
if (!match) return null;
const decoded = flowSentQuoteText(match[0]);
if (decoded.trim()) return { start: match.index, end: match.index + match[0].length, text: decoded };
}
};
const flowAnnotationHeadingBefore = (text, quoteStart) => {
const before = String(text).slice(Math.max(0, quoteStart - 1600), quoteStart).replace(/\r\n?/g, '\n');
const lines = before.split('\n');
for (let index = lines.length - 1; index >= 0; index -= 1) {
const line = lines[index];
if (!line.trim()) continue;
const match = /^\s*(\d+)\.\s+`([^`]+)`\s+\u2014\s+(.+?)\s*$/.exec(line);
if (!match) return null;
return { n: Number(match[1]), path: match[2], where: match[3].trim() };
}
return null;
};
const flowFallbackAnnotationTarget = (heading) => {
if (!heading || !heading.path) return null;
const where = String(heading.where || '');
const ext = (/\.([a-z0-9]+)$/i.exec(String(heading.path).trim()) || [, ''])[1].toLowerCase();
const target = { v: 1, p: heading.path, k: 'text' };
const percentages = [...where.matchAll(/(\d+)\s*%/g)].map((match) => Number(match[1]) / 100);
const pageMatch = /(?:\u7b2c\s*(\d+)\s*\u9875|\bpage\s*(\d+)\b|seite\s*(\d+)|p\u00e1gina\s*(\d+)|pagina\s*(\d+)|\u0441\u0442\u0440\.?\s*(\d+))/i.exec(where);
const page = pageMatch ? Number(pageMatch.slice(1).find((value) => value !== undefined)) : 0;
if (page && percentages.length >= 4) {
target.k = 'region';
target.pg = page;
target.nm = true;
target.rc = percentages.slice(0, 4);
return target;
}
if (page && /(?:\u5f15\u7528\u6587\u5b57|quoted|text|texte|texto|\u0442\u0435\u043a\u0441\u0442|\u30c6\u30ad\u30b9\u30c8)/i.test(where) && !/%/.test(where)) {
target.k = 'region';
target.pg = page;
target.nm = true;
target.tx = true;
return target;
}
const time = /(\d{1,2}:\d{2}(?:\.\d+)?)\s*[\u2013~-]\s*(\d{1,2}:\d{2}(?:\.\d+)?)/.exec(where);
if (time) {
const seconds = (text) => text.split(':').map(Number).reduce((total, part) => total * 60 + part, 0);
target.k = 'video';
target.st = seconds(time[1]);
target.en = seconds(time[2]);
return target;
}
const selector = /`([^`]+)`/.exec(where);
if (selector) {
target.k = ext === 'svg' || /\u56fe\u5c42|layer/i.test(where) ? 'layer' : 'element';
target.sl = selector[1];
return target;
}
if (/(?:\u6bb5|paragraph|paragraphe|p\u00e1rrafo|absatz|\u0430\u0431\u0437\u0430\u0446|par\u00e1grafo)/i.test(where)) {
const paragraph = /(\d+)/.exec(where);
if (paragraph) {
target.k = 'paragraph';
target.pa = Number(paragraph[1]);
return target;
}
}
const cell = /^(?:(.+?)\s*\u00b7\s*)?([A-Z]{1,3})(\d+)$/.exec(where.trim());
if (cell && /^(?:xlsx|xls|ods|csv|tsv)$/i.test(ext)) {
target.k = 'spot';
target.cl = cell[2].split('').reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
target.rw = Math.max(0, Number(cell[3]) - 1);
if (cell[1]) target.sh = cell[1];
return target;
}
if (/(?:\u884c|line|ligne|zeile|l\u00ednea|linha|\u0441\u0442\u0440\u043e\u043a)/i.test(where)) {
const numbers = [...where.matchAll(/\d+/g)].map((match) => Number(match[0]));
if (numbers.length) {
target.ln = [numbers[0], numbers.length > 1 ? numbers[1] : numbers[0]];
return target;
}
}
const face = /#\s*(\d+)/.exec(where);
if (face && /^(?:stl|obj|ply|off|3mf|dae|glb|gltf)$/i.test(ext)) {
target.k = 'spot';
target.tr = Number(face[1]);
return target;
}
const pixel = /\((\d+)\s*,\s*(\d+)\)/.exec(where);
if (pixel && /\u50cf\u7d20|pixel/i.test(where)) {
target.k = 'spot';
target.px = [Number(pixel[1]), Number(pixel[2])];
return target;
}
const rect = /\(([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\)/.exec(where);
if (rect && /(?:\u533a\u57df|region|zone|bereich|regi\u00f3n|regi\u00e3o|\u043e\u0431\u043b\u0430\u0441\u0442\u044c|\u7bc4\u56f2|\u30a8\u30ea\u30a2|r\u00e9gion)/i.test(where)) {
target.k = 'region';
target.rc = [Number(rect[1]), Number(rect[2]), Number(rect[3]), Number(rect[4])];
return target;
}
if (page) {
target.k = 'spot';
if (/^(?:ppt|pptx|odp)$/i.test(ext)) target.sd = page - 1;
else target.pg = page;
return target;
}
target.ln = [1, 1];
return target;
};
const flowAnnotationQuoteMatch = (text, from) => {
let position = Math.max(0, Number(from) || 0);
for (let guard = 0; guard < 80; guard += 1) {
const run = flowNextQuoteRun(text, position);
if (!run) return null;
const heading = flowAnnotationHeadingBefore(text, run.start);
if (heading) {
const target = flowFallbackAnnotationTarget(heading);
if (target) return { id: CANVAS_QUOTE_NODE, start: run.start, end: run.end, data: { text: run.text, target } };
}
position = run.end + 1;
}
return null;
};
const canvasAnnotationQuoteRule = {
id: CANVAS_QUOTE_NODE,
order: -20,
match(text, from) {
return flowAnnotationQuoteMatch(String(text || ''), from) || undefined;
},
};
const flowTargetMarkFromLocator = (locator, quote) => {
if (!locator || typeof locator.p !== 'string' || !locator.p) return null;
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
canvasQuoteFocusSeq += 1;
const mark = {
id: 'focus:' + Date.now().toString(36) + ':' + canvasQuoteFocusSeq,
path: normalizePath(locator.p),
kind: typeof locator.k === 'string' && locator.k ? locator.k : 'text',
quote: String(quote || ''),
focus: true,
};
if (Array.isArray(locator.ln) && locator.ln.length) {
const from = Number(locator.ln[0]) || 1;
mark.lines = [from, Number(locator.ln[1]) || from];
}
if (typeof locator.lv === 'string' && locator.lv) mark.flowLevel = locator.lv;
if (finite(locator.pa)) mark.paragraph = locator.pa;
if (Array.isArray(locator.rc) && locator.rc.length >= 4) mark.rect = locator.rc.slice(0, 4).map(Number);
if (finite(locator.pg)) mark.page = locator.pg;
if (locator.nm) mark.norm = true;
if (locator.tx) mark.text = true;
if (typeof locator.sl === 'string') mark.selector = locator.sl;
if (finite(locator.st)) mark.start = locator.st;
if (finite(locator.en)) mark.end = locator.en;
if (typeof locator.sh === 'string') mark.sheet = locator.sh;
if (finite(locator.rw)) mark.row = locator.rw;
if (finite(locator.cl)) mark.column = locator.cl;
if (finite(locator.sd)) mark.slide = locator.sd;
if (Array.isArray(locator.px) && locator.px.length >= 2) mark.pixel = locator.px.slice(0, 2).map(Number);
if (finite(locator.oi)) mark.outlineIndex = locator.oi;
if (finite(locator.si)) mark.shapeIndex = locator.si;
if (finite(locator.tr)) mark.triangle = locator.tr;
return mark;
};
const openCanvasAnnotation = (locator, quote) => {
const target = flowTargetMarkFromLocator(locator, quote);
if (!target) return false;
selectPanel(PANEL_KEY);
openDoc({ path: target.path });
focusCanvasMark(target);
return true;
};
function CanvasAnnotationQuote(props) {
const node = props && props.node;
const data = (node && node.data) || {};
const target = data.target || {};
const text = String(data.text || '');
const path = typeof target.p === 'string' ? target.p : '';
const title = path ? text + '\n' + path : text;
const interactive = props.interactive !== false;
const content = [
h('span', { key: 'mark', className: 'dshcv-sentquote-mark', 'aria-hidden': 'true' }, '\u201c'),
h('span', { key: 'text', className: 'dshcv-sentquote-text' }, text),
];
if (!interactive) {
return h('span', { className: 'dshcv-sentquote is-static', title: text, 'data-canvas-quote': 'static' }, content);
}
return h(
'button',
{
type: 'button',
className: 'dshcv-sentquote',
title,
'data-canvas-quote': (node && node.id) || '',
onClick: (event) => {
event.preventDefault();
event.stopPropagation();
openCanvasAnnotation(target, text);
},
},
content,
);
}
const deepArgs = (value, depth) => {
if (value === undefined || value === null || depth > 4) return undefined;
if (typeof value === 'function') {
try {
return deepArgs(value(), depth + 1);
} catch {
return undefined;
}
}
if (typeof value === 'string') {
const trimmed = value.trim();
if (trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
try {
return deepArgs(JSON.parse(trimmed), depth + 1);
} catch {
return undefined;
}
}
return undefined;
}
if (Array.isArray(value)) {
for (const item of value) {
const found = deepArgs(item, depth + 1);
if (found) return found;
}
return undefined;
}
if (typeof value === 'object') {
if (typeof value.path === 'string' && value.path) return value;
for (const key of Object.keys(value)) {
if (key === 'props' || key === 'children' || key === '_owner') continue;
const found = deepArgs(value[key], depth + 1);
if (found) return found;
}
}
return undefined;
};
const readToolArgs = (props) => deepArgs(props.block, 0) || deepArgs(props.args, 0);
function CanvasToolCard(props) {
useVersion();
const opened = React.useRef('');
const args = readToolArgs(props);
const path = args && typeof args.path === 'string' ? args.path : '';
const listed = args && Array.isArray(args.paths) ? args.paths.filter((item) => typeof item === 'string' && item.trim()) : [];
const targets = listed.length ? listed : path ? [path] : [];
React.useEffect(() => {
if (props.phase === 'preparing') return;
const key = String(props.callId || '') + '|' + targets.join('|');
if (opened.current === key) return;
opened.current = key;
const decision = decideAutoOpen({
enabled: autoOpenNew(),
targets,
callKey: key,
seen: autoOpened,
openPaths: store.docs.map((doc) => doc.path),
});
rememberAutoOpened(key);
devlog('auto-open', [decision.action + ':' + decision.reason, 'call=' + String(props.callId || '')]);
if (decision.action !== 'open') return;
selectPanel(PANEL_KEY);
openDocs(
decision.fresh.map((item, index) => ({
path: item,
view: args && args.view,
note: index === 0 ? args && args.note : undefined,
line: index === 0 ? args && args.line : undefined,
})),
);
}, [props.phase, props.callId, targets.join('|')]);
const glyph = h(
'svg',
{
width: 16,
height: 16,
viewBox: '0 0 16 16',
fill: 'none',
'aria-hidden': true,
style: { flex: '0 0 auto', color: 'var(--dsw-alias-label-secondary)' },
},
h('rect', { x: 2.25, y: 2.75, width: 11.5, height: 10.5, rx: 2.25, stroke: 'currentColor', strokeWidth: 1.3 }),
h('path', { d: 'M6.6 3.2v9.6', stroke: 'currentColor', strokeWidth: 1.3 }),
);
if (!path) {
return h(
React.Fragment,
null,
h(Styles),
h(
'div',
{ className: 'dshcv-card' },
glyph,
h('div', { style: { flex: '1 1 auto', minWidth: 0 } }, t('在画布面板中查看')),
h('button', { type: 'button', className: 'dshcv-btn', onClick: () => selectPanel(PANEL_KEY) }, t('打开')),
),
);
}
return h(
React.Fragment,
null,
h(Styles),
h(
'div',
{ className: 'dshcv-card' },
glyph,
h(
'div',
{ style: { flex: '1 1 auto', minWidth: 0 } },
h('div', { className: 'dshcv-path' }, path),
h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, t('已在画布面板中打开')),
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
onClick: () => {
openDoc({ path, view: args && args.view });
selectPanel(PANEL_KEY);
},
},
t('查看'),
),
),
);
}
const joinPath = (base, name) => {
const prefix = String(base || '').replace(/\/+$/, '');
return prefix ? prefix + '/' + name : name;
};
function FilePicker(props) {
const { sessionId, onOpen, onClose } = props;
const [state, setState] = React.useState({ path: '', status: 'loading', entries: [], error: '' });
const [remember, setRemember] = React.useState(() => pickerRemember());
const load = async (path, allowFallback) => {
const target = path && path !== '.' ? path : '.';
setState({ path: target === '.' ? '' : target, status: 'loading', entries: [], error: '' });
try {
const files = workspaceFiles();
if (!files || typeof files.list !== 'function') throw new Error('workspaceFiles.list unavailable');
const root = await workspaceRoot(sessionId);
const result = unwrap(await files.list(sessionId, workspaceLocation(root, target))) || {};
const entries = (result.entries || [])
.map((entry) => ({
name: String(entry.name || entry.path || ''),
dir: entry.type === 'directory' || entry.kind === 'directory' || entry.isDirectory === true,
}))
.filter((entry) => entry.name);
entries.sort((left, right) => (left.dir === right.dir ? left.name.localeCompare(right.name) : left.dir ? -1 : 1));
let reported = String(result.path || target);
if (isAbsolutePath(reported) && root) {
const prefix = String(root).replace(/\/+$/, '') + '/';
if (reported === root || reported === String(root).replace(/\/+$/, '')) reported = '';
else if (reported.startsWith(prefix)) reported = reported.slice(prefix.length);
}
const resolved = reported === '.' ? '' : reported;
setState({ path: resolved, status: 'ready', entries, error: '' });
if (pickerRemember()) writePickerPath(sessionId, resolved);
} catch (error) {
if (allowFallback !== false && target !== '.') {
writePickerPath(sessionId, '');
load('', false);
return;
}
setState({ path: '', status: 'failed', entries: [], error: errText(error) });
}
};
React.useEffect(() => {
if (!sessionId) {
setState({ path: '', status: 'failed', entries: [], error: t('等待会话…') });
return;
}
const resume = remember ? readPickerPath(sessionId) : '';
load(resume);
}, [sessionId]);
const toggleRemember = () => {
const next = !remember;
setRemember(next);
setPickerRemember(next);
if (next) writePickerPath(sessionId, state.path || '');
};
const segments = String(state.path || '').split('/').filter(Boolean);
const crumbs = [h('button', { key: 'root', type: 'button', className: 'dshcv-chip', onClick: () => load('') }, t('工作区'))];
segments.forEach((segment, index) => {
crumbs.push(h('span', { key: 'sep' + index, className: 'dshcv-msg' }, '/'));
crumbs.push(
h(
'button',
{
key: 'seg' + index,
type: 'button',
className: 'dshcv-chip',
onClick: () => load(segments.slice(0, index + 1).join('/')),
},
segment,
),
);
});
return h(
'div',
{ style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' } },
h(
'div',
{ className: 'dshcv-tools' },
h('button', { type: 'button', className: 'dshcv-btn', onClick: onClose }, t('返回')),
h('span', { className: 'dshcv-crumbs' }, crumbs),
h(
'button',
{
type: 'button',
className: 'dshcv-toggle',
'aria-pressed': remember ? 'true' : 'false',
title: remember ? t('下次打开回到这个目录（点击关闭）') : t('记住当前目录，下次打开直接回到这里'),
onClick: toggleRemember,
},
t('记住路径'),
),
),
h(
'div',
{ className: 'dshcv-scroll', style: { padding: '6px 8px' } },
state.status === 'loading' ? h('div', { className: 'dshcv-empty' }, t('读取中…')) : null,
state.status === 'failed' ? h('div', { className: 'dshcv-empty' }, state.error) : null,
state.status === 'ready' && !state.entries.length ? h('div', { className: 'dshcv-empty' }, t('空目录')) : null,
state.entries.map((entry) =>
h(
'button',
{
key: entry.name,
type: 'button',
className: 'dshcv-row',
onClick: () => {
if (entry.dir) load(joinPath(state.path, entry.name));
else {
onOpen(joinPath(state.path, entry.name));
onClose();
}
},
},
fileIcon(fileKind(joinPath(state.path, entry.name)), entry.dir),
h('span', { className: 'dshcv-rowname' }, entry.name + (entry.dir ? '/' : '')),
),
),
),
);
}
const ownsKeyboard = (event, root) => {
if (!root) return false;
if (event.isComposing || event.keyCode === 229) return false;
const target = event.target;
if (target && target.isContentEditable) return false;
if (target && typeof target.closest === 'function') {
if (target.closest('input,textarea,select,[contenteditable="true"]')) return false;
}
if (typeof root.matches === 'function' && root.matches(':hover')) return true;
const active = document.activeElement;
return Boolean(active && root.contains(active));
};
const inlineMd = (text) => {
const nodes = [];
const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(~~[^~\n]+~~)|(\*[^*\n]+\*)|(!\[[^\]]*\]\([^)\s]+\))|(\[[^\]]+\]\((?:https?:|mailto:|#)[^\s)]+\))|(\\\([^)\n]*\\\))|(\\\[[^\]\n]*\\\])|(\$[^$\n]+\$)/g;
let last = 0;
let match;
while ((match = pattern.exec(text)) !== null) {
if (match.index > last) nodes.push(text.slice(last, match.index));
const token = match[0];
const key = 'i' + match.index;
if (token.startsWith('`')) nodes.push(h('code', { key }, token.slice(1, -1)));
else if (token.startsWith('**')) nodes.push(h('strong', { key }, token.slice(2, -2)));
else if (token.startsWith('~~')) nodes.push(h('del', { key }, token.slice(2, -2)));
else if (token.startsWith('![')) {
const image = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(token);
nodes.push(
h(
'span',
{ key, className: 'dshcv-imgchip', title: image ? image[2] : '' },
(image && image[1] ? image[1] : t('图片')) + ' · ' + (image ? image[2] : ''),
),
);
} else if (token.startsWith('*')) nodes.push(h('em', { key }, token.slice(1, -1)));
else if (token.startsWith('\\(') || token.startsWith('\\[')) {
nodes.push(h(MathTex, { key, tex: token.slice(2, -2), display: token.startsWith('\\[') }));
} else if (token.startsWith('$')) {
const tex = token.slice(1, -1);
if (isInlineMath(tex)) nodes.push(h(MathTex, { key, tex }));
else nodes.push(token);
} else {
const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
nodes.push(h('a', { key, href: link[2], target: '_blank', rel: 'noreferrer' }, link[1]));
}
last = match.index + token.length;
}
if (last < text.length) nodes.push(text.slice(last));
return nodes;
};
const parseMarkdown = (text) => {
const source = String(text || '').split('\n');
const blocks = [];
let paragraph = [];
let paragraphLine = 0;
let list = null;
let fence = null;
const push = (element, line) => blocks.push(React.cloneElement(element, { 'data-line': line }));
const flushParagraph = () => {
if (!paragraph.length) return;
push(h('p', { key: 'p' + blocks.length }, inlineMd(paragraph.join(' '))), paragraphLine);
paragraph = [];
};
const flushList = () => {
if (!list) return;
push(
h(
list.ordered ? 'ol' : 'ul',
{ key: 'l' + blocks.length },
list.items.map((item, index) =>
h(
'li',
{
key: index,
'data-line': item.line,
className: list.task ? 'dshcv-task' : undefined,
},
list.task ? h('span', { className: 'dshcv-check' }, item.checked ? '☑' : '☐') : null,
inlineMd(item.text),
),
),
),
list.line,
);
list = null;
};
const flushAll = () => {
flushParagraph();
flushList();
};
for (let index = 0; index < source.length; index += 1) {
const line = source[index];
const lineNo = index + 1;
if (fence) {
if (/^```/.test(line)) {
if (/^(math|latex|tex)$/i.test(fence.lang)) {
push(h(MathTex, { key: 'm' + blocks.length, tex: fence.lines.join('\n'), display: true }), fence.line);
} else {
push(h('pre', { key: 'c' + blocks.length }, h('code', null, fence.lines.join('\n'))), fence.line);
}
fence = null;
} else {
fence.lines.push(line);
}
continue;
}
const fenceStart = /^```(\w*)/.exec(line);
if (fenceStart) {
flushAll();
fence = { lang: fenceStart[1] || '', lines: [], line: lineNo };
continue;
}
if (!line.trim()) {
flushAll();
continue;
}
const mathBlock = readMathBlock(source, index);
if (mathBlock) {
flushAll();
push(h(MathTex, { key: 'm' + blocks.length, tex: mathBlock.tex, display: true }), mathBlock.line);
index = mathBlock.end;
continue;
}
const heading = /^(#{1,6})\s+(.*)$/.exec(line);
if (heading) {
flushAll();
push(h('h' + heading[1].length, { key: 'h' + blocks.length }, inlineMd(heading[2])), lineNo);
continue;
}
if (/^(\s*)(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
flushAll();
push(h('hr', { key: 'r' + blocks.length }), lineNo);
continue;
}
const quote = /^>\s?(.*)$/.exec(line);
if (quote) {
flushAll();
push(h('blockquote', { key: 'q' + blocks.length }, inlineMd(quote[1])), lineNo);
continue;
}
if (/^\s*\|.*\|\s*$/.test(line) && index + 1 < source.length && /^\s*\|?[\s:-]*-[\s|:-]*\|?\s*$/.test(source[index + 1])) {
flushAll();
const cells = (row) =>
row
.replace(/^\s*\|/, '')
.replace(/\|\s*$/, '')
.split('|')
.map((cell) => cell.trim());
const head = cells(line);
const rows = [];
const tableLine = lineNo;
let cursor = index + 2;
while (cursor < source.length && /^\s*\|.*\|\s*$/.test(source[cursor])) {
rows.push({ cells: cells(source[cursor]), line: cursor + 1 });
cursor += 1;
}
index = cursor - 1;
push(
h(
'table',
{ key: 'tb' + blocks.length, className: 'dshcv-mdtable' },
h('thead', null, h('tr', null, head.map((cell, column) => h('th', { key: 'th' + column }, inlineMd(cell))))),
h(
'tbody',
null,
rows.map((row, rowIndex) =>
h(
'tr',
{ key: 'tr' + rowIndex },
head.map((cell, column) => h('td', { key: 'td' + column }, inlineMd(row.cells[column] || ''))),
),
),
),
),
tableLine,
);
continue;
}
const task = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(line);
if (task) {
flushParagraph();
if (!list || list.ordered || !list.task) {
flushList();
list = { ordered: false, task: true, items: [], line: lineNo };
}
list.items.push({ text: task[2], line: lineNo, checked: task[1].toLowerCase() === 'x' });
continue;
}
const unordered = /^\s*[-*+]\s+(.*)$/.exec(line);
const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
if (unordered || ordered) {
flushParagraph();
const isOrdered = Boolean(ordered);
if (!list || list.ordered !== isOrdered) {
flushList();
list = { ordered: isOrdered, items: [], line: lineNo };
}
list.items.push({ text: (unordered || ordered)[1], line: lineNo });
continue;
}
flushList();
if (!paragraph.length) paragraphLine = lineNo;
paragraph.push(line.trim());
}
if (fence) {
if (/^(math|latex|tex)$/i.test(fence.lang)) {
push(h(MathTex, { key: 'm' + blocks.length, tex: fence.lines.join('\n'), display: true }), fence.line || source.length);
} else {
push(h('pre', { key: 'c' + blocks.length }, h('code', null, fence.lines.join('\n'))), fence.line || source.length);
}
}
flushAll();
return blocks;
};
const applyMarkdownHover = (blocks, from, to) => {
if (!from || !to) return blocks;
const spans = blocks.map((block, index) => {
const start = Number(block.props['data-line']) || 0;
const next = index + 1 < blocks.length ? Number(blocks[index + 1].props['data-line']) || 0 : 0;
return { start, end: next > start ? next - 1 : Infinity };
});
return blocks.map((block, index) => {
const span = spans[index];
const hit = span.start > 0 && from <= span.end && to >= span.start;
if (hit) return supportsCssHighlights() ? block : React.cloneElement(block, { className: (block.props.className ? block.props.className + ' ' : '') + 'dshcv-spot' });
return React.cloneElement(block, {
className: (block.props.className ? block.props.className + ' ' : '') + 'dshcv-dim',
});
});
};
const MarkdownBody = (props) => {
const blocks = React.useMemo(() => parseMarkdown(props.text), [props.text]);
const shown = React.useMemo(
() => applyMarkdownHover(blocks, props.hoverFrom, props.hoverTo),
[blocks, props.hoverFrom, props.hoverTo],
);
return h('div', { className: 'dshcv-md' }, shown);
};
const viewerButton = (props, ...children) =>
h('button', { type: 'button', className: 'dshcv-btn', ...props }, ...children);
const viewerMenuItem = (onClick, children, extra) =>
h('button', { type: 'button', className: 'dshcv-menuitem', onClick, ...extra }, ...children);
const SAVE_PATH = '/dsh-canvas/save';
const saveUrl = () => SAVE_PATH;
const fileUrl = () => '/dsh-canvas/file';
const mediaUrl = () => '/dsh-canvas/media';
const openExternalUrl = () => '/dsh-canvas/open-external';
const openExternally = async (sessionId, path) => {
if (!sessionId || !path) return false;
try {
const response = await fetch(openExternalUrl(), {
method: 'POST',
headers: { 'content-type': 'application/json' },
body: JSON.stringify({ sessionId, path }),
});
return Boolean(response && response.ok);
} catch (error) {
return false;
}
};
const LIMITS = { model: 64, design: 64, office: 32, pdf: 256, html: 16, sheet: 32, text: 16, video: 256, image: 64 };
const EDIT_LIMIT = { text: 4 };
const MB = 1024 * 1024;
const readFileInfo = async (sessionId, path, signal) => {
if (!sessionId) return null;
try {
const query = new URLSearchParams({ sessionId, path });
const response = await fetch(fileUrl() + '?' + query.toString(), { signal });
if (!response.ok) return null;
const body = await response.json();
if (!body || typeof body.size !== 'number') return null;
const info = { size: body.size, mtimeMs: Number(body.mtimeMs) || 0 };
if (info.mtimeMs) noteFileVersion(path, info.mtimeMs);
return info;
} catch {
return null;
}
};
const readFileSize = async (sessionId, path, signal) => {
const info = await readFileInfo(sessionId, path, signal);
return info ? info.size : null;
};
const MESH_CACHE_LIMIT = 96 * MB;
const MESH_CACHE_HARD_LIMIT = 128 * MB;
const MESH_CACHE_ITEM_LIMIT = 32 * MB;
const meshCache = new Map();
const meshCacheStats = { bytes: 0, entries: 0, hits: 0, misses: 0, evictions: 0, skipped: 0 };
const meshCacheBytesOf = (entry) =>
(entry.positions ? entry.positions.byteLength : 0) + (entry.colors ? entry.colors.byteLength : 0);
const meshCacheTouch = (key, entry) => {
meshCache.delete(key);
meshCache.set(key, entry);
};
const meshCacheEvict = (key) => {
const entry = meshCache.get(key);
if (!entry) return;
meshCacheStats.bytes -= entry.size || 0;
meshCacheStats.entries = meshCache.size - 1;
meshCache.delete(key);
meshCacheStats.evictions += 1;
};
const meshCacheClear = (reason) => {
if (!meshCache.size) return 0;
const released = meshCacheStats.bytes;
meshCache.clear();
meshCacheStats.bytes = 0;
meshCacheStats.entries = 0;
devlog('mesh-cache-clear', [reason || 'manual', 'bytes=' + released]);
return released;
};
const meshCacheGet = (key) => {
const entry = meshCache.get(key);
if (!entry) {
meshCacheStats.misses += 1;
return null;
}
meshCacheStats.hits += 1;
entry.lastUsed = Date.now();
meshCacheTouch(key, entry);
return entry;
};
const meshCacheSet = (key, value) => {
const size = (value.positions ? value.positions.byteLength : 0) + (value.colors ? value.colors.byteLength : 0);
if (!size || size > MESH_CACHE_ITEM_LIMIT) {
meshCacheStats.skipped += 1;
return false;
}
if (meshCache.has(key)) meshCacheEvict(key);
while (meshCache.size && meshCacheStats.bytes + size > MESH_CACHE_LIMIT) {
const oldest = meshCache.keys().next().value;
meshCacheEvict(oldest);
}
const entry = { key, size, positions: value.positions, colors: value.colors || null, lastUsed: Date.now() };
meshCache.set(key, entry);
meshCacheStats.bytes += size;
meshCacheStats.entries = meshCache.size;
return true;
};
const meshCacheReport = () => ({
entries: meshCache.size,
bytes: meshCacheStats.bytes,
limit: MESH_CACHE_LIMIT,
hardLimit: MESH_CACHE_HARD_LIMIT,
itemLimit: MESH_CACHE_ITEM_LIMIT,
hits: meshCacheStats.hits,
misses: meshCacheStats.misses,
evictions: meshCacheStats.evictions,
skipped: meshCacheStats.skipped,
});
const releaseMesh = (key) => meshCacheEvict(key);
const assertFits = async (sessionId, path, kind, signal) => {
const limit = (LIMITS[kind] || 32) * MB;
const size = await readFileSize(sessionId, path, signal);
if (size !== null && size > limit) {
throw new Error(
kind === 'video'
? t('视频 {size} MB，超过预览上限 {limit} MB；请先裁切，或用更低的码率重新导出。', { size: (size / MB).toFixed(1), limit: Math.round(limit / MB) })
: t('文件 {size} MB，超过预览上限 {limit} MB；请先转换或裁切后再看。', { size: (size / MB).toFixed(1), limit: Math.round(limit / MB) }),
);
}
return size;
};
const debugState = { on: false };
try {
debugState.on = localStorage.getItem('dsh.canvas.debug') === '1';
} catch {
}
const injectState = { on: true };
try {
injectState.on = localStorage.getItem('dsh.canvas.injectscript') !== '0';
} catch {
}
const injectScriptAllowed = () => injectState.on;
const toggleInjectScript = () => {
injectState.on = !injectState.on;
try {
localStorage.setItem('dsh.canvas.injectscript', injectState.on ? '1' : '0');
} catch {
}
notify();
};
const debugRender = () => debugState.on;
const toggleDebugRender = () => {
debugState.on = !debugState.on;
try {
localStorage.setItem('dsh.canvas.debug', debugState.on ? '1' : '0');
} catch {
}
notify();
};
const supportsCssHighlights = () =>
typeof CSS !== 'undefined' && Boolean(CSS.highlights) && typeof Highlight !== 'undefined';
const collectTextNodes = (host) => {
const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, null);
const entries = [];
let flat = '';
let node = walker.nextNode();
while (node) {
let line = 0;
let element = node.parentElement;
while (element && element !== host) {
if (element.dataset && element.dataset.line) {
line = Number(element.dataset.line) || 0;
break;
}
element = element.parentElement;
}
entries.push({ node, start: flat.length, length: (node.nodeValue || '').length, line });
flat += node.nodeValue || '';
node = walker.nextNode();
}
return { entries, flat };
};
const locateNeedle = (entries, needle, preferLine, fromIndex) => {
if (!needle) return null;
const matches = [];
for (const entry of entries) {
const text = entry.node.nodeValue || '';
let at = text.indexOf(needle);
while (at >= 0) {
matches.push({ entry, offset: at, line: entry.line });
at = text.indexOf(needle, at + 1);
if (matches.length > 200) break;
}
}
if (!matches.length) return null;
const usable = fromIndex === undefined ? matches : matches.filter((match) => match.entry.start >= fromIndex);
const pool = usable.length ? usable : matches;
let best = pool[0];
if (preferLine) {
let bestDistance = Infinity;
for (const match of pool) {
const distance = match.line ? Math.abs(match.line - preferLine) : 999;
if (distance < bestDistance) {
bestDistance = distance;
best = match;
}
}
}
return best;
};
const findQuoteRange = (host, quote, preferLine, endLine) => {
if (!host || !quote || typeof document === 'undefined') return null;
const wanted = String(quote)
.split('\n')
.map((line) => line.trim())
.filter(Boolean);
if (!wanted.length) return null;
const { entries } = collectTextNodes(host);
if (!entries.length) return null;
const firstNeedle = wanted[0].slice(0, 120);
const first = locateNeedle(entries, firstNeedle, preferLine);
if (!first) return null;
let last = first;
let lastNeedle = firstNeedle;
if (wanted.length > 1) {
const tail = wanted[wanted.length - 1].slice(-120);
const tailShort = tail.slice(0, 60);
const found = locateNeedle(entries, tail, endLine || preferLine, first.entry.start);
if (found) {
last = found;
lastNeedle = tail;
} else {
const fallback = locateNeedle(entries, tailShort, endLine || preferLine, first.entry.start);
if (fallback) {
last = fallback;
lastNeedle = tailShort;
}
}
}
const range = document.createRange();
try {
range.setStart(first.entry.node, first.offset);
range.setEnd(last.entry.node, Math.min(last.entry.length, last.offset + lastNeedle.length));
} catch {
return null;
}
return range;
};
const diffLines = (leftText, rightText, context) => {
const a = String(leftText == null ? '' : leftText).split('\n');
const b = String(rightText == null ? '' : rightText).split('\n');
let start = 0;
while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
let endA = a.length - 1;
let endB = b.length - 1;
while (endA >= start && endB >= start && a[endA] === b[endB]) {
endA -= 1;
endB -= 1;
}
const middleA = a.slice(start, endA + 1);
const middleB = b.slice(start, endB + 1);
const rows = [];
for (let index = 0; index < start; index += 1) rows.push({ type: 'same', text: a[index], left: index + 1, right: index + 1 });
if (middleA.length * middleB.length <= 400000) {
const width = middleB.length + 1;
const table = new Uint32Array((middleA.length + 1) * width);
for (let i = middleA.length - 1; i >= 0; i -= 1) {
for (let j = middleB.length - 1; j >= 0; j -= 1) {
table[i * width + j] =
middleA[i] === middleB[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
}
}
let i = 0;
let j = 0;
while (i < middleA.length && j < middleB.length) {
if (middleA[i] === middleB[j]) {
rows.push({ type: 'same', text: middleA[i], left: start + i + 1, right: start + j + 1 });
i += 1;
j += 1;
} else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
rows.push({ type: 'del', text: middleA[i], left: start + i + 1 });
i += 1;
} else {
rows.push({ type: 'add', text: middleB[j], right: start + j + 1 });
j += 1;
}
}
while (i < middleA.length) {
rows.push({ type: 'del', text: middleA[i], left: start + i + 1 });
i += 1;
}
while (j < middleB.length) {
rows.push({ type: 'add', text: middleB[j], right: start + j + 1 });
j += 1;
}
} else {
middleA.forEach((text, index) => rows.push({ type: 'del', text, left: start + index + 1 }));
middleB.forEach((text, index) => rows.push({ type: 'add', text, right: start + index + 1 }));
}
for (let index = endA + 1; index < a.length; index += 1) {
rows.push({ type: 'same', text: a[index], left: index + 1, right: index + (b.length - a.length) + 1 });
}
const keep = Math.max(1, Number(context) || 3);
const changed = rows.map((row, index) => (row.type === 'same' ? -1 : index)).filter((index) => index >= 0);
if (!changed.length) return { rows: [], added: 0, removed: 0, firstChange: 0 };
const first = Math.max(0, changed[0] - keep);
const last = Math.min(rows.length - 1, changed[changed.length - 1] + keep);
const trimmed = [];
let gap = false;
for (let index = first; index <= last; index += 1) {
const row = rows[index];
const near = changed.some((at) => Math.abs(at - index) <= keep);
if (row.type === 'same' && !near) {
if (!gap) trimmed.push({ type: 'gap', text: '…' });
gap = true;
continue;
}
gap = false;
trimmed.push(row);
}
return {
rows: trimmed,
added: rows.filter((row) => row.type === 'add').length,
removed: rows.filter((row) => row.type === 'del').length,
firstChange: changed[0] + 1,
};
};
const DiffView = (props) => {
const diff = React.useMemo(() => diffLines(props.left, props.right, 3), [props.left, props.right]);
return h(
'div',
{ className: 'dshcv-diff' },
h(
'div',
{ className: 'dshcv-difhead' },
h('span', null, props.title || t('差异')),
h('span', { className: 'dshcv-msg' }, '+' + diff.added + ' / -' + diff.removed),
h('span', { className: 'dshcv-spacer' }),
viewerButton( { onClick: props.onClose }, t('关闭')),
),
diff.rows.length
? h(
'div',
{ className: 'dshcv-diffbody' },
diff.rows.map((row, index) =>
h(
'div',
{ key: index, className: 'dshcv-difrow dshcv-dif-' + row.type },
h('span', { className: 'dshcv-difnum' }, row.type === 'add' ? '' : String(row.left || '')),
h('span', { className: 'dshcv-difnum' }, row.type === 'del' ? '' : String(row.right || '')),
h('span', { className: 'dshcv-difsign' }, row.type === 'add' ? '+' : row.type === 'del' ? '-' : row.type === 'gap' ? '⋯' : ' '),
h('span', { className: 'dshcv-diftext' }, row.text || ' '),
),
),
)
: h('div', { className: 'dshcv-msg', style: { padding: '10px 12px' } }, t('两边内容一致')),
);
};
function TextDoc(props) {
const { doc, sessionId } = props;
const [state, setState] = React.useState({ status: 'idle', text: '', absolutePath: '', version: undefined, size: 0, error: '' });
const [picked, setPicked] = React.useState(null);
const [editing, setEditing] = React.useState(false);
const [pageBudget, setPageBudget] = React.useState(12);
const hovered = useHoverMark(doc.path);
const hoverLines =
hovered && hovered.kind === 'text' && hovered.lines ? { from: hovered.lines[0], to: hovered.lines[1] } : null;
const [draft, setDraft] = React.useState('');
const [saving, setSaving] = React.useState(false);
const [message, setMessage] = React.useState('');
const [conflict, setConflict] = React.useState(null);
const [reloadTick, setReloadTick] = React.useState(0);
const [snapshots, setSnapshots] = React.useState([]);
const [baseline, setBaseline] = React.useState('');
const [diffState, setDiffState] = React.useState(null);
const [fontSize, setFontSize] = React.useState(() => {
const saved = Number(localStorage.getItem('dsh.canvas.fontsize'));
return saved >= 10 && saved <= 22 ? saved : 12;
});
const applyFontSize = (next) => {
const value = Math.max(10, Math.min(22, next));
setFontSize(value);
try {
localStorage.setItem('dsh.canvas.fontsize', String(value));
} catch {
}
};
const isMarkdown = doc.view === 'markdown';
const flowLangByExt = doc.view === 'text' ? flowLangOf(doc.path) : '';
const sniffedLang = React.useMemo(() => {
if (doc.view !== 'text' || state.status !== 'ready' || !state.text) return '';
return flowDetectLang(String(state.text).split('\n'), doc.path, flowReadLangOverride(doc.path)).lang;
}, [doc.view, doc.path, state.status, state.text]);
const flowLang = flowLangByExt || sniffedLang;
const codeLang = doc.view === 'text' ? sniffedLang || codeLangOf(doc.path) : '';
const [flowLines, setFlowLines] = React.useState(null);
const [flowLine, setFlowLine] = React.useState(0);
const [flowMode, setFlowMode] = React.useState(() => {
if (!flowLang) return false;
try {
return localStorage.getItem('dsh.canvas.codeview.' + pathKey(doc.path)) === 'flow';
} catch {
return false;
}
});
React.useEffect(() => {
if (!sniffedLang || flowMode) return;
try {
if (localStorage.getItem('dsh.canvas.codeview.' + pathKey(doc.path)) === 'flow') setFlowMode(true);
} catch {
}
}, [sniffedLang]);
React.useEffect(() => {
if (!flowLine) return undefined;
const timer = setTimeout(() => setFlowLine(0), 8000);
return () => clearTimeout(timer);
}, [flowLine]);
const [rendered, setRendered] = React.useState(isMarkdown);
const scrollRef = React.useRef(null);
const editorRef = React.useRef(null);
const anchorRef = React.useRef(null);
const lineHeightOf = (node) => {
if (!node || typeof window === 'undefined') return 19.2;
try {
const style = window.getComputedStyle(node);
const height = parseFloat(style.lineHeight);
if (height > 0) return height;
const size = parseFloat(style.fontSize);
return size > 0 ? size * 1.6 : 19.2;
} catch (error) {
return 19.2;
}
};
const rememberPosition = () => {
if (editing) {
const node = editorRef.current;
const max = node ? node.scrollHeight - node.clientHeight : 0;
anchorRef.current = {
line: node ? Math.round(node.scrollTop / lineHeightOf(node)) + 1 : 1,
ratio: max > 0 ? node.scrollTop / max : 0,
};
return;
}
const node = scrollRef.current;
if (!node) return;
const top = node.getBoundingClientRect().top;
const max = node.scrollHeight - node.clientHeight;
let line = 0;
const rows = node.querySelectorAll('[data-line]');
for (let index = 0; index < rows.length; index += 1) {
const row = rows[index];
if (row.getBoundingClientRect().bottom < top + 1) continue;
line = Number(row.getAttribute('data-line')) || 0;
break;
}
anchorRef.current = { line, ratio: max > 0 ? node.scrollTop / max : 0 };
};
React.useLayoutEffect(() => {
const anchor = anchorRef.current;
anchorRef.current = null;
if (!anchor) return;
if (editing) {
const node = editorRef.current;
if (!node) return;
if (anchor.line > 1) node.scrollTop = Math.max(0, (anchor.line - 1) * lineHeightOf(node));
else node.scrollTop = anchor.ratio * Math.max(0, node.scrollHeight - node.clientHeight);
return;
}
const node = scrollRef.current;
if (!node) return;
if (anchor.line) {
const rows = node.querySelectorAll('[data-line]');
let target = null;
for (let index = 0; index < rows.length; index += 1) {
const row = rows[index];
if ((Number(row.getAttribute('data-line')) || 0) >= anchor.line) {
target = row;
break;
}
}
if (target) {
node.scrollTop += target.getBoundingClientRect().top - node.getBoundingClientRect().top;
return;
}
}
node.scrollTop = anchor.ratio * Math.max(0, node.scrollHeight - node.clientHeight);
}, [editing, rendered, flowMode]);
React.useEffect(() => {
if (!sessionId) {
setState({ status: 'idle', text: '', absolutePath: '', version: undefined, error: '', truncated: false });
return undefined;
}
const controller = new AbortController();
let cancelled = false;
setState({ status: 'loading', text: '', absolutePath: '', version: undefined, error: '', truncated: false });
setEditing(false);
const load = async () => {
try {
const info = await readFileInfo(sessionId, doc.path, controller.signal);
const page = await readTextPages(sessionId, doc.path, controller.signal, pageBudget);
if (cancelled) return;
noteFileVersion(doc.path, page.version);
relocateMarks(doc.path, page.text, Number(page.version) || 0);
setState({
status: 'ready',
text: page.text,
absolutePath: page.absolutePath,
version: (info && info.mtimeMs) || page.version,
size: info ? Number(info.size) || 0 : 0,
error: '',
truncated: page.truncated,
});
} catch (error) {
if (cancelled) return;
setState({ status: 'failed', text: '', absolutePath: '', version: undefined, error: errText(error), truncated: false });
}
};
load();
return () => {
cancelled = true;
controller.abort();
};
}, [doc.path, sessionId, pageBudget, reloadTick]);
React.useEffect(() => {
if (!editing) return undefined;
const timer = setTimeout(() => {
setSnapshots((list) => {
if (!list.length || list[list.length - 1] !== draft) {
const next = list.concat([draft]);
return next.length > 24 ? next.slice(next.length - 24) : next;
}
return list;
});
}, 1200);
return () => clearTimeout(timer);
}, [draft, editing]);
React.useEffect(() => {
if (!message) return undefined;
const timer = setTimeout(() => setMessage(''), 3000);
return () => clearTimeout(timer);
}, [message]);
const codeLines = React.useMemo(
() => buildCodeLines(state.text, codeLang),
[state.text, codeLang],
);
const lineElements = React.useMemo(() => {
if (state.status !== 'ready') return [];
return state.text.split('\n');
}, [state]);
const [searchOpen, setSearchOpen] = React.useState(false);
const [searchQuery, setSearchQuery] = React.useState('');
const [searchIndex, setSearchIndex] = React.useState(-1);
const findHitLines = (lines, query) => {
const needle = String(query || '').trim().toLowerCase();
if (!needle) return [];
const hits = [];
for (let index = 0; index < lines.length; index += 1) {
if (lines[index] && lines[index].toLowerCase().includes(needle)) hits.push(index + 1);
if (hits.length >= 2000) break;
}
return hits;
};
const searchHits = React.useMemo(() => findHitLines(lineElements, searchQuery), [lineElements, searchQuery]);
const deferredQuery = React.useDeferredValue(searchQuery);
const deferredHits = React.useMemo(() => {
if (!deferredQuery.trim()) return searchHits;
return findHitLines(lineElements, deferredQuery);
}, [lineElements, deferredQuery, searchHits]);
const highlight = (line, query) => {
const needle = String(query || '').trim();
if (!needle || !line) return line || ' ';
const lower = line.toLowerCase();
const target = needle.toLowerCase();
const pieces = [];
let from = 0;
let at = lower.indexOf(target);
let guard = 0;
while (at >= 0 && guard < 200) {
if (at > from) pieces.push(line.slice(from, at));
pieces.push(h('mark', { key: 'm' + at + '-' + guard, className: 'dshcv-hit' }, line.slice(at, at + needle.length)));
from = at + needle.length;
at = lower.indexOf(target, from);
guard += 1;
}
if (from < line.length) pieces.push(line.slice(from));
return pieces.length ? pieces : line;
};
const hoverFrom = hoverLines ? hoverLines.from : 0;
const hoverTo = hoverLines ? hoverLines.to : 0;
const rows = React.useMemo(
() =>
lineElements.map((line, index) =>
h(
'div',
{
key: index,
className:
'dshcv-line' +
(deferredHits.includes(index + 1) ? ' dshcv-linehit' : '') +
(searchIndex >= 0 && deferredHits[searchIndex] === index + 1 ? ' dshcv-linehitcur' : '') +
(hoverFrom
? index + 1 >= hoverFrom && index + 1 <= hoverTo
? supportsCssHighlights()
? ''
: ' dshcv-spot'
: ' dshcv-dim'
: '') +
(flowLine === index + 1 ? ' dshcv-flowline' : ''),
'data-line': index + 1,
},
h('span', { className: 'dshcv-num' }, String(index + 1)),
h('span', { className: 'dshcv-text' + (codeLang ? ' dshcv-code' : '') },
codeLines && codeLines[index]
? codeLines[index].map(([text, cls], tokenIndex) =>
h('span', { key: tokenIndex, className: cls ? 'dshcv-tok dshcv-tok-' + cls : undefined }, text),
)
: highlight(line, deferredQuery),
),
),
),
[lineElements, deferredHits, searchIndex, deferredQuery, hoverFrom, hoverTo, flowLine],
);
const stepSearch = (delta) => {
if (!searchHits.length) return;
setSearchIndex((value) => {
const size = searchHits.length;
return (((Math.max(0, value) + delta) % size) + size) % size;
});
};
React.useEffect(() => {
if (searchIndex < 0 || !searchHits.length) return;
const line = searchHits[Math.min(searchIndex, searchHits.length - 1)];
const host = scrollRef.current;
const node = host && host.querySelector('[data-line="' + line + '"]');
if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'center' });
}, [searchIndex, searchHits]);
React.useEffect(() => {
if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return undefined;
CSS.highlights.delete('dshcv-hover');
const host = scrollRef.current;
const mark = hovered;
if (!host || !mark || mark.kind !== 'text' || !mark.quote) return undefined;
const range = findQuoteRange(host, mark.quote, mark.lines ? mark.lines[0] : 0);
if (range) {
CSS.highlights.set('dshcv-hover', new Highlight(range));
}
return () => {
try {
CSS.highlights.delete('dshcv-hover');
} catch {
}
};
}, [hovered && hovered.id, rendered]);
React.useEffect(() => {
const host = scrollRef.current;
if (!host || !hoverLines || (!followHoverOn() && !(hovered && hovered.focus))) return;
const node = host.querySelector('[data-line="' + hoverLines.from + '"]');
if (node && typeof node.scrollIntoView === 'function') {
node.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
}, [hovered && hovered.id, state.status]);
React.useEffect(() => {
const onKey = (event) => {
if (!ownsKeyboard(event, scrollRef.current)) return;
if ((event.ctrlKey || event.metaKey) && (event.key === 'f' || event.key === 'F')) {
event.preventDefault();
setSearchOpen(true);
return;
}
if (event.key === 'Escape' && searchOpen) {
setSearchOpen(false);
setSearchQuery('');
setSearchIndex(-1);
}
};
window.addEventListener('keydown', onKey, true);
return () => window.removeEventListener('keydown', onKey, true);
}, [searchOpen]);
const clampNode = (node) => {
let element = node && node.nodeType === 3 ? node.parentElement : node;
while (element && !(element.dataset && element.dataset.line)) element = element.parentElement;
return element && element.dataset && element.dataset.line ? element : null;
};
const onMouseUp = () => {
if (editing) return;
const selection = window.getSelection();
if (!selection || selection.isCollapsed || !selection.rangeCount) {
setPicked(null);
return;
}
const range = selection.getRangeAt(0);
const host = scrollRef.current;
if (!host || !host.contains(range.commonAncestorContainer)) return;
const startElement = clampNode(range.startContainer);
const endElement = clampNode(range.endContainer);
if (!startElement || !endElement) return;
const mathSource = (node) => {
let element = node && node.nodeType === 3 ? node.parentElement : node;
while (element && !(element.dataset && element.dataset.tex)) element = element.parentElement;
return element && element.dataset ? String(element.dataset.tex || '') : '';
};
const quote =
mathSource(range.startContainer) || mathSource(range.endContainer) || String(selection.toString());
if (!quote.trim()) {
setPicked(null);
return;
}
const rect = range.getBoundingClientRect();
setPicked({
startLine: Number(startElement.dataset.line),
endLine: Number(endElement.dataset.line),
quote,
top: Math.max(8, rect.top),
left: Math.min(window.innerWidth - 90, Math.max(46, rect.left + rect.width / 2)),
});
};
const commit = () => {
if (!picked) return;
const context = (() => {
const source = state.text || '';
const rows = source.split('\n');
const startLine = Math.max(0, picked.startLine - 1);
const offset = rows.slice(0, startLine).reduce((sum, row) => sum + row.length + 1, 0);
const block = rows.slice(startLine, picked.endLine).join('\n');
return {
before: source.slice(Math.max(0, offset - 24), offset),
after: source.slice(offset + block.length, offset + block.length + 24),
};
})();
const number = addTextMark(doc.path, picked.startLine, picked.endLine, picked.quote, context);
if (number) setMessage(t('已标注为 #{number}', { number }));
setPicked(null);
try {
window.getSelection().removeAllRanges();
} catch {
}
};
const beginEdit = () => {
const editable = (EDIT_LIMIT[fileKind(doc.path)] || 8) * MB;
if (state.size && state.size > editable) {
setMessage(
t('文件 {size} MB，超过可编辑上限 {limit} MB；可以只读查看，需要修改请用外部编辑器。', {
size: (state.size / MB).toFixed(1),
limit: Math.round(editable / MB),
}),
);
anchorRef.current = null;
return;
}
setDraft(state.text);
setBaseline(state.text);
setSnapshots([]);
setDiffState(null);
setEditing(true);
setRendered(false);
setPicked(null);
setMessage('');
};
const cancelEdit = () => {
setEditing(false);
setDraft('');
setDiffState(null);
setSnapshots([]);
setMessage('');
};
const switchFlowMode = (next, focusLine) => {
if (editing) cancelEdit();
if (next) {
rememberPosition();
const anchor = anchorRef.current;
const from = picked ? picked.startLine : anchor && anchor.line ? anchor.line : 0;
setFlowLines(from > 0 ? [from, picked ? picked.endLine : from] : null);
setPicked(null);
setFlowLine(0);
} else if (focusLine > 0) {
anchorRef.current = { line: focusLine, ratio: 0 };
setFlowLine(focusLine);
}
setFlowMode(next);
try {
localStorage.setItem('dsh.canvas.codeview.' + pathKey(doc.path), next ? 'flow' : 'code');
} catch {
}
};
const save = async (force) => {
if (!state.absolutePath) {
setMessage(t('未取得文件绝对路径，无法保存'));
return;
}
setSaving(true);
setConflict(null);
if (!state.version && !state.size) setMessage(t('缺少版本信息，本次保存无法检测外部改动'));
else setMessage(t('保存中…'));
try {
const response = await fetch(saveUrl(), {
method: 'POST',
mode: 'cors',
headers: { 'content-type': 'application/json' },
body: JSON.stringify({
sessionId,
path: doc.path,
absolutePath: state.absolutePath,
content: draft,
expectedMtime: state.version || 0,
expectedSize: state.size || 0,
force: force === true,
}),
});
const payload = await response.json().catch(() => ({}));
if (response.status === 409) {
setConflict({ mtimeMs: payload && payload.mtimeMs ? payload.mtimeMs : 0, size: payload && payload.size ? payload.size : 0 });
setMessage(t('文件已被外部修改'));
return;
}
if (!response.ok) throw new Error(payload && payload.error ? payload.error : 'HTTP ' + response.status);
const nextVersion = payload && payload.mtimeMs ? payload.mtimeMs : state.version;
noteFileVersion(doc.path, nextVersion);
setState(
Object.assign({}, state, {
text: draft,
version: nextVersion,
size: payload && payload.size ? payload.size : state.size,
}),
);
rememberPosition();
setEditing(false);
setMessage(t('已保存'));
} catch (error) {
setMessage(netText(error, t('保存')));
} finally {
setSaving(false);
}
};
const undoDraft = () => {
setSnapshots((list) => {
if (!list.length) {
setDraft(baseline);
return list;
}
const next = list.slice(0, list.length - 1);
setDraft(next.length ? next[next.length - 1] : baseline);
return next;
});
};
const compareWithBaseline = () => {
setDiffState({ left: baseline, right: draft, title: t('与打开时的内容对比') });
};
const compareWithDisk = async () => {
try {
const page = await readTextPages(sessionId, doc.path, undefined, pageBudget);
setDiffState({ left: page.text || '', right: draft, title: t('磁盘内容 ← → 我的修改') });
} catch (error) {
setMessage(t('无法读取磁盘内容：{error}', { error: errText(error) }));
}
};
const reloadFromDisk = () => {
setConflict(null);
rememberPosition();
setEditing(false);
setMessage(t('已重新读取'));
setReloadTick((value) => value + 1);
};
if (state.status === 'failed') {
const missing = /no entry|enoent|not found|does not exist|不存在|找不到/i.test(String(state.error || ''));
return h(
'div',
{ className: 'dshcv-empty' },
h('div', null, missing ? t('文件不存在或已被移动') : t('无法读取该文件')),
h('div', null, state.error || ''),
missing ? h('div', null, t('标签还指向旧位置；把它关掉即可，不会影响磁盘上的文件。')) : null,
h(
'div',
{ style: { display: 'flex', gap: 8, marginTop: 8, justifyContent: 'center' } },
viewerButton( { onClick: () => setReloadTick((value) => value + 1) }, t('重试')),
viewerButton( { onClick: () => closeDoc(doc.id) }, t('关闭标签')),
),
);
}
if (state.status !== 'ready') {
return h('div', { className: 'dshcv-empty' }, h('div', null, state.status === 'loading' ? t('读取中…') : state.error || '……'));
}
const toolbar = h(
'div',
{ className: 'dshcv-tools' },
flowLang
? h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'aria-pressed': flowMode ? 'true' : 'false',
onClick: () => switchFlowMode(!flowMode),
},
flowMode ? t('源代码') : t('流程图'),
)
: null,
viewerButton(
{
onClick: () => {
rememberPosition();
if (editing) cancelEdit();
else beginEdit();
},
},
editing ? t('退出编辑') : t('编辑'),
),
isMarkdown
? viewerButton(
{
title: rendered ? t('显示 Markdown 原文') : t('显示渲染结果'),
onMouseDown: (event) => event.preventDefault(),
onClick: () => {
rememberPosition();
setRendered(!rendered);
},
},
rendered ? t('原文') : t('渲染'),
)
: null,
h('span', { className: 'dshcv-spacer' }),
searchOpen
? h(
'span',
{ className: 'dshcv-search' },
h('input', {
type: 'search',
className: 'dshcv-searchinput',
value: searchQuery,
placeholder: t('查找…'),
onChange: (event) => {
setSearchQuery(event.target.value);
setSearchIndex(0);
},
onKeyDown: (event) => {
if (event.key !== 'Enter') return;
event.preventDefault();
stepSearch(event.shiftKey ? -1 : 1);
},
}),
viewerButton(
{
'data-kind': 'quiet',
'data-icon': '1',
disabled: !searchHits.length,
title: t('上一个匹配（Shift+Enter）'),
onClick: () => stepSearch(-1),
},
'‹',
),
h(
'span',
{ className: 'dshcv-msg' },
searchHits.length ? Math.max(0, searchIndex) + 1 + '/' + searchHits.length : t('无匹配'),
),
viewerButton(
{
'data-kind': 'quiet',
'data-icon': '1',
disabled: !searchHits.length,
title: t('下一个匹配（Enter）'),
onClick: () => stepSearch(1),
},
'›',
),
)
: null,
state.truncated
? viewerButton(
{
title: t('文件超过一次读取量，点击继续加载'),
onClick: () => setPageBudget((value) => value + 12),
},
t('已截断 · 继续加载'),
)
: null,
message ? h('span', { className: 'dshcv-msg' }, message) : null,
editing
? viewerButton(
{ 'data-kind': 'quiet', title: t('回到上一个快照'), onClick: undoDraft },
t('撤销'),
)
: null,
editing && draft !== baseline
? viewerButton(
{ 'data-kind': 'quiet', title: t('丢弃修改，恢复打开时的内容'), onClick: () => setDraft(baseline) },
t('回滚'),
)
: null,
editing
? viewerButton(
{ className: 'dshcv-btn dshcv-opt', 'data-kind': 'quiet', title: t('与打开时的内容逐行对比'), onClick: compareWithBaseline },
t('对比'),
)
: null,
editing
? viewerButton(
{ 'data-kind': 'primary', disabled: saving, onClick: () => save(false)  },
saving ? t('保存中…') : t('保存'),
)
: null,
);
const toolbarWithBanner = conflict
? h(
React.Fragment,
null,
toolbar,
h(
'div',
{ className: 'dshcv-conflict' },
h(
'span',
null,
t('文件已被外部修改{size}，直接保存会覆盖对方的改动。', { size: conflict.size ? t('（磁盘上 {bytes} 字节）', { bytes: conflict.size.toLocaleString() }) : '' }),
),
viewerButton( { 'data-kind': 'primary', disabled: saving, onClick: () => save(true) }, '仍然覆盖'),
viewerButton( { onClick: compareWithDisk }, t('查看差异')),
viewerButton( { onClick: reloadFromDisk }, t('放弃我的修改并重读')),
),
)
: toolbar;
const pickButton = picked
? viewerButton(
{
className: 'dshcv-btn dshcv-pick',
'data-kind': 'primary',
style: { top: picked.top, left: picked.left },
onMouseDown: (event) => event.preventDefault(),
onClick: commit,
},
t('标记 {range}', { range: picked.startLine === picked.endLine ? t('第 {line} 行', { line: picked.startLine }) : t('第 {from}-{to} 行', { from: picked.startLine, to: picked.endLine }) }),
)
: null;
if (flowMode && flowLang) {
return h(CodeFlowDoc, {
doc,
sessionId,
lang: flowLang,
focusLines: flowLines,
onBackToSource: () => switchFlowMode(false),
onOpenSource: (line) => switchFlowMode(false, line),
});
}
if (diffState) {
return h(
React.Fragment,
null,
toolbarWithBanner,
h(DiffView, {
left: diffState.left,
right: diffState.right,
title: diffState.title,
onClose: () => setDiffState(null),
}),
);
}
if (isMarkdown && rendered && !editing) {
return h(
React.Fragment,
null,
toolbarWithBanner,
h(
'div',
{ className: 'dshcv-scroll', ref: scrollRef, onMouseUp: onMouseUp, style: { '--dshcv-text-size': fontSize + 'px' } },
h(MarkdownBody, { text: state.text, hoverFrom: hoverLines && hoverLines.from, hoverTo: hoverLines && hoverLines.to }),
),
pickButton,
);
}
if (editing) {
return h(
React.Fragment,
null,
toolbarWithBanner,
h('textarea', {
ref: editorRef,
className: 'dshcv-editor',
value: draft,
spellCheck: false,
onChange: (event) => setDraft(event.target.value),
onKeyDown: (event) => {
if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
event.preventDefault();
save();
}
},
}),
);
}
return h(
React.Fragment,
null,
toolbarWithBanner,
h(
'div',
{ className: 'dshcv-scroll', ref: scrollRef, onMouseUp: onMouseUp, style: { '--dshcv-text-size': fontSize + 'px' } },
h('div', { className: 'dshcv-code' }, rows),
),
picked
? pickButton
: null,
);
}
const railScope = { mode: 'all' };
try {
const savedScope = localStorage.getItem('dsh.canvas.railscope');
if (savedScope === 'all' || savedScope === 'active') railScope.mode = savedScope;
} catch {
}
const setRailScope = (mode) => {
railScope.mode = mode === 'active' ? 'active' : 'all';
try {
localStorage.setItem('dsh.canvas.railscope', railScope.mode);
} catch {
}
notify();
};
let flashTimer = 0;
const flash = (text) => {
store.flash = String(text || '');
notify();
clearTimeout(flashTimer);
flashTimer = setTimeout(() => {
store.flash = '';
notify();
}, 1800);
};
const flashLong = (text) => {
store.flash = String(text || '');
notify();
clearTimeout(flashTimer);
flashTimer = setTimeout(() => {
store.flash = '';
notify();
}, 4000);
};
const copyText = (text, label) => {
const value = String(text == null ? '' : text);
const fallback = () => {
const area = document.createElement('textarea');
area.value = value;
area.style.position = 'fixed';
area.style.opacity = '0';
document.body.appendChild(area);
area.select();
try {
document.execCommand('copy');
} catch {
}
document.body.removeChild(area);
};
if (navigator.clipboard && navigator.clipboard.writeText) {
navigator.clipboard
.writeText(value)
.then(() => flash(label || t('已复制')))
.catch(() => {
fallback();
flash(label || t('已复制'));
});
return;
}
fallback();
flash(label || t('已复制'));
};
const copyMark = (mark) => copyText(markToBlock(mark), t('已复制第 {n} 条', { n: mark.n }));
const defaultTemplates = () => [t('这段太啰嗦，请精简'), t('改成主动语态'), t('术语前后不一致，请统一'), t('补上异常分支')];
const loadTemplates = () => {
try {
const raw = localStorage.getItem('dsh.canvas.templates');
if (raw) {
const parsed = JSON.parse(raw);
if (Array.isArray(parsed)) return parsed.filter((item) => typeof item === 'string' && item.trim()).slice(0, 30);
}
} catch {
}
return [];
};
const saveTemplates = (list) => {
store.templates = list;
try {
localStorage.setItem('dsh.canvas.templates', JSON.stringify(list));
} catch {
}
notify();
};
store.templates = loadTemplates();
const TEMPLATE_MENU_WIDTH = 264;
const TEMPLATE_MENU_MAX = 220;
const TEMPLATE_MENU_MIN = 96;
const placeTemplateMenu = (geometry) => {
const { trigger, wrapper, rail } = geometry || {};
const margin = 8;
if (!trigger) return { top: 6, left: 0, maxHeight: TEMPLATE_MENU_MAX };
const originTop = wrapper ? wrapper.top : 0;
const originLeft = wrapper ? wrapper.left : 0;
const bounds = rail || null;
const spaceBelow = bounds ? bounds.bottom - trigger.bottom - margin : TEMPLATE_MENU_MAX + margin;
const spaceAbove = bounds ? trigger.top - bounds.top - margin : TEMPLATE_MENU_MAX + margin;
const below = spaceBelow >= TEMPLATE_MENU_MAX || spaceBelow >= spaceAbove;
const room = Math.max(TEMPLATE_MENU_MIN, below ? spaceBelow : spaceAbove);
const maxHeight = Math.min(TEMPLATE_MENU_MAX, room);
const railTop = bounds ? bounds.top - originTop : 0;
const wanted = below ? trigger.bottom - originTop + 6 : trigger.top - originTop - 6 - maxHeight;
const top = Math.max(railTop, wanted);
const right = bounds ? bounds.right - originLeft - margin : trigger.left - originLeft + TEMPLATE_MENU_WIDTH;
const left = Math.max(0, Math.min(trigger.left - originLeft, right - TEMPLATE_MENU_WIDTH));
return { top, left, maxHeight };
};
function MarksRail(props) {
useVersion();
useHoverVersion();
const [query, setQuery] = React.useState('');
const [menuFor, setMenuFor] = React.useState(null);
const [menuAt, setMenuAt] = React.useState(null);
React.useEffect(() => {
if (!menuFor) return undefined;
const onKey = (event) => {
if (event.key === 'Escape') setMenuFor(null);
};
const onDown = (event) => {
const target = event.target;
if (target && target.closest && target.closest('[data-menu-trigger]')) return;
setMenuFor(null);
};
window.addEventListener('keydown', onKey);
window.addEventListener('pointerdown', onDown);
return () => {
window.removeEventListener('keydown', onKey);
window.removeEventListener('pointerdown', onDown);
};
}, [menuFor]);
if (!store.marks.length) return null;
const splitNow = splitState();
const focusedDoc = splitNow.on && store.splitFocus === 'b' ? secondDoc() : store.docs.find((doc) => doc.id === store.activeId);
const activeDoc = focusedDoc || store.docs.find((doc) => doc.id === store.activeId);
const activePath = activeDoc ? activeDoc.path : '';
const activeCount = activePath ? store.marks.filter((mark) => sameFile(mark.path, activePath)).length : 0;
const needle = query.trim().toLowerCase();
const visible = store.marks
.filter((mark) => (railScope.mode === 'active' && activePath ? sameFile(mark.path, activePath) : true))
.filter((mark) => {
if (!needle) return true;
const haystack = (mark.path + ' ' + (mark.quote || '') + ' ' + (mark.note || '') + ' ' + (mark.label || '') + ' ' + markWhere(mark)).toLowerCase();
return haystack.includes(needle);
})
.sort((a, b) => a.n - b.n);
if (!visible.length) return null;
const groups = [];
for (const mark of visible) {
const key = pathKey(mark.path);
let group = groups.find((entry) => entry.key === key);
if (!group) {
group = { key, path: mark.path, marks: [] };
groups.push(group);
}
group.marks.push(mark);
}
const showGroupHeaders = groups.length > 1;
const renderMark = (mark) =>
h(
'div',
{
key: mark.id,
className:
'dshcv-mark' +
(store.hoverId === mark.id ? ' dshcv-markrow-on' : '') +
(mark.done ? ' dshcv-mark-done' : ''),
onMouseEnter: () => setHoverMark(mark.id),
onMouseLeave: () => setHoverMark(undefined),
tabIndex: 0,
onKeyDown: (event) => {
if (event.key === 'Delete' || event.key === 'Backspace') {
event.preventDefault();
removeMark(mark.id);
} else if (event.key === 'Enter') {
const note = event.currentTarget.querySelector('.dshcv-note');
if (note) {
event.preventDefault();
note.focus();
}
}
},
},
h(
'button',
{
type: 'button',
className: 'dshcv-badge' + (mark.done ? ' dshcv-badge-done' : ''),
title: mark.done ? t('已处理，点击撤销') : t('标记为已处理'),
onClick: () => toggleDone(mark.id),
},
mark.done ? '✓' : String(mark.n),
),
markStale(mark)
? h('span', { className: 'dshcv-stale', title: t('文件已改动，这条标注的位置可能已偏移') }, '⚠')
: mark.relocated
? h('span', { className: 'dshcv-stale', title: t('文件改动后已按上下文重新定位') }, '↻')
: null,
h(
'div',
{ className: 'dshcv-markbody' },
h(
'div',
{ className: 'dshcv-meta' },
showGroupHeaders
? markPlace(mark)
: [
h('span', { key: 'path', className: 'dshcv-mpath', title: mark.path }, shortenPath(mark.path)),
' · ',
markPlace(mark),
],
),
mark.quote ? h('div', { className: 'dshcv-quote' }, mark.quote.split('\n').slice(0, 3).join('\n')) : null,
h('input', {
className: 'dshcv-note',
placeholder: t('写修改意见，发送时按编号带上'),
value: mark.note || '',
onChange: (event) => setMarkNote(mark.id, event.target.value),
}),
h(
'div',
{ style: { position: 'relative', display: 'flex', gap: '6px', alignItems: 'center' } },
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': 'quiet',
title: t('插入常用意见'),
'data-menu-trigger': mark.id,
onClick: (event) => {
if (menuFor === mark.id) {
setMenuFor(null);
return;
}
const trigger = event && event.currentTarget ? event.currentTarget : null;
const rectOf = (node) =>
node && typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null;
const rail = trigger && typeof trigger.closest === 'function' ? trigger.closest('.dshcv-marks') : null;
setMenuAt(
placeTemplateMenu({
trigger: rectOf(trigger),
wrapper: rectOf(trigger && trigger.parentElement),
rail: rectOf(rail),
}),
);
setMenuFor(mark.id);
},
},
t('常用意见'),
),
menuFor === mark.id
? h(
'div',
{
className: 'dshcv-template-menu',
style: menuAt ? { top: menuAt.top, left: menuAt.left, maxHeight: menuAt.maxHeight } : undefined,
},
(mark.note || '').trim()
? h(
'button',
{
type: 'button',
className: 'dshcv-btn dshcv-template-save',
onClick: () => {
const current = (mark.note || '').trim();
if (!current) return;
saveTemplates((store.templates || defaultTemplates()).concat([current]).slice(-30));
setMenuFor(null);
},
},
t('＋ 把当前意见存为模板'),
)
: null,
(mark.note || '').trim() ? h('div', { className: 'dshcv-template-rule' }) : null,
h(
'div',
{ className: 'dshcv-template-list' },
(store.templates || defaultTemplates()).map((template, index) =>
h(
'div',
{ key: 'tpl' + index, className: 'dshcv-template-row' },
h(
'span',
{ className: 'dshcv-template-tag' },
t('已存'),
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn dshcv-template-pick',
title: template,
onClick: () => {
const current = (mark.note || '').trim();
setMarkNote(mark.id, current ? current + '；' + template : template);
setMenuFor(null);
},
},
template,
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn dshcv-template-remove',
'data-kind': 'quiet',
title: t('删除这条模板'),
onClick: () => saveTemplates((store.templates || defaultTemplates()).filter((item) => item !== template)),
},
'×',
),
),
),
),
)
: null,
),
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': 'quiet',
title: t('复制这一条的 Markdown'),
onClick: () => copyMark(mark),
},
'⧉',
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': 'quiet',
title: t('只把这一条发送到对话框'),
onClick: () => sendOneMark(mark),
},
'↗',
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': 'quiet',
title: t('删除标记'),
onClick: () => removeMark(mark.id),
},
'×',
),
);
return h(
'div',
{ className: 'dshcv-marks', style: props && props.style },
h(
'div',
{ className: 'dshcv-railhead' },
h(
'button',
{
type: 'button',
className: 'dshcv-chip',
'aria-pressed': railScope.mode === 'all' ? 'true' : 'false',
onClick: () => setRailScope('all'),
},
t('全部 {count}', { count: store.marks.length }),
),
activePath
? h(
'button',
{
type: 'button',
className: 'dshcv-chip',
'aria-pressed': railScope.mode === 'active' ? 'true' : 'false',
disabled: !activeCount,
title: activeCount ? t('只看当前文件的标注') : t('当前文件还没有标注'),
onClick: () => setRailScope('active'),
},
basename(activePath) + ' ' + activeCount,
)
: null,
h('input', {
type: 'search',
className: 'dshcv-searchinput',
value: query,
placeholder: t('搜索标注（跨文件）'),
style: { flex: '1 1 auto', minWidth: '80px' },
onChange: (event) => {
const value = event.target.value;
setQuery(value);
if (!value.trim()) {
setHits([]);
setHitIndex(0);
}
},
}),
),
...groups.map((group) =>
h(
React.Fragment,
{ key: group.key },
showGroupHeaders
? h(
'div',
{ className: 'dshcv-railgroup', title: group.path },
h('span', { key: 'path', className: 'dshcv-mpath' }, shortenPath(group.path, 40)),
t(' · {count} 条', { count: group.marks.length }),
)
: null,
group.marks.map((mark) => renderMark(mark)),
),
),
);
}
const unwrap = (result) => {
if (result && typeof result === 'object' && Object.prototype.hasOwnProperty.call(result, 'ok')) {
if (!result.ok) {
const error = result.error || {};
throw new Error(error.message || error.code || 'remote request failed');
}
return result.value;
}
return result;
};
const workspaceFiles = () => {
const files = ctxRef && ctxRef.get('remote:workspaceFiles');
return files && typeof files.read === 'function' ? files : null;
};
const workspaceRoots = new Map();
const workspaceRoot = async (sessionId, signal) => {
if (!sessionId) throw new Error('session is required to locate the workspace');
const cached = workspaceRoots.get(sessionId);
if (cached && Date.now() - cached.at < 4000) return cached.root;
const query = new URLSearchParams({ sessionId }).toString();
const response = await fetch('/dsh-canvas/root?' + query, { signal });
if (!response.ok) throw new Error('workspace root unavailable (HTTP ' + response.status + ')');
const body = await response.json();
if (!body || !body.root) throw new Error('workspace root unavailable');
let root = String(body.root).replace(/\\/g, '/').replace(/\/{2,}/g, '/');
if (root.length > 3) root = root.replace(/\/+$/, '');
workspaceRoots.set(sessionId, { root, at: Date.now() });
return root;
};
const workspaceLocation = (root, path) => {
const value = normalizePath(path);
if (!value || value === '.') return { path: root };
if (isAbsolutePath(value)) return { path: value };
return { path: String(root).replace(/\/+$/, '') + '/' + value };
};
const bytesOf = (value) => {
let data = value;
if (data && typeof data === 'object' && !(data instanceof Uint8Array) && 'data' in data) data = data.data;
if (data instanceof Uint8Array) return data;
if (data instanceof ArrayBuffer) return new Uint8Array(data);
if (Array.isArray(data)) return Uint8Array.from(data);
if (typeof data === 'string') {
try {
const binary = atob(data);
const out = new Uint8Array(binary.length);
for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
return out;
} catch {
return null;
}
}
return data;
};
const readTextPages = async (sessionId, path, signal, maxPages) => {
const files = workspaceFiles();
if (!files) throw new Error('workspaceFiles.read unavailable');
await assertFits(sessionId, path, fileKind(path), signal);
const location = workspaceLocation(await workspaceRoot(sessionId, signal), path);
let text = '';
let offset = 1;
let absolutePath = '';
let version;
let truncated = false;
const budget = Math.max(1, Number(maxPages) || 12);
for (let page = 0; page < budget; page += 1) {
const result = unwrap(await files.read(sessionId, location, { offset }, signal));
if (page === 0 && result) {
absolutePath = String(result.absolutePath || location.path || '');
version = result.version;
}
text += (text ? '\n' : '') + String(result && result.text ? result.text : '');
if (!result || result.eof) break;
if (page === budget - 1) truncated = true;
offset += Math.max(1, Number(result.lines) || 1000);
}
return { text, absolutePath, version: fileVersionOf(path) || version, truncated };
};
const readBytesFile = async (sessionId, path, signal) => {
const files = workspaceFiles();
if (!files || typeof files.readBytes !== 'function') throw new Error('workspaceFiles.readBytes unavailable');
await assertFits(sessionId, path, fileKind(path), signal);
const location = workspaceLocation(await workspaceRoot(sessionId, signal), path);
const result = unwrap(await files.readBytes(sessionId, location, {}, signal));
return bytesOf(result);
};
const mimeOf = (path) => {
const ext = (/\.([a-z0-9]+)$/i.exec(String(path || '')) || [, ''])[1].toLowerCase();
if (ext === 'svg') return 'image/svg+xml';
if (ext === 'png') return 'image/png';
if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
if (ext === 'gif') return 'image/gif';
if (ext === 'webp') return 'image/webp';
if (ext === 'bmp') return 'image/bmp';
if (ext === 'ico') return 'image/x-icon';
return 'application/octet-stream';
};
const MAX_IMAGE_PIXELS = 40 * 1000 * 1000;
const imagePixelSize = (bytes) => {
if (!bytes || bytes.length < 24) return null;
const view = new DataView(bytes.buffer ? bytes.buffer : bytes, bytes.byteOffset || 0, Math.min(bytes.byteLength || bytes.length, 32));
const byteAt = (index) => (bytes[index] === undefined ? 0 : bytes[index]);
if (byteAt(0) === 0x89 && byteAt(1) === 0x50 && byteAt(2) === 0x4e && byteAt(3) === 0x47) {
return { width: view.getUint32(16), height: view.getUint32(20) };
}
if (byteAt(0) === 0x47 && byteAt(1) === 0x49 && byteAt(2) === 0x46) {
return { width: byteAt(6) | (byteAt(7) << 8), height: byteAt(8) | (byteAt(9) << 8) };
}
if (byteAt(0) === 0x42 && byteAt(1) === 0x4d) {
return {
width: byteAt(18) | (byteAt(19) << 8) | (byteAt(20) << 16) | (byteAt(21) << 24),
height: Math.abs(byteAt(22) | (byteAt(23) << 8) | (byteAt(24) << 16) | (byteAt(25) << 24)),
};
}
if (byteAt(0) === 0x52 && byteAt(1) === 0x49 && byteAt(2) === 0x46 && byteAt(8) === 0x57) {
if (byteAt(12) === 0x56 && byteAt(13) === 0x50 && byteAt(14) === 0x38 && byteAt(15) === 0x58) {
return {
width: 1 + (byteAt(24) | (byteAt(25) << 8) | (byteAt(26) << 16)),
height: 1 + (byteAt(27) | (byteAt(28) << 8) | (byteAt(29) << 16)),
};
}
if (byteAt(12) === 0x56 && byteAt(13) === 0x50 && byteAt(14) === 0x38 && byteAt(15) === 0x4c) {
const bits = byteAt(21) | (byteAt(22) << 8) | (byteAt(23) << 16) | (byteAt(24) << 24);
return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
}
}
if (byteAt(0) === 0xff && byteAt(1) === 0xd8) {
const length = Math.min(bytes.byteLength || bytes.length, 64 * 1024);
let index = 2;
while (index + 9 < length) {
if (bytes[index] !== 0xff) {
index += 1;
continue;
}
const marker = bytes[index + 1];
if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
index += 2;
continue;
}
const segment = (bytes[index + 2] << 8) | bytes[index + 3];
if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
return {
height: (bytes[index + 5] << 8) | bytes[index + 6],
width: (bytes[index + 7] << 8) | bytes[index + 8],
};
}
if (segment < 2) return null;
index += 2 + segment;
}
}
return null;
};
const imageTooLarge = (bytes, path) => {
if (/\.svg$/i.test(String(path || ''))) return 0;
const size = imagePixelSize(bytes);
if (!size || !size.width || !size.height) return 0;
const pixels = size.width * size.height;
return pixels > MAX_IMAGE_PIXELS ? pixels : 0;
};
const PICKER_SCRIPT = [
'(function(){',
'var box=null,dwellEl=null,dwellTimer=null,spotEl=null,paused=false;',
'var origRaf=window.requestAnimationFrame,origCaf=window.cancelAnimationFrame,rafQueue=[],rafSeq=0;',
'window.requestAnimationFrame=function(cb){if(!paused)return origRaf.call(window,cb);rafSeq+=1;rafQueue.push({id:rafSeq,cb:cb});return rafSeq;};',
'window.cancelAnimationFrame=function(id){for(var i=0;i<rafQueue.length;i++){if(rafQueue[i].id===id){rafQueue.splice(i,1);return;}}return origCaf?origCaf.call(window,id):undefined;};',
'function releaseRaf(){var queue=rafQueue;rafQueue=[];for(var i=0;i<queue.length;i++){try{origRaf.call(window,queue[i].cb);}catch(e){}}}',
'function runOneRaf(){var next=rafQueue.shift();if(!next)return false;try{next.cb(performance.now());}catch(e){}return true;}',
'function overlay(){if(box)return box;box=document.createElement("div");',
'box.style.cssText="position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #2f6feb;background:rgba(47,111,235,.12);border-radius:2px;display:none";',
'document.documentElement.appendChild(box);return box;}',
'function hideBox(){if(box)box.style.display="none";}',
'function sel(el){if(el.id)return "#"+el.id;var parts=[];var node=el;var depth=0;',
'while(node&&node.nodeType===1&&depth<5){var p=node.tagName.toLowerCase();',
'var cls=(node.getAttribute("class")||"").trim().split(/\\s+/).filter(Boolean).slice(0,2);',
'if(cls.length)p+="."+cls.join(".");',
'var parent=node.parentElement;',
'if(parent){var same=[];var kids=parent.children;for(var i=0;i<kids.length;i++){if(kids[i].tagName===node.tagName)same.push(kids[i]);}if(same.length>1)p+=":nth-of-type("+(same.indexOf(node)+1)+")";}',
'parts.unshift(p);node=node.parentElement;depth++;}return parts.join(" > ");}',
'function clearSpot(){var marks=document.querySelectorAll("[data-dshcv-focus],[data-dshcv-path]");for(var i=0;i<marks.length;i++){marks[i].removeAttribute("data-dshcv-focus");marks[i].removeAttribute("data-dshcv-path");}spotEl=null;document.documentElement.removeAttribute("data-dshcv-spotlight");}',
'function markSpot(el){clearSpot();var node=el,first=true,guard=0;',
'while(node&&node.nodeType===1&&node!==document.documentElement&&guard<64){node.setAttribute(first?"data-dshcv-focus":"data-dshcv-path","");first=false;node=node.parentElement;guard++;}',
'document.documentElement.setAttribute("data-dshcv-spotlight","");spotEl=el;}',
'function anims(){try{return document.getAnimations?document.getAnimations():[];}catch(e){return [];}}',
'function svgRoots(){return document.querySelectorAll("svg");}',
'function smilCount(){try{return document.querySelectorAll("animate,animateMotion,animateTransform,animateColor,set").length;}catch(e){return 0;}}',
'function frozen(){if(paused)return true;try{if(anims().length)return false;}catch(e){}if(smilCount())return false;return true;}',
'function pauseAll(){var list=anims();for(var i=0;i<list.length;i++){try{list[i].pause();}catch(e){}}',
'var roots=svgRoots();for(var j=0;j<roots.length;j++){try{roots[j].pauseAnimations&&roots[j].pauseAnimations();}catch(e){}}paused=true;report();}',
'function resumeAll(){var list=anims();for(var i=0;i<list.length;i++){try{list[i].play();}catch(e){}}',
'var roots=svgRoots();for(var j=0;j<roots.length;j++){try{roots[j].unpauseAnimations&&roots[j].unpauseAnimations();}catch(e){}}paused=false;releaseRaf();hideBox();report();}',
'function seek(ms){var at=Math.max(0,Number(ms)||0);var list=anims();',
'for(var i=0;i<list.length;i++){try{var a=list[i],end=1e9;var t=a.effect&&a.effect.getComputedTiming?a.effect.getComputedTiming():null;if(t&&t.endTime)end=t.endTime;a.currentTime=Math.min(at,end);}catch(e){}}',
'var roots=svgRoots();for(var j=0;j<roots.length;j++){try{roots[j].setCurrentTime&&roots[j].setCurrentTime(at/1000);}catch(e){}}report();}',
'function stepFrame(dir){var delta=(dir||1)*16;var list=anims();',
'for(var i=0;i<list.length;i++){try{var a=list[i],d=Number(a.currentTime)||0;a.pause();a.currentTime=Math.max(0,d+delta);}catch(e){}}',
'var roots=svgRoots();for(var j=0;j<roots.length;j++){try{var root=roots[j];root.pauseAnimations&&root.pauseAnimations();',
'var now=root.getCurrentTime?root.getCurrentTime():0;root.setCurrentTime&&root.setCurrentTime(Math.max(0,now+delta/1000));}catch(e){}}',
'if((dir||1)>0)runOneRaf();paused=true;report();}',
'function report(){var list=anims(),duration=0,current=0;',
'for(var i=0;i<list.length;i++){try{var a=list[i];var t=a.effect&&a.effect.getComputedTiming?a.effect.getComputedTiming():null;',
'var end=t&&t.endTime?t.endTime:0;if(isFinite(end)&&end>duration)duration=end;var c=Number(a.currentTime)||0;if(isFinite(c)&&c>current)current=c;}catch(e){}}',
'parent.postMessage({source:"dshcv-anim",state:{paused:paused,duration:Math.round(duration),current:Math.round(current),count:list.length,raf:rafQueue.length}},"*");}',
'document.addEventListener("mousemove",function(e){var el=e.target;if(!el||el.nodeType!==1)return;',
'if(!frozen()){hideBox();dwellEl=el;if(spotEl||document.documentElement.hasAttribute("data-dshcv-spotlight"))clearSpot();return;}',
'var b=overlay();var r=el.getBoundingClientRect();b.style.display="block";b.style.left=r.left+"px";b.style.top=r.top+"px";b.style.width=r.width+"px";b.style.height=r.height+"px";',
'if(el!==dwellEl){dwellEl=el;clearSpot();clearTimeout(dwellTimer);dwellTimer=setTimeout(function(){if(dwellEl===el)markSpot(el);},500);}},true);',
'document.addEventListener("mouseleave",function(){dwellEl=null;clearTimeout(dwellTimer);clearSpot();hideBox();},true);',
'document.addEventListener("click",function(e){var el=e.target;if(!el||el.nodeType!==1)return;if(!frozen())return;e.preventDefault();e.stopPropagation();',
'var r=el.getBoundingClientRect();var text=(el.innerText||el.textContent||"").trim().slice(0,240);',
'parent.postMessage({source:"dshcv-picker",selector:sel(el),tag:el.tagName.toLowerCase(),text:text,rect:[Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)]},"*");},true);',
'document.addEventListener("keydown",function(e){var t=e.target;if(t&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName||"")))return;var step=e.shiftKey?100:16;',
'if(e.altKey&&(e.key==="s"||e.key==="S")){e.preventDefault();paused?resumeAll():pauseAll();}',
'else if(e.altKey&&(e.key==="a"||e.key==="A")){e.preventDefault();pauseAll();var t2=anims();var c=0;for(var i=0;i<t2.length;i++){try{c=Math.max(c,Number(t2[i].currentTime)||0);}catch(x){}}seek(c-step);}',
'else if(e.altKey&&(e.key==="d"||e.key==="D")){e.preventDefault();pauseAll();var u=anims();var d=0;for(var i=0;i<u.length;i++){try{d=Math.max(d,Number(u[i].currentTime)||0);}catch(x){}}seek(d+step);}',
'else if(e.key==="ArrowLeft"){e.preventDefault();pauseAll();var t3=anims();var c3=0;for(var i=0;i<t3.length;i++){try{c3=Math.max(c3,Number(t3[i].currentTime)||0);}catch(x){}}seek(c3-step);}',
'else if(e.key==="ArrowRight"){e.preventDefault();pauseAll();var u3=anims();var d3=0;for(var i=0;i<u3.length;i++){try{d3=Math.max(d3,Number(u3[i].currentTime)||0);}catch(x){}}seek(d3+step);}',
'else if(e.key==="p"||e.key==="P"){paused?resumeAll():pauseAll();}},true);',
'window.addEventListener("message",function(e){if(e.source!==window.parent)return;var d=e.data;if(!d||d.source!=="dshcv-cmd")return;',
'if(d.cmd==="pause")pauseAll();else if(d.cmd==="resume")resumeAll();else if(d.cmd==="seek")seek(d.time);',
'else if(d.cmd==="step")stepFrame(d.dir||1);',
'else if(d.cmd==="state")report();else if(d.cmd==="spot"){var spotTarget=null;if(d.selector){try{spotTarget=document.querySelector(d.selector);}catch(spotError){}}if(spotTarget){markSpot(spotTarget);}else{clearSpot();}}},false);',
'setTimeout(report,300);',
'})();',
].join('\n');
const SPOTLIGHT_CSS = [
'html[data-dshcv-spotlight] *{opacity:.45 !important;transition:opacity .18s cubic-bezier(.33,0,.2,1) !important}',
'html[data-dshcv-spotlight] [data-dshcv-path]{opacity:1 !important}',
'html[data-dshcv-spotlight] [data-dshcv-focus],html[data-dshcv-spotlight] [data-dshcv-focus] *{opacity:1 !important}',
'@media (prefers-reduced-motion: reduce){html[data-dshcv-spotlight] *{transition:none !important}}',
].join('\n');
const injectPicker = (html) => {
const style = '<style data-dshcv-spotlight>' + SPOTLIGHT_CSS + '</style>';
const tag = '<scr' + 'ipt>' + PICKER_SCRIPT + '</scr' + 'ipt>';
let next = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, style + '</head>') : style + html;
if (/<\/body>/i.test(next)) return next.replace(/<\/body>/i, tag + '</body>');
return next + tag;
};
function AnimBar(props) {
const { anim, onPause, onResume, onSeek, onStep } = props;
const finite = Number.isFinite(anim.duration) && anim.duration > 0 ? anim.duration : 0;
const span = Math.max(finite, Math.min(30000, Math.max(1000, anim.current || 0)));
const current = Math.min(Math.max(0, anim.current || 0), span);
const clamp = (value) => Math.min(span, Math.max(0, Math.round(value)));
const step = (delta) => {
if (onStep) {
onStep(delta > 0 ? 1 : -1);
return;
}
onSeek(clamp(current + delta));
};
const canBack = current > 0;
const canForward = Boolean(onStep) || current < span;
return h(
'div',
{ className: 'dshcv-tools' },
h(
'button',
{ type: 'button', className: 'dshcv-btn', title: t('暂停 / 继续（Alt+S）'), onClick: anim.paused ? onResume : onPause },
anim.paused ? t('继续') : t('暂停'),
),
anim.paused
? h('input', {
type: 'range',
className: 'dshcv-range',
min: 0,
max: span,
step: 16,
value: current,
onChange: (event) => onSeek(clamp(Number(event.target.value))),
})
: null,
h(
'span',
{ className: 'dshcv-msg', title: anim.paused ? t('定格中：悬停任意元素 0.5 秒，其余元素淡化') : t('Alt+S 暂停 / 继续') },
anim.paused
? t('{current} ms / {span} ms{raf}', { current: Math.round(current), span: Math.round(span), raf: anim.raf ? t(' · JS 帧 {raf}', { raf: anim.raf }) : '' })
: anim.count || anim.raf
? t('{count} 个动画{raf}', { count: anim.count || 0, raf: anim.raf ? t(' · JS 帧 {raf}', { raf: anim.raf }) : '' })
: t('无动画'),
),
injectScriptAllowed()
? null
: h('span', { className: 'dshcv-msg', title: t('按 ? 打开帮助可重新开启') }, t('标注脚本已禁用')),
anim.paused
? h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-icon': '1',
title: t('后退一帧（JS 帧无法回退）'),
disabled: !canBack,
onClick: () => step(-16),
},
'−',
)
: null,
anim.paused
? h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-icon': '1',
title: onStep ? t('前进一帧（含一个 JS 帧）') : t('前进一帧'),
disabled: !canForward,
onClick: () => step(16),
},
'+',
)
: null,
);
}
function HtmlDoc(props) {
const { doc, sessionId } = props;
const [state, setState] = React.useState({ status: 'idle', url: '', error: '' });
const [anim, setAnim] = React.useState({ paused: false, duration: 0, current: 0, count: 0 });
const frameRef = React.useRef(null);
const rootRef = React.useRef(null);
const pausedRef = React.useRef(false);
const post = (cmd, extra) => {
const frame = frameRef.current;
if (!frame || !frame.contentWindow) return;
frame.contentWindow.postMessage(Object.assign({ source: 'dshcv-cmd', cmd }, extra || {}), '*');
};
const hovered = useHoverMark(doc.path);
const hoverSelector = hovered && hovered.kind === 'element' ? hovered.selector || '' : '';
React.useEffect(() => {
if (state.status !== 'ready') return;
post('spot', { selector: hoverSelector });
}, [hoverSelector, state.status]);
React.useEffect(() => {
const onKey = (event) => {
if (!ownsKeyboard(event, rootRef.current)) return;
if (document.activeElement === frameRef.current) return;
if (event.altKey && (event.key === 's' || event.key === 'S')) {
event.preventDefault();
const next = !pausedRef.current;
pausedRef.current = next;
setAnim((previous) => Object.assign({}, previous, { paused: next }));
post(next ? 'pause' : 'resume');
return;
}
if (event.altKey && (event.key === 'a' || event.key === 'A' || event.key === 'd' || event.key === 'D')) {
event.preventDefault();
const forward = event.key === 'd' || event.key === 'D';
pausedRef.current = true;
setAnim((previous) => Object.assign({}, previous, { paused: true }));
post('step', { dir: forward ? 1 : -1 });
}
};
window.addEventListener('keydown', onKey, true);
return () => window.removeEventListener('keydown', onKey, true);
}, []);
React.useEffect(() => {
if (!sessionId) {
setState({ status: 'idle', url: '', error: t('等待会话…') });
return undefined;
}
const controller = new AbortController();
let cancelled = false;
let objectUrl = '';
setState({ status: 'loading', url: '', error: '' });
readTextPages(sessionId, doc.path, controller.signal)
.then(async (page) => {
let html = page.text;
if (!html) {
const bytes = await readBytesFile(sessionId, doc.path, controller.signal);
if (bytes) html = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}
if (cancelled) return;
objectUrl = createObjectUrl(
new Blob([injectScriptAllowed() ? injectPicker(html) : html], { type: 'text/html' }),
);
setState({ status: 'ready', url: objectUrl, error: '' });
})
.catch((error) => {
if (cancelled) return;
setState({ status: 'failed', url: '', error: errText(error) });
});
return () => {
cancelled = true;
controller.abort();
if (objectUrl) revokeObjectUrl(objectUrl);
};
}, [doc.path, sessionId]);
React.useEffect(() => {
const onMessage = (event) => {
const frame = frameRef.current;
if (!frame || event.source !== frame.contentWindow) return;
const data = event.data;
if (!data) return;
if (data.source === 'dshcv-anim' && data.state) {
pausedRef.current = Boolean(data.state.paused);
setAnim(data.state);
}
if (data.source !== 'dshcv-picker') return;
addMark({
kind: 'element',
path: doc.path,
selector: String(data.selector || ''),
quote: String(data.text || ''),
rect: Array.isArray(data.rect) ? data.rect : undefined,
});
};
window.addEventListener('message', onMessage);
return () => window.removeEventListener('message', onMessage);
}, [doc.path]);
React.useEffect(() => {
if (state.status !== 'ready' || !state.url) return undefined;
return () => {
const frame = frameRef.current;
if (!frame) return;
try {
post('pause');
} catch (error) {
}
try {
frame.src = 'about:blank';
} catch (error) {
}
};
}, [state.status, state.url]);
if (state.status === 'failed') {
return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法预览该 HTML')), h('div', null, state.error));
}
if (state.status !== 'ready') {
return h('div', { className: 'dshcv-empty' }, h('div', null, state.status === 'loading' ? t('渲染中…') : state.error || '……'));
}
return h(
'div',
{ ref: rootRef, style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
anim.count > 0
? h(AnimBar, {
anim,
onPause: () => post('pause'),
onResume: () => post('resume'),
onSeek: (time) => post('seek', { time }),
onStep: (dir) => post('step', { dir }),
})
: null,
h(
FitStage,
{ enabled: props.fit, designWidth: 1280 },
h('iframe', {
ref: frameRef,
src: state.url,
title: 'canvas html preview',
sandbox: 'allow-scripts',
onLoad: () => post('state'),
style: { flex: '1 1 auto', width: '100%', height: '100%', border: '0', background: '#fff' },
}),
),
);
}
const sanitizeSvg = (text) => {
const parsed = new DOMParser().parseFromString(String(text || ''), 'image/svg+xml');
if (!parsed || !parsed.documentElement || parsed.querySelector('parsererror')) return null;
const root = parsed.documentElement;
const dropTags = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'handler', 'audio', 'video'];
for (const tag of dropTags) {
for (const node of Array.from(root.getElementsByTagName(tag))) node.remove();
}
const allowedHref = (value) => {
const target = String(value || '').trim().toLowerCase();
return target === '' || target.startsWith('#') || target.startsWith('data:image/');
};
const executable = /(?:javascript|vbscript|data:text\/html)/i;
const rewrite = (node) => {
for (const attribute of Array.from(node.attributes || [])) {
const name = attribute.name.toLowerCase();
const value = String(attribute.value || '');
if (name.startsWith('on')) {
node.removeAttribute(attribute.name);
continue;
}
if ((name === 'href' || name === 'xlink:href' || name === 'src') && !allowedHref(value)) {
node.removeAttribute(attribute.name);
continue;
}
if (executable.test(value) && /^(href|xlink:href|src|style|values|to|from|attributeName)$/.test(name)) {
node.removeAttribute(attribute.name);
}
}
if (node.children && node.children.length) {
for (const child of Array.from(node.children)) {
const tag = String(child.localName || child.tagName || '').toLowerCase();
if (tag === 'set' || tag === 'animate') {
const target = String(child.getAttribute('attributeName') || '').toLowerCase();
if (!target || target.startsWith('on') || target === 'href' || target === 'xlink:href' || target === 'src') {
child.remove();
continue;
}
}
rewrite(child);
}
}
};
rewrite(root);
for (const style of Array.from(root.getElementsByTagName('style'))) {
const body = String(style.textContent || '');
if (/@import|url\s*\(\s*['"]?\s*(?:https?:|javascript:|data:text)/i.test(body)) style.remove();
}
return root.outerHTML;
};
const buildSvgDocument = (markup) =>
[
'<!doctype html><html><head><meta charset="utf-8">',
'<style>',
'html,body{height:100%;margin:0;background:transparent}',
'body{display:flex;align-items:center;justify-content:center;overflow:hidden}',
'svg{max-width:100%;max-height:100%}',
'</style></head><body>',
markup,
'</body></html>',
].join('');
function SvgDoc(props) {
const { doc, sessionId } = props;
const [state, setState] = React.useState({ status: 'idle', url: '', error: '' });
const [anim, setAnim] = React.useState({ paused: false, duration: 0, current: 0, count: 0 });
const [picker, setPicker] = React.useState('waiting');
const frameRef = React.useRef(null);
const rootRef = React.useRef(null);
const pausedRef = React.useRef(false);
const post = (cmd, extra) => {
const frame = frameRef.current;
if (!frame || !frame.contentWindow) return;
frame.contentWindow.postMessage(Object.assign({ source: 'dshcv-cmd', cmd }, extra || {}), '*');
};
const hovered = useHoverMark(doc.path);
const hoverSelector = hovered && hovered.kind === 'layer' ? hovered.selector || '' : '';
React.useEffect(() => {
if (state.status !== 'ready') return;
post('spot', { selector: hoverSelector });
}, [hoverSelector, state.status]);
React.useEffect(() => {
if (!sessionId) {
setState({ status: 'idle', url: '', error: t('等待会话…') });
return undefined;
}
const controller = new AbortController();
let cancelled = false;
let objectUrl = '';
readTextPages(sessionId, doc.path, controller.signal)
.then(async (page) => {
let text = page.text;
if (!text) {
const bytes = await readBytesFile(sessionId, doc.path, controller.signal);
if (bytes) text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}
if (cancelled) return;
const markup = sanitizeSvg(text);
if (!markup) {
setState({ status: 'failed', url: '', error: t('无法解析 SVG') });
return;
}
const html = buildSvgDocument(markup);
objectUrl = createObjectUrl(
new Blob([injectScriptAllowed() ? injectPicker(html) : html], { type: 'text/html' }),
);
setState({ status: 'ready', url: objectUrl, error: '' });
})
.catch((error) => {
if (cancelled) return;
setState({ status: 'failed', url: '', error: errText(error) });
});
return () => {
cancelled = true;
controller.abort();
if (objectUrl) revokeObjectUrl(objectUrl);
};
}, [doc.path, sessionId]);
React.useEffect(() => {
const onMessage = (event) => {
const frame = frameRef.current;
if (!frame || event.source !== frame.contentWindow) return;
const data = event.data;
if (!data) return;
if (data.source === 'dshcv-anim' && data.state) {
setPicker('ready');
pausedRef.current = Boolean(data.state.paused);
setAnim(data.state);
return;
}
if (data.source !== 'dshcv-picker') return;
const target = String(data.selector || '');
if (!target) return;
addMark({ kind: 'layer', path: doc.path, selector: target, quote: String(data.tag || '') });
};
window.addEventListener('message', onMessage);
return () => window.removeEventListener('message', onMessage);
}, [doc.path]);
React.useEffect(() => {
const onKey = (event) => {
if (!ownsKeyboard(event, rootRef.current)) return;
if (event.altKey && (event.key === 's' || event.key === 'S')) {
event.preventDefault();
post(pausedRef.current ? 'resume' : 'pause');
return;
}
if (event.altKey && (event.key === 'a' || event.key === 'A' || event.key === 'd' || event.key === 'D')) {
event.preventDefault();
const forward = event.key === 'd' || event.key === 'D';
post('pause');
post('step', { dir: forward ? 1 : -1 });
}
};
window.addEventListener('keydown', onKey, true);
return () => window.removeEventListener('keydown', onKey, true);
}, []);
React.useEffect(() => {
if (state.status !== 'ready') return undefined;
const timer = setTimeout(() => {
setPicker((now) => (now === 'waiting' ? 'missing' : now));
}, 1500);
return () => clearTimeout(timer);
}, [state.status]);
if (state.status === 'failed') {
return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法预览该 SVG')), h('div', null, state.error));
}
if (state.status !== 'ready') {
return h('div', { className: 'dshcv-empty' }, h('div', null, state.status === 'loading' ? t('解析中…') : '……'));
}
return h(
'div',
{ ref: rootRef, style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
anim.count > 0
? h(AnimBar, {
anim,
onPause: () => post('pause'),
onResume: () => post('resume'),
onSeek: (time) => post('seek', { time }),
onStep: (dir) => post('step', { dir }),
})
: null,
picker === 'missing'
? h(
'div',
{ className: 'dshcv-msg', style: { padding: '4px 2px 8px' } },
t('选择器未注入：右上角菜单里的「注入脚本」开关是关闭状态，打开后悬停元素才能选中。'),
)
: null,
h('iframe', {
ref: frameRef,
src: state.url,
title: 'canvas svg preview',
sandbox: 'allow-scripts',
onLoad: () => post('state'),
style: { flex: '1 1 auto', minHeight: 0, width: '100%', border: '0', background: 'transparent' },
}),
);
}
const yieldFrame = () => new Promise((resolve) => setTimeout(resolve, 0));
const checkAbort = (options) => {
if (options && options.signal && options.signal.aborted) throw new Error(t('已取消'));
};
const reportProgress = (options, fraction) => {
if (options && typeof options.onProgress === 'function') options.onProgress(Math.max(0, Math.min(1, fraction)));
};
const openZip = async (bytes) => {
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
let eocd = -1;
const floor = Math.max(0, bytes.length - 66000);
for (let index = bytes.length - 22; index >= floor; index -= 1) {
if (view.getUint32(index, true) === 0x06054b50) {
eocd = index;
break;
}
}
if (eocd < 0) throw new Error(t('不是有效的 zip 容器'));
const count = view.getUint16(eocd + 10, true);
let cursor = view.getUint32(eocd + 16, true);
const entries = [];
for (let index = 0; index < count; index += 1) {
if (view.getUint32(cursor, true) !== 0x02014b50) break;
const method = view.getUint16(cursor + 10, true);
const compressed = view.getUint32(cursor + 20, true);
const nameLength = view.getUint16(cursor + 28, true);
const extraLength = view.getUint16(cursor + 30, true);
const commentLength = view.getUint16(cursor + 32, true);
const offset = view.getUint32(cursor + 42, true);
const name = new TextDecoder().decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
entries.push({ name, method, compressed, offset });
cursor += 46 + nameLength + extraLength + commentLength;
}
const read = async (entry) => {
const nameLength = view.getUint16(entry.offset + 26, true);
const extraLength = view.getUint16(entry.offset + 28, true);
const dataStart = entry.offset + 30 + nameLength + extraLength;
const data = bytes.subarray(dataStart, dataStart + entry.compressed);
if (entry.method === 0) return data;
if (typeof DecompressionStream !== 'function') throw new Error(t('当前运行时不支持解压 zip'));
const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
return new Uint8Array(await new Response(stream).arrayBuffer());
};
const text = async (name) => {
const entry = entries.find((candidate) => candidate.name === name);
if (!entry) return '';
return new TextDecoder('utf-8', { fatal: false }).decode(await read(entry));
};
return { entries, read, text };
};
const parseXml = (source) => new DOMParser().parseFromString(String(source || ''), 'application/xml');
const xmlText = (node) => (node ? node.textContent || '' : '');
const docxToParagraphs = (xml) => {
const doc = parseXml(xml);
return Array.from(doc.getElementsByTagName('w:p')).map((paragraph) => {
const pieces = Array.from(paragraph.getElementsByTagName('w:t')).map(xmlText);
const tabs = paragraph.getElementsByTagName('w:tab').length;
return pieces.join('') + (tabs ? '\t'.repeat(tabs) : '');
});
};
const pptxToSlides = (zip) =>
zip.entries
.map((entry) => entry.name)
.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
.sort((left, right) => Number(left.replace(/\D+/g, '')) - Number(right.replace(/\D+/g, '')));
const columnIndex = (reference) => {
const letters = String(reference || '').replace(/[^A-Z]/g, '');
let value = 0;
for (const letter of letters) value = value * 26 + (letter.charCodeAt(0) - 64);
return Math.max(0, value - 1);
};
const xlsxToSheets = async (zip) => {
const sharedXml = await zip.text('xl/sharedStrings.xml');
const shared = sharedXml
? Array.from(parseXml(sharedXml).getElementsByTagName('si')).map((item) =>
Array.from(item.getElementsByTagName('t')).map(xmlText).join(''),
)
: [];
let sheetNames = [];
try {
const workbook = parseXml(await zip.text('xl/workbook.xml'));
sheetNames = Array.from(workbook.getElementsByTagName('sheet')).map((sheet) => sheet.getAttribute('name') || '');
} catch {
sheetNames = [];
}
const sheetEntries = zip.entries
.map((entry) => entry.name)
.filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
.sort((left, right) => Number(left.replace(/\D+/g, '')) - Number(right.replace(/\D+/g, '')))
.slice(0, 3);
const sheets = [];
for (let index = 0; index < sheetEntries.length; index += 1) {
const sheet = parseXml(await zip.text(sheetEntries[index]));
const rows = [];
const rowNodes = Array.from(sheet.getElementsByTagName('row')).slice(0, 300);
for (const rowNode of rowNodes) {
const cells = [];
for (const cell of Array.from(rowNode.getElementsByTagName('c')).slice(0, 30)) {
const reference = cell.getAttribute('r') || '';
const type = cell.getAttribute('t');
let value = '';
if (type === 's') value = shared[Number(xmlText(cell.getElementsByTagName('v')[0]))] || '';
else if (type === 'inlineStr') value = Array.from(cell.getElementsByTagName('t')).map(xmlText).join('');
else value = xmlText(cell.getElementsByTagName('v')[0]);
const at = reference ? columnIndex(reference) : cells.length;
while (cells.length < at) cells.push('');
cells[at] = value;
}
rows.push(cells);
}
sheets.push({ name: sheetNames[index] || t('工作表 {index}', { index: index + 1 }), rows });
}
return sheets;
};
const parseDelimited = (source, delimiter) => {
const rows = [];
let row = [];
let field = '';
let quoted = false;
const text = String(source || '').replace(/\r\n/g, '\n');
for (let index = 0; index < text.length && rows.length < 300; index += 1) {
const character = text[index];
if (quoted) {
if (character === '"' && text[index + 1] === '"') {
field += '"';
index += 1;
} else if (character === '"') {
quoted = false;
} else {
field += character;
}
continue;
}
if (character === '"') quoted = true;
else if (character === delimiter) {
row.push(field);
field = '';
} else if (character === '\n') {
row.push(field);
rows.push(row);
row = [];
field = '';
} else field += character;
}
if (field || row.length) {
row.push(field);
rows.push(row);
}
return rows;
};
function DataTable(props) {
const { rows, caption, onPick, sheet, spot } = props;
const body = rows.slice(0, 200);
const width = body.reduce((widest, row) => Math.max(widest, row.length), 0);
const columns = Array.from({ length: width }, (_, index) => index);
const columnName = (index) => {
let name = '';
let value = index + 1;
while (value > 0) {
const remainder = (value - 1) % 26;
name = String.fromCharCode(65 + remainder) + name;
value = Math.floor((value - 1) / 26);
}
return name;
};
return h(
'div',
{ className: 'dshcv-tablewrap', 'data-sheet': sheet || undefined },
caption ? h('div', { className: 'dshcv-tcaption' }, caption) : null,
h(
'table',
{ className: 'dshcv-table' },
h('thead', null, h('tr', null, columns.map((column) => h('th', { key: 'h' + column }, columnName(column))))),
h(
'tbody',
null,
body.map((row, rowIndex) =>
h(
'tr',
{ key: 'r' + rowIndex },
columns.map((column) =>
h(
'td',
{
key: 'c' + column,
title: row[column] || '',
'data-row': rowIndex,
'data-col': column,
className: spot && spot.row === rowIndex && spot.column === column ? 'dshcv-spot' : undefined,
style: onPick ? { cursor: 'pointer' } : undefined,
onClick: onPick ? () => onPick(rowIndex, column, row[column] || '') : undefined,
},
row[column] || '',
),
),
),
),
),
),
rows.length > body.length ? h('div', { className: 'dshcv-tcaption' }, t('仅显示前 {count} 行', { count: body.length })) : null,
);
}
function OfficeDoc(props) {
const { doc, sessionId } = props;
const [state, setState] = React.useState({ status: 'idle', error: '', tables: [], slides: [], paragraphs: [], note: '' });
const hoverSpot = useHoverMark(doc.path);
const officeScrollRef = React.useRef(null);
React.useEffect(() => {
const host = officeScrollRef.current;
if (!host || !hoverSpot || (!followHoverOn() && !hoverSpot.focus)) return;
let node = null;
if (hoverSpot.kind === 'paragraph' && hoverSpot.paragraph) {
node = host.querySelector('[data-para="' + hoverSpot.paragraph + '"]');
} else if (hoverSpot.kind === 'spot' && typeof hoverSpot.slide === 'number') {
node = host.querySelector('[data-slide="' + (hoverSpot.slide + 1) + '"]');
} else if (hoverSpot.kind === 'spot' && typeof hoverSpot.row === 'number') {
node =
Array.from(host.querySelectorAll('[data-row][data-col]')).find(
(cell) =>
Number(cell.dataset.row) === hoverSpot.row &&
Number(cell.dataset.col) === hoverSpot.column &&
(!hoverSpot.sheet ||
(cell.closest('[data-sheet]') && cell.closest('[data-sheet]').dataset.sheet === hoverSpot.sheet)),
) || null;
}
if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'center', behavior: 'smooth' });
}, [hoverSpot && hoverSpot.id, state.status]);
React.useEffect(() => {
if (!sessionId) return undefined;
const controller = new AbortController();
let cancelled = false;
setState({ status: 'loading', error: '', tables: [], slides: [], paragraphs: [], note: '' });
const match = /\.([a-z0-9]+)$/i.exec(doc.path);
const extension = match ? match[1].toLowerCase() : '';
readBytesFile(sessionId, doc.path, controller.signal)
.then(async (bytes) => {
if (!bytes) throw new Error(t('读取不到文件内容'));
if (['doc', 'xls', 'ppt', 'odt', 'ods', 'odp'].includes(extension)) {
throw new Error(t('旧版 Office / OpenDocument 暂不支持预览，请先另存为 .docx / .xlsx / .pptx'));
}
const zip = await openZip(bytes);
if (extension === 'docx') {
const paragraphs = docxToParagraphs(await zip.text('word/document.xml'));
if (cancelled) return;
setState({ status: 'ready', error: '', tables: [], slides: [], paragraphs, note: t('{count} 段', { count: paragraphs.length }) });
return;
}
if (extension === 'pptx') {
const slides = [];
for (const name of pptxToSlides(zip).slice(0, 40)) {
const xml = parseXml(await zip.text(name));
const lines = Array.from(xml.getElementsByTagName('a:t')).map(xmlText).filter(Boolean);
slides.push({ title: lines[0] || '', lines });
}
if (cancelled) return;
setState({ status: 'ready', error: '', tables: [], slides, paragraphs: [], note: t('{count} 页', { count: slides.length }) });
return;
}
const tables = await xlsxToSheets(zip);
if (cancelled) return;
setState({ status: 'ready', error: '', tables, slides: [], paragraphs: [], note: t('{count} 个工作表', { count: tables.length }) });
})
.catch((error) => {
if (cancelled) return;
setState({ status: 'failed', error: errText(error), tables: [], slides: [], paragraphs: [], note: '' });
});
return () => {
cancelled = true;
controller.abort();
};
}, [doc.path, sessionId]);
if (state.status === 'failed') {
return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法预览该文档')), h('div', null, state.error));
}
if (state.status !== 'ready') {
return h('div', { className: 'dshcv-empty' }, h('div', null, t('解析文档…')));
}
const body = [];
if (state.paragraphs.length) {
body.push(
h(
'div',
{ className: 'dshcv-doc' },
state.paragraphs.map((line, index) =>
h(
'p',
{
key: 'p' + index,
className:
(line.trim() ? 'dshcv-docp' : 'dshcv-docblank') +
(hoverSpot
? hoverSpot.kind === 'paragraph' && hoverSpot.paragraph === index + 1
? ' dshcv-spot'
: ' dshcv-dim'
: ''),
'data-para': index + 1,
title: line.trim() ? t('点击标注这一段') : undefined,
onClick: line.trim()
? () => addMark({ kind: 'paragraph', path: doc.path, paragraph: index + 1, quote: line.trim().slice(0, 240) })
: undefined,
},
line || '\u00a0',
),
),
),
);
}
for (let index = 0; index < state.tables.length; index += 1) {
const table = state.tables[index];
body.push(
h(DataTable, {
key: 't' + index,
rows: table.rows,
caption: table.name,
sheet: table.name,
spot: hoverSpot && hoverSpot.kind === 'spot' && hoverSpot.sheet === table.name ? hoverSpot : null,
onPick: (rowIndex, column, value) =>
addMark({
kind: 'spot',
path: doc.path,
label: table.name + ' · ' + String.fromCharCode(65 + Math.min(25, column)) + (rowIndex + 1),
quote: String(value || '').slice(0, 200),
sheet: table.name,
row: rowIndex,
column,
}),
}),
);
}
for (let index = 0; index < state.slides.length; index += 1) {
const slide = state.slides[index];
body.push(
h(
'div',
{
key: 's' + index,
className:
'dshcv-slide dshcv-docp' +
(hoverSpot && hoverSpot.kind === 'spot'
? hoverSpot.slide === index
? ' dshcv-spot'
: ' dshcv-dim'
: ''),
'data-slide': index + 1,
title: t('点击标注这一页'),
onClick: () =>
addMark({
kind: 'spot',
path: doc.path,
label: t('第 {page} 页', { page: index + 1 }),
quote: (slide.title || slide.lines[0] || '').slice(0, 200),
slide: index,
}),
},
h('div', { className: 'dshcv-slidehead' }, t('第 {page} 页{title}', { page: index + 1, title: slide.title ? ' · ' + slide.title : '' })),
slide.lines.map((line, lineIndex) => h('p', { key: 'l' + lineIndex }, line)),
),
);
}
return h(
'div',
{ className: 'dshcv-docwrap', ref: officeScrollRef },
h('div', { className: 'dshcv-tools' }, h('span', { className: 'dshcv-msg' }, state.note || t('已解析'))),
...body,
);
}
function SheetDoc(props) {
const { doc, sessionId } = props;
const [state, setState] = React.useState({ status: 'idle', error: '', rows: [] });
const hoverSpot = useHoverMark(doc.path);
React.useEffect(() => {
if (!sessionId) return undefined;
const controller = new AbortController();
let cancelled = false;
readTextPages(sessionId, doc.path, controller.signal)
.then((page) => {
if (cancelled) return;
const delimiter = /\.tsv$/i.test(doc.path) ? '\t' : ',';
setState({ status: 'ready', error: '', rows: parseDelimited(page.text, delimiter) });
})
.catch((error) => {
if (cancelled) return;
setState({ status: 'failed', error: errText(error), rows: [] });
});
return () => {
cancelled = true;
controller.abort();
};
}, [doc.path, sessionId]);
if (state.status === 'failed') return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法读取表格')), h('div', null, state.error));
if (state.status !== 'ready') return h('div', { className: 'dshcv-empty' }, h('div', null, t('读取中…')));
return h(
'div',
{ className: 'dshcv-docwrap' },
h(DataTable, {
rows: state.rows,
caption: t('{count} 行', { count: state.rows.length }),
spot: hoverSpot && hoverSpot.kind === 'spot' && hoverSpot.sheet === undefined ? hoverSpot : null,
onPick: (rowIndex, column, value) =>
addMark({
kind: 'spot',
path: doc.path,
label: String.fromCharCode(65 + Math.min(25, column)) + (rowIndex + 1),
quote: String(value || '').slice(0, 200),
row: rowIndex,
column,
}),
}),
);
}
const CANVAS_LOCALES = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'];
const CANVAS_LOCALE_NS = 'canvas-panel';
const CANVAS_DICTS = { en: {}, ja: {}, es: {}, fr: {}, de: {}, ru: {}, pt: {} };
var canvasTranslate = null;
function substitute(template, params) {
if (!params) return template;
return String(template).replace(/\{(\w+)\}/g, (match, name) => (params[name] === undefined ? match : String(params[name])));
}
function t(msgid, params) {
const source = String(msgid);
if (!canvasTranslate) return substitute(source, params);
let translated;
try {
translated = canvasTranslate(source);
} catch (error) {
translated = source;
}
return substitute(translated === undefined ? source : translated, params);
}
const installLocale = (ctx) => {
const locale = ctx && ctx.locale;
if (!locale || typeof locale.register !== 'function' || typeof locale.bind !== 'function') return false;
const chinese = {};
for (const key of Object.keys(CANVAS_DICTS.en)) chinese[key] = key;
const dictionaries = Object.assign({}, CANVAS_DICTS, { zh: chinese });
for (const [language, dictionary] of Object.entries(dictionaries)) {
const entries = Object.entries(dictionary);
if (!entries.length) continue;
try {
locale.register(CANVAS_LOCALE_NS, language, dictionary);
} catch (error) {
console.error('[canvas] locale register failed:', language, error && error.message ? error.message : String(error));
}
}
canvasTranslate = locale.bind(CANVAS_LOCALE_NS);
if (typeof locale.subscribe === 'function' && typeof ctx.effect === 'function') {
ctx.effect(() => locale.subscribe(() => notify()), 'canvas: locale switch');
}
return true;
};
Object.assign(CANVAS_DICTS.en, {
"中": "Center",
"等待会话…": "Waiting for the session…",
"退出框选": "Stop selecting",
"已复制": "Copied",
" · 画面区域": " · region",
"保存": "Save",
"保存中…": "Saving…",
"标记此页": "Mark this page",
"标注": "Annotate",
"打开方式": "How to open",
"打开工作区文件": "Open a workspace file",
"关闭": "Close",
"记住路径": "Remember path",
"空标注": "Empty annotation",
"框选标注": "Region annotation",
"上": "Top",
"下": "Bottom",
"先框选一块区域": "Select a region first",
"选取": "Select",
"右": "Right",
"在页面上拖出一块区域并标注": "Drag a region on the page and annotate it",
"暂停": "Pause",
"诊断信息已复制": "Diagnostics copied",
"左": "Left",
"　点左上「打开工作区文件」，或由模型工具打开；同一文件只保留一个标签。": "Use \"Open a workspace file\" at the top left, or let the model open one; a file keeps a single tab.",
"　文本划选行、HTML 点选元素、图片框选区域、表格点选单元格、三维点选三角面、DXF 点选图元、PSD 点取样像素。": "Select text lines, click HTML elements, drag a region on images, pick table cells, click 3D triangles, DXF entities or PSD pixels.",
"　在下方标注里写意见 → 点「发送标注」，按编号写入输入框；「清空」从 1 重新编号。": "Write a note on an annotation, then \"Send annotations\" to insert them numbered into the composer; \"Clear\" restarts numbering at 1.",
"，已达上限截断": ", truncated at the limit",
"? 全部键位": "? all shortcuts",
"（未填写，请按引用判断）": "(no note — judge from the quote)",
"＋ 把当前意见存为模板": "+ Save this note as a template",
"3MF 里没有找到 .model 文件": "No .model file inside the 3MF",
"把框选区域保存为 <文件名>.crop.png": "Save the region as <name>.crop.png",
"把框选区域复制为 PNG": "Copy the region as PNG",
"把全部标注发送到对话框": "Send all annotations to the composer",
"把选中的文字标注下来（引用原文）": "Annotate the selected text (quote it)",
"帮助与键位": "Help and shortcuts",
"保存区域": "Save region",
"边": "Edge",
"编辑": "Edit",
"标尺": "Ruler",
"标记出点": "Mark out-point",
"标记此刻": "Mark here",
"标记区间": "Mark range",
"标记入点": "Mark in-point",
"标记为已处理": "Mark as done",
"标记整份文档": "Mark the whole document",
"标签还指向旧位置；把它关掉即可，不会影响磁盘上的文件。": "The tab still points at the old location; closing it leaves the file on disk untouched.",
"标注测量": "Annotate measurement",
"标注选中文字": "Annotate selection",
"并排对比（再按一次收起）": "Compare side by side (press again to collapse)",
"并排对比（Alt+\\\\\\\\）": "Compare side by side (Alt+\\)",
"并排时另一个窗格里的标注会一起发送": "Annotations from the other pane are sent too",
"并排时先退出并排": "Leave side-by-side first",
"播放": "Play",
"补上异常分支": "Add the missing error branch",
"不是有效的 JSON": "Not valid JSON",
"不是有效的 zip 容器": "Not a valid zip container",
"测角": "Angle",
"测距": "Distance",
"测量": "Measure",
"插入常用意见": "Insert a saved note",
"查看": "View",
"查找…": "Find…",
"差异": "Diff",
"常用意见": "Saved notes",
"撤销": "Undo",
"程序链接失败": "Linking the program failed",
"磁盘内容 ← → 我的修改": "On disk ← → my edits",
"打开": "Open",
"当前环境不支持 WebGL": "WebGL is unavailable here",
"当前文件还没有标注": "No annotations in this file yet",
"当前运行时不支持内置 PDF 预览": "This runtime cannot preview PDFs inline",
"导出": "Export",
"导出标注 JSON": "Export annotations as JSON",
"导入": "Import",
"导入标注 JSON": "Import annotations from JSON",
"导入标注 JSON（相同位置复用原编号）": "Import annotations (same spot reuses its number)",
"等待会话连接后即可打开文件…": "Waiting for the session to connect…",
"点击标注这一段": "Annotate this paragraph",
"点击标注这一项": "Annotate this item",
"点击标注这一页": "Annotate this page",
"点两处测量距离": "Click two points to measure",
"点两处量像素距离": "Click two points for a pixel distance",
"点三处测量夹角（中间点为顶点）": "Click three points to measure the angle (middle is the vertex)",
"调整两侧比例": "Adjust the split",
"读取不到文件内容": "Could not read the file",
"对比": "Compare",
"发后清空": "Clear after sending",
"发送": "Send",
"发送标注后清空列表": "Clear the list after sending",
"发送标注后自动清空列表（Ctrl+Enter 也能发送）": "Clear the list after sending (Ctrl+Enter also sends)",
"发送后清空": "Clear after sending",
"复位取景（Shift+F 也复位视角）": "Reset the view (Shift+F resets the camera)",
"复制区域": "Copy region",
"复制失败，可在控制台执行 __dshCanvasReport()": "Copy failed; run __dshCanvasReport() in the console",
"复制失败：当前环境不允许写剪贴板": "Copy failed: the clipboard is not writable here",
"复制这个颜色的 HEX": "Copy this colour as HEX",
"复制这一条的 Markdown": "Copy this entry as Markdown",
"复制诊断信息": "Copy diagnostics",
"该": "this ",
"该 .ai 不含 PDF 兼容数据（可能是纯 EPS），请另存为 PDF 后再预览": "This .ai has no PDF-compatible data (likely plain EPS); save it as PDF to preview",
"该设计格式是私有封装，暂不支持解析，请导出为 PNG / PDF / .psd": "This design format is a private container; export it as PNG / PDF / .psd",
"改成主动语态": "Use the active voice",
"跟随": "Follow",
"更多操作": "More",
"关闭帮助": "Close help",
"关闭帮助（Esc 或 ?）": "Close help (Esc or ?)",
"关闭当前标签": "Close this tab",
"关闭该交付物": "Close this deliverable",
"关闭所有标签": "Close all tabs",
"后": "Back",
"后退 / 前进一帧（Shift 为 100ms）": "Previous / next frame (Shift: 100 ms)",
"后退一帧（JS 帧无法回退）": "Previous frame (JS frames cannot step back)",
"画布": "Canvas",
"画布面板": "Canvas panel",
"画布面板 / Canvas panel": "Canvas panel",
"回到对话": "Back to the conversation",
"回滚": "Revert",
"或让模型调用 canvas 工具，打开的文件会自动出现在这里": "Or let the model call the canvas tool; opened files appear here",
"记住当前目录，下次打开直接回到这里": "Remember this folder for the next open",
"继续": "Continue",
"继续播放动图": "Resume the animation",
"仅在线框模式下可用：隐藏被面挡住的边": "Wireframe only: hide edges behind faces",
"旧版 Office / OpenDocument 暂不支持预览，请先另存为 .docx / .xlsx / .pptx": "Legacy Office / OpenDocument cannot be previewed; save as .docx / .xlsx / .pptx",
"开启": "On",
"看快捷键": "Shortcuts",
"可导出为 .glb / .obj / .stl（三维）或 .dxf（二维图纸）后在面板中查看：": "Export as .glb / .obj / .stl (3D) or .dxf (2D drawing) to view it here:",
"可能是缺少这种编码的解码器；换成 mp4（H.264）通常就能放，也可以用系统播放器打开。": "The decoder for this codec may be missing; mp4 (H.264) usually plays, or open it with the system player.",
"快捷键": "Shortcuts",
"框选画面": "Select region",
"没能调起播放器，可以手动从文件夹打开": "Could not launch the player; open the file from its folder",
"没有解析到三角形，可能格式不受支持或模型为空": "No triangles parsed; the format may be unsupported or the model empty",
"密码": "Password",
"密码错误，请重试": "Wrong password, try again",
"面": "Face",
"前": "Front",
"前 / 后 / 右 / 左 / 顶 / 底 / 等轴测": "Front / back / right / left / top / bottom / isometric",
"前进一帧": "Next frame",
"前进一帧（含一个 JS 帧）": "Next frame (includes one JS frame)",
"切换标签（加 Shift 反向）": "Switch tabs (Shift reverses)",
"清除入出点": "Clear in/out points",
"清空标注": "Clear annotations",
"缺少版本信息，本次保存无法检测外部改动": "No version info; this save cannot detect outside changes",
"删除标记": "Delete mark",
"删除这条模板": "Delete this template",
"上一个匹配（Shift+Enter）": "Previous match (Shift+Enter)",
"设置": "Settings",
"时间格式不对：试试 12.4、01:23.4 或 01:02:03.5": "Bad time format: try 12.4, 01:23.4 or 01:02:03.5",
"视频还在准备，稍等一下再点": "The video is still preparing; try again in a moment",
"视频时长还没读取出来，稍等一下再点": "Duration is not known yet; try again in a moment",
"输入时间后回车跳转：12.4 / 01:23.4 / 01:02:03.5": "Type a time and press Enter: 12.4 / 01:23.4 / 01:02:03.5",
"术语前后不一致，请统一": "Inconsistent terminology; make it consistent",
"搜索标注（跨文件）": "Search annotations (all files)",
"搜索全文…": "Search the text…",
"跳到这一时刻": "Jump to this moment",
"跳转": "Go",
"跳转到指定时间": "Jump to a time",
"图片": "Image",
"退出编辑": "Exit editing",
"退出框选，恢复滚动": "Stop selecting and scroll again",
"拖动调整比例 · 双击复位": "Drag to resize · double-click to reset",
"拖动调整标注区高度（双击复位）": "Drag to resize the annotation area (double-click resets)",
"拖动选段 → 标注区间；单击跳转；右键插入入/出点；Alt+滚轮 放大时间轴": "Drag to mark a range; click to jump; right-click to set in/out; Alt+wheel zooms the timeline",
"未取得文件绝对路径，无法保存": "No absolute path for this file; cannot save",
"文件不存在或已被移动": "The file is missing or has moved",
"文件超过一次读取量，点击继续加载": "The file is larger than one read; click to load more",
"文件里没有 marks 数组": "No marks array in the file",
"文件选择器下次回到上次目录": "The file picker returns to the last folder",
"文件已被外部修改": "The file changed outside the panel",
"无动画": "No animation",
"无法编码图像": "Cannot encode the image",
"无法读取该文件": "Cannot read this file",
"无法解析 SVG": "Cannot parse the SVG",
"无匹配": "No matches",
"下次打开回到这个目录（点击关闭）": "Reopens in this folder (click to turn off)",
"下一个匹配（Enter）": "Next match (Enter)",
"显示 / 隐藏本帮助": "Show / hide this help",
"显示 Markdown 原文": "Show the Markdown source",
"显示该图层": "Show this layer",
"显示全部工具": "Show all tools",
"显示三角边": "Show triangle edges",
"显示三角形 / 绘制计数": "Triangles / draw calls",
"显示实体面（关掉后只看线框）": "Show solid faces (off: wireframe only)",
"显示渲染结果": "Show the rendered result",
"消隐": "Hide faces",
"写修改意见，发送时按编号带上": "Write a change request; it is sent numbered",
"新产物自动打开": "Open new deliverables automatically",
"需要 .glb（或内嵌 data URI 的 .gltf）；外部 .bin 无法读取": "Needs .glb (or a .gltf with embedded data URI); external .bin cannot be read",
"悬停标注时自动滚动到对应内容": "Scroll to the content when hovering an annotation",
"悬停标注行时高亮画布中的位置": "Highlight the canvas position when hovering a row",
"悬停高亮": "Hover highlight",
"选择器未注入：右上角菜单里的「注入脚本」开关是关闭状态，打开后悬停元素才能选中。": "Picker not injected: turn on \"Inject script\" in the top-right menu to select elements by hover.",
"渲染": "Render",
"渲染调试计数": "Render debug counters",
"页码": "Page number",
"页数未知（压缩流）": "Page count unknown (compressed stream)",
"已保存": "Saved",
"已处理，点击撤销": "Done — click to undo",
"已存": "Saved",
"已交给系统播放器": "Handed to the system player",
"已截断 · 继续加载": "Truncated · load more",
"已取消": "Cancelled",
"已重新读取": "Reloaded",
"隐藏被挡住的边（关闭则透视显示整个线架）": "Hide edges behind faces (off: see the whole wireframe)",
"隐藏该图层": "Hide this layer",
"用入点与出点生成区间标注": "Mark the in–out range",
"用系统播放器打开": "Open with the system player",
"与打开时的内容对比": "Compare with the version you opened",
"预览": "Preview",
"原文": "Source",
"再打开一个交付物，就能并排对比": "Open another deliverable to compare side by side",
"在并排的两个窗格里切换焦点": "Switch focus between the panes",
"在出点处打点": "Mark at the out-point",
"在当前位置打点": "Mark at the current position",
"在入点处打点": "Mark at the in-point",
"在暂停画面上框选一块区域": "Drag a region on the paused frame",
"在这里预览文件并逐处标注；每条标注自动编号，可一次性写回对话。": "Preview files here and annotate them one by one; each note is numbered and can go back to the chat in one message.",
"暂不支持大端 PLY": "Big-endian PLY is not supported yet",
"暂停 / 继续（单手，悬停面板即可）": "Pause / resume (hover the panel)",
"暂停动图（停在当前帧）": "Pause the animation (hold this frame)",
"这次没能跳到那个位置，再点一次试试": "That jump did not take; try again",
"这段太啰嗦，请精简": "This part is wordy; tighten it",
"这个 PDF 没有可搜索的文本层（可能是扫描件），需要 OCR 才能检索": "This PDF has no searchable text layer (likely a scan); OCR is needed",
"这个视频浏览器放不了": "This video cannot play in the browser",
"这个视频没能打开": "This video could not be opened",
"这是点云数据，三维面片查看器暂不显示": "Point-cloud data; the mesh viewer does not show it",
"着色器编译失败": "Shader compilation failed",
"帧级": "Frame level",
"诊断": "Diagnostics",
"整份 PDF": "Whole PDF",
"正在保存…": "Saving…",
"正在打开系统播放器…": "Opening the system player…",
"知道了": "Got it",
"只把这一条发送到对话框": "Send just this one to the composer",
"只看当前文件的标注": "Only this file",
"逐帧步进（备用，Shift 为 100ms）": "Frame stepping (fallback; Shift: 100 ms)",
"注入标注脚本": "Inject the picker script",
"Alt+A/D 逐帧": "Alt+A/D frame stepping",
"Alt+S 暂停/继续": "Alt+S pause/resume",
"Ctrl+F 搜索": "Ctrl+F search",
"HTML 预览内是否运行点选脚本": "Run the picker script inside the HTML preview",
"OFF 头部缺失": "OFF header missing",
"pdf.js 不可用": "pdf.js unavailable",
"PLY 缺少 format 行": "PLY is missing its format line",
"PLY 头部缺失（找不到 end_header）": "PLY header missing (no end_header)",
"WebGL 调用出错，画面可能不完整；按 ? 打开帮助可查看渲染计数": "WebGL call failed; the view may be incomplete. Press ? for help and render counters",
"{action}失败：请求没有到达本机服务（{origin}）。请确认 DSH 仍在运行，然后刷新页面重试。": "{action} failed: the request did not reach the local service ({origin}). Make sure DSH is still running, then reload the page.",
"{action}失败：{message}": "{action} failed: {message}",
"本地状态过大（{kb} KB），已跳过加载以免卡顿。原有数据未被删除，请先导出或清理后再打开面板。": "Local state is too large ({kb} KB); loading was skipped to keep the panel responsive. Nothing was deleted — export or clear some data, then reopen the panel.",
"打开的文档较多（{count} 个），可能影响性能；可关闭部分标签。": "Many documents are open ({count}); this may slow things down — close a few tabs.",
"标注数量已超过上限（{count}/{max}），仍全部保留，但不会再新增。": "More annotations than the limit ({count}/{max}); all were kept, but new ones will not be added.",
"标注数量已达上限（{max}），本次没有新增。请先导出或清理一部分。": "Annotation limit reached ({max}); nothing was added. Export or clear some first.",
"已打开 {count} 个文档，达到同时预览上限（{limit}）。请先关闭一些再打开新文件。": "{count} documents are open, reaching the simultaneous preview limit ({limit}). Close some before opening another file.",
"已打开 {count} 个文档，占用较多内存；建议关闭不用的标签。": "{count} documents are open and using a lot of memory; close the tabs you do not need.",
"中部": "Middle",
"{anchor} · 距左 {left}%、距上 {top}% · {width}% × {height}%": "{anchor} · {left}% from left, {top}% from top · {width}% × {height}%",
"第 {line} 行": "Line {line}",
"第 {from}-{to} 行": "Lines {from}-{to}",
"第 {index} 段": "Paragraph {index}",
"元素 `{selector}`": "Element `{selector}`",
"图层 `{selector}`": "Layer `{selector}`",
"第 {page} 页 · 引用文字（{lines} 行）": "Page {page} · quoted text ({lines} lines)",
"第 {page} 页 · {where}": "Page {page} · {where}",
"区域 ({rect})": "Region ({rect})",
"顶点 {points}": "Vertex {points}",
"法线 {normal}": "Normal {normal}",
"面积 {area}": "Area {area}",
"位于模型 {place}": "On model {place}",
"该模型共 {count} 个三角面": "This model has {count} triangles",
"以下是我在画布面板中的标注（共 {count} 条），请按编号逐条处理：": "These are my annotations from the canvas panel ({count}); please handle them by number:",
"视频 {size} MB，超过预览上限 {limit} MB；请先裁切，或用更低的码率重新导出。": "Video {size} MB, over the preview limit of {limit} MB; trim it or re-export at a lower bitrate.",
"文件 {size} MB，超过预览上限 {limit} MB；请先转换或裁切后再看。": "File {size} MB, over the preview limit of {limit} MB; convert or trim it first.",
"已标注为 #{number}": "Marked as #{number}",
"文件 {size} MB，超过可编辑上限 {limit} MB；可以只读查看，需要修改请用外部编辑器。": "File {size} MB, over the editable limit of {limit} MB; view it read-only, or edit it in an external editor.",
"无法读取磁盘内容：{error}": "Could not read the file from disk: {error}",
"文件已被外部修改{size}，直接保存会覆盖对方的改动。": "The file changed outside the panel{size}; saving now would overwrite the other change.",
"（磁盘上 {bytes} 字节）": " ({bytes} bytes on disk)",
"标记 {range}": "Mark {range}",
"已复制第 {n} 条": "Copied annotation {n}",
"全部 {count}": "All {count}",
" · {count} 条": " · {count} items",
"{current} ms / {span} ms{raf}": "{current} ms / {span} ms{raf}",
" · JS 帧 {raf}": " · JS frame {raf}",
"{count} 个动画{raf}": "{count} animations{raf}",
"当前运行时不支持解压 zip": "This runtime cannot unzip files",
"工作表 {index}": "Sheet {index}",
"{count} 段": "{count} paragraphs",
"{count} 页": "{count} pages",
"{count} 个工作表": "{count} sheets",
"第 {page} 页": "Page {page}",
"{count} 行": "{count} rows",
"没有找到「{term}」": "No matches for \"{term}\"",
"第 {page} 页区域": "Page {page} region",
"{count} 处 · 第 {index} 处": "{count} hits · {index}",
"已回退到系统阅读器：{reason}": "Fell back to the system reader: {reason}",
"文件已读取（{kb} KB），可用系统阅读器打开：": "File read ({kb} KB); open it with the system reader:",
"{kb} KB · {pages}": "{kb} KB · {pages}",
"共 {pages} 页": "{pages} pages",
"拖出一块区域即可标注；框选期间滚轮不可用，再点一次按钮退出": "Drag a region to annotate; the wheel is disabled while selecting — press the button again to stop",
"（当前页 {page}，该标注在第 {hover} 页）": " (current page {page}; that annotation is on page {hover})",
"不是有效的 PSD 文件": "Not a valid PSD file",
"仅支持 8 位/通道的 PSD（当前 {depth} 位）": "Only 8-bit-per-channel PSD is supported (this one is {depth} bit)",
"仅支持 RGB / 灰度 PSD（当前色彩模式 {mode}）": "Only RGB / grayscale PSD is supported (this one is colour mode {mode})",
"PSD 尺寸 {width}×{height} 过大（超过 4000 万像素），请先缩小后再导出": "PSD is {width}×{height} — over 40 megapixels; scale it down before exporting",
"不支持的 PSD 压缩方式：{mode}": "Unsupported PSD compression: {mode}",
"{width} × {height} · 合成图 · {channels} 通道": "{width} × {height} · composite · {channels} channels",
"{count} 个图层/文本": "{count} layers/text",
"像素 ({x}, {y})": "Pixel ({x}, {y})",
"未知的 PLY 编码：{format}": "Unknown PLY encoding: {format}",
"未知的 PLY 属性类型：{type}": "Unknown PLY property type: {type}",
"距离 {value}": "Distance {value}",
"夹角 {value}°": "Angle {value}°",
"{count} 个三角形": "{count} triangles",
"（已抽稀，原 {raw}{truncated}）": " (decimated, {raw} originally{truncated})",
"（缓存）": " (cached)",
" · 封闭性分析中": " · analysing watertightness",
"包围盒尺寸 / 表面积 / 体积 / 封闭性": "Bounding box / surface area / volume / watertightness",
"尺寸 {size} · 面积 {area} · 体积 {volume}{closed} · 顶点 {vertices}": "Size {size} · area {area} · volume {volume}{closed} · vertices {vertices}",
" · 封闭性未分析": " · watertightness not analysed",
" · 封闭": " · watertight",
" · 有破面": " · has holes",
"三角面 #{triangle}{faces}": "Triangle #{triangle}{faces}",
"（共 {count} 面）": " ({count} faces)",
"模型 {size}，超过预览上限 {limit}（约 {triangles} 个三角形）。请先简化或分块导出后再打开。": "Model {size}, over the preview limit of {limit} (about {triangles} triangles). Simplify or split the export first.",
"{entities} 个实体 · {shapes} 个可绘制元素": "{entities} entities · {shapes} drawable elements",
"{extension} 需要专业内核，暂不支持预览": "{extension} needs a proprietary engine; preview is not supported",
"图片分辨率为 {pixels} 百万像素，超过预览上限（{limit} 百万像素）。可用图片编辑器缩小后查看。": "The image is {pixels} megapixels, over the preview limit ({limit} megapixels). Scale it down in an image editor.",
"已复制 {width} × {height} 的图像": "Copied a {width} × {height} image",
"已保存 {width} × {height} 的裁剪": "Saved a {width} × {height} crop",
"保存失败：{error}": "Save failed: {error}",
"无法冻结动图：{error}": "Could not freeze the animation: {error}",
"已复制 {value}": "Copied {value}",
"已标注 {from}–{to}": "Marked {from}–{to}",
".{ext} 这类格式需要先转成 mp4，或用系统播放器打开。": ".{ext} must be converted to mp4 first, or opened with the system player.",
"标注区域 {time}": "Region at {time}",
"超出片长：最长 {time}": "Beyond the clip: the longest is {time}",
"跳转到 {time}": "Jump to {time}",
"窗口 {from}–{to}（{scale}）· Alt+滚轮 继续缩放或收回": "Window {from}–{to} ({scale}) · Alt+wheel to zoom further or reset",
"插入入点（{time}）": "Insert in-point ({time})",
"插入出点（{time}）": "Insert out-point ({time})",
"已填入输入框": "Inserted into the composer",
"已复制到剪贴板": "Copied to the clipboard",
"发送失败": "Sending failed",
"没有可发送的标注": "No annotations to send",
"发送标注 ({count})": "Send annotations ({count})",
"{state}悬停跟随": "{state} hover highlight",
"已处理 {count} 条不参与发送": "{count} done — not sent",
"把两个窗格的标注一起发送（其中 {count} 条来自另一窗格）": "Send both panes' annotations (including {count} from the other pane)",
"另有 {count} 条在另一侧": "{count} more on the other side",
"已导入 {added} 条{updated}": "Imported {added}{updated}",
"，更新 {count} 条": ", updated {count}",
"改为左右并排": "Switch to side-by-side",
"改为上下并排": "Switch to stacked",
"帮助 · 设置": "Help · settings",
"帮助 · 快捷键": "Help · shortcuts",
"模型产出新文件时切到画布并选中它；关闭后提示词也会改为不主动打开。同一开关也出现在插件配置里{memory}": "New deliverables switch to the canvas and get selected; turning this off also stops the prompt from asking for it. The same switch is in the plugin settings{memory}",
"（当前配置不可写，仅本次运行有效）": " (settings are read-only, so this lasts for this run)",
"回到上一个快照": "Back to the previous snapshot",
"丢弃修改，恢复打开时的内容": "Discard changes and restore the opened version",
"与打开时的内容逐行对比": "Compare line by line with the opened version",
"文件已改动，这条标注的位置可能已偏移": "The file changed; this annotation may have shifted",
"文件改动后已按上下文重新定位": "Re-anchored by context after the file changed",
"暂停 / 继续（Alt+S）": "Pause / resume (Alt+S)",
"定格中：悬停任意元素 0.5 秒，其余元素淡化": "Frozen: hover any element for 0.5 s to dim the rest",
"Alt+S 暂停 / 继续": "Alt+S pause / resume",
"按 ? 打开帮助可重新开启": "Press ? for help to turn it back on",
"标注脚本已禁用": "Picker script disabled",
"缩小（Ctrl+滚轮）": "Zoom out (Ctrl+wheel)",
"放大（Ctrl+滚轮）": "Zoom in (Ctrl+wheel)",
"测量模式": "Measurement mode",
"数值来自点击位置的世界坐标": "Values are world coordinates at the clicked point",
"按法线方向着色": "Colour by normal",
"法线": "Normals",
"远近雾化": "Distance fog",
"雾": "Fog",
"显示世界坐标轴": "Show the world axes",
"坐标轴": "Axes",
"三角形数 · 线顶点数（调试）": "Triangles · line vertices (debug)",
"面数超过 40 万时不生成描边，切到线框仍会显示全部边": "Above 400k faces no outline is generated; wireframe still shows every edge",
"描边已省略": "Outline skipped",
"后退一帧（←）": "Previous frame (←)",
"前进一帧（→）": "Next frame (→)",
"播放速度": "Playback speed",
"入点 {time}": "In-point {time}",
"出点 {time}": "Out-point {time}",
"导出标注为 JSON": "Export annotations as JSON",
"已打开 {count} 个交付物": "{count} deliverables open",
"已打开的交付物": "Open deliverables",
"在第二窗格": "In the second pane",
"关闭 {name}": "Close {name}",
"拖动调整宽度": "Drag to resize",
"帮助：设置": "Help: settings",
"帮助：快捷键": "Help: shortcuts",
"帮助内容": "Help content",
"   意见：{note}": "   Note: {note}",
"在画布面板中查看": "View in the canvas panel",
"已在画布面板中打开": "Already open in the canvas panel",
"工作区": "Workspace",
"返回": "Back",
"读取中…": "Loading…",
"空目录": "Empty folder",
"两边内容一致": "Both sides are identical",
"重试": "Retry",
"关闭标签": "Close tab",
"查看差异": "View diff",
"放弃我的修改并重读": "Discard my edits and reload",
"无法预览该 HTML": "Cannot preview this HTML",
"渲染中…": "Rendering…",
"无法预览该 SVG": "Cannot preview this SVG",
"解析中…": "Parsing…",
"仅显示前 {count} 行": "Showing the first {count} rows",
"无法预览该文档": "Cannot preview this document",
"解析文档…": "Parsing document…",
"第 {page} 页{title}": "Page {page}{title}",
"已解析": "Parsed",
"无法读取表格": "Cannot read the table",
"无法渲染该 PDF": "Cannot render this PDF",
"第 {current} / {pages} 页": "Page {current} / {pages}",
"搜索中…": "Searching…",
"搜索": "Search",
"上一个": "Previous",
"下一个": "Next",
"该 PDF 已加密，请输入打开密码": "This PDF is encrypted; enter the password to open it",
"拖出一块区域即可标注；坐标按页面计算": "Drag a region to annotate; coordinates are page-based",
"无法读取 PDF": "Cannot read the PDF",
"无法预览该设计文件": "Cannot preview this design file",
"解析设计文件…": "Parsing the design file…",
"没有解析到图层或文本": "No layers or text parsed",
"无法预览该模型": "Cannot preview this model",
"解析模型…": "Parsing the model…",
"左键旋转 · 右键/Shift 拖动平移 · 滚轮缩放 · 双击居中 · 1-5 前/后/右/左/顶 · 6 底 · 7 等轴测 · F 复位": "Left drag to orbit · right drag / Shift-drag to pan · wheel to zoom · double-click to centre · 1-5 front/back/right/left/top · 6 bottom · 7 isometric · F reset",
"无法读取该图纸": "Cannot read this drawing",
"解析图纸…": "Parsing the drawing…",
"适应窗口": "Fit window",
"放大": "Zoom in",
"缩小": "Zoom out",
"拖动平移 · 滚轮朝光标缩放 · 双击适应窗口": "Drag to pan · wheel zooms at the pointer · double-click to fit",
"无法读取图片": "Cannot read the image",
"框选中…": "Selecting…",
"框选区域": "Select region",
"适应": "Fit",
"Shift 悬停取样": "Shift-hover to sample",
"{count} 个 SVG 图层": "{count} SVG layers",
"画布渲染出错，已隔离，界面其余部分不受影响": "The canvas hit an error and was isolated; the rest of the panel still works",
"加载中…": "Loading…",
"此窗口不支持嵌入对话": "This window cannot embed the conversation",
"未打开交付物": "No deliverable open",
"画布 · 还没有打开交付物": "Canvas · no deliverable open yet",
"支持": "Supported",
"对话加载中…": "Loading the conversation…",
"开": "On",
"关": "Off",
"整文件": "Whole file",
"源代码": "Source",
"流程图": "Flowchart",
"已更新标注": "Annotation updated",
"未能添加标注": "Could not add the annotation",
"写下对这段代码的修改意见": "Write a comment on this code",
"更新标注": "Update annotation",
"添加标注": "Add annotation",
"点击节点可固定并添加标注": "Click a node to pin it and add an annotation",
"顶层代码": "Top-level code",
"开始": "Start",
"结束": "End",
"是": "Yes",
"否": "No",
"循环": "Loop",
"{count} 个函数": "{count} functions",
"纸墨": "Paper & ink",
"蓝图": "Blueprint",
"霓虹": "Neon",
"流程图节点：{label}": "Flowchart node: {label}",
"无法生成流程图：{error}": "Could not generate the flowchart: {error}",
"正在读取代码…": "Reading code…",
"正在读取模块文件… {loaded}/{total}": "Reading module files… {loaded}/{total}",
"正在生成流程图…": "Generating the flowchart…",
"正在读取代码… {lines} 行": "Reading code… {lines} lines",
"这一级没有可显示的代码行。": "No code lines to show at this level.",
"流程粒度": "Flowchart granularity",
"模块": "Module",
"函数": "Function",
"逐行": "Line by line",
"切换粒度": "Change granularity",
"选择流程图样式": "Choose a flowchart style",
"样式": "Style",
"{nodes} 个节点 · {edges} 条连线": "{nodes} nodes · {edges} edges",
"拖动平移 · Ctrl+滚轮缩放": "Drag to pan · Ctrl+wheel to zoom",
"已选第 {from}–{to} 行": "Lines {from}–{to} selected",
"已读取 {lines} 行": "{lines} lines read",
"添加并发送": "Add & send",
"更新并发送": "Update & send",
"折叠类 {name}": "Collapse class {name}",
"展开类 {name}": "Expand class {name}",
"自动识别": "Auto-detect",
"未知语言": "Unknown language",
"流程图语言": "Flowchart language",
"手动指定语言": "Set the language manually",
"后缀 .{ext} 指向 {extLang}，内容更像 {lang}": "Extension .{ext} points to {extLang}, but the content looks like {lang}",
"内容较多，仅渲染视口附近的 {nodes} 个节点与 {edges} 条连线": "Large file: only {nodes} nodes and {edges} edges near the viewport are rendered",
"异常": "Exception",
"跳出": "Break",
"继续": "Continue",
"入口": "Entry",
"注": "Note",
"循环正常结束": "Loop finished normally",
"出口": "Exit",
"图例": "Legend",
"形状": "Shapes",
"连线": "Lines",
"判断": "Decision",
"声明": "Declaration",
"语句": "Statement",
"汇合点": "Join",
"输入 / 输出": "Input / output",
"返回 / 抛出": "Return / throw",
"顺序 / 调用": "Sequence / call",
"条件为否": "Condition false",
"依赖": "Dependency",
"错误返回": "Error return",
"回边": "Back edge",
"递归": "Recursion",
"贯穿": "Fall through",
"注释": "Comments",
"显示注释": "Show comments",
"放大查看细节": "Zoom in to see details",
"搜索节点或行号": "Search nodes or a line number",
"上一个匹配": "Previous match",
"下一个匹配": "Next match",
"{count} 个匹配": "{count} matches",
"没有匹配": "No matches",
"实际大小": "Actual size",
"回到初始视图": "Back to the initial view",
"小地图": "Minimap",
"逐行模式有 {nodes} 个节点，超过 {limit} 个，已折叠为函数分组": "Line mode has {nodes} nodes, over the limit of {limit}; folded into function groups",
"仍然逐行显示": "Show line by line anyway",
"模块文件 {total} 个，超过 {limit} 个，仅显示当前文件与直接依赖（{kept} 个）": "{total} module files, over the limit of {limit}; showing only the current file and its direct imports ({kept})",
"展开分组 {name}": "Expand group {name}",
"折叠分组 {name}": "Collapse group {name}",
"{count} 个节点": "{count} nodes",
"在源代码中打开第 {line} 行": "Open line {line} in the source",
"展开小地图": "Expand minimap",
"收起小地图": "Collapse minimap",
});
Object.assign(CANVAS_DICTS.ja, {
"中": "中央",
"等待会话…": "セッションを待機中…",
"退出框选": "選択を終了",
"已复制": "コピーしました",
" · 画面区域": " · 領域",
"保存": "保存",
"保存中…": "保存中…",
"标记此页": "このページに注釈",
"标注": "注釈",
"打开方式": "開き方",
"打开工作区文件": "ワークスペースのファイルを開く",
"关闭": "閉じる",
"记住路径": "パスを記憶",
"空标注": "空の注釈",
"框选标注": "範囲の注釈",
"上": "上",
"下": "下",
"先框选一块区域": "先に範囲を選択してください",
"选取": "選択",
"右": "右",
"在页面上拖出一块区域并标注": "ページ上で範囲をドラッグして注釈を付けます",
"暂停": "一時停止",
"诊断信息已复制": "診断情報をコピーしました",
"左": "左",
"　点左上「打开工作区文件」，或由模型工具打开；同一文件只保留一个标签。": "左上の「ワークスペースのファイルを開く」を使うか、モデルに開かせてください。同じファイルは 1 つのタブにまとまります。",
"　文本划选行、HTML 点选元素、图片框选区域、表格点选单元格、三维点选三角面、DXF 点选图元、PSD 点取样像素。": "テキストの行を選択、HTML の要素をクリック、画像上で範囲をドラッグ、表のセルを選択、3D の三角形・DXF の要素・PSD のピクセルをクリックできます。",
"　在下方标注里写意见 → 点「发送标注」，按编号写入输入框；「清空」从 1 重新编号。": "注釈に意見を書き、「注釈を送信」で番号付きで入力欄に入ります。「クリア」で 1 から振り直します。",
"，已达上限截断": "、上限で切り捨て",
"? 全部键位": "? すべてのショートカット",
"（未填写，请按引用判断）": "（未記入 — 引用から判断してください）",
"＋ 把当前意见存为模板": "＋ この意見をテンプレートとして保存",
"3MF 里没有找到 .model 文件": "3MF 内に .model ファイルがありません",
"把框选区域保存为 <文件名>.crop.png": "範囲を <name>.crop.png として保存",
"把框选区域复制为 PNG": "範囲を PNG としてコピー",
"把全部标注发送到对话框": "すべての注釈を入力欄に送信",
"把选中的文字标注下来（引用原文）": "選択したテキストに注釈（原文を引用）",
"帮助与键位": "ヘルプとショートカット",
"保存区域": "範囲を保存",
"边": "辺",
"编辑": "編集",
"标尺": "定規",
"标记出点": "出点を打つ",
"标记此刻": "ここに打つ",
"标记区间": "区間を打つ",
"标记入点": "入点を打つ",
"标记为已处理": "処理済みにする",
"标记整份文档": "文書全体に注釈",
"标签还指向旧位置；把它关掉即可，不会影响磁盘上的文件。": "タブはまだ古い場所を指しています。閉じてもディスク上のファイルは変わりません。",
"标注测量": "測定値に注釈",
"标注选中文字": "選択範囲に注釈",
"并排对比（再按一次收起）": "並べて比較（もう一度押すと解除）",
"并排对比（Alt+\\\\\\\\）": "並べて比較（Alt+\\）",
"并排时另一个窗格里的标注会一起发送": "並列時はもう一方のペインの注釈も一緒に送信されます",
"并排时先退出并排": "先に並列を解除してください",
"播放": "再生",
"补上异常分支": "例外分岐を追加",
"不是有效的 JSON": "有効な JSON ではありません",
"不是有效的 zip 容器": "有効な zip コンテナではありません",
"测角": "角度",
"测距": "距離",
"测量": "測定",
"插入常用意见": "よく使う意見を挿入",
"查看": "表示",
"查找…": "検索…",
"差异": "差分",
"常用意见": "よく使う意見",
"撤销": "元に戻す",
"程序链接失败": "プログラムのリンクに失敗しました",
"磁盘内容 ← → 我的修改": "ディスク ← → 自分の変更",
"打开": "開く",
"当前环境不支持 WebGL": "この環境では WebGL を利用できません",
"当前文件还没有标注": "このファイルにはまだ注釈がありません",
"当前运行时不支持内置 PDF 预览": "このランタイムは PDF の埋め込みプレビューに対応していません",
"导出": "エクスポート",
"导出标注 JSON": "注釈を JSON でエクスポート",
"导入": "インポート",
"导入标注 JSON": "注釈を JSON からインポート",
"导入标注 JSON（相同位置复用原编号）": "注釈をインポート（同じ位置は元の番号を再利用）",
"等待会话连接后即可打开文件…": "セッションの接続を待機中…",
"点击标注这一段": "この段落に注釈",
"点击标注这一项": "この項目に注釈",
"点击标注这一页": "このページに注釈",
"点两处测量距离": "2 点をクリックして距離を測定",
"点两处量像素距离": "2 点をクリックしてピクセル距離を測定",
"点三处测量夹角（中间点为顶点）": "3 点をクリックして角度を測定（中央が頂点）",
"调整两侧比例": "左右の比率を調整",
"读取不到文件内容": "ファイルを読み取れませんでした",
"对比": "比較",
"发后清空": "送信後にクリア",
"发送": "送信",
"发送标注后清空列表": "送信後に一覧をクリア",
"发送标注后自动清空列表（Ctrl+Enter 也能发送）": "送信後に一覧を自動でクリア（Ctrl+Enter でも送信）",
"发送后清空": "送信後にクリア",
"复位取景（Shift+F 也复位视角）": "視点をリセット（Shift+F でもリセット）",
"复制区域": "範囲をコピー",
"复制失败，可在控制台执行 __dshCanvasReport()": "コピーに失敗しました。コンソールで __dshCanvasReport() を実行してください",
"复制失败：当前环境不允许写剪贴板": "コピーに失敗しました：この環境ではクリップボードに書き込めません",
"复制这个颜色的 HEX": "この色を HEX でコピー",
"复制这一条的 Markdown": "この項目を Markdown でコピー",
"复制诊断信息": "診断情報をコピー",
"该": "この",
"该 .ai 不含 PDF 兼容数据（可能是纯 EPS），请另存为 PDF 后再预览": "この .ai には PDF 互換データがありません（純粋な EPS の可能性）。PDF として保存してからプレビューしてください",
"该设计格式是私有封装，暂不支持解析，请导出为 PNG / PDF / .psd": "このデザイン形式は独自コンテナです。PNG / PDF / .psd に書き出してください",
"改成主动语态": "能動態にしてください",
"跟随": "追従",
"更多操作": "その他",
"关闭帮助": "ヘルプを閉じる",
"关闭帮助（Esc 或 ?）": "ヘルプを閉じる（Esc または ?）",
"关闭当前标签": "このタブを閉じる",
"关闭该交付物": "この成果物を閉じる",
"关闭所有标签": "すべてのタブを閉じる",
"后": "戻る",
"后退 / 前进一帧（Shift 为 100ms）": "前 / 次のフレーム（Shift で 100ms）",
"后退一帧（JS 帧无法回退）": "前のフレーム（JS フレームは戻れません）",
"画布": "キャンバス",
"画布面板": "キャンバスパネル",
"画布面板 / Canvas panel": "キャンバスパネル",
"回到对话": "会話に戻る",
"回滚": "元に戻す",
"或让模型调用 canvas 工具，打开的文件会自动出现在这里": "モデルに canvas ツールを呼ばせても開けます。開いたファイルはここに表示されます",
"记住当前目录，下次打开直接回到这里": "現在のフォルダを記憶し、次回ここから開く",
"继续": "続ける",
"继续播放动图": "アニメーションを再開",
"仅在线框模式下可用：隐藏被面挡住的边": "ワイヤーフレームのみ：面に隠れた辺を隠す",
"旧版 Office / OpenDocument 暂不支持预览，请先另存为 .docx / .xlsx / .pptx": "旧形式の Office / OpenDocument はプレビューできません。.docx / .xlsx / .pptx として保存してください",
"开启": "オン",
"看快捷键": "ショートカット",
"可导出为 .glb / .obj / .stl（三维）或 .dxf（二维图纸）后在面板中查看：": ".glb / .obj / .stl（3D）または .dxf（2D 図面）に書き出すとここで表示できます：",
"可能是缺少这种编码的解码器；换成 mp4（H.264）通常就能放，也可以用系统播放器打开。": "このコーデックのデコーダがない可能性があります。mp4（H.264）なら通常再生できます。システムプレーヤーで開くこともできます。",
"快捷键": "ショートカット",
"框选画面": "範囲を選択",
"没能调起播放器，可以手动从文件夹打开": "プレーヤーを起動できませんでした。フォルダから直接開いてください",
"没有解析到三角形，可能格式不受支持或模型为空": "三角形を解析できませんでした。形式が未対応か、モデルが空の可能性があります",
"密码": "パスワード",
"密码错误，请重试": "パスワードが違います。もう一度お試しください",
"面": "面",
"前": "前",
"前 / 后 / 右 / 左 / 顶 / 底 / 等轴测": "前 / 後 / 右 / 左 / 上 / 下 / 等角",
"前进一帧": "次のフレーム",
"前进一帧（含一个 JS 帧）": "次のフレーム（JS フレームを 1 つ含む）",
"切换标签（加 Shift 反向）": "タブを切り替え（Shift で逆順）",
"清除入出点": "入出点をクリア",
"清空标注": "注釈をクリア",
"缺少版本信息，本次保存无法检测外部改动": "バージョン情報がないため、今回の保存では外部の変更を検出できません",
"删除标记": "マークを削除",
"删除这条模板": "このテンプレートを削除",
"上一个匹配（Shift+Enter）": "前の一致（Shift+Enter）",
"设置": "設定",
"时间格式不对：试试 12.4、01:23.4 或 01:02:03.5": "時刻の形式が正しくありません：12.4、01:23.4、01:02:03.5 のいずれかをお試しください",
"视频还在准备，稍等一下再点": "動画を準備中です。少し待ってからもう一度お試しください",
"视频时长还没读取出来，稍等一下再点": "再生時間をまだ取得できていません。少し待ってからもう一度お試しください",
"输入时间后回车跳转：12.4 / 01:23.4 / 01:02:03.5": "時刻を入力して Enter：12.4 / 01:23.4 / 01:02:03.5",
"术语前后不一致，请统一": "用語が統一されていません。表記を揃えてください",
"搜索标注（跨文件）": "注釈を検索（全ファイル）",
"搜索全文…": "本文を検索…",
"跳到这一时刻": "この時刻へ移動",
"跳转": "移動",
"跳转到指定时间": "指定時刻へ移動",
"图片": "画像",
"退出编辑": "編集を終了",
"退出框选，恢复滚动": "選択を終了してスクロールを再開",
"拖动调整比例 · 双击复位": "ドラッグで比率を変更 · ダブルクリックでリセット",
"拖动调整标注区高度（双击复位）": "ドラッグで注釈欄の高さを変更（ダブルクリックでリセット）",
"拖动选段 → 标注区间；单击跳转；右键插入入/出点；Alt+滚轮 放大时间轴": "ドラッグで区間を注釈、クリックで移動、右クリックで入/出点、Alt+ホイールでタイムラインを拡大",
"未取得文件绝对路径，无法保存": "ファイルの絶対パスが取得できず、保存できません",
"文件不存在或已被移动": "ファイルが存在しないか、移動されています",
"文件超过一次读取量，点击继续加载": "ファイルが 1 回の読み込み量を超えています。クリックで続きを読み込みます",
"文件里没有 marks 数组": "ファイルに marks 配列がありません",
"文件选择器下次回到上次目录": "ファイル選択は前回のフォルダから開きます",
"文件已被外部修改": "ファイルが外部で変更されました",
"无动画": "アニメーションなし",
"无法编码图像": "画像をエンコードできません",
"无法读取该文件": "このファイルを読み取れません",
"无法解析 SVG": "SVG を解析できません",
"无匹配": "一致なし",
"下次打开回到这个目录（点击关闭）": "次回はこのフォルダから開きます（クリックで解除）",
"下一个匹配（Enter）": "次の一致（Enter）",
"显示 / 隐藏本帮助": "このヘルプを表示 / 非表示",
"显示 Markdown 原文": "Markdown の原文を表示",
"显示该图层": "このレイヤーを表示",
"显示全部工具": "すべてのツールを表示",
"显示三角边": "三角形の辺を表示",
"显示三角形 / 绘制计数": "三角形数 / 描画呼び出し",
"显示实体面（关掉后只看线框）": "面を表示（オフでワイヤーフレームのみ）",
"显示渲染结果": "レンダリング結果を表示",
"消隐": "面を隠す",
"写修改意见，发送时按编号带上": "修正の意見を書いてください。送信時に番号が付きます",
"新产物自动打开": "新しい成果物を自動で開く",
"需要 .glb（或内嵌 data URI 的 .gltf）；外部 .bin 无法读取": ".glb（または data URI を埋め込んだ .gltf）が必要です。外部 .bin は読み込めません",
"悬停标注时自动滚动到对应内容": "注釈にホバーすると該当箇所へスクロール",
"悬停标注行时高亮画布中的位置": "注釈行にホバーするとキャンバス上の位置を強調",
"悬停高亮": "ホバー強調",
"选择器未注入：右上角菜单里的「注入脚本」开关是关闭状态，打开后悬停元素才能选中。": "ピッカーが未注入です。右上メニューの「スクリプトを注入」をオンにすると、ホバーで要素を選択できます。",
"渲染": "レンダリング",
"渲染调试计数": "レンダリングのデバッグカウンタ",
"页码": "ページ番号",
"页数未知（压缩流）": "ページ数不明（圧縮ストリーム）",
"已保存": "保存しました",
"已处理，点击撤销": "処理済み — クリックで取り消し",
"已存": "保存済み",
"已交给系统播放器": "システムプレーヤーに渡しました",
"已截断 · 继续加载": "切り捨て · 続きを読み込む",
"已取消": "キャンセル済み",
"已重新读取": "再読み込みしました",
"隐藏被挡住的边（关闭则透视显示整个线架）": "面に隠れた辺を隠す（オフでワイヤーフレーム全体を表示）",
"隐藏该图层": "このレイヤーを隠す",
"用入点与出点生成区间标注": "入点と出点で区間を注釈",
"用系统播放器打开": "システムプレーヤーで開く",
"与打开时的内容对比": "開いた時点の内容と比較",
"预览": "プレビュー",
"原文": "原文",
"再打开一个交付物，就能并排对比": "もう 1 つ成果物を開くと並べて比較できます",
"在并排的两个窗格里切换焦点": "並列した 2 つのペインのフォーカスを切り替え",
"在出点处打点": "出点に打つ",
"在当前位置打点": "現在位置に打つ",
"在入点处打点": "入点に打つ",
"在暂停画面上框选一块区域": "一時停止中のフレームで範囲をドラッグ",
"在这里预览文件并逐处标注；每条标注自动编号，可一次性写回对话。": "ここでファイルをプレビューし、1 件ずつ注釈を付けます。注釈は自動で番号が付き、まとめて会話に送れます。",
"暂不支持大端 PLY": "ビッグエンディアンの PLY は未対応です",
"暂停 / 继续（单手，悬停面板即可）": "一時停止 / 再開（パネル上でホバー）",
"暂停动图（停在当前帧）": "アニメーションを一時停止（このフレームで停止）",
"这次没能跳到那个位置，再点一次试试": "その位置へ移動できませんでした。もう一度お試しください",
"这段太啰嗦，请精简": "この部分は冗長です。簡潔にしてください",
"这个 PDF 没有可搜索的文本层（可能是扫描件），需要 OCR 才能检索": "この PDF には検索可能なテキスト層がありません（スキャンの可能性）。OCR が必要です",
"这个视频浏览器放不了": "この動画はブラウザで再生できません",
"这个视频没能打开": "この動画を開けませんでした",
"这是点云数据，三维面片查看器暂不显示": "点群データです。メッシュビューアでは表示しません",
"着色器编译失败": "シェーダーのコンパイルに失敗しました",
"帧级": "フレーム単位",
"诊断": "診断",
"整份 PDF": "PDF 全体",
"正在保存…": "保存中…",
"正在打开系统播放器…": "システムプレーヤーを開いています…",
"知道了": "了解",
"只把这一条发送到对话框": "この 1 件だけを入力欄に送信",
"只看当前文件的标注": "このファイルのみ",
"逐帧步进（备用，Shift 为 100ms）": "フレーム送り（予備、Shift で 100ms）",
"注入标注脚本": "注釈スクリプトを注入",
"Alt+A/D 逐帧": "Alt+A/D フレーム送り",
"Alt+S 暂停/继续": "Alt+S 一時停止/再開",
"Ctrl+F 搜索": "Ctrl+F 検索",
"HTML 预览内是否运行点选脚本": "HTML プレビュー内でピッカースクリプトを実行",
"OFF 头部缺失": "OFF ヘッダーがありません",
"pdf.js 不可用": "pdf.js を利用できません",
"PLY 缺少 format 行": "PLY に format 行がありません",
"PLY 头部缺失（找不到 end_header）": "PLY ヘッダーがありません（end_header が見つかりません）",
"WebGL 调用出错，画面可能不完整；按 ? 打开帮助可查看渲染计数": "WebGL の呼び出しに失敗しました。表示が不完全な可能性があります。? でヘルプとレンダリングカウンタを表示できます",
"{action}失败：请求没有到达本机服务（{origin}）。请确认 DSH 仍在运行，然后刷新页面重试。": "{action}に失敗しました：リクエストがローカルサービス（{origin}）に届きませんでした。DSH が起動していることを確認して、ページを再読み込みしてください。",
"{action}失败：{message}": "{action}に失敗しました：{message}",
"本地状态过大（{kb} KB），已跳过加载以免卡顿。原有数据未被删除，请先导出或清理后再打开面板。": "ローカル状態が大きすぎます（{kb} KB）。動作を保つため読み込みを省略しました。データは削除されていません。エクスポートまたは整理してからパネルを開き直してください。",
"打开的文档较多（{count} 个），可能影响性能；可关闭部分标签。": "開いているドキュメントが多い（{count} 件）ため、動作が重くなる可能性があります。不要なタブを閉じてください。",
"标注数量已超过上限（{count}/{max}），仍全部保留，但不会再新增。": "注釈が上限（{count}/{max}）を超えています。すべて保持されますが、新規追加はできません。",
"标注数量已达上限（{max}），本次没有新增。请先导出或清理一部分。": "注釈が上限（{max}）に達しました。今回は追加していません。先にエクスポートか整理をしてください。",
"已打开 {count} 个文档，达到同时预览上限（{limit}）。请先关闭一些再打开新文件。": "{count} 件のドキュメントが開かれ、同時プレビューの上限（{limit}）に達しています。いくつか閉じてから開いてください。",
"已打开 {count} 个文档，占用较多内存；建议关闭不用的标签。": "{count} 件のドキュメントが開かれ、メモリを多く使っています。不要なタブを閉じてください。",
"中部": "中央",
"{anchor} · 距左 {left}%、距上 {top}% · {width}% × {height}%": "{anchor} · 左から {left}%、上から {top}% · {width}% × {height}%",
"第 {line} 行": "{line} 行目",
"第 {from}-{to} 行": "{from}-{to} 行目",
"第 {index} 段": "{index} 段落目",
"元素 `{selector}`": "要素 `{selector}`",
"图层 `{selector}`": "レイヤー `{selector}`",
"第 {page} 页 · 引用文字（{lines} 行）": "{page} ページ · 引用テキスト（{lines} 行）",
"第 {page} 页 · {where}": "{page} ページ · {where}",
"区域 ({rect})": "領域 ({rect})",
"顶点 {points}": "頂点 {points}",
"法线 {normal}": "法線 {normal}",
"面积 {area}": "面積 {area}",
"位于模型 {place}": "モデル上の {place}",
"该模型共 {count} 个三角面": "このモデルは {count} 個の三角形",
"以下是我在画布面板中的标注（共 {count} 条），请按编号逐条处理：": "キャンバスパネルでの注釈です（{count} 件）。番号順に対応してください：",
"视频 {size} MB，超过预览上限 {limit} MB；请先裁切，或用更低的码率重新导出。": "動画 {size} MB はプレビュー上限 {limit} MB を超えています。切り出すか、低いビットレートで再書き出ししてください。",
"文件 {size} MB，超过预览上限 {limit} MB；请先转换或裁切后再看。": "ファイル {size} MB はプレビュー上限 {limit} MB を超えています。変換するか切り出してから開いてください。",
"已标注为 #{number}": "#{number} として注釈しました",
"文件 {size} MB，超过可编辑上限 {limit} MB；可以只读查看，需要修改请用外部编辑器。": "ファイル {size} MB は編集上限 {limit} MB を超えています。読み取り専用で表示するか、外部エディタで編集してください。",
"无法读取磁盘内容：{error}": "ディスクから読み取れませんでした：{error}",
"文件已被外部修改{size}，直接保存会覆盖对方的改动。": "ファイルが外部で変更されました{size}。このまま保存すると相手の変更を上書きします。",
"（磁盘上 {bytes} 字节）": "（ディスク上 {bytes} バイト）",
"标记 {range}": "マーク {range}",
"已复制第 {n} 条": "注釈 {n} をコピーしました",
"全部 {count}": "すべて {count}",
" · {count} 条": " · {count} 件",
"{current} ms / {span} ms{raf}": "{current} ms / {span} ms{raf}",
" · JS 帧 {raf}": " · JS フレーム {raf}",
"{count} 个动画{raf}": "{count} 個のアニメーション{raf}",
"当前运行时不支持解压 zip": "このランタイムは zip の解凍に対応していません",
"工作表 {index}": "シート {index}",
"{count} 段": "{count} 段落",
"{count} 页": "{count} ページ",
"{count} 个工作表": "{count} シート",
"第 {page} 页": "{page} ページ",
"{count} 行": "{count} 行",
"没有找到「{term}」": "「{term}」に一致なし",
"第 {page} 页区域": "{page} ページの領域",
"{count} 处 · 第 {index} 处": "{count} 件 · {index} 件目",
"已回退到系统阅读器：{reason}": "システムリーダーに切り替えました：{reason}",
"文件已读取（{kb} KB），可用系统阅读器打开：": "ファイルを読み込みました（{kb} KB）。システムリーダーで開けます：",
"{kb} KB · {pages}": "{kb} KB · {pages}",
"共 {pages} 页": "{pages} ページ",
"拖出一块区域即可标注；框选期间滚轮不可用，再点一次按钮退出": "範囲をドラッグして注釈できます。選択中はホイールが無効です。もう一度ボタンを押すと終了します",
"（当前页 {page}，该标注在第 {hover} 页）": "（現在 {page} ページ、その注釈は {hover} ページ）",
"不是有效的 PSD 文件": "有効な PSD ファイルではありません",
"仅支持 8 位/通道的 PSD（当前 {depth} 位）": "8 ビット/チャンネルの PSD のみ対応しています（現在 {depth} ビット）",
"仅支持 RGB / 灰度 PSD（当前色彩模式 {mode}）": "RGB / グレースケールの PSD のみ対応しています（現在のカラーモード {mode}）",
"PSD 尺寸 {width}×{height} 过大（超过 4000 万像素），请先缩小后再导出": "PSD のサイズ {width}×{height} は 4000 万画素を超えています。縮小してから書き出してください",
"不支持的 PSD 压缩方式：{mode}": "未対応の PSD 圧縮方式：{mode}",
"{width} × {height} · 合成图 · {channels} 通道": "{width} × {height} · 合成 · {channels} チャンネル",
"{count} 个图层/文本": "{count} 個のレイヤー/テキスト",
"像素 ({x}, {y})": "ピクセル ({x}, {y})",
"未知的 PLY 编码：{format}": "不明な PLY エンコーディング：{format}",
"未知的 PLY 属性类型：{type}": "不明な PLY プロパティ型：{type}",
"距离 {value}": "距離 {value}",
"夹角 {value}°": "角度 {value}°",
"{count} 个三角形": "{count} 個の三角形",
"（已抽稀，原 {raw}{truncated}）": "（間引き済み、元は {raw}{truncated}）",
"（缓存）": "（キャッシュ）",
" · 封闭性分析中": " · 閉性を解析中",
"包围盒尺寸 / 表面积 / 体积 / 封闭性": "バウンディングボックス / 表面積 / 体積 / 閉性",
"尺寸 {size} · 面积 {area} · 体积 {volume}{closed} · 顶点 {vertices}": "サイズ {size} · 面積 {area} · 体積 {volume}{closed} · 頂点 {vertices}",
" · 封闭性未分析": " · 閉性は未解析",
" · 封闭": " · 閉じている",
" · 有破面": " · 穴あり",
"三角面 #{triangle}{faces}": "三角形 #{triangle}{faces}",
"（共 {count} 面）": "（計 {count} 面）",
"模型 {size}，超过预览上限 {limit}（约 {triangles} 个三角形）。请先简化或分块导出后再打开。": "モデル {size} はプレビュー上限 {limit}（約 {triangles} 個の三角形）を超えています。簡略化するか分割して書き出してください。",
"{entities} 个实体 · {shapes} 个可绘制元素": "{entities} 個のエンティティ · {shapes} 個の描画要素",
"{extension} 需要专业内核，暂不支持预览": "{extension} は専用エンジンが必要で、プレビューは未対応です",
"图片分辨率为 {pixels} 百万像素，超过预览上限（{limit} 百万像素）。可用图片编辑器缩小后查看。": "画像は {pixels} メガピクセルで、プレビュー上限（{limit} メガピクセル）を超えています。画像エディタで縮小してください。",
"已复制 {width} × {height} 的图像": "{width} × {height} の画像をコピーしました",
"已保存 {width} × {height} 的裁剪": "{width} × {height} の切り抜きを保存しました",
"保存失败：{error}": "保存に失敗しました：{error}",
"无法冻结动图：{error}": "アニメーションを停止できませんでした：{error}",
"已复制 {value}": "{value} をコピーしました",
"已标注 {from}–{to}": "{from}–{to} に注釈しました",
".{ext} 这类格式需要先转成 mp4，或用系统播放器打开。": ".{ext} は先に mp4 に変換するか、システムプレーヤーで開いてください。",
"标注区域 {time}": "{time} の領域",
"超出片长：最长 {time}": "動画の長さを超えています。最長 {time} です",
"跳转到 {time}": "{time} へ移動",
"窗口 {from}–{to}（{scale}）· Alt+滚轮 继续缩放或收回": "表示範囲 {from}–{to}（{scale}）· Alt+ホイールでさらに拡大または戻す",
"插入入点（{time}）": "入点を挿入（{time}）",
"插入出点（{time}）": "出点を挿入（{time}）",
"已填入输入框": "入力欄に入れました",
"已复制到剪贴板": "クリップボードにコピーしました",
"发送失败": "送信に失敗しました",
"没有可发送的标注": "送信する注釈がありません",
"发送标注 ({count})": "注釈を送信（{count}）",
"{state}悬停跟随": "ホバー強調を{state}",
"已处理 {count} 条不参与发送": "処理済み {count} 件は送信されません",
"把两个窗格的标注一起发送（其中 {count} 条来自另一窗格）": "両方のペインの注釈を送信（うち {count} 件はもう一方のペイン）",
"另有 {count} 条在另一侧": "もう一方に {count} 件",
"已导入 {added} 条{updated}": "{added} 件をインポートしました{updated}",
"，更新 {count} 条": "、{count} 件を更新",
"改为左右并排": "左右に並べる",
"改为上下并排": "上下に並べる",
"帮助 · 设置": "ヘルプ · 設定",
"帮助 · 快捷键": "ヘルプ · ショートカット",
"模型产出新文件时切到画布并选中它；关闭后提示词也会改为不主动打开。同一开关也出现在插件配置里{memory}": "モデルが新しいファイルを出すとキャンバスに切り替えて選択します。オフにするとプロンプトからの提案も行われません。同じスイッチはプラグイン設定にもあります{memory}",
"（当前配置不可写，仅本次运行有效）": "（設定が書き込み不可のため、今回の実行中のみ有効です）",
"回到上一个快照": "前のスナップショットに戻す",
"丢弃修改，恢复打开时的内容": "変更を破棄して開いた時点の内容に戻す",
"与打开时的内容逐行对比": "開いた時点の内容と行ごとに比較",
"文件已改动，这条标注的位置可能已偏移": "ファイルが変更されました。この注釈の位置がずれている可能性があります",
"文件改动后已按上下文重新定位": "ファイル変更後、文脈から位置を再特定しました",
"暂停 / 继续（Alt+S）": "一時停止 / 再開（Alt+S）",
"定格中：悬停任意元素 0.5 秒，其余元素淡化": "固定中：要素に 0.5 秒ホバーすると他が薄くなります",
"Alt+S 暂停 / 继续": "Alt+S 一時停止 / 再開",
"按 ? 打开帮助可重新开启": "? でヘルプを開くと再び有効にできます",
"标注脚本已禁用": "注釈スクリプトは無効です",
"缩小（Ctrl+滚轮）": "縮小（Ctrl+ホイール）",
"放大（Ctrl+滚轮）": "拡大（Ctrl+ホイール）",
"测量模式": "測定モード",
"数值来自点击位置的世界坐标": "数値はクリック位置のワールド座標です",
"按法线方向着色": "法線方向で着色",
"法线": "法線",
"远近雾化": "距離フォグ",
"雾": "フォグ",
"显示世界坐标轴": "ワールド座標軸を表示",
"坐标轴": "座標軸",
"三角形数 · 线顶点数（调试）": "三角形数 · 線の頂点数（デバッグ）",
"面数超过 40 万时不生成描边，切到线框仍会显示全部边": "面が 40 万を超えると輪郭線は生成されません。ワイヤーフレームではすべての辺を表示します",
"描边已省略": "輪郭線は省略",
"后退一帧（←）": "前のフレーム（←）",
"前进一帧（→）": "次のフレーム（→）",
"播放速度": "再生速度",
"入点 {time}": "入点 {time}",
"出点 {time}": "出点 {time}",
"导出标注为 JSON": "注釈を JSON でエクスポート",
"已打开 {count} 个交付物": "{count} 個の成果物を開いています",
"已打开的交付物": "開いている成果物",
"在第二窗格": "2 番目のペイン",
"关闭 {name}": "{name} を閉じる",
"拖动调整宽度": "ドラッグで幅を調整",
"帮助：设置": "ヘルプ：設定",
"帮助：快捷键": "ヘルプ：ショートカット",
"帮助内容": "ヘルプの内容",
"   意见：{note}": "   意見：{note}",
"在画布面板中查看": "キャンバスパネルで表示",
"已在画布面板中打开": "キャンバスパネルで開いています",
"工作区": "ワークスペース",
"返回": "戻る",
"读取中…": "読み込み中…",
"空目录": "空のフォルダ",
"两边内容一致": "両方の内容は同じです",
"重试": "再試行",
"关闭标签": "タブを閉じる",
"查看差异": "差分を表示",
"放弃我的修改并重读": "自分の変更を破棄して再読み込み",
"无法预览该 HTML": "この HTML はプレビューできません",
"渲染中…": "レンダリング中…",
"无法预览该 SVG": "この SVG はプレビューできません",
"解析中…": "解析中…",
"仅显示前 {count} 行": "先頭 {count} 行のみ表示",
"无法预览该文档": "このドキュメントはプレビューできません",
"解析文档…": "ドキュメントを解析中…",
"第 {page} 页{title}": "{page} ページ{title}",
"已解析": "解析済み",
"无法读取表格": "表を読み取れません",
"无法渲染该 PDF": "この PDF を描画できません",
"第 {current} / {pages} 页": "{current} / {pages} ページ",
"搜索中…": "検索中…",
"搜索": "検索",
"上一个": "前へ",
"下一个": "次へ",
"该 PDF 已加密，请输入打开密码": "この PDF は暗号化されています。パスワードを入力して開いてください",
"拖出一块区域即可标注；坐标按页面计算": "範囲をドラッグして注釈できます。座標はページ基準です",
"无法读取 PDF": "PDF を読み取れません",
"无法预览该设计文件": "このデザインファイルはプレビューできません",
"解析设计文件…": "デザインファイルを解析中…",
"没有解析到图层或文本": "レイヤーやテキストを解析できませんでした",
"无法预览该模型": "このモデルはプレビューできません",
"解析模型…": "モデルを解析中…",
"左键旋转 · 右键/Shift 拖动平移 · 滚轮缩放 · 双击居中 · 1-5 前/后/右/左/顶 · 6 底 · 7 等轴测 · F 复位": "左ドラッグで回転 · 右ドラッグ / Shift+ドラッグで平行移動 · ホイールで拡大縮小 · ダブルクリックで中央 · 1-5 前/後/右/左/上 · 6 下 · 7 等角 · F リセット",
"无法读取该图纸": "この図面を読み取れません",
"解析图纸…": "図面を解析中…",
"适应窗口": "ウィンドウに合わせる",
"放大": "拡大",
"缩小": "縮小",
"拖动平移 · 滚轮朝光标缩放 · 双击适应窗口": "ドラッグで移動 · ホイールでカーソル位置を拡大縮小 · ダブルクリックでフィット",
"无法读取图片": "画像を読み取れません",
"框选中…": "選択中…",
"框选区域": "範囲を選択",
"适应": "フィット",
"Shift 悬停取样": "Shift+ホバーでサンプリング",
"{count} 个 SVG 图层": "{count} 個の SVG レイヤー",
"画布渲染出错，已隔离，界面其余部分不受影响": "キャンバスの描画でエラーが発生しました。切り離してあるため、パネルの他の部分はそのまま使えます",
"加载中…": "読み込み中…",
"此窗口不支持嵌入对话": "このウィンドウは会話を埋め込めません",
"未打开交付物": "成果物が開かれていません",
"画布 · 还没有打开交付物": "キャンバス · まだ成果物がありません",
"支持": "対応",
"对话加载中…": "会話を読み込み中…",
"开": "オン",
"关": "オフ",
"整文件": "ファイル全体",
"源代码": "ソースコード",
"流程图": "フローチャート",
"已更新标注": "注釈を更新しました",
"未能添加标注": "注釈を追加できませんでした",
"写下对这段代码的修改意见": "このコードへの修正意見を書いてください",
"更新标注": "注釈を更新",
"添加标注": "注釈を追加",
"点击节点可固定并添加标注": "ノードをクリックすると固定して注釈を追加できます",
"顶层代码": "トップレベルコード",
"开始": "開始",
"结束": "終了",
"是": "はい",
"否": "いいえ",
"循环": "ループ",
"{count} 个函数": "{count} 個の関数",
"纸墨": "紙とインク",
"蓝图": "設計図",
"霓虹": "ネオン",
"流程图节点：{label}": "フローチャートのノード：{label}",
"无法生成流程图：{error}": "フローチャートを生成できません：{error}",
"正在读取代码…": "コードを読み込み中…",
"正在读取模块文件… {loaded}/{total}": "モジュールファイルを読み込み中… {loaded}/{total}",
"正在生成流程图…": "フローチャートを生成中…",
"正在读取代码… {lines} 行": "コードを読み込み中… {lines} 行",
"这一级没有可显示的代码行。": "このレベルに表示できるコード行はありません。",
"流程粒度": "フローチャートの粒度",
"模块": "モジュール",
"函数": "関数",
"逐行": "行単位",
"切换粒度": "粒度を切り替え",
"选择流程图样式": "フローチャートのスタイルを選択",
"样式": "スタイル",
"{nodes} 个节点 · {edges} 条连线": "{nodes} 個のノード · {edges} 本の線",
"拖动平移 · Ctrl+滚轮缩放": "ドラッグで移動 · Ctrl+ホイールでズーム",
"已选第 {from}–{to} 行": "選択中：{from}–{to} 行目",
"已读取 {lines} 行": "{lines} 行を読み込み済み",
"添加并发送": "追加して送信",
"更新并发送": "更新して送信",
"折叠类 {name}": "クラス {name} を折りたたむ",
"展开类 {name}": "クラス {name} を展開",
"自动识别": "自動判定",
"未知语言": "不明な言語",
"流程图语言": "フローチャートの言語",
"手动指定语言": "言語を手動で指定",
"后缀 .{ext} 指向 {extLang}，内容更像 {lang}": "拡張子 .{ext} は {extLang} を示しますが、内容は {lang} に近いようです",
"内容较多，仅渲染视口附近的 {nodes} 个节点与 {edges} 条连线": "規模が大きいため、表示範囲付近の {nodes} 個のノードと {edges} 本の線のみを描画しています",
"异常": "異常",
"跳出": "脱出",
"继续": "継続",
"入口": "入口",
"注": "注",
"循环正常结束": "ループが正常終了",
"出口": "出口",
"图例": "凡例",
"形状": "図形",
"连线": "線",
"判断": "分岐",
"声明": "宣言",
"语句": "文",
"汇合点": "合流点",
"输入 / 输出": "入出力",
"返回 / 抛出": "return / throw",
"顺序 / 调用": "順序 / 呼び出し",
"条件为否": "条件が偽",
"依赖": "依存",
"错误返回": "エラー返却",
"回边": "戻り辺",
"递归": "再帰",
"贯穿": "フォールスルー",
"注释": "コメント",
"显示注释": "コメントを表示",
"放大查看细节": "拡大すると詳細が表示されます",
"搜索节点或行号": "ノードまたは行番号を検索",
"上一个匹配": "前の一致",
"下一个匹配": "次の一致",
"{count} 个匹配": "一致 {count} 件",
"没有匹配": "一致なし",
"实际大小": "実際のサイズ",
"回到初始视图": "初期表示に戻る",
"小地图": "ミニマップ",
"逐行模式有 {nodes} 个节点，超过 {limit} 个，已折叠为函数分组": "行モードは {nodes} 個のノードで、上限 {limit} を超えています。関数グループに折りたたみました",
"仍然逐行显示": "それでも行ごとに表示",
"模块文件 {total} 个，超过 {limit} 个，仅显示当前文件与直接依赖（{kept} 个）": "モジュールファイル {total} 個は上限 {limit} を超えています。現在のファイルと直接の依存のみ表示（{kept} 個）",
"展开分组 {name}": "グループ {name} を展開",
"折叠分组 {name}": "グループ {name} を折りたたむ",
"{count} 个节点": "{count} 個のノード",
"在源代码中打开第 {line} 行": "ソースコードの {line} 行目を開く",
"展开小地图": "ミニマップを拡大",
"收起小地图": "ミニマップを縮小",
});
Object.assign(CANVAS_DICTS.es, {
"中": "Centro",
"等待会话…": "Esperando la sesión…",
"退出框选": "Dejar de seleccionar",
"已复制": "Copiado",
" · 画面区域": " · región",
"保存": "Guardar",
"保存中…": "Guardando…",
"标记此页": "Marcar esta página",
"标注": "Anotar",
"打开方式": "Cómo abrir",
"打开工作区文件": "Abrir un archivo del espacio de trabajo",
"关闭": "Cerrar",
"记住路径": "Recordar ruta",
"空标注": "Anotación vacía",
"框选标注": "Anotación de región",
"上": "Arriba",
"下": "Abajo",
"先框选一块区域": "Primero selecciona una región",
"选取": "Seleccionar",
"右": "Derecha",
"在页面上拖出一块区域并标注": "Arrastra una región en la página y anótala",
"暂停": "Pausar",
"诊断信息已复制": "Diagnóstico copiado",
"左": "Izquierda",
"　点左上「打开工作区文件」，或由模型工具打开；同一文件只保留一个标签。": "Usa «Abrir un archivo del espacio de trabajo» arriba a la izquierda, o deja que el modelo abra uno; cada archivo mantiene una sola pestaña.",
"　文本划选行、HTML 点选元素、图片框选区域、表格点选单元格、三维点选三角面、DXF 点选图元、PSD 点取样像素。": "Selecciona líneas de texto, haz clic en elementos HTML, arrastra una región sobre imágenes, elige celdas de tablas, haz clic en triángulos 3D, entidades DXF o píxeles PSD.",
"　在下方标注里写意见 → 点「发送标注」，按编号写入输入框；「清空」从 1 重新编号。": "Escribe una nota en una anotación y pulsa «Enviar anotaciones» para insertarlas numeradas en el campo de texto; «Limpiar» reinicia la numeración en 1.",
"，已达上限截断": ", truncado en el límite",
"? 全部键位": "? todos los atajos",
"（未填写，请按引用判断）": "(sin nota: juzga por la cita)",
"＋ 把当前意见存为模板": "+ Guardar esta nota como plantilla",
"3MF 里没有找到 .model 文件": "No hay ningún archivo .model dentro del 3MF",
"把框选区域保存为 <文件名>.crop.png": "Guardar la región como <name>.crop.png",
"把框选区域复制为 PNG": "Copiar la región como PNG",
"把全部标注发送到对话框": "Enviar todas las anotaciones al campo de texto",
"把选中的文字标注下来（引用原文）": "Anotar el texto seleccionado (citar)",
"帮助与键位": "Ayuda y atajos",
"保存区域": "Guardar región",
"边": "Borde",
"编辑": "Editar",
"标尺": "Regla",
"标记出点": "Marcar punto de salida",
"标记此刻": "Marcar aquí",
"标记区间": "Marcar intervalo",
"标记入点": "Marcar punto de entrada",
"标记为已处理": "Marcar como hecho",
"标记整份文档": "Marcar todo el documento",
"标签还指向旧位置；把它关掉即可，不会影响磁盘上的文件。": "La pestaña aún apunta a la ubicación antigua; cerrarla no toca el archivo en disco.",
"标注测量": "Anotar medición",
"标注选中文字": "Anotar selección",
"并排对比（再按一次收起）": "Comparar en paralelo (pulsa otra vez para contraer)",
"并排对比（Alt+\\\\\\\\）": "Comparar en paralelo (Alt+\\)",
"并排时另一个窗格里的标注会一起发送": "Las anotaciones del otro panel también se envían",
"并排时先退出并排": "Primero sal del modo paralelo",
"播放": "Reproducir",
"补上异常分支": "Añade la rama de error que falta",
"不是有效的 JSON": "JSON no válido",
"不是有效的 zip 容器": "No es un contenedor zip válido",
"测角": "Ángulo",
"测距": "Distancia",
"测量": "Medir",
"插入常用意见": "Insertar una nota guardada",
"查看": "Ver",
"查找…": "Buscar…",
"差异": "Diferencias",
"常用意见": "Notas guardadas",
"撤销": "Deshacer",
"程序链接失败": "Falló el enlace del programa",
"磁盘内容 ← → 我的修改": "En disco ← → mis cambios",
"打开": "Abrir",
"当前环境不支持 WebGL": "WebGL no está disponible aquí",
"当前文件还没有标注": "Este archivo aún no tiene anotaciones",
"当前运行时不支持内置 PDF 预览": "Este entorno no puede previsualizar PDF incrustados",
"导出": "Exportar",
"导出标注 JSON": "Exportar anotaciones como JSON",
"导入": "Importar",
"导入标注 JSON": "Importar anotaciones desde JSON",
"导入标注 JSON（相同位置复用原编号）": "Importar anotaciones (la misma posición reutiliza su número)",
"等待会话连接后即可打开文件…": "Esperando a que se conecte la sesión…",
"点击标注这一段": "Anotar este párrafo",
"点击标注这一项": "Anotar este elemento",
"点击标注这一页": "Anotar esta página",
"点两处测量距离": "Haz clic en dos puntos para medir",
"点两处量像素距离": "Haz clic en dos puntos para una distancia en píxeles",
"点三处测量夹角（中间点为顶点）": "Haz clic en tres puntos para medir el ángulo (el central es el vértice)",
"调整两侧比例": "Ajustar la división",
"读取不到文件内容": "No se pudo leer el archivo",
"对比": "Comparar",
"发后清空": "Limpiar tras enviar",
"发送": "Enviar",
"发送标注后清空列表": "Limpiar la lista tras enviar",
"发送标注后自动清空列表（Ctrl+Enter 也能发送）": "Limpiar la lista tras enviar (Ctrl+Enter también envía)",
"发送后清空": "Limpiar tras enviar",
"复位取景（Shift+F 也复位视角）": "Restablecer la vista (Shift+F restablece la cámara)",
"复制区域": "Copiar región",
"复制失败，可在控制台执行 __dshCanvasReport()": "No se pudo copiar; ejecuta __dshCanvasReport() en la consola",
"复制失败：当前环境不允许写剪贴板": "No se pudo copiar: el portapapeles no es escribible aquí",
"复制这个颜色的 HEX": "Copiar este color como HEX",
"复制这一条的 Markdown": "Copiar esta entrada como Markdown",
"复制诊断信息": "Copiar diagnóstico",
"该": "este ",
"该 .ai 不含 PDF 兼容数据（可能是纯 EPS），请另存为 PDF 后再预览": "Este .ai no tiene datos compatibles con PDF (probablemente EPS puro); guárdalo como PDF para previsualizarlo",
"该设计格式是私有封装，暂不支持解析，请导出为 PNG / PDF / .psd": "Este formato de diseño es un contenedor privado; expórtalo como PNG / PDF / .psd",
"改成主动语态": "Usa la voz activa",
"跟随": "Seguir",
"更多操作": "Más",
"关闭帮助": "Cerrar ayuda",
"关闭帮助（Esc 或 ?）": "Cerrar ayuda (Esc o ?)",
"关闭当前标签": "Cerrar esta pestaña",
"关闭该交付物": "Cerrar este entregable",
"关闭所有标签": "Cerrar todas las pestañas",
"后": "Atrás",
"后退 / 前进一帧（Shift 为 100ms）": "Fotograma anterior / siguiente (Shift: 100 ms)",
"后退一帧（JS 帧无法回退）": "Fotograma anterior (los fotogramas JS no retroceden)",
"画布": "Lienzo",
"画布面板": "Panel del lienzo",
"画布面板 / Canvas panel": "Panel del lienzo",
"回到对话": "Volver a la conversación",
"回滚": "Revertir",
"或让模型调用 canvas 工具，打开的文件会自动出现在这里": "O deja que el modelo llame a la herramienta de lienzo; los archivos abiertos aparecen aquí",
"记住当前目录，下次打开直接回到这里": "Recordar esta carpeta para la próxima apertura",
"继续": "Continuar",
"继续播放动图": "Reanudar la animación",
"仅在线框模式下可用：隐藏被面挡住的边": "Solo malla: ocultar bordes detrás de caras",
"旧版 Office / OpenDocument 暂不支持预览，请先另存为 .docx / .xlsx / .pptx": "Office heredado / OpenDocument no se pueden previsualizar; guarda como .docx / .xlsx / .pptx",
"开启": "Activado",
"看快捷键": "Atajos",
"可导出为 .glb / .obj / .stl（三维）或 .dxf（二维图纸）后在面板中查看：": "Exporta como .glb / .obj / .stl (3D) o .dxf (plano 2D) para verlo aquí:",
"可能是缺少这种编码的解码器；换成 mp4（H.264）通常就能放，也可以用系统播放器打开。": "Puede faltar el decodificador de este códec; mp4 (H.264) suele reproducirse, o ábrelo con el reproductor del sistema.",
"快捷键": "Atajos",
"框选画面": "Seleccionar región",
"没能调起播放器，可以手动从文件夹打开": "No se pudo iniciar el reproductor; abre el archivo desde su carpeta",
"没有解析到三角形，可能格式不受支持或模型为空": "No se analizaron triángulos; el formato puede no ser compatible o el modelo estar vacío",
"密码": "Contraseña",
"密码错误，请重试": "Contraseña incorrecta, inténtalo de nuevo",
"面": "Cara",
"前": "Frente",
"前 / 后 / 右 / 左 / 顶 / 底 / 等轴测": "Frente / atrás / derecha / izquierda / arriba / abajo / isométrica",
"前进一帧": "Fotograma siguiente",
"前进一帧（含一个 JS 帧）": "Fotograma siguiente (incluye un fotograma JS)",
"切换标签（加 Shift 反向）": "Cambiar de pestaña (Shift invierte)",
"清除入出点": "Borrar puntos de entrada/salida",
"清空标注": "Borrar anotaciones",
"缺少版本信息，本次保存无法检测外部改动": "Sin información de versión; este guardado no puede detectar cambios externos",
"删除标记": "Borrar marca",
"删除这条模板": "Borrar esta plantilla",
"上一个匹配（Shift+Enter）": "Coincidencia anterior (Shift+Enter)",
"设置": "Ajustes",
"时间格式不对：试试 12.4、01:23.4 或 01:02:03.5": "Formato de tiempo incorrecto: prueba 12.4, 01:23.4 o 01:02:03.5",
"视频还在准备，稍等一下再点": "El vídeo aún se está preparando; inténtalo de nuevo en un momento",
"视频时长还没读取出来，稍等一下再点": "Aún no se conoce la duración; inténtalo de nuevo en un momento",
"输入时间后回车跳转：12.4 / 01:23.4 / 01:02:03.5": "Escribe un tiempo y pulsa Enter: 12.4 / 01:23.4 / 01:02:03.5",
"术语前后不一致，请统一": "Terminología inconsistente; unifícala",
"搜索标注（跨文件）": "Buscar anotaciones (todos los archivos)",
"搜索全文…": "Buscar en el texto…",
"跳到这一时刻": "Ir a este momento",
"跳转": "Ir",
"跳转到指定时间": "Ir a un tiempo",
"图片": "Imagen",
"退出编辑": "Salir de edición",
"退出框选，恢复滚动": "Dejar de seleccionar y volver a desplazar",
"拖动调整比例 · 双击复位": "Arrastra para redimensionar · doble clic para restablecer",
"拖动调整标注区高度（双击复位）": "Arrastra para cambiar la altura del área de anotaciones (doble clic restablece)",
"拖动选段 → 标注区间；单击跳转；右键插入入/出点；Alt+滚轮 放大时间轴": "Arrastra para marcar un intervalo; clic para saltar; clic derecho para fijar entrada/salida; Alt+rueda amplía la línea de tiempo",
"未取得文件绝对路径，无法保存": "Sin ruta absoluta para este archivo; no se puede guardar",
"文件不存在或已被移动": "El archivo no existe o se ha movido",
"文件超过一次读取量，点击继续加载": "El archivo supera una lectura; haz clic para cargar más",
"文件里没有 marks 数组": "No hay un array marks en el archivo",
"文件选择器下次回到上次目录": "El selector vuelve a la última carpeta",
"文件已被外部修改": "El archivo cambió fuera del panel",
"无动画": "Sin animación",
"无法编码图像": "No se puede codificar la imagen",
"无法读取该文件": "No se puede leer este archivo",
"无法解析 SVG": "No se puede analizar el SVG",
"无匹配": "Sin coincidencias",
"下次打开回到这个目录（点击关闭）": "Se reabre en esta carpeta (clic para desactivar)",
"下一个匹配（Enter）": "Coincidencia siguiente (Enter)",
"显示 / 隐藏本帮助": "Mostrar / ocultar esta ayuda",
"显示 Markdown 原文": "Mostrar el origen Markdown",
"显示该图层": "Mostrar esta capa",
"显示全部工具": "Mostrar todas las herramientas",
"显示三角边": "Mostrar bordes de triángulos",
"显示三角形 / 绘制计数": "Triángulos / llamadas de dibujo",
"显示实体面（关掉后只看线框）": "Mostrar caras sólidas (desactivado: solo malla)",
"显示渲染结果": "Mostrar el resultado renderizado",
"消隐": "Ocultar caras",
"写修改意见，发送时按编号带上": "Escribe una petición de cambio; se envía numerada",
"新产物自动打开": "Abrir nuevos entregables automáticamente",
"需要 .glb（或内嵌 data URI 的 .gltf）；外部 .bin 无法读取": "Necesita .glb (o un .gltf con data URI incrustada); un .bin externo no se puede leer",
"悬停标注时自动滚动到对应内容": "Desplazarse al contenido al pasar sobre una anotación",
"悬停标注行时高亮画布中的位置": "Resaltar la posición en el lienzo al pasar sobre una fila",
"悬停高亮": "Resaltado al pasar",
"选择器未注入：右上角菜单里的「注入脚本」开关是关闭状态，打开后悬停元素才能选中。": "Selector no inyectado: activa «Inyectar script» en el menú superior derecho para seleccionar elementos al pasar.",
"渲染": "Renderizar",
"渲染调试计数": "Contadores de depuración del render",
"页码": "Número de página",
"页数未知（压缩流）": "Número de páginas desconocido (flujo comprimido)",
"已保存": "Guardado",
"已处理，点击撤销": "Hecho: clic para deshacer",
"已存": "Guardado",
"已交给系统播放器": "Enviado al reproductor del sistema",
"已截断 · 继续加载": "Truncado · cargar más",
"已取消": "Cancelado",
"已重新读取": "Recargado",
"隐藏被挡住的边（关闭则透视显示整个线架）": "Ocultar bordes detrás de caras (desactivado: ver toda la malla)",
"隐藏该图层": "Ocultar esta capa",
"用入点与出点生成区间标注": "Marcar el intervalo entrada–salida",
"用系统播放器打开": "Abrir con el reproductor del sistema",
"与打开时的内容对比": "Comparar con la versión que abriste",
"预览": "Vista previa",
"原文": "Origen",
"再打开一个交付物，就能并排对比": "Abre otro entregable para comparar en paralelo",
"在并排的两个窗格里切换焦点": "Cambiar el foco entre los paneles",
"在出点处打点": "Marcar en el punto de salida",
"在当前位置打点": "Marcar en la posición actual",
"在入点处打点": "Marcar en el punto de entrada",
"在暂停画面上框选一块区域": "Arrastra una región en el fotograma pausado",
"在这里预览文件并逐处标注；每条标注自动编号，可一次性写回对话。": "Previsualiza archivos aquí y anótalos uno a uno; cada nota se numera y puede volver al chat en un solo mensaje.",
"暂不支持大端 PLY": "PLY big-endian aún no es compatible",
"暂停 / 继续（单手，悬停面板即可）": "Pausar / reanudar (pasa el cursor sobre el panel)",
"暂停动图（停在当前帧）": "Pausar la animación (mantener este fotograma)",
"这次没能跳到那个位置，再点一次试试": "Ese salto no funcionó; inténtalo de nuevo",
"这段太啰嗦，请精简": "Esta parte es verbosa; condénsala",
"这个 PDF 没有可搜索的文本层（可能是扫描件），需要 OCR 才能检索": "Este PDF no tiene capa de texto buscable (probablemente un escaneo); hace falta OCR",
"这个视频浏览器放不了": "Este vídeo no se puede reproducir en el navegador",
"这个视频没能打开": "No se pudo abrir este vídeo",
"这是点云数据，三维面片查看器暂不显示": "Datos de nube de puntos; el visor de mallas no los muestra",
"着色器编译失败": "Falló la compilación del shader",
"帧级": "Nivel de fotograma",
"诊断": "Diagnóstico",
"整份 PDF": "PDF completo",
"正在保存…": "Guardando…",
"正在打开系统播放器…": "Abriendo el reproductor del sistema…",
"知道了": "Entendido",
"只把这一条发送到对话框": "Enviar solo esta al campo de texto",
"只看当前文件的标注": "Solo este archivo",
"逐帧步进（备用，Shift 为 100ms）": "Avance por fotogramas (alternativa; Shift: 100 ms)",
"注入标注脚本": "Inyectar el script de selección",
"Alt+A/D 逐帧": "Alt+A/D avance por fotogramas",
"Alt+S 暂停/继续": "Alt+S pausar/reanudar",
"Ctrl+F 搜索": "Ctrl+F buscar",
"HTML 预览内是否运行点选脚本": "Ejecutar el script de selección dentro de la vista HTML",
"OFF 头部缺失": "Falta la cabecera OFF",
"pdf.js 不可用": "pdf.js no disponible",
"PLY 缺少 format 行": "Al PLY le falta la línea format",
"PLY 头部缺失（找不到 end_header）": "Falta la cabecera PLY (no hay end_header)",
"WebGL 调用出错，画面可能不完整；按 ? 打开帮助可查看渲染计数": "Falló una llamada WebGL; la vista puede estar incompleta. Pulsa ? para ver la ayuda y los contadores de render",
"{action}失败：请求没有到达本机服务（{origin}）。请确认 DSH 仍在运行，然后刷新页面重试。": "{action} falló: la solicitud no llegó al servicio local ({origin}). Comprueba que DSH sigue en ejecución y recarga la página.",
"{action}失败：{message}": "{action} falló: {message}",
"本地状态过大（{kb} KB），已跳过加载以免卡顿。原有数据未被删除，请先导出或清理后再打开面板。": "El estado local es demasiado grande ({kb} KB); se omitió la carga para mantener el panel ágil. No se borró nada: exporta o limpia algunos datos y vuelve a abrir el panel.",
"打开的文档较多（{count} 个），可能影响性能；可关闭部分标签。": "Hay muchos documentos abiertos ({count}); puede ralentizarse: cierra algunas pestañas.",
"标注数量已超过上限（{count}/{max}），仍全部保留，但不会再新增。": "Hay más anotaciones que el límite ({count}/{max}); se conservaron todas, pero no se añadirán nuevas.",
"标注数量已达上限（{max}），本次没有新增。请先导出或清理一部分。": "Límite de anotaciones alcanzado ({max}); no se añadió nada. Exporta o limpia algunas primero.",
"已打开 {count} 个文档，达到同时预览上限（{limit}）。请先关闭一些再打开新文件。": "Hay {count} documentos abiertos, alcanzando el límite de vista previa simultánea ({limit}). Cierra algunos antes de abrir otro archivo.",
"已打开 {count} 个文档，占用较多内存；建议关闭不用的标签。": "Hay {count} documentos abiertos y usan mucha memoria; cierra las pestañas que no necesites.",
"中部": "Medio",
"{anchor} · 距左 {left}%、距上 {top}% · {width}% × {height}%": "{anchor} · {left}% desde la izquierda, {top}% desde arriba · {width}% × {height}%",
"第 {line} 行": "Línea {line}",
"第 {from}-{to} 行": "Líneas {from}-{to}",
"第 {index} 段": "Párrafo {index}",
"元素 `{selector}`": "Elemento `{selector}`",
"图层 `{selector}`": "Capa `{selector}`",
"第 {page} 页 · 引用文字（{lines} 行）": "Página {page} · texto citado ({lines} líneas)",
"第 {page} 页 · {where}": "Página {page} · {where}",
"区域 ({rect})": "Región ({rect})",
"顶点 {points}": "Vértice {points}",
"法线 {normal}": "Normal {normal}",
"面积 {area}": "Área {area}",
"位于模型 {place}": "En el modelo {place}",
"该模型共 {count} 个三角面": "Este modelo tiene {count} triángulos",
"以下是我在画布面板中的标注（共 {count} 条），请按编号逐条处理：": "Estas son mis anotaciones del panel del lienzo ({count}); procésalas por número:",
"视频 {size} MB，超过预览上限 {limit} MB；请先裁切，或用更低的码率重新导出。": "El vídeo ocupa {size} MB y supera el límite de vista previa de {limit} MB; recórtalo o expórtalo con menos bitrate.",
"文件 {size} MB，超过预览上限 {limit} MB；请先转换或裁切后再看。": "El archivo ocupa {size} MB y supera el límite de vista previa de {limit} MB; conviértelo o recórtalo primero.",
"已标注为 #{number}": "Marcado como #{number}",
"文件 {size} MB，超过可编辑上限 {limit} MB；可以只读查看，需要修改请用外部编辑器。": "El archivo ocupa {size} MB y supera el límite de edición de {limit} MB; puedes verlo en solo lectura o editarlo en un editor externo.",
"无法读取磁盘内容：{error}": "No se pudo leer el archivo del disco: {error}",
"文件已被外部修改{size}，直接保存会覆盖对方的改动。": "El archivo cambió fuera del panel{size}; guardar ahora sobrescribiría el otro cambio.",
"（磁盘上 {bytes} 字节）": " ({bytes} bytes en disco)",
"标记 {range}": "Marca {range}",
"已复制第 {n} 条": "Anotación {n} copiada",
"全部 {count}": "Todas {count}",
" · {count} 条": " · {count} elementos",
"{current} ms / {span} ms{raf}": "{current} ms / {span} ms{raf}",
" · JS 帧 {raf}": " · fotograma JS {raf}",
"{count} 个动画{raf}": "{count} animaciones{raf}",
"当前运行时不支持解压 zip": "Este entorno no puede descomprimir archivos",
"工作表 {index}": "Hoja {index}",
"{count} 段": "{count} párrafos",
"{count} 页": "{count} páginas",
"{count} 个工作表": "{count} hojas",
"第 {page} 页": "Página {page}",
"{count} 行": "{count} filas",
"没有找到「{term}」": "Sin coincidencias para «{term}»",
"第 {page} 页区域": "Región de la página {page}",
"{count} 处 · 第 {index} 处": "{count} resultados · {index}",
"已回退到系统阅读器：{reason}": "Se usó el lector del sistema: {reason}",
"文件已读取（{kb} KB），可用系统阅读器打开：": "Archivo leído ({kb} KB); ábrelo con el lector del sistema:",
"{kb} KB · {pages}": "{kb} KB · {pages}",
"共 {pages} 页": "{pages} páginas",
"拖出一块区域即可标注；框选期间滚轮不可用，再点一次按钮退出": "Arrastra una región para anotar; la rueda está desactivada mientras seleccionas: pulsa el botón otra vez para parar",
"（当前页 {page}，该标注在第 {hover} 页）": " (página actual {page}; esa anotación está en la página {hover})",
"不是有效的 PSD 文件": "No es un archivo PSD válido",
"仅支持 8 位/通道的 PSD（当前 {depth} 位）": "Solo se admiten PSD de 8 bits por canal (este es de {depth} bits)",
"仅支持 RGB / 灰度 PSD（当前色彩模式 {mode}）": "Solo se admiten PSD RGB / escala de grises (este tiene modo de color {mode})",
"PSD 尺寸 {width}×{height} 过大（超过 4000 万像素），请先缩小后再导出": "El PSD mide {width}×{height}, más de 40 megapíxeles; redúcelo antes de exportar",
"不支持的 PSD 压缩方式：{mode}": "Compresión PSD no compatible: {mode}",
"{width} × {height} · 合成图 · {channels} 通道": "{width} × {height} · compuesto · {channels} canales",
"{count} 个图层/文本": "{count} capas/texto",
"像素 ({x}, {y})": "Píxel ({x}, {y})",
"未知的 PLY 编码：{format}": "Codificación PLY desconocida: {format}",
"未知的 PLY 属性类型：{type}": "Tipo de propiedad PLY desconocido: {type}",
"距离 {value}": "Distancia {value}",
"夹角 {value}°": "Ángulo {value}°",
"{count} 个三角形": "{count} triángulos",
"（已抽稀，原 {raw}{truncated}）": " (diezmado, {raw} originalmente{truncated})",
"（缓存）": " (en caché)",
" · 封闭性分析中": " · analizando estanqueidad",
"包围盒尺寸 / 表面积 / 体积 / 封闭性": "Caja envolvente / superficie / volumen / estanqueidad",
"尺寸 {size} · 面积 {area} · 体积 {volume}{closed} · 顶点 {vertices}": "Tamaño {size} · área {area} · volumen {volume}{closed} · vértices {vertices}",
" · 封闭性未分析": " · estanqueidad sin analizar",
" · 封闭": " · estanco",
" · 有破面": " · tiene agujeros",
"三角面 #{triangle}{faces}": "Triángulo #{triangle}{faces}",
"（共 {count} 面）": " ({count} caras)",
"模型 {size}，超过预览上限 {limit}（约 {triangles} 个三角形）。请先简化或分块导出后再打开。": "El modelo ocupa {size} y supera el límite de vista previa de {limit} (unos {triangles} triángulos). Simplifícalo o divide la exportación primero.",
"{entities} 个实体 · {shapes} 个可绘制元素": "{entities} entidades · {shapes} elementos dibujables",
"{extension} 需要专业内核，暂不支持预览": "{extension} necesita un motor propietario; la vista previa no es compatible",
"图片分辨率为 {pixels} 百万像素，超过预览上限（{limit} 百万像素）。可用图片编辑器缩小后查看。": "La imagen tiene {pixels} megapíxeles y supera el límite de vista previa ({limit} megapíxeles). Redúcela en un editor de imágenes.",
"已复制 {width} × {height} 的图像": "Imagen de {width} × {height} copiada",
"已保存 {width} × {height} 的裁剪": "Recorte de {width} × {height} guardado",
"保存失败：{error}": "No se pudo guardar: {error}",
"无法冻结动图：{error}": "No se pudo congelar la animación: {error}",
"已复制 {value}": "{value} copiado",
"已标注 {from}–{to}": "Marcado {from}–{to}",
".{ext} 这类格式需要先转成 mp4，或用系统播放器打开。": ".{ext} debe convertirse a mp4 primero, o abrirse con el reproductor del sistema.",
"标注区域 {time}": "Región en {time}",
"超出片长：最长 {time}": "Fuera del clip: lo máximo es {time}",
"跳转到 {time}": "Ir a {time}",
"窗口 {from}–{to}（{scale}）· Alt+滚轮 继续缩放或收回": "Ventana {from}–{to} ({scale}) · Alt+rueda para ampliar más o restablecer",
"插入入点（{time}）": "Insertar punto de entrada ({time})",
"插入出点（{time}）": "Insertar punto de salida ({time})",
"已填入输入框": "Insertado en el campo de texto",
"已复制到剪贴板": "Copiado al portapapeles",
"发送失败": "No se pudo enviar",
"没有可发送的标注": "No hay anotaciones que enviar",
"发送标注 ({count})": "Enviar anotaciones ({count})",
"{state}悬停跟随": "Resaltado al pasar: {state}",
"已处理 {count} 条不参与发送": "{count} hechas, no se envían",
"把两个窗格的标注一起发送（其中 {count} 条来自另一窗格）": "Enviar las anotaciones de ambos paneles (incluidas {count} del otro panel)",
"另有 {count} 条在另一侧": "{count} más en el otro lado",
"已导入 {added} 条{updated}": "{added} importadas{updated}",
"，更新 {count} 条": ", {count} actualizadas",
"改为左右并排": "Cambiar a paralelo",
"改为上下并排": "Cambiar a apilado",
"帮助 · 设置": "Ayuda · ajustes",
"帮助 · 快捷键": "Ayuda · atajos",
"模型产出新文件时切到画布并选中它；关闭后提示词也会改为不主动打开。同一开关也出现在插件配置里{memory}": "Los nuevos entregables cambian al lienzo y se seleccionan; desactivarlo también evita que el prompt lo pida. El mismo interruptor está en los ajustes del plugin{memory}",
"（当前配置不可写，仅本次运行有效）": " (los ajustes son de solo lectura, así que dura solo esta ejecución)",
"回到上一个快照": "Volver a la instantánea anterior",
"丢弃修改，恢复打开时的内容": "Descartar cambios y restaurar la versión abierta",
"与打开时的内容逐行对比": "Comparar línea a línea con la versión abierta",
"文件已改动，这条标注的位置可能已偏移": "El archivo cambió; esta anotación puede haberse desplazado",
"文件改动后已按上下文重新定位": "Reubicada por contexto tras cambiar el archivo",
"暂停 / 继续（Alt+S）": "Pausar / reanudar (Alt+S)",
"定格中：悬停任意元素 0.5 秒，其余元素淡化": "Congelado: pasa 0,5 s sobre un elemento para atenuar el resto",
"Alt+S 暂停 / 继续": "Alt+S pausar / reanudar",
"按 ? 打开帮助可重新开启": "Pulsa ? para abrir la ayuda y volver a activarlo",
"标注脚本已禁用": "Script de selección desactivado",
"缩小（Ctrl+滚轮）": "Alejar (Ctrl+rueda)",
"放大（Ctrl+滚轮）": "Acercar (Ctrl+rueda)",
"测量模式": "Modo de medición",
"数值来自点击位置的世界坐标": "Los valores son coordenadas de mundo en el punto pulsado",
"按法线方向着色": "Colorear por normal",
"法线": "Normales",
"远近雾化": "Niebla por distancia",
"雾": "Niebla",
"显示世界坐标轴": "Mostrar los ejes del mundo",
"坐标轴": "Ejes",
"三角形数 · 线顶点数（调试）": "Triángulos · vértices de líneas (depuración)",
"面数超过 40 万时不生成描边，切到线框仍会显示全部边": "Por encima de 400 mil caras no se genera contorno; la malla sigue mostrando todos los bordes",
"描边已省略": "Contorno omitido",
"后退一帧（←）": "Fotograma anterior (←)",
"前进一帧（→）": "Fotograma siguiente (→)",
"播放速度": "Velocidad de reproducción",
"入点 {time}": "Entrada {time}",
"出点 {time}": "Salida {time}",
"导出标注为 JSON": "Exportar anotaciones como JSON",
"已打开 {count} 个交付物": "{count} entregables abiertos",
"已打开的交付物": "Entregables abiertos",
"在第二窗格": "En el segundo panel",
"关闭 {name}": "Cerrar {name}",
"拖动调整宽度": "Arrastra para redimensionar",
"帮助：设置": "Ayuda: ajustes",
"帮助：快捷键": "Ayuda: atajos",
"帮助内容": "Contenido de la ayuda",
"   意见：{note}": "   Nota: {note}",
"在画布面板中查看": "Ver en el panel del lienzo",
"已在画布面板中打开": "Ya abierto en el panel del lienzo",
"工作区": "Espacio de trabajo",
"返回": "Atrás",
"读取中…": "Cargando…",
"空目录": "Carpeta vacía",
"两边内容一致": "Ambos lados son idénticos",
"重试": "Reintentar",
"关闭标签": "Cerrar pestaña",
"查看差异": "Ver diferencias",
"放弃我的修改并重读": "Descartar mis cambios y recargar",
"无法预览该 HTML": "No se puede previsualizar este HTML",
"渲染中…": "Renderizando…",
"无法预览该 SVG": "No se puede previsualizar este SVG",
"解析中…": "Analizando…",
"仅显示前 {count} 行": "Mostrando las primeras {count} filas",
"无法预览该文档": "No se puede previsualizar este documento",
"解析文档…": "Analizando documento…",
"第 {page} 页{title}": "Página {page}{title}",
"已解析": "Analizado",
"无法读取表格": "No se puede leer la tabla",
"无法渲染该 PDF": "No se puede renderizar este PDF",
"第 {current} / {pages} 页": "Página {current} / {pages}",
"搜索中…": "Buscando…",
"搜索": "Buscar",
"上一个": "Anterior",
"下一个": "Siguiente",
"该 PDF 已加密，请输入打开密码": "Este PDF está cifrado; introduce la contraseña para abrirlo",
"拖出一块区域即可标注；坐标按页面计算": "Arrastra una región para anotar; las coordenadas son relativas a la página",
"无法读取 PDF": "No se puede leer el PDF",
"无法预览该设计文件": "No se puede previsualizar este archivo de diseño",
"解析设计文件…": "Analizando el archivo de diseño…",
"没有解析到图层或文本": "No se analizaron capas ni texto",
"无法预览该模型": "No se puede previsualizar este modelo",
"解析模型…": "Analizando el modelo…",
"左键旋转 · 右键/Shift 拖动平移 · 滚轮缩放 · 双击居中 · 1-5 前/后/右/左/顶 · 6 底 · 7 等轴测 · F 复位": "Arrastrar con el botón izquierdo para orbitar · arrastrar con el derecho / Shift para desplazar · rueda para zoom · doble clic para centrar · 1-5 frente/atrás/derecha/izquierda/arriba · 6 abajo · 7 isométrica · F restablecer",
"无法读取该图纸": "No se puede leer este plano",
"解析图纸…": "Analizando el plano…",
"适应窗口": "Ajustar a la ventana",
"放大": "Acercar",
"缩小": "Alejar",
"拖动平移 · 滚轮朝光标缩放 · 双击适应窗口": "Arrastra para desplazar · la rueda hace zoom en el puntero · doble clic para ajustar",
"无法读取图片": "No se puede leer la imagen",
"框选中…": "Seleccionando…",
"框选区域": "Seleccionar región",
"适应": "Ajustar",
"Shift 悬停取样": "Shift+ pasar para muestrear",
"{count} 个 SVG 图层": "{count} capas SVG",
"画布渲染出错，已隔离，界面其余部分不受影响": "El lienzo tuvo un error y se aisló; el resto del panel sigue funcionando",
"加载中…": "Cargando…",
"此窗口不支持嵌入对话": "Esta ventana no puede incrustar la conversación",
"未打开交付物": "No hay ningún entregable abierto",
"画布 · 还没有打开交付物": "Lienzo · aún no hay entregables",
"支持": "Compatible",
"对话加载中…": "Cargando la conversación…",
"开": "Activado",
"关": "Desactivado",
"整文件": "Archivo completo",
"源代码": "Código fuente",
"流程图": "Diagrama de flujo",
"已更新标注": "Anotación actualizada",
"未能添加标注": "No se pudo añadir la anotación",
"写下对这段代码的修改意见": "Escribe una opinión sobre este código",
"更新标注": "Actualizar anotación",
"添加标注": "Añadir anotación",
"点击节点可固定并添加标注": "Haz clic en un nodo para fijarlo y añadir una anotación",
"顶层代码": "Código de nivel superior",
"开始": "Inicio",
"结束": "Fin",
"是": "Sí",
"否": "No",
"循环": "Bucle",
"{count} 个函数": "{count} funciones",
"纸墨": "Papel y tinta",
"蓝图": "Plano técnico",
"霓虹": "Neón",
"流程图节点：{label}": "Nodo del diagrama: {label}",
"无法生成流程图：{error}": "No se pudo generar el diagrama de flujo: {error}",
"正在读取代码…": "Leyendo código…",
"正在读取模块文件… {loaded}/{total}": "Leyendo archivos del módulo… {loaded}/{total}",
"正在生成流程图…": "Generando el diagrama de flujo…",
"正在读取代码… {lines} 行": "Leyendo código… {lines} líneas",
"这一级没有可显示的代码行。": "No hay líneas de código que mostrar en este nivel.",
"流程粒度": "Granularidad del diagrama",
"模块": "Módulo",
"函数": "Función",
"逐行": "Línea por línea",
"切换粒度": "Cambiar granularidad",
"选择流程图样式": "Elegir el estilo del diagrama",
"样式": "Estilo",
"{nodes} 个节点 · {edges} 条连线": "{nodes} nodos · {edges} conexiones",
"拖动平移 · Ctrl+滚轮缩放": "Arrastra para desplazar · Ctrl+rueda para zoom",
"已选第 {from}–{to} 行": "Líneas {from}–{to} seleccionadas",
"已读取 {lines} 行": "{lines} líneas leídas",
"添加并发送": "Añadir y enviar",
"更新并发送": "Actualizar y enviar",
"折叠类 {name}": "Contraer clase {name}",
"展开类 {name}": "Expandir clase {name}",
"自动识别": "Detección automática",
"未知语言": "Idioma desconocido",
"流程图语言": "Idioma del diagrama",
"手动指定语言": "Elegir el idioma manualmente",
"后缀 .{ext} 指向 {extLang}，内容更像 {lang}": "La extensión .{ext} apunta a {extLang}, pero el contenido parece {lang}",
"内容较多，仅渲染视口附近的 {nodes} 个节点与 {edges} 条连线": "Archivo grande: solo se dibujan {nodes} nodos y {edges} líneas cerca de la vista",
"异常": "Excepción",
"跳出": "Salir",
"继续": "Continuar",
"入口": "Entrada",
"注": "Nota",
"循环正常结束": "Bucle terminado normalmente",
"出口": "Salida",
"图例": "Leyenda",
"形状": "Formas",
"连线": "Líneas",
"判断": "Decisión",
"声明": "Declaración",
"语句": "Sentencia",
"汇合点": "Punto de unión",
"输入 / 输出": "Entrada / salida",
"返回 / 抛出": "return / throw",
"顺序 / 调用": "Secuencia / llamada",
"条件为否": "Condición falsa",
"依赖": "Dependencia",
"错误返回": "Retorno de error",
"回边": "Arista de retorno",
"递归": "Recursión",
"贯穿": "Caída",
"注释": "Comentarios",
"显示注释": "Mostrar comentarios",
"放大查看细节": "Amplía para ver los detalles",
"搜索节点或行号": "Buscar nodos o un número de línea",
"上一个匹配": "Coincidencia anterior",
"下一个匹配": "Siguiente coincidencia",
"{count} 个匹配": "{count} coincidencias",
"没有匹配": "Sin coincidencias",
"实际大小": "Tamaño real",
"回到初始视图": "Volver a la vista inicial",
"小地图": "Minimapa",
"逐行模式有 {nodes} 个节点，超过 {limit} 个，已折叠为函数分组": "El modo por líneas tiene {nodes} nodos, más del límite de {limit}; se plegó en grupos de funciones",
"仍然逐行显示": "Mostrar por líneas igualmente",
"模块文件 {total} 个，超过 {limit} 个，仅显示当前文件与直接依赖（{kept} 个）": "{total} archivos de módulo, más del límite de {limit}; solo se muestra el archivo actual y sus dependencias directas ({kept})",
"展开分组 {name}": "Expandir el grupo {name}",
"折叠分组 {name}": "Contraer el grupo {name}",
"{count} 个节点": "{count} nodos",
"在源代码中打开第 {line} 行": "Abrir la línea {line} en el código fuente",
"展开小地图": "Ampliar el minimapa",
"收起小地图": "Reducir el minimapa",
});
Object.assign(CANVAS_DICTS.fr, {
"中": "Centre",
"等待会话…": "En attente de la session…",
"退出框选": "Arrêter la sélection",
"已复制": "Copié",
" · 画面区域": " · région",
"保存": "Enregistrer",
"保存中…": "Enregistrement…",
"标记此页": "Annoter cette page",
"标注": "Annoter",
"打开方式": "Comment ouvrir",
"打开工作区文件": "Ouvrir un fichier de l'espace de travail",
"关闭": "Fermer",
"记住路径": "Mémoriser le chemin",
"空标注": "Annotation vide",
"框选标注": "Annotation de zone",
"上": "Haut",
"下": "Bas",
"先框选一块区域": "Sélectionnez d'abord une zone",
"选取": "Sélectionner",
"右": "Droite",
"在页面上拖出一块区域并标注": "Faites glisser une zone sur la page et annotez-la",
"暂停": "Pause",
"诊断信息已复制": "Diagnostic copié",
"左": "Gauche",
"　点左上「打开工作区文件」，或由模型工具打开；同一文件只保留一个标签。": "Utilisez « Ouvrir un fichier de l'espace de travail » en haut à gauche, ou laissez le modèle en ouvrir un ; un fichier garde un seul onglet.",
"　文本划选行、HTML 点选元素、图片框选区域、表格点选单元格、三维点选三角面、DXF 点选图元、PSD 点取样像素。": "Sélectionnez des lignes de texte, cliquez sur des éléments HTML, faites glisser une zone sur les images, choisissez des cellules de tableau, cliquez sur des triangles 3D, des entités DXF ou des pixels PSD.",
"　在下方标注里写意见 → 点「发送标注」，按编号写入输入框；「清空」从 1 重新编号。": "Écrivez une note sur une annotation, puis « Envoyer les annotations » les insère numérotées dans la zone de saisie ; « Effacer » repart de 1.",
"，已达上限截断": ", tronqué à la limite",
"? 全部键位": "? tous les raccourcis",
"（未填写，请按引用判断）": "(pas de note — jugez d'après la citation)",
"＋ 把当前意见存为模板": "+ Enregistrer cette note comme modèle",
"3MF 里没有找到 .model 文件": "Aucun fichier .model dans le 3MF",
"把框选区域保存为 <文件名>.crop.png": "Enregistrer la zone sous <name>.crop.png",
"把框选区域复制为 PNG": "Copier la zone en PNG",
"把全部标注发送到对话框": "Envoyer toutes les annotations dans la zone de saisie",
"把选中的文字标注下来（引用原文）": "Annoter le texte sélectionné (citer)",
"帮助与键位": "Aide et raccourcis",
"保存区域": "Enregistrer la zone",
"边": "Arête",
"编辑": "Modifier",
"标尺": "Règle",
"标记出点": "Marquer le point de sortie",
"标记此刻": "Marquer ici",
"标记区间": "Marquer l'intervalle",
"标记入点": "Marquer le point d'entrée",
"标记为已处理": "Marquer comme fait",
"标记整份文档": "Annoter tout le document",
"标签还指向旧位置；把它关掉即可，不会影响磁盘上的文件。": "L'onglet pointe encore vers l'ancien emplacement ; le fermer ne touche pas au fichier sur le disque.",
"标注测量": "Annoter la mesure",
"标注选中文字": "Annoter la sélection",
"并排对比（再按一次收起）": "Comparer côte à côte (appuyez encore pour replier)",
"并排对比（Alt+\\\\\\\\）": "Comparer côte à côte (Alt+\\)",
"并排时另一个窗格里的标注会一起发送": "Les annotations de l'autre volet sont aussi envoyées",
"并排时先退出并排": "Quittez d'abord le mode côte à côte",
"播放": "Lire",
"补上异常分支": "Ajoutez la branche d'erreur manquante",
"不是有效的 JSON": "JSON invalide",
"不是有效的 zip 容器": "Conteneur zip invalide",
"测角": "Angle",
"测距": "Distance",
"测量": "Mesurer",
"插入常用意见": "Insérer une note enregistrée",
"查看": "Afficher",
"查找…": "Rechercher…",
"差异": "Différences",
"常用意见": "Notes enregistrées",
"撤销": "Annuler",
"程序链接失败": "Échec de la liaison du programme",
"磁盘内容 ← → 我的修改": "Sur le disque ← → mes modifications",
"打开": "Ouvrir",
"当前环境不支持 WebGL": "WebGL n'est pas disponible ici",
"当前文件还没有标注": "Aucune annotation dans ce fichier pour l'instant",
"当前运行时不支持内置 PDF 预览": "Cet environnement ne peut pas prévisualiser les PDF intégrés",
"导出": "Exporter",
"导出标注 JSON": "Exporter les annotations en JSON",
"导入": "Importer",
"导入标注 JSON": "Importer les annotations depuis un JSON",
"导入标注 JSON（相同位置复用原编号）": "Importer les annotations (même emplacement, même numéro)",
"等待会话连接后即可打开文件…": "En attente de la connexion de la session…",
"点击标注这一段": "Annoter ce paragraphe",
"点击标注这一项": "Annoter cet élément",
"点击标注这一页": "Annoter cette page",
"点两处测量距离": "Cliquez sur deux points pour mesurer",
"点两处量像素距离": "Cliquez sur deux points pour une distance en pixels",
"点三处测量夹角（中间点为顶点）": "Cliquez sur trois points pour mesurer l'angle (le point central est le sommet)",
"调整两侧比例": "Ajuster la répartition",
"读取不到文件内容": "Impossible de lire le fichier",
"对比": "Comparer",
"发后清空": "Effacer après envoi",
"发送": "Envoyer",
"发送标注后清空列表": "Effacer la liste après envoi",
"发送标注后自动清空列表（Ctrl+Enter 也能发送）": "Effacer la liste après envoi (Ctrl+Entrée envoie aussi)",
"发送后清空": "Effacer après envoi",
"复位取景（Shift+F 也复位视角）": "Réinitialiser la vue (Shift+F réinitialise la caméra)",
"复制区域": "Copier la zone",
"复制失败，可在控制台执行 __dshCanvasReport()": "Échec de la copie ; lancez __dshCanvasReport() dans la console",
"复制失败：当前环境不允许写剪贴板": "Échec de la copie : le presse-papiers n'est pas accessible ici",
"复制这个颜色的 HEX": "Copier cette couleur en HEX",
"复制这一条的 Markdown": "Copier cette entrée en Markdown",
"复制诊断信息": "Copier le diagnostic",
"该": "ce ",
"该 .ai 不含 PDF 兼容数据（可能是纯 EPS），请另存为 PDF 后再预览": "Ce .ai ne contient pas de données compatibles PDF (probablement de l'EPS pur) ; enregistrez-le en PDF pour le prévisualiser",
"该设计格式是私有封装，暂不支持解析，请导出为 PNG / PDF / .psd": "Ce format de conception est un conteneur propriétaire ; exportez-le en PNG / PDF / .psd",
"改成主动语态": "Utilisez la voix active",
"跟随": "Suivre",
"更多操作": "Plus",
"关闭帮助": "Fermer l'aide",
"关闭帮助（Esc 或 ?）": "Fermer l'aide (Échap ou ?)",
"关闭当前标签": "Fermer cet onglet",
"关闭该交付物": "Fermer ce livrable",
"关闭所有标签": "Fermer tous les onglets",
"后": "Retour",
"后退 / 前进一帧（Shift 为 100ms）": "Image précédente / suivante (Shift : 100 ms)",
"后退一帧（JS 帧无法回退）": "Image précédente (les images JS ne reviennent pas)",
"画布": "Canevas",
"画布面板": "Panneau canevas",
"画布面板 / Canvas panel": "Panneau canevas",
"回到对话": "Retour à la conversation",
"回滚": "Rétablir",
"或让模型调用 canvas 工具，打开的文件会自动出现在这里": "Ou laissez le modèle appeler l'outil canevas ; les fichiers ouverts apparaissent ici",
"记住当前目录，下次打开直接回到这里": "Mémoriser ce dossier pour la prochaine ouverture",
"继续": "Continuer",
"继续播放动图": "Reprendre l'animation",
"仅在线框模式下可用：隐藏被面挡住的边": "Fil de fer uniquement : masquer les arêtes derrière les faces",
"旧版 Office / OpenDocument 暂不支持预览，请先另存为 .docx / .xlsx / .pptx": "Les anciens formats Office / OpenDocument ne peuvent pas être prévisualisés ; enregistrez en .docx / .xlsx / .pptx",
"开启": "Activé",
"看快捷键": "Raccourcis",
"可导出为 .glb / .obj / .stl（三维）或 .dxf（二维图纸）后在面板中查看：": "Exportez en .glb / .obj / .stl (3D) ou .dxf (plan 2D) pour le voir ici :",
"可能是缺少这种编码的解码器；换成 mp4（H.264）通常就能放，也可以用系统播放器打开。": "Le décodeur de ce codec est peut-être absent ; le mp4 (H.264) passe généralement, ou ouvrez-le avec le lecteur du système.",
"快捷键": "Raccourcis",
"框选画面": "Sélectionner une zone",
"没能调起播放器，可以手动从文件夹打开": "Impossible de lancer le lecteur ; ouvrez le fichier depuis son dossier",
"没有解析到三角形，可能格式不受支持或模型为空": "Aucun triangle analysé ; le format n'est peut-être pas pris en charge ou le modèle est vide",
"密码": "Mot de passe",
"密码错误，请重试": "Mot de passe incorrect, réessayez",
"面": "Face",
"前": "Face avant",
"前 / 后 / 右 / 左 / 顶 / 底 / 等轴测": "Avant / arrière / droite / gauche / haut / bas / isométrique",
"前进一帧": "Image suivante",
"前进一帧（含一个 JS 帧）": "Image suivante (inclut une image JS)",
"切换标签（加 Shift 反向）": "Changer d'onglet (Shift inverse)",
"清除入出点": "Effacer les points d'entrée/sortie",
"清空标注": "Effacer les annotations",
"缺少版本信息，本次保存无法检测外部改动": "Pas d'information de version ; cet enregistrement ne peut pas détecter les modifications externes",
"删除标记": "Supprimer la marque",
"删除这条模板": "Supprimer ce modèle",
"上一个匹配（Shift+Enter）": "Correspondance précédente (Shift+Entrée)",
"设置": "Paramètres",
"时间格式不对：试试 12.4、01:23.4 或 01:02:03.5": "Format de temps incorrect : essayez 12.4, 01:23.4 ou 01:02:03.5",
"视频还在准备，稍等一下再点": "La vidéo se prépare encore ; réessayez dans un instant",
"视频时长还没读取出来，稍等一下再点": "La durée n'est pas encore connue ; réessayez dans un instant",
"输入时间后回车跳转：12.4 / 01:23.4 / 01:02:03.5": "Saisissez un temps et appuyez sur Entrée : 12.4 / 01:23.4 / 01:02:03.5",
"术语前后不一致，请统一": "Terminologie incohérente ; harmonisez-la",
"搜索标注（跨文件）": "Rechercher dans les annotations (tous les fichiers)",
"搜索全文…": "Rechercher dans le texte…",
"跳到这一时刻": "Aller à ce moment",
"跳转": "Aller",
"跳转到指定时间": "Aller à un temps",
"图片": "Image",
"退出编辑": "Quitter la modification",
"退出框选，恢复滚动": "Arrêter la sélection et défiler à nouveau",
"拖动调整比例 · 双击复位": "Glisser pour redimensionner · double-clic pour réinitialiser",
"拖动调整标注区高度（双击复位）": "Glissez pour redimensionner la zone d'annotations (double-clic pour réinitialiser)",
"拖动选段 → 标注区间；单击跳转；右键插入入/出点；Alt+滚轮 放大时间轴": "Glissez pour marquer un intervalle ; cliquez pour aller à un point ; clic droit pour définir entrée/sortie ; Alt+molette pour zoomer la chronologie",
"未取得文件绝对路径，无法保存": "Pas de chemin absolu pour ce fichier ; impossible d'enregistrer",
"文件不存在或已被移动": "Le fichier est absent ou a été déplacé",
"文件超过一次读取量，点击继续加载": "Le fichier dépasse une lecture ; cliquez pour charger la suite",
"文件里没有 marks 数组": "Pas de tableau marks dans le fichier",
"文件选择器下次回到上次目录": "Le sélecteur revient au dernier dossier",
"文件已被外部修改": "Le fichier a changé hors du panneau",
"无动画": "Pas d'animation",
"无法编码图像": "Impossible d'encoder l'image",
"无法读取该文件": "Impossible de lire ce fichier",
"无法解析 SVG": "Impossible d'analyser le SVG",
"无匹配": "Aucun résultat",
"下次打开回到这个目录（点击关闭）": "Se rouvre dans ce dossier (cliquez pour désactiver)",
"下一个匹配（Enter）": "Correspondance suivante (Entrée)",
"显示 / 隐藏本帮助": "Afficher / masquer cette aide",
"显示 Markdown 原文": "Afficher la source Markdown",
"显示该图层": "Afficher ce calque",
"显示全部工具": "Afficher tous les outils",
"显示三角边": "Afficher les arêtes des triangles",
"显示三角形 / 绘制计数": "Triangles / appels de dessin",
"显示实体面（关掉后只看线框）": "Afficher les faces pleines (désactivé : fil de fer seul)",
"显示渲染结果": "Afficher le résultat rendu",
"消隐": "Masquer les faces",
"写修改意见，发送时按编号带上": "Écrivez une demande de modification ; elle est envoyée numérotée",
"新产物自动打开": "Ouvrir automatiquement les nouveaux livrables",
"需要 .glb（或内嵌 data URI 的 .gltf）；外部 .bin 无法读取": "Nécessite un .glb (ou un .gltf avec data URI intégré) ; un .bin externe ne peut pas être lu",
"悬停标注时自动滚动到对应内容": "Défiler vers le contenu au survol d'une annotation",
"悬停标注行时高亮画布中的位置": "Mettre en évidence la position sur le canevas au survol d'une ligne",
"悬停高亮": "Surbrillance au survol",
"选择器未注入：右上角菜单里的「注入脚本」开关是关闭状态，打开后悬停元素才能选中。": "Sélecteur non injecté : activez « Injecter le script » dans le menu en haut à droite pour sélectionner les éléments au survol.",
"渲染": "Rendu",
"渲染调试计数": "Compteurs de débogage du rendu",
"页码": "Numéro de page",
"页数未知（压缩流）": "Nombre de pages inconnu (flux compressé)",
"已保存": "Enregistré",
"已处理，点击撤销": "Fait — cliquez pour annuler",
"已存": "Enregistré",
"已交给系统播放器": "Confié au lecteur du système",
"已截断 · 继续加载": "Tronqué · charger la suite",
"已取消": "Annulé",
"已重新读取": "Rechargé",
"隐藏被挡住的边（关闭则透视显示整个线架）": "Masquer les arêtes derrière les faces (désactivé : voir tout le fil de fer)",
"隐藏该图层": "Masquer ce calque",
"用入点与出点生成区间标注": "Marquer l'intervalle entrée–sortie",
"用系统播放器打开": "Ouvrir avec le lecteur du système",
"与打开时的内容对比": "Comparer avec la version ouverte",
"预览": "Aperçu",
"原文": "Source",
"再打开一个交付物，就能并排对比": "Ouvrez un autre livrable pour comparer côte à côte",
"在并排的两个窗格里切换焦点": "Changer le focus entre les volets",
"在出点处打点": "Marquer au point de sortie",
"在当前位置打点": "Marquer à la position actuelle",
"在入点处打点": "Marquer au point d'entrée",
"在暂停画面上框选一块区域": "Faites glisser une zone sur l'image en pause",
"在这里预览文件并逐处标注；每条标注自动编号，可一次性写回对话。": "Prévisualisez les fichiers ici et annotez-les un par un ; chaque note est numérotée et peut revenir dans la conversation en un seul message.",
"暂不支持大端 PLY": "Le PLY gros-boutiste n'est pas encore pris en charge",
"暂停 / 继续（单手，悬停面板即可）": "Pause / reprise (survolez le panneau)",
"暂停动图（停在当前帧）": "Mettre l'animation en pause (figer cette image)",
"这次没能跳到那个位置，再点一次试试": "Ce saut n'a pas fonctionné ; réessayez",
"这段太啰嗦，请精简": "Ce passage est trop long ; resserrez-le",
"这个 PDF 没有可搜索的文本层（可能是扫描件），需要 OCR 才能检索": "Ce PDF n'a pas de couche de texte recherchable (probablement un scan) ; une OCR est nécessaire",
"这个视频浏览器放不了": "Cette vidéo ne peut pas être lue dans le navigateur",
"这个视频没能打开": "Impossible d'ouvrir cette vidéo",
"这是点云数据，三维面片查看器暂不显示": "Données de nuage de points ; la visionneuse de maillages ne les affiche pas",
"着色器编译失败": "Échec de la compilation du shader",
"帧级": "Niveau image",
"诊断": "Diagnostic",
"整份 PDF": "PDF entier",
"正在保存…": "Enregistrement…",
"正在打开系统播放器…": "Ouverture du lecteur du système…",
"知道了": "Compris",
"只把这一条发送到对话框": "Envoyer seulement celle-ci dans la zone de saisie",
"只看当前文件的标注": "Ce fichier seulement",
"逐帧步进（备用，Shift 为 100ms）": "Avance image par image (secours ; Shift : 100 ms)",
"注入标注脚本": "Injecter le script de sélection",
"Alt+A/D 逐帧": "Alt+A/D avance image par image",
"Alt+S 暂停/继续": "Alt+S pause/reprise",
"Ctrl+F 搜索": "Ctrl+F recherche",
"HTML 预览内是否运行点选脚本": "Exécuter le script de sélection dans l'aperçu HTML",
"OFF 头部缺失": "En-tête OFF manquant",
"pdf.js 不可用": "pdf.js indisponible",
"PLY 缺少 format 行": "Le PLY n'a pas de ligne format",
"PLY 头部缺失（找不到 end_header）": "En-tête PLY manquant (pas de end_header)",
"WebGL 调用出错，画面可能不完整；按 ? 打开帮助可查看渲染计数": "Échec d'un appel WebGL ; la vue peut être incomplète. Appuyez sur ? pour l'aide et les compteurs de rendu",
"{action}失败：请求没有到达本机服务（{origin}）。请确认 DSH 仍在运行，然后刷新页面重试。": "Échec de {action} : la requête n'a pas atteint le service local ({origin}). Vérifiez que DSH est toujours en cours d'exécution, puis rechargez la page.",
"{action}失败：{message}": "Échec de {action} : {message}",
"本地状态过大（{kb} KB），已跳过加载以免卡顿。原有数据未被删除，请先导出或清理后再打开面板。": "L'état local est trop volumineux ({kb} Ko) ; le chargement a été ignoré pour garder le panneau réactif. Rien n'a été supprimé — exportez ou effacez des données, puis rouvrez le panneau.",
"打开的文档较多（{count} 个），可能影响性能；可关闭部分标签。": "Beaucoup de documents sont ouverts ({count}) ; cela peut ralentir — fermez quelques onglets.",
"标注数量已超过上限（{count}/{max}），仍全部保留，但不会再新增。": "Plus d'annotations que la limite ({count}/{max}) ; toutes ont été conservées, mais aucune nouvelle ne sera ajoutée.",
"标注数量已达上限（{max}），本次没有新增。请先导出或清理一部分。": "Limite d'annotations atteinte ({max}) ; rien n'a été ajouté. Exportez ou effacez-en d'abord.",
"已打开 {count} 个文档，达到同时预览上限（{limit}）。请先关闭一些再打开新文件。": "{count} documents sont ouverts, atteignant la limite d'aperçu simultané ({limit}). Fermez-en avant d'ouvrir un autre fichier.",
"已打开 {count} 个文档，占用较多内存；建议关闭不用的标签。": "{count} documents sont ouverts et consomment beaucoup de mémoire ; fermez les onglets inutiles.",
"中部": "Milieu",
"{anchor} · 距左 {left}%、距上 {top}% · {width}% × {height}%": "{anchor} · {left}% depuis la gauche, {top}% depuis le haut · {width}% × {height}%",
"第 {line} 行": "Ligne {line}",
"第 {from}-{to} 行": "Lignes {from}-{to}",
"第 {index} 段": "Paragraphe {index}",
"元素 `{selector}`": "Élément `{selector}`",
"图层 `{selector}`": "Calque `{selector}`",
"第 {page} 页 · 引用文字（{lines} 行）": "Page {page} · texte cité ({lines} lignes)",
"第 {page} 页 · {where}": "Page {page} · {where}",
"区域 ({rect})": "Zone ({rect})",
"顶点 {points}": "Sommet {points}",
"法线 {normal}": "Normale {normal}",
"面积 {area}": "Surface {area}",
"位于模型 {place}": "Sur le modèle {place}",
"该模型共 {count} 个三角面": "Ce modèle a {count} triangles",
"以下是我在画布面板中的标注（共 {count} 条），请按编号逐条处理：": "Voici mes annotations du panneau canevas ({count}) ; traitez-les par numéro :",
"视频 {size} MB，超过预览上限 {limit} MB；请先裁切，或用更低的码率重新导出。": "La vidéo fait {size} Mo, au-delà de la limite d'aperçu de {limit} Mo ; coupez-la ou réexportez à un débit inférieur.",
"文件 {size} MB，超过预览上限 {limit} MB；请先转换或裁切后再看。": "Le fichier fait {size} Mo, au-delà de la limite d'aperçu de {limit} Mo ; convertissez-le ou coupez-le d'abord.",
"已标注为 #{number}": "Marqué comme #{number}",
"文件 {size} MB，超过可编辑上限 {limit} MB；可以只读查看，需要修改请用外部编辑器。": "Le fichier fait {size} Mo, au-delà de la limite d'édition de {limit} Mo ; consultez-le en lecture seule ou modifiez-le dans un éditeur externe.",
"无法读取磁盘内容：{error}": "Impossible de lire le fichier sur le disque : {error}",
"文件已被外部修改{size}，直接保存会覆盖对方的改动。": "Le fichier a changé hors du panneau{size} ; enregistrer maintenant écraserait l'autre modification.",
"（磁盘上 {bytes} 字节）": " ({bytes} octets sur le disque)",
"标记 {range}": "Marque {range}",
"已复制第 {n} 条": "Annotation {n} copiée",
"全部 {count}": "Toutes {count}",
" · {count} 条": " · {count} éléments",
"{current} ms / {span} ms{raf}": "{current} ms / {span} ms{raf}",
" · JS 帧 {raf}": " · image JS {raf}",
"{count} 个动画{raf}": "{count} animations{raf}",
"当前运行时不支持解压 zip": "Cet environnement ne peut pas décompresser les fichiers",
"工作表 {index}": "Feuille {index}",
"{count} 段": "{count} paragraphes",
"{count} 页": "{count} pages",
"{count} 个工作表": "{count} feuilles",
"第 {page} 页": "Page {page}",
"{count} 行": "{count} lignes",
"没有找到「{term}」": "Aucun résultat pour « {term} »",
"第 {page} 页区域": "Zone de la page {page}",
"{count} 处 · 第 {index} 处": "{count} résultats · {index}",
"已回退到系统阅读器：{reason}": "Repli sur le lecteur du système : {reason}",
"文件已读取（{kb} KB），可用系统阅读器打开：": "Fichier lu ({kb} Ko) ; ouvrez-le avec le lecteur du système :",
"{kb} KB · {pages}": "{kb} Ko · {pages}",
"共 {pages} 页": "{pages} pages",
"拖出一块区域即可标注；框选期间滚轮不可用，再点一次按钮退出": "Faites glisser une zone pour annoter ; la molette est désactivée pendant la sélection — appuyez à nouveau sur le bouton pour arrêter",
"（当前页 {page}，该标注在第 {hover} 页）": " (page actuelle {page} ; cette annotation est page {hover})",
"不是有效的 PSD 文件": "Fichier PSD invalide",
"仅支持 8 位/通道的 PSD（当前 {depth} 位）": "Seuls les PSD 8 bits par canal sont pris en charge (celui-ci est en {depth} bits)",
"仅支持 RGB / 灰度 PSD（当前色彩模式 {mode}）": "Seuls les PSD RVB / niveaux de gris sont pris en charge (celui-ci est en mode couleur {mode})",
"PSD 尺寸 {width}×{height} 过大（超过 4000 万像素），请先缩小后再导出": "Le PSD fait {width}×{height}, plus de 40 mégapixels ; réduisez-le avant d'exporter",
"不支持的 PSD 压缩方式：{mode}": "Compression PSD non prise en charge : {mode}",
"{width} × {height} · 合成图 · {channels} 通道": "{width} × {height} · composite · {channels} canaux",
"{count} 个图层/文本": "{count} calques/textes",
"像素 ({x}, {y})": "Pixel ({x}, {y})",
"未知的 PLY 编码：{format}": "Encodage PLY inconnu : {format}",
"未知的 PLY 属性类型：{type}": "Type de propriété PLY inconnu : {type}",
"距离 {value}": "Distance {value}",
"夹角 {value}°": "Angle {value}°",
"{count} 个三角形": "{count} triangles",
"（已抽稀，原 {raw}{truncated}）": " (décimé, {raw} à l'origine{truncated})",
"（缓存）": " (en cache)",
" · 封闭性分析中": " · analyse de l'étanchéité",
"包围盒尺寸 / 表面积 / 体积 / 封闭性": "Boîte englobante / surface / volume / étanchéité",
"尺寸 {size} · 面积 {area} · 体积 {volume}{closed} · 顶点 {vertices}": "Taille {size} · surface {area} · volume {volume}{closed} · sommets {vertices}",
" · 封闭性未分析": " · étanchéité non analysée",
" · 封闭": " · étanche",
" · 有破面": " · trous",
"三角面 #{triangle}{faces}": "Triangle #{triangle}{faces}",
"（共 {count} 面）": " ({count} faces)",
"模型 {size}，超过预览上限 {limit}（约 {triangles} 个三角形）。请先简化或分块导出后再打开。": "Le modèle fait {size}, au-delà de la limite d'aperçu de {limit} (environ {triangles} triangles). Simplifiez ou divisez l'export d'abord.",
"{entities} 个实体 · {shapes} 个可绘制元素": "{entities} entités · {shapes} éléments dessinables",
"{extension} 需要专业内核，暂不支持预览": "{extension} nécessite un moteur propriétaire ; l'aperçu n'est pas pris en charge",
"图片分辨率为 {pixels} 百万像素，超过预览上限（{limit} 百万像素）。可用图片编辑器缩小后查看。": "L'image fait {pixels} mégapixels, au-delà de la limite d'aperçu ({limit} mégapixels). Réduisez-la dans un éditeur d'images.",
"已复制 {width} × {height} 的图像": "Image {width} × {height} copiée",
"已保存 {width} × {height} 的裁剪": "Recadrage {width} × {height} enregistré",
"保存失败：{error}": "Échec de l'enregistrement : {error}",
"无法冻结动图：{error}": "Impossible de figer l'animation : {error}",
"已复制 {value}": "{value} copié",
"已标注 {from}–{to}": "Marqué {from}–{to}",
".{ext} 这类格式需要先转成 mp4，或用系统播放器打开。": ".{ext} doit d'abord être converti en mp4, ou ouvert avec le lecteur du système.",
"标注区域 {time}": "Zone à {time}",
"超出片长：最长 {time}": "Au-delà du clip : la durée maximale est {time}",
"跳转到 {time}": "Aller à {time}",
"窗口 {from}–{to}（{scale}）· Alt+滚轮 继续缩放或收回": "Fenêtre {from}–{to} ({scale}) · Alt+molette pour zoomer ou réinitialiser",
"插入入点（{time}）": "Insérer le point d'entrée ({time})",
"插入出点（{time}）": "Insérer le point de sortie ({time})",
"已填入输入框": "Inséré dans la zone de saisie",
"已复制到剪贴板": "Copié dans le presse-papiers",
"发送失败": "Échec de l'envoi",
"没有可发送的标注": "Aucune annotation à envoyer",
"发送标注 ({count})": "Envoyer les annotations ({count})",
"{state}悬停跟随": "Surbrillance au survol : {state}",
"已处理 {count} 条不参与发送": "{count} faites — non envoyées",
"把两个窗格的标注一起发送（其中 {count} 条来自另一窗格）": "Envoyer les annotations des deux volets (dont {count} de l'autre volet)",
"另有 {count} 条在另一侧": "{count} de plus de l'autre côté",
"已导入 {added} 条{updated}": "{added} importées{updated}",
"，更新 {count} 条": ", {count} mises à jour",
"改为左右并排": "Passer en côte à côte",
"改为上下并排": "Passer en empilé",
"帮助 · 设置": "Aide · paramètres",
"帮助 · 快捷键": "Aide · raccourcis",
"模型产出新文件时切到画布并选中它；关闭后提示词也会改为不主动打开。同一开关也出现在插件配置里{memory}": "Les nouveaux livrables basculent sur le canevas et sont sélectionnés ; désactiver ceci empêche aussi le prompt de le demander. Le même interrupteur est dans les paramètres du plugin{memory}",
"（当前配置不可写，仅本次运行有效）": " (les paramètres sont en lecture seule, cela ne dure que cette exécution)",
"回到上一个快照": "Revenir à l'instantané précédent",
"丢弃修改，恢复打开时的内容": "Abandonner les modifications et restaurer la version ouverte",
"与打开时的内容逐行对比": "Comparer ligne par ligne avec la version ouverte",
"文件已改动，这条标注的位置可能已偏移": "Le fichier a changé ; cette annotation a peut-être bougé",
"文件改动后已按上下文重新定位": "Réancrée par le contexte après la modification du fichier",
"暂停 / 继续（Alt+S）": "Pause / reprise (Alt+S)",
"定格中：悬停任意元素 0.5 秒，其余元素淡化": "Figé : survolez un élément 0,5 s pour estomper le reste",
"Alt+S 暂停 / 继续": "Alt+S pause / reprise",
"按 ? 打开帮助可重新开启": "Appuyez sur ? pour ouvrir l'aide et le réactiver",
"标注脚本已禁用": "Script de sélection désactivé",
"缩小（Ctrl+滚轮）": "Zoom arrière (Ctrl+molette)",
"放大（Ctrl+滚轮）": "Zoom avant (Ctrl+molette)",
"测量模式": "Mode mesure",
"数值来自点击位置的世界坐标": "Les valeurs sont les coordonnées monde du point cliqué",
"按法线方向着色": "Colorer par normale",
"法线": "Normales",
"远近雾化": "Brouillard de distance",
"雾": "Brouillard",
"显示世界坐标轴": "Afficher les axes du monde",
"坐标轴": "Axes",
"三角形数 · 线顶点数（调试）": "Triangles · sommets de lignes (débogage)",
"面数超过 40 万时不生成描边，切到线框仍会显示全部边": "Au-delà de 400 000 faces, aucun contour n'est généré ; le fil de fer montre toujours toutes les arêtes",
"描边已省略": "Contour ignoré",
"后退一帧（←）": "Image précédente (←)",
"前进一帧（→）": "Image suivante (→)",
"播放速度": "Vitesse de lecture",
"入点 {time}": "Entrée {time}",
"出点 {time}": "Sortie {time}",
"导出标注为 JSON": "Exporter les annotations en JSON",
"已打开 {count} 个交付物": "{count} livrables ouverts",
"已打开的交付物": "Livrables ouverts",
"在第二窗格": "Dans le second volet",
"关闭 {name}": "Fermer {name}",
"拖动调整宽度": "Glisser pour redimensionner",
"帮助：设置": "Aide : paramètres",
"帮助：快捷键": "Aide : raccourcis",
"帮助内容": "Contenu de l'aide",
"   意见：{note}": "   Note : {note}",
"在画布面板中查看": "Voir dans le panneau canevas",
"已在画布面板中打开": "Déjà ouvert dans le panneau canevas",
"工作区": "Espace de travail",
"返回": "Retour",
"读取中…": "Chargement…",
"空目录": "Dossier vide",
"两边内容一致": "Les deux côtés sont identiques",
"重试": "Réessayer",
"关闭标签": "Fermer l'onglet",
"查看差异": "Voir les différences",
"放弃我的修改并重读": "Abandonner mes modifications et recharger",
"无法预览该 HTML": "Impossible de prévisualiser ce HTML",
"渲染中…": "Rendu en cours…",
"无法预览该 SVG": "Impossible de prévisualiser ce SVG",
"解析中…": "Analyse…",
"仅显示前 {count} 行": "Affichage des {count} premières lignes",
"无法预览该文档": "Impossible de prévisualiser ce document",
"解析文档…": "Analyse du document…",
"第 {page} 页{title}": "Page {page}{title}",
"已解析": "Analysé",
"无法读取表格": "Impossible de lire le tableau",
"无法渲染该 PDF": "Impossible de rendre ce PDF",
"第 {current} / {pages} 页": "Page {current} / {pages}",
"搜索中…": "Recherche…",
"搜索": "Rechercher",
"上一个": "Précédent",
"下一个": "Suivant",
"该 PDF 已加密，请输入打开密码": "Ce PDF est chiffré ; saisissez le mot de passe pour l'ouvrir",
"拖出一块区域即可标注；坐标按页面计算": "Faites glisser une zone pour annoter ; les coordonnées sont relatives à la page",
"无法读取 PDF": "Impossible de lire le PDF",
"无法预览该设计文件": "Impossible de prévisualiser ce fichier de conception",
"解析设计文件…": "Analyse du fichier de conception…",
"没有解析到图层或文本": "Aucun calque ni texte analysé",
"无法预览该模型": "Impossible de prévisualiser ce modèle",
"解析模型…": "Analyse du modèle…",
"左键旋转 · 右键/Shift 拖动平移 · 滚轮缩放 · 双击居中 · 1-5 前/后/右/左/顶 · 6 底 · 7 等轴测 · F 复位": "Glisser gauche pour orbiter · glisser droit / Shift pour déplacer · molette pour zoomer · double-clic pour centrer · 1-5 avant/arrière/droite/gauche/haut · 6 bas · 7 isométrique · F réinitialiser",
"无法读取该图纸": "Impossible de lire ce plan",
"解析图纸…": "Analyse du plan…",
"适应窗口": "Ajuster à la fenêtre",
"放大": "Zoom avant",
"缩小": "Zoom arrière",
"拖动平移 · 滚轮朝光标缩放 · 双击适应窗口": "Glisser pour déplacer · la molette zoome au pointeur · double-clic pour ajuster",
"无法读取图片": "Impossible de lire l'image",
"框选中…": "Sélection…",
"框选区域": "Sélectionner une zone",
"适应": "Ajuster",
"Shift 悬停取样": "Shift+survol pour échantillonner",
"{count} 个 SVG 图层": "{count} calques SVG",
"画布渲染出错，已隔离，界面其余部分不受影响": "Le canevas a rencontré une erreur et a été isolé ; le reste du panneau fonctionne toujours",
"加载中…": "Chargement…",
"此窗口不支持嵌入对话": "Cette fenêtre ne peut pas intégrer la conversation",
"未打开交付物": "Aucun livrable ouvert",
"画布 · 还没有打开交付物": "Canevas · aucun livrable ouvert",
"支持": "Pris en charge",
"对话加载中…": "Chargement de la conversation…",
"开": "Activé",
"关": "Désactivé",
"整文件": "Fichier entier",
"源代码": "Code source",
"流程图": "Organigramme",
"已更新标注": "Annotation mise à jour",
"未能添加标注": "Impossible d'ajouter l'annotation",
"写下对这段代码的修改意见": "Écrivez un commentaire sur ce code",
"更新标注": "Mettre à jour l'annotation",
"添加标注": "Ajouter une annotation",
"点击节点可固定并添加标注": "Cliquez sur un nœud pour l'épingler et ajouter une annotation",
"顶层代码": "Code de premier niveau",
"开始": "Début",
"结束": "Fin",
"是": "Oui",
"否": "Non",
"循环": "Boucle",
"{count} 个函数": "{count} fonctions",
"纸墨": "Papier et encre",
"蓝图": "Plan technique",
"霓虹": "Néon",
"流程图节点：{label}": "Nœud de l'organigramme : {label}",
"无法生成流程图：{error}": "Impossible de générer l'organigramme : {error}",
"正在读取代码…": "Lecture du code…",
"正在读取模块文件… {loaded}/{total}": "Lecture des fichiers du module… {loaded}/{total}",
"正在生成流程图…": "Génération de l'organigramme…",
"正在读取代码… {lines} 行": "Lecture du code… {lines} lignes",
"这一级没有可显示的代码行。": "Aucune ligne de code à afficher à ce niveau.",
"流程粒度": "Granularité de l'organigramme",
"模块": "Module",
"函数": "Fonction",
"逐行": "Ligne par ligne",
"切换粒度": "Changer la granularité",
"选择流程图样式": "Choisir le style de l'organigramme",
"样式": "Style",
"{nodes} 个节点 · {edges} 条连线": "{nodes} nœuds · {edges} liaisons",
"拖动平移 · Ctrl+滚轮缩放": "Faites glisser pour déplacer · Ctrl+molette pour zoomer",
"已选第 {from}–{to} 行": "Lignes {from}–{to} sélectionnées",
"已读取 {lines} 行": "{lines} lignes lues",
"添加并发送": "Ajouter et envoyer",
"更新并发送": "Mettre à jour et envoyer",
"折叠类 {name}": "Réduire la classe {name}",
"展开类 {name}": "Développer la classe {name}",
"自动识别": "Détection automatique",
"未知语言": "Langue inconnue",
"流程图语言": "Langue du diagramme",
"手动指定语言": "Choisir la langue manuellement",
"后缀 .{ext} 指向 {extLang}，内容更像 {lang}": "L'extension .{ext} indique {extLang}, mais le contenu ressemble à {lang}",
"内容较多，仅渲染视口附近的 {nodes} 个节点与 {edges} 条连线": "Fichier volumineux : seuls {nodes} nœuds et {edges} liens proches de la vue sont affichés",
"异常": "Exception",
"跳出": "Sortie",
"继续": "Continuer",
"入口": "Entrée",
"注": "Note",
"循环正常结束": "Boucle terminée normalement",
"出口": "Sortie",
"图例": "Légende",
"形状": "Formes",
"连线": "Lignes",
"判断": "Décision",
"声明": "Déclaration",
"语句": "Instruction",
"汇合点": "Point de jonction",
"输入 / 输出": "Entrée / sortie",
"返回 / 抛出": "return / throw",
"顺序 / 调用": "Séquence / appel",
"条件为否": "Condition fausse",
"依赖": "Dépendance",
"错误返回": "Retour d'erreur",
"回边": "Arête de retour",
"递归": "Récursion",
"贯穿": "Propagation",
"注释": "Commentaires",
"显示注释": "Afficher les commentaires",
"放大查看细节": "Zoomez pour voir les détails",
"搜索节点或行号": "Rechercher un nœud ou un numéro de ligne",
"上一个匹配": "Correspondance précédente",
"下一个匹配": "Correspondance suivante",
"{count} 个匹配": "{count} correspondances",
"没有匹配": "Aucune correspondance",
"实际大小": "Taille réelle",
"回到初始视图": "Revenir à la vue initiale",
"小地图": "Mini-carte",
"逐行模式有 {nodes} 个节点，超过 {limit} 个，已折叠为函数分组": "Le mode ligne a {nodes} nœuds, au-delà de la limite de {limit} ; replié en groupes de fonctions",
"仍然逐行显示": "Afficher quand même par lignes",
"模块文件 {total} 个，超过 {limit} 个，仅显示当前文件与直接依赖（{kept} 个）": "{total} fichiers de module, au-delà de la limite de {limit} ; seuls le fichier actuel et ses dépendances directes sont affichés ({kept})",
"展开分组 {name}": "Développer le groupe {name}",
"折叠分组 {name}": "Réduire le groupe {name}",
"{count} 个节点": "{count} nœuds",
"在源代码中打开第 {line} 行": "Ouvrir la ligne {line} dans le code source",
"展开小地图": "Agrandir la mini-carte",
"收起小地图": "Réduire la mini-carte",
});
Object.assign(CANVAS_DICTS.de, {
"中": "Mitte",
"等待会话…": "Warte auf die Sitzung…",
"退出框选": "Auswahl beenden",
"已复制": "Kopiert",
" · 画面区域": " · Bereich",
"保存": "Speichern",
"保存中…": "Speichern…",
"标记此页": "Diese Seite markieren",
"标注": "Annotieren",
"打开方式": "So öffnen",
"打开工作区文件": "Datei aus dem Arbeitsbereich öffnen",
"关闭": "Schließen",
"记住路径": "Pfad merken",
"空标注": "Leere Anmerkung",
"框选标注": "Bereichsanmerkung",
"上": "Oben",
"下": "Unten",
"先框选一块区域": "Zuerst einen Bereich auswählen",
"选取": "Auswählen",
"右": "Rechts",
"在页面上拖出一块区域并标注": "Ziehe einen Bereich auf der Seite auf und annotiere ihn",
"暂停": "Pause",
"诊断信息已复制": "Diagnose kopiert",
"左": "Links",
"　点左上「打开工作区文件」，或由模型工具打开；同一文件只保留一个标签。": "Nutze oben links „Datei aus dem Arbeitsbereich öffnen“ oder lass das Modell eine öffnen; eine Datei behält einen einzigen Tab.",
"　文本划选行、HTML 点选元素、图片框选区域、表格点选单元格、三维点选三角面、DXF 点选图元、PSD 点取样像素。": "Textzeilen auswählen, HTML-Elemente anklicken, Bereiche auf Bildern aufziehen, Tabellenzellen wählen, 3D-Dreiecke, DXF-Entitäten oder PSD-Pixel anklicken.",
"　在下方标注里写意见 → 点「发送标注」，按编号写入输入框；「清空」从 1 重新编号。": "Schreibe eine Notiz an eine Anmerkung und klicke „Anmerkungen senden“, um sie nummeriert in das Eingabefeld zu setzen; „Leeren“ beginnt wieder bei 1.",
"，已达上限截断": ", am Limit gekürzt",
"? 全部键位": "? alle Tastenkürzel",
"（未填写，请按引用判断）": "(keine Notiz — nach dem Zitat beurteilen)",
"＋ 把当前意见存为模板": "+ Diese Notiz als Vorlage speichern",
"3MF 里没有找到 .model 文件": "Keine .model-Datei in der 3MF",
"把框选区域保存为 <文件名>.crop.png": "Bereich als <name>.crop.png speichern",
"把框选区域复制为 PNG": "Bereich als PNG kopieren",
"把全部标注发送到对话框": "Alle Anmerkungen ins Eingabefeld senden",
"把选中的文字标注下来（引用原文）": "Ausgewählten Text annotieren (zitieren)",
"帮助与键位": "Hilfe und Tastenkürzel",
"保存区域": "Bereich speichern",
"边": "Kante",
"编辑": "Bearbeiten",
"标尺": "Lineal",
"标记出点": "Ausstiegspunkt setzen",
"标记此刻": "Hier markieren",
"标记区间": "Bereich markieren",
"标记入点": "Einstiegspunkt setzen",
"标记为已处理": "Als erledigt markieren",
"标记整份文档": "Ganzes Dokument markieren",
"标签还指向旧位置；把它关掉即可，不会影响磁盘上的文件。": "Der Tab zeigt noch auf den alten Ort; Schließen lässt die Datei auf der Platte unverändert.",
"标注测量": "Messung annotieren",
"标注选中文字": "Auswahl annotieren",
"并排对比（再按一次收起）": "Nebeneinander vergleichen (erneut drücken zum Einklappen)",
"并排对比（Alt+\\\\\\\\）": "Nebeneinander vergleichen (Alt+\\)",
"并排时另一个窗格里的标注会一起发送": "Anmerkungen der anderen Spalte werden mitgesendet",
"并排时先退出并排": "Zuerst den Nebeneinander-Modus verlassen",
"播放": "Abspielen",
"补上异常分支": "Fehlenden Fehlerzweig ergänzen",
"不是有效的 JSON": "Kein gültiges JSON",
"不是有效的 zip 容器": "Kein gültiger Zip-Container",
"测角": "Winkel",
"测距": "Abstand",
"测量": "Messen",
"插入常用意见": "Gespeicherte Notiz einfügen",
"查看": "Ansicht",
"查找…": "Suchen…",
"差异": "Unterschiede",
"常用意见": "Gespeicherte Notizen",
"撤销": "Rückgängig",
"程序链接失败": "Verknüpfen des Programms fehlgeschlagen",
"磁盘内容 ← → 我的修改": "Auf der Platte ← → meine Änderungen",
"打开": "Öffnen",
"当前环境不支持 WebGL": "WebGL ist hier nicht verfügbar",
"当前文件还没有标注": "Noch keine Anmerkungen in dieser Datei",
"当前运行时不支持内置 PDF 预览": "Diese Laufzeit kann PDFs nicht eingebettet anzeigen",
"导出": "Exportieren",
"导出标注 JSON": "Anmerkungen als JSON exportieren",
"导入": "Importieren",
"导入标注 JSON": "Anmerkungen aus JSON importieren",
"导入标注 JSON（相同位置复用原编号）": "Anmerkungen importieren (gleiche Stelle behält ihre Nummer)",
"等待会话连接后即可打开文件…": "Warte auf die Verbindung der Sitzung…",
"点击标注这一段": "Diesen Absatz annotieren",
"点击标注这一项": "Dieses Element annotieren",
"点击标注这一页": "Diese Seite annotieren",
"点两处测量距离": "Zwei Punkte anklicken zum Messen",
"点两处量像素距离": "Zwei Punkte anklicken für einen Pixelabstand",
"点三处测量夹角（中间点为顶点）": "Drei Punkte anklicken zum Winkelmessen (der mittlere ist der Scheitel)",
"调整两侧比例": "Aufteilung anpassen",
"读取不到文件内容": "Datei konnte nicht gelesen werden",
"对比": "Vergleichen",
"发后清空": "Nach dem Senden leeren",
"发送": "Senden",
"发送标注后清空列表": "Liste nach dem Senden leeren",
"发送标注后自动清空列表（Ctrl+Enter 也能发送）": "Liste nach dem Senden leeren (Strg+Enter sendet ebenfalls)",
"发送后清空": "Nach dem Senden leeren",
"复位取景（Shift+F 也复位视角）": "Ansicht zurücksetzen (Shift+F setzt die Kamera zurück)",
"复制区域": "Bereich kopieren",
"复制失败，可在控制台执行 __dshCanvasReport()": "Kopieren fehlgeschlagen; führe __dshCanvasReport() in der Konsole aus",
"复制失败：当前环境不允许写剪贴板": "Kopieren fehlgeschlagen: Die Zwischenablage ist hier nicht beschreibbar",
"复制这个颜色的 HEX": "Diese Farbe als HEX kopieren",
"复制这一条的 Markdown": "Diesen Eintrag als Markdown kopieren",
"复制诊断信息": "Diagnose kopieren",
"该": "diese ",
"该 .ai 不含 PDF 兼容数据（可能是纯 EPS），请另存为 PDF 后再预览": "Diese .ai enthält keine PDF-kompatiblen Daten (wahrscheinlich reines EPS); als PDF speichern, um sie anzusehen",
"该设计格式是私有封装，暂不支持解析，请导出为 PNG / PDF / .psd": "Dieses Designformat ist ein eigenes Containerformat; als PNG / PDF / .psd exportieren",
"改成主动语态": "Aktive Formulierung verwenden",
"跟随": "Folgen",
"更多操作": "Mehr",
"关闭帮助": "Hilfe schließen",
"关闭帮助（Esc 或 ?）": "Hilfe schließen (Esc oder ?)",
"关闭当前标签": "Diesen Tab schließen",
"关闭该交付物": "Dieses Ergebnis schließen",
"关闭所有标签": "Alle Tabs schließen",
"后": "Zurück",
"后退 / 前进一帧（Shift 为 100ms）": "Vorheriges / nächstes Bild (Shift: 100 ms)",
"后退一帧（JS 帧无法回退）": "Vorheriges Bild (JS-Bilder lassen sich nicht zurückspulen)",
"画布": "Leinwand",
"画布面板": "Leinwandbereich",
"画布面板 / Canvas panel": "Leinwandbereich",
"回到对话": "Zurück zur Unterhaltung",
"回滚": "Zurücksetzen",
"或让模型调用 canvas 工具，打开的文件会自动出现在这里": "Oder lass das Modell das Canvas-Werkzeug aufrufen; geöffnete Dateien erscheinen hier",
"记住当前目录，下次打开直接回到这里": "Diesen Ordner für das nächste Öffnen merken",
"继续": "Fortsetzen",
"继续播放动图": "Animation fortsetzen",
"仅在线框模式下可用：隐藏被面挡住的边": "Nur Drahtgitter: Kanten hinter Flächen ausblenden",
"旧版 Office / OpenDocument 暂不支持预览，请先另存为 .docx / .xlsx / .pptx": "Alte Office- / OpenDocument-Dateien lassen sich nicht anzeigen; als .docx / .xlsx / .pptx speichern",
"开启": "An",
"看快捷键": "Tastenkürzel",
"可导出为 .glb / .obj / .stl（三维）或 .dxf（二维图纸）后在面板中查看：": "Als .glb / .obj / .stl (3D) oder .dxf (2D-Zeichnung) exportieren, um es hier anzusehen:",
"可能是缺少这种编码的解码器；换成 mp4（H.264）通常就能放，也可以用系统播放器打开。": "Möglicherweise fehlt der Decoder für diesen Codec; mp4 (H.264) läuft meist, oder öffne es mit dem Systemplayer.",
"快捷键": "Tastenkürzel",
"框选画面": "Bereich auswählen",
"没能调起播放器，可以手动从文件夹打开": "Player konnte nicht gestartet werden; öffne die Datei aus ihrem Ordner",
"没有解析到三角形，可能格式不受支持或模型为空": "Keine Dreiecke gelesen; das Format wird vielleicht nicht unterstützt oder das Modell ist leer",
"密码": "Passwort",
"密码错误，请重试": "Falsches Passwort, bitte erneut versuchen",
"面": "Fläche",
"前": "Vorne",
"前 / 后 / 右 / 左 / 顶 / 底 / 等轴测": "Vorne / hinten / rechts / links / oben / unten / isometrisch",
"前进一帧": "Nächstes Bild",
"前进一帧（含一个 JS 帧）": "Nächstes Bild (enthält ein JS-Bild)",
"切换标签（加 Shift 反向）": "Tabs wechseln (Shift kehrt um)",
"清除入出点": "Ein-/Ausstiegspunkte löschen",
"清空标注": "Anmerkungen löschen",
"缺少版本信息，本次保存无法检测外部改动": "Keine Versionsinformation; dieses Speichern erkennt keine externen Änderungen",
"删除标记": "Markierung löschen",
"删除这条模板": "Diese Vorlage löschen",
"上一个匹配（Shift+Enter）": "Vorheriger Treffer (Shift+Enter)",
"设置": "Einstellungen",
"时间格式不对：试试 12.4、01:23.4 或 01:02:03.5": "Ungültiges Zeitformat: versuche 12.4, 01:23.4 oder 01:02:03.5",
"视频还在准备，稍等一下再点": "Das Video wird noch vorbereitet; versuche es gleich noch einmal",
"视频时长还没读取出来，稍等一下再点": "Die Dauer ist noch unbekannt; versuche es gleich noch einmal",
"输入时间后回车跳转：12.4 / 01:23.4 / 01:02:03.5": "Zeit eingeben und Enter drücken: 12.4 / 01:23.4 / 01:02:03.5",
"术语前后不一致，请统一": "Uneinheitliche Terminologie; bitte vereinheitlichen",
"搜索标注（跨文件）": "Anmerkungen durchsuchen (alle Dateien)",
"搜索全文…": "Im Text suchen…",
"跳到这一时刻": "Zu diesem Zeitpunkt springen",
"跳转": "Los",
"跳转到指定时间": "Zu einer Zeit springen",
"图片": "Bild",
"退出编辑": "Bearbeitung beenden",
"退出框选，恢复滚动": "Auswahl beenden und wieder scrollen",
"拖动调整比例 · 双击复位": "Ziehen zum Größe ändern · Doppelklick zum Zurücksetzen",
"拖动调整标注区高度（双击复位）": "Ziehen, um die Anmerkungsfläche zu vergrößern (Doppelklick setzt zurück)",
"拖动选段 → 标注区间；单击跳转；右键插入入/出点；Alt+滚轮 放大时间轴": "Ziehen markiert einen Bereich; Klick springt; Rechtsklick setzt Ein/Aus; Alt+Mausrad zoomt die Zeitleiste",
"未取得文件绝对路径，无法保存": "Kein absoluter Pfad für diese Datei; Speichern nicht möglich",
"文件不存在或已被移动": "Die Datei fehlt oder wurde verschoben",
"文件超过一次读取量，点击继续加载": "Die Datei ist größer als ein Lesevorgang; klicke zum Nachladen",
"文件里没有 marks 数组": "Kein marks-Array in der Datei",
"文件选择器下次回到上次目录": "Die Dateiauswahl öffnet den letzten Ordner",
"文件已被外部修改": "Die Datei wurde außerhalb des Bereichs geändert",
"无动画": "Keine Animation",
"无法编码图像": "Bild kann nicht kodiert werden",
"无法读取该文件": "Diese Datei kann nicht gelesen werden",
"无法解析 SVG": "SVG kann nicht gelesen werden",
"无匹配": "Keine Treffer",
"下次打开回到这个目录（点击关闭）": "Öffnet wieder in diesem Ordner (Klick zum Ausschalten)",
"下一个匹配（Enter）": "Nächster Treffer (Enter)",
"显示 / 隐藏本帮助": "Diese Hilfe anzeigen / ausblenden",
"显示 Markdown 原文": "Markdown-Quelltext anzeigen",
"显示该图层": "Diese Ebene anzeigen",
"显示全部工具": "Alle Werkzeuge anzeigen",
"显示三角边": "Dreieckskanten anzeigen",
"显示三角形 / 绘制计数": "Dreiecke / Zeichenaufrufe",
"显示实体面（关掉后只看线框）": "Volle Flächen zeigen (aus: nur Drahtgitter)",
"显示渲染结果": "Gerendertes Ergebnis anzeigen",
"消隐": "Flächen ausblenden",
"写修改意见，发送时按编号带上": "Änderungswunsch schreiben; er wird nummeriert gesendet",
"新产物自动打开": "Neue Ergebnisse automatisch öffnen",
"需要 .glb（或内嵌 data URI 的 .gltf）；外部 .bin 无法读取": "Benötigt .glb (oder eine .gltf mit eingebetteter data-URI); externes .bin kann nicht gelesen werden",
"悬停标注时自动滚动到对应内容": "Beim Überfahren einer Anmerkung zum Inhalt scrollen",
"悬停标注行时高亮画布中的位置": "Beim Überfahren einer Zeile die Position auf der Leinwand hervorheben",
"悬停高亮": "Hervorheben beim Überfahren",
"选择器未注入：右上角菜单里的「注入脚本」开关是关闭状态，打开后悬停元素才能选中。": "Auswahl nicht eingebunden: Aktiviere „Skript einbinden“ im Menü oben rechts, um Elemente beim Überfahren auszuwählen.",
"渲染": "Rendern",
"渲染调试计数": "Render-Debug-Zähler",
"页码": "Seitenzahl",
"页数未知（压缩流）": "Seitenzahl unbekannt (komprimierter Strom)",
"已保存": "Gespeichert",
"已处理，点击撤销": "Erledigt — Klick macht es rückgängig",
"已存": "Gespeichert",
"已交给系统播放器": "An den Systemplayer übergeben",
"已截断 · 继续加载": "Gekürzt · nachladen",
"已取消": "Abgebrochen",
"已重新读取": "Neu geladen",
"隐藏被挡住的边（关闭则透视显示整个线架）": "Kanten hinter Flächen ausblenden (aus: gesamtes Drahtgitter sehen)",
"隐藏该图层": "Diese Ebene ausblenden",
"用入点与出点生成区间标注": "Ein–Aus-Bereich markieren",
"用系统播放器打开": "Mit dem Systemplayer öffnen",
"与打开时的内容对比": "Mit der geöffneten Version vergleichen",
"预览": "Vorschau",
"原文": "Quelle",
"再打开一个交付物，就能并排对比": "Öffne ein weiteres Ergebnis, um nebeneinander zu vergleichen",
"在并排的两个窗格里切换焦点": "Fokus zwischen den Spalten wechseln",
"在出点处打点": "Am Ausstiegspunkt markieren",
"在当前位置打点": "An der aktuellen Position markieren",
"在入点处打点": "Am Einstiegspunkt markieren",
"在暂停画面上框选一块区域": "Bereich auf dem pausierten Bild aufziehen",
"在这里预览文件并逐处标注；每条标注自动编号，可一次性写回对话。": "Zeige Dateien hier an und annotiere sie nacheinander; jede Notiz wird nummeriert und kann in einer Nachricht in den Chat zurück.",
"暂不支持大端 PLY": "Big-Endian-PLY wird noch nicht unterstützt",
"暂停 / 继续（单手，悬停面板即可）": "Pause / fortsetzen (über den Bereich fahren)",
"暂停动图（停在当前帧）": "Animation anhalten (dieses Bild halten)",
"这次没能跳到那个位置，再点一次试试": "Der Sprung hat nicht funktioniert; bitte erneut versuchen",
"这段太啰嗦，请精简": "Dieser Teil ist weitschweifig; bitte straffen",
"这个 PDF 没有可搜索的文本层（可能是扫描件），需要 OCR 才能检索": "Dieses PDF hat keine durchsuchbare Textebene (wahrscheinlich ein Scan); OCR ist nötig",
"这个视频浏览器放不了": "Dieses Video kann im Browser nicht abgespielt werden",
"这个视频没能打开": "Dieses Video konnte nicht geöffnet werden",
"这是点云数据，三维面片查看器暂不显示": "Punktwolkendaten; der Mesh-Viewer zeigt sie nicht an",
"着色器编译失败": "Shader-Kompilierung fehlgeschlagen",
"帧级": "Bildgenau",
"诊断": "Diagnose",
"整份 PDF": "Ganzes PDF",
"正在保存…": "Speichern…",
"正在打开系统播放器…": "Systemplayer wird geöffnet…",
"知道了": "Verstanden",
"只把这一条发送到对话框": "Nur diese ins Eingabefeld senden",
"只看当前文件的标注": "Nur diese Datei",
"逐帧步进（备用，Shift 为 100ms）": "Bildschritt (Ersatz; Shift: 100 ms)",
"注入标注脚本": "Auswahlskript einbinden",
"Alt+A/D 逐帧": "Alt+A/D Bildschritt",
"Alt+S 暂停/继续": "Alt+S Pause/Fortsetzen",
"Ctrl+F 搜索": "Strg+F Suche",
"HTML 预览内是否运行点选脚本": "Auswahlskript in der HTML-Vorschau ausführen",
"OFF 头部缺失": "OFF-Kopf fehlt",
"pdf.js 不可用": "pdf.js nicht verfügbar",
"PLY 缺少 format 行": "Dem PLY fehlt die format-Zeile",
"PLY 头部缺失（找不到 end_header）": "PLY-Kopf fehlt (kein end_header)",
"WebGL 调用出错，画面可能不完整；按 ? 打开帮助可查看渲染计数": "WebGL-Aufruf fehlgeschlagen; die Ansicht ist eventuell unvollständig. Drücke ?, um Hilfe und Render-Zähler zu sehen",
"{action}失败：请求没有到达本机服务（{origin}）。请确认 DSH 仍在运行，然后刷新页面重试。": "{action} fehlgeschlagen: Die Anfrage hat den lokalen Dienst ({origin}) nicht erreicht. Prüfe, ob DSH noch läuft, und lade die Seite neu.",
"{action}失败：{message}": "{action} fehlgeschlagen: {message}",
"本地状态过大（{kb} KB），已跳过加载以免卡顿。原有数据未被删除，请先导出或清理后再打开面板。": "Der lokale Zustand ist zu groß ({kb} KB); das Laden wurde übersprungen, damit der Bereich flüssig bleibt. Es wurde nichts gelöscht — exportiere oder lösche einige Daten und öffne den Bereich erneut.",
"打开的文档较多（{count} 个），可能影响性能；可关闭部分标签。": "Viele Dokumente sind geöffnet ({count}); das kann bremsen — schließe einige Tabs.",
"标注数量已超过上限（{count}/{max}），仍全部保留，但不会再新增。": "Mehr Anmerkungen als das Limit ({count}/{max}); alle wurden behalten, neue kommen aber nicht hinzu.",
"标注数量已达上限（{max}），本次没有新增。请先导出或清理一部分。": "Anmerkungslimit erreicht ({max}); nichts wurde hinzugefügt. Exportiere oder lösche zuerst einige.",
"已打开 {count} 个文档，达到同时预览上限（{limit}）。请先关闭一些再打开新文件。": "{count} Dokumente sind geöffnet und erreichen das Limit für gleichzeitige Vorschau ({limit}). Schließe einige, bevor du eine weitere Datei öffnest.",
"已打开 {count} 个文档，占用较多内存；建议关闭不用的标签。": "{count} Dokumente sind geöffnet und verbrauchen viel Speicher; schließe die Tabs, die du nicht brauchst.",
"中部": "Mitte",
"{anchor} · 距左 {left}%、距上 {top}% · {width}% × {height}%": "{anchor} · {left}% von links, {top}% von oben · {width}% × {height}%",
"第 {line} 行": "Zeile {line}",
"第 {from}-{to} 行": "Zeilen {from}-{to}",
"第 {index} 段": "Absatz {index}",
"元素 `{selector}`": "Element `{selector}`",
"图层 `{selector}`": "Ebene `{selector}`",
"第 {page} 页 · 引用文字（{lines} 行）": "Seite {page} · zitierter Text ({lines} Zeilen)",
"第 {page} 页 · {where}": "Seite {page} · {where}",
"区域 ({rect})": "Bereich ({rect})",
"顶点 {points}": "Scheitelpunkt {points}",
"法线 {normal}": "Normale {normal}",
"面积 {area}": "Fläche {area}",
"位于模型 {place}": "Am Modell {place}",
"该模型共 {count} 个三角面": "Dieses Modell hat {count} Dreiecke",
"以下是我在画布面板中的标注（共 {count} 条），请按编号逐条处理：": "Das sind meine Anmerkungen aus dem Leinwandbereich ({count}); bitte der Nummer nach bearbeiten:",
"视频 {size} MB，超过预览上限 {limit} MB；请先裁切，或用更低的码率重新导出。": "Das Video hat {size} MB und überschreitet das Vorschau-Limit von {limit} MB; schneide es oder exportiere es mit niedrigerer Bitrate.",
"文件 {size} MB，超过预览上限 {limit} MB；请先转换或裁切后再看。": "Die Datei hat {size} MB und überschreitet das Vorschau-Limit von {limit} MB; konvertiere oder schneide sie zuerst.",
"已标注为 #{number}": "Als #{number} markiert",
"文件 {size} MB，超过可编辑上限 {limit} MB；可以只读查看，需要修改请用外部编辑器。": "Die Datei hat {size} MB und überschreitet das Bearbeitungslimit von {limit} MB; sieh sie schreibgeschützt an oder bearbeite sie in einem externen Editor.",
"无法读取磁盘内容：{error}": "Datei konnte nicht von der Platte gelesen werden: {error}",
"文件已被外部修改{size}，直接保存会覆盖对方的改动。": "Die Datei wurde außerhalb des Bereichs geändert{size}; Speichern würde die andere Änderung überschreiben.",
"（磁盘上 {bytes} 字节）": " ({bytes} Bytes auf der Platte)",
"标记 {range}": "Markierung {range}",
"已复制第 {n} 条": "Anmerkung {n} kopiert",
"全部 {count}": "Alle {count}",
" · {count} 条": " · {count} Einträge",
"{current} ms / {span} ms{raf}": "{current} ms / {span} ms{raf}",
" · JS 帧 {raf}": " · JS-Bild {raf}",
"{count} 个动画{raf}": "{count} Animationen{raf}",
"当前运行时不支持解压 zip": "Diese Laufzeit kann keine Zip-Dateien entpacken",
"工作表 {index}": "Blatt {index}",
"{count} 段": "{count} Absätze",
"{count} 页": "{count} Seiten",
"{count} 个工作表": "{count} Blätter",
"第 {page} 页": "Seite {page}",
"{count} 行": "{count} Zeilen",
"没有找到「{term}」": "Keine Treffer für „{term}“",
"第 {page} 页区域": "Bereich auf Seite {page}",
"{count} 处 · 第 {index} 处": "{count} Treffer · {index}",
"已回退到系统阅读器：{reason}": "Auf den Systembetrachter zurückgefallen: {reason}",
"文件已读取（{kb} KB），可用系统阅读器打开：": "Datei gelesen ({kb} KB); mit dem Systembetrachter öffnen:",
"{kb} KB · {pages}": "{kb} KB · {pages}",
"共 {pages} 页": "{pages} Seiten",
"拖出一块区域即可标注；框选期间滚轮不可用，再点一次按钮退出": "Ziehe einen Bereich zum Annotieren auf; das Mausrad ist während der Auswahl deaktiviert — drücke die Taste erneut, um zu beenden",
"（当前页 {page}，该标注在第 {hover} 页）": " (aktuelle Seite {page}; diese Anmerkung ist auf Seite {hover})",
"不是有效的 PSD 文件": "Keine gültige PSD-Datei",
"仅支持 8 位/通道的 PSD（当前 {depth} 位）": "Nur PSD mit 8 Bit pro Kanal werden unterstützt (diese hat {depth} Bit)",
"仅支持 RGB / 灰度 PSD（当前色彩模式 {mode}）": "Nur RGB- / Graustufen-PSD werden unterstützt (diese hat Farbmodus {mode})",
"PSD 尺寸 {width}×{height} 过大（超过 4000 万像素），请先缩小后再导出": "Die PSD ist {width}×{height} — über 40 Megapixel; vor dem Export verkleinern",
"不支持的 PSD 压缩方式：{mode}": "Nicht unterstützte PSD-Kompression: {mode}",
"{width} × {height} · 合成图 · {channels} 通道": "{width} × {height} · zusammengesetzt · {channels} Kanäle",
"{count} 个图层/文本": "{count} Ebenen/Text",
"像素 ({x}, {y})": "Pixel ({x}, {y})",
"未知的 PLY 编码：{format}": "Unbekannte PLY-Kodierung: {format}",
"未知的 PLY 属性类型：{type}": "Unbekannter PLY-Eigenschaftstyp: {type}",
"距离 {value}": "Abstand {value}",
"夹角 {value}°": "Winkel {value}°",
"{count} 个三角形": "{count} Dreiecke",
"（已抽稀，原 {raw}{truncated}）": " (dezimiert, ursprünglich {raw}{truncated})",
"（缓存）": " (zwischengespeichert)",
" · 封闭性分析中": " · Dichtheit wird geprüft",
"包围盒尺寸 / 表面积 / 体积 / 封闭性": "Begrenzungsbox / Oberfläche / Volumen / Dichtheit",
"尺寸 {size} · 面积 {area} · 体积 {volume}{closed} · 顶点 {vertices}": "Größe {size} · Fläche {area} · Volumen {volume}{closed} · Scheitelpunkte {vertices}",
" · 封闭性未分析": " · Dichtheit nicht geprüft",
" · 封闭": " · dicht",
" · 有破面": " · hat Löcher",
"三角面 #{triangle}{faces}": "Dreieck #{triangle}{faces}",
"（共 {count} 面）": " ({count} Flächen)",
"模型 {size}，超过预览上限 {limit}（约 {triangles} 个三角形）。请先简化或分块导出后再打开。": "Das Modell hat {size} und überschreitet das Vorschau-Limit von {limit} (etwa {triangles} Dreiecke). Vereinfache oder teile den Export zuerst.",
"{entities} 个实体 · {shapes} 个可绘制元素": "{entities} Entitäten · {shapes} zeichenbare Elemente",
"{extension} 需要专业内核，暂不支持预览": "{extension} benötigt eine eigene Engine; die Vorschau wird nicht unterstützt",
"图片分辨率为 {pixels} 百万像素，超过预览上限（{limit} 百万像素）。可用图片编辑器缩小后查看。": "Das Bild hat {pixels} Megapixel und überschreitet das Vorschau-Limit ({limit} Megapixel). Verkleinere es in einem Bildeditor.",
"已复制 {width} × {height} 的图像": "Bild mit {width} × {height} kopiert",
"已保存 {width} × {height} 的裁剪": "Ausschnitt mit {width} × {height} gespeichert",
"保存失败：{error}": "Speichern fehlgeschlagen: {error}",
"无法冻结动图：{error}": "Animation konnte nicht angehalten werden: {error}",
"已复制 {value}": "{value} kopiert",
"已标注 {from}–{to}": "{from}–{to} markiert",
".{ext} 这类格式需要先转成 mp4，或用系统播放器打开。": ".{ext} muss zuerst in mp4 umgewandelt oder mit dem Systemplayer geöffnet werden.",
"标注区域 {time}": "Bereich bei {time}",
"超出片长：最长 {time}": "Außerhalb des Clips: maximal {time}",
"跳转到 {time}": "Zu {time} springen",
"窗口 {from}–{to}（{scale}）· Alt+滚轮 继续缩放或收回": "Fenster {from}–{to} ({scale}) · Alt+Mausrad zum weiteren Zoomen oder Zurücksetzen",
"插入入点（{time}）": "Einstiegspunkt einfügen ({time})",
"插入出点（{time}）": "Ausstiegspunkt einfügen ({time})",
"已填入输入框": "Ins Eingabefeld gesetzt",
"已复制到剪贴板": "In die Zwischenablage kopiert",
"发送失败": "Senden fehlgeschlagen",
"没有可发送的标注": "Keine Anmerkungen zum Senden",
"发送标注 ({count})": "Anmerkungen senden ({count})",
"{state}悬停跟随": "Hervorheben beim Überfahren {state}",
"已处理 {count} 条不参与发送": "{count} erledigt — nicht gesendet",
"把两个窗格的标注一起发送（其中 {count} 条来自另一窗格）": "Anmerkungen beider Spalten senden (davon {count} aus der anderen Spalte)",
"另有 {count} 条在另一侧": "{count} weitere auf der anderen Seite",
"已导入 {added} 条{updated}": "{added} importiert{updated}",
"，更新 {count} 条": ", {count} aktualisiert",
"改为左右并排": "Auf nebeneinander umschalten",
"改为上下并排": "Auf untereinander umschalten",
"帮助 · 设置": "Hilfe · Einstellungen",
"帮助 · 快捷键": "Hilfe · Tastenkürzel",
"模型产出新文件时切到画布并选中它；关闭后提示词也会改为不主动打开。同一开关也出现在插件配置里{memory}": "Neue Ergebnisse wechseln zur Leinwand und werden ausgewählt; Ausschalten verhindert auch, dass der Prompt danach fragt. Derselbe Schalter steht in den Plugin-Einstellungen{memory}",
"（当前配置不可写，仅本次运行有效）": " (Einstellungen sind schreibgeschützt, daher gilt das nur für diesen Lauf)",
"回到上一个快照": "Zum vorherigen Schnappschuss zurück",
"丢弃修改，恢复打开时的内容": "Änderungen verwerfen und die geöffnete Version wiederherstellen",
"与打开时的内容逐行对比": "Zeile für Zeile mit der geöffneten Version vergleichen",
"文件已改动，这条标注的位置可能已偏移": "Die Datei wurde geändert; diese Anmerkung kann verrutscht sein",
"文件改动后已按上下文重新定位": "Nach der Dateiänderung anhand des Kontexts neu verankert",
"暂停 / 继续（Alt+S）": "Pause / fortsetzen (Alt+S)",
"定格中：悬停任意元素 0.5 秒，其余元素淡化": "Eingefroren: 0,5 s über ein Element fahren, um den Rest abzudunkeln",
"Alt+S 暂停 / 继续": "Alt+S Pause / fortsetzen",
"按 ? 打开帮助可重新开启": "Drücke ?, um die Hilfe zu öffnen und es wieder einzuschalten",
"标注脚本已禁用": "Auswahlskript deaktiviert",
"缩小（Ctrl+滚轮）": "Verkleinern (Strg+Mausrad)",
"放大（Ctrl+滚轮）": "Vergrößern (Strg+Mausrad)",
"测量模式": "Messmodus",
"数值来自点击位置的世界坐标": "Die Werte sind Weltkoordinaten am angeklickten Punkt",
"按法线方向着色": "Nach Normale einfärben",
"法线": "Normalen",
"远近雾化": "Distanznebel",
"雾": "Nebel",
"显示世界坐标轴": "Weltachsen anzeigen",
"坐标轴": "Achsen",
"三角形数 · 线顶点数（调试）": "Dreiecke · Linien-Scheitelpunkte (Debug)",
"面数超过 40 万时不生成描边，切到线框仍会显示全部边": "Ab 400.000 Flächen wird keine Kontur erzeugt; im Drahtgitter sind weiterhin alle Kanten sichtbar",
"描边已省略": "Kontur übersprungen",
"后退一帧（←）": "Vorheriges Bild (←)",
"前进一帧（→）": "Nächstes Bild (→)",
"播放速度": "Wiedergabegeschwindigkeit",
"入点 {time}": "Einstieg {time}",
"出点 {time}": "Ausstieg {time}",
"导出标注为 JSON": "Anmerkungen als JSON exportieren",
"已打开 {count} 个交付物": "{count} Ergebnisse geöffnet",
"已打开的交付物": "Geöffnete Ergebnisse",
"在第二窗格": "In der zweiten Spalte",
"关闭 {name}": "{name} schließen",
"拖动调整宽度": "Ziehen zum Größe ändern",
"帮助：设置": "Hilfe: Einstellungen",
"帮助：快捷键": "Hilfe: Tastenkürzel",
"帮助内容": "Hilfeinhalt",
"   意见：{note}": "   Notiz: {note}",
"在画布面板中查看": "Im Leinwandbereich anzeigen",
"已在画布面板中打开": "Bereits im Leinwandbereich geöffnet",
"工作区": "Arbeitsbereich",
"返回": "Zurück",
"读取中…": "Wird geladen…",
"空目录": "Leerer Ordner",
"两边内容一致": "Beide Seiten sind identisch",
"重试": "Erneut versuchen",
"关闭标签": "Tab schließen",
"查看差异": "Unterschiede anzeigen",
"放弃我的修改并重读": "Meine Änderungen verwerfen und neu laden",
"无法预览该 HTML": "Dieses HTML kann nicht angezeigt werden",
"渲染中…": "Wird gerendert…",
"无法预览该 SVG": "Dieses SVG kann nicht angezeigt werden",
"解析中…": "Wird gelesen…",
"仅显示前 {count} 行": "Es werden die ersten {count} Zeilen angezeigt",
"无法预览该文档": "Dieses Dokument kann nicht angezeigt werden",
"解析文档…": "Dokument wird gelesen…",
"第 {page} 页{title}": "Seite {page}{title}",
"已解析": "Gelesen",
"无法读取表格": "Die Tabelle kann nicht gelesen werden",
"无法渲染该 PDF": "Dieses PDF kann nicht gerendert werden",
"第 {current} / {pages} 页": "Seite {current} / {pages}",
"搜索中…": "Wird gesucht…",
"搜索": "Suchen",
"上一个": "Zurück",
"下一个": "Weiter",
"该 PDF 已加密，请输入打开密码": "Dieses PDF ist verschlüsselt; gib das Passwort ein, um es zu öffnen",
"拖出一块区域即可标注；坐标按页面计算": "Ziehe einen Bereich zum Annotieren auf; die Koordinaten beziehen sich auf die Seite",
"无法读取 PDF": "Das PDF kann nicht gelesen werden",
"无法预览该设计文件": "Diese Designdatei kann nicht angezeigt werden",
"解析设计文件…": "Designdatei wird gelesen…",
"没有解析到图层或文本": "Keine Ebenen oder Texte gelesen",
"无法预览该模型": "Dieses Modell kann nicht angezeigt werden",
"解析模型…": "Modell wird gelesen…",
"左键旋转 · 右键/Shift 拖动平移 · 滚轮缩放 · 双击居中 · 1-5 前/后/右/左/顶 · 6 底 · 7 等轴测 · F 复位": "Links ziehen zum Drehen · rechts ziehen / Shift+ziehen zum Verschieben · Mausrad zum Zoomen · Doppelklick zum Zentrieren · 1-5 vorne/hinten/rechts/links/oben · 6 unten · 7 isometrisch · F zurücksetzen",
"无法读取该图纸": "Diese Zeichnung kann nicht gelesen werden",
"解析图纸…": "Zeichnung wird gelesen…",
"适应窗口": "An Fenster anpassen",
"放大": "Vergrößern",
"缩小": "Verkleinern",
"拖动平移 · 滚轮朝光标缩放 · 双击适应窗口": "Ziehen zum Verschieben · Mausrad zoomt am Zeiger · Doppelklick zum Anpassen",
"无法读取图片": "Das Bild kann nicht gelesen werden",
"框选中…": "Auswahl läuft…",
"框选区域": "Bereich auswählen",
"适应": "Anpassen",
"Shift 悬停取样": "Shift+Überfahren zum Abtasten",
"{count} 个 SVG 图层": "{count} SVG-Ebenen",
"画布渲染出错，已隔离，界面其余部分不受影响": "Die Leinwand hatte einen Fehler und wurde isoliert; der Rest des Bereichs funktioniert weiter",
"加载中…": "Wird geladen…",
"此窗口不支持嵌入对话": "Dieses Fenster kann die Unterhaltung nicht einbetten",
"未打开交付物": "Kein Ergebnis geöffnet",
"画布 · 还没有打开交付物": "Leinwand · noch kein Ergebnis geöffnet",
"支持": "Unterstützt",
"对话加载中…": "Unterhaltung wird geladen…",
"开": "An",
"关": "Aus",
"整文件": "Ganze Datei",
"源代码": "Quellcode",
"流程图": "Flussdiagramm",
"已更新标注": "Anmerkung aktualisiert",
"未能添加标注": "Anmerkung konnte nicht hinzugefügt werden",
"写下对这段代码的修改意见": "Schreibe eine Anmerkung zu diesem Code",
"更新标注": "Anmerkung aktualisieren",
"添加标注": "Anmerkung hinzufügen",
"点击节点可固定并添加标注": "Klicke auf einen Knoten, um ihn zu fixieren und eine Anmerkung hinzuzufügen",
"顶层代码": "Code auf oberster Ebene",
"开始": "Start",
"结束": "Ende",
"是": "Ja",
"否": "Nein",
"循环": "Schleife",
"{count} 个函数": "{count} Funktionen",
"纸墨": "Papier und Tinte",
"蓝图": "Bauplan",
"霓虹": "Neon",
"流程图节点：{label}": "Flussdiagramm-Knoten: {label}",
"无法生成流程图：{error}": "Flussdiagramm konnte nicht erstellt werden: {error}",
"正在读取代码…": "Code wird gelesen…",
"正在读取模块文件… {loaded}/{total}": "Moduldateien werden gelesen… {loaded}/{total}",
"正在生成流程图…": "Flussdiagramm wird erstellt…",
"正在读取代码… {lines} 行": "Code wird gelesen… {lines} Zeilen",
"这一级没有可显示的代码行。": "Auf dieser Ebene gibt es keine anzuzeigenden Codezeilen.",
"流程粒度": "Granularität des Flussdiagramms",
"模块": "Modul",
"函数": "Funktion",
"逐行": "Zeile für Zeile",
"切换粒度": "Granularität ändern",
"选择流程图样式": "Stil des Flussdiagramms wählen",
"样式": "Stil",
"{nodes} 个节点 · {edges} 条连线": "{nodes} Knoten · {edges} Verbindungen",
"拖动平移 · Ctrl+滚轮缩放": "Ziehen zum Verschieben · Strg+Mausrad zum Zoomen",
"已选第 {from}–{to} 行": "Zeilen {from}–{to} ausgewählt",
"已读取 {lines} 行": "{lines} Zeilen gelesen",
"添加并发送": "Hinzufügen und senden",
"更新并发送": "Aktualisieren und senden",
"折叠类 {name}": "Klasse {name} einklappen",
"展开类 {name}": "Klasse {name} ausklappen",
"自动识别": "Automatisch erkennen",
"未知语言": "Unbekannte Sprache",
"流程图语言": "Sprache des Flussdiagramms",
"手动指定语言": "Sprache manuell wählen",
"后缀 .{ext} 指向 {extLang}，内容更像 {lang}": "Die Endung .{ext} deutet auf {extLang} hin, der Inhalt wirkt aber wie {lang}",
"内容较多，仅渲染视口附近的 {nodes} 个节点与 {edges} 条连线": "Große Datei: Es werden nur {nodes} Knoten und {edges} Kanten nahe dem Ausschnitt gezeichnet",
"异常": "Ausnahme",
"跳出": "Abbruch",
"继续": "Weiter",
"入口": "Einstieg",
"注": "Notiz",
"循环正常结束": "Schleife normal beendet",
"出口": "Ausgang",
"图例": "Legende",
"形状": "Formen",
"连线": "Linien",
"判断": "Entscheidung",
"声明": "Deklaration",
"语句": "Anweisung",
"汇合点": "Zusammenführung",
"输入 / 输出": "Ein- / Ausgabe",
"返回 / 抛出": "return / throw",
"顺序 / 调用": "Sequenz / Aufruf",
"条件为否": "Bedingung falsch",
"依赖": "Abhängigkeit",
"错误返回": "Fehlerrückgabe",
"回边": "Rückkante",
"递归": "Rekursion",
"贯穿": "Durchfall",
"注释": "Kommentare",
"显示注释": "Kommentare anzeigen",
"放大查看细节": "Zum Anzeigen von Details vergrößern",
"搜索节点或行号": "Knoten oder Zeilennummer suchen",
"上一个匹配": "Vorheriger Treffer",
"下一个匹配": "Nächster Treffer",
"{count} 个匹配": "{count} Treffer",
"没有匹配": "Keine Treffer",
"实际大小": "Tatsächliche Größe",
"回到初始视图": "Zurück zur Ausgangsansicht",
"小地图": "Minimap",
"逐行模式有 {nodes} 个节点，超过 {limit} 个，已折叠为函数分组": "Der Zeilenmodus hat {nodes} Knoten, über dem Limit von {limit}; in Funktionsgruppen eingeklappt",
"仍然逐行显示": "Trotzdem zeilenweise anzeigen",
"模块文件 {total} 个，超过 {limit} 个，仅显示当前文件与直接依赖（{kept} 个）": "{total} Moduldateien, über dem Limit von {limit}; nur die aktuelle Datei und ihre direkten Abhängigkeiten werden angezeigt ({kept})",
"展开分组 {name}": "Gruppe {name} ausklappen",
"折叠分组 {name}": "Gruppe {name} einklappen",
"{count} 个节点": "{count} Knoten",
"在源代码中打开第 {line} 行": "Zeile {line} im Quellcode öffnen",
"展开小地图": "Minimap vergrößern",
"收起小地图": "Minimap verkleinern",
});
Object.assign(CANVAS_DICTS.ru, {
"中": "Центр",
"等待会话…": "Ожидание сеанса…",
"退出框选": "Прекратить выделение",
"已复制": "Скопировано",
" · 画面区域": " · область",
"保存": "Сохранить",
"保存中…": "Сохранение…",
"标记此页": "Отметить эту страницу",
"标注": "Аннотировать",
"打开方式": "Как открыть",
"打开工作区文件": "Открыть файл рабочей области",
"关闭": "Закрыть",
"记住路径": "Запомнить путь",
"空标注": "Пустая аннотация",
"框选标注": "Аннотация области",
"上": "Сверху",
"下": "Снизу",
"先框选一块区域": "Сначала выделите область",
"选取": "Выбрать",
"右": "Справа",
"在页面上拖出一块区域并标注": "Выделите область на странице и аннотируйте её",
"暂停": "Пауза",
"诊断信息已复制": "Диагностика скопирована",
"左": "Слева",
"　点左上「打开工作区文件」，或由模型工具打开；同一文件只保留一个标签。": "Используйте «Открыть файл рабочей области» в левом верхнем углу или позвольте модели открыть его; каждый файл остаётся в одной вкладке.",
"　文本划选行、HTML 点选元素、图片框选区域、表格点选单元格、三维点选三角面、DXF 点选图元、PSD 点取样像素。": "Выделяйте строки текста, нажимайте на элементы HTML, обводите области на изображениях, выбирайте ячейки таблиц, нажимайте на треугольники 3D, объекты DXF или пиксели PSD.",
"　在下方标注里写意见 → 点「发送标注」，按编号写入输入框；「清空」从 1 重新编号。": "Напишите замечание к аннотации и нажмите «Отправить аннотации», чтобы вставить их с номерами в поле ввода; «Очистить» начнёт нумерацию с 1.",
"，已达上限截断": ", обрезано по лимиту",
"? 全部键位": "? все сочетания клавиш",
"（未填写，请按引用判断）": "(нет замечания — судите по цитате)",
"＋ 把当前意见存为模板": "+ Сохранить это замечание как шаблон",
"3MF 里没有找到 .model 文件": "В 3MF нет файла .model",
"把框选区域保存为 <文件名>.crop.png": "Сохранить область как <name>.crop.png",
"把框选区域复制为 PNG": "Скопировать область как PNG",
"把全部标注发送到对话框": "Отправить все аннотации в поле ввода",
"把选中的文字标注下来（引用原文）": "Аннотировать выделенный текст (с цитатой)",
"帮助与键位": "Справка и сочетания клавиш",
"保存区域": "Сохранить область",
"边": "Ребро",
"编辑": "Изменить",
"标尺": "Линейка",
"标记出点": "Отметить точку выхода",
"标记此刻": "Отметить здесь",
"标记区间": "Отметить диапазон",
"标记入点": "Отметить точку входа",
"标记为已处理": "Отметить как готовое",
"标记整份文档": "Отметить весь документ",
"标签还指向旧位置；把它关掉即可，不会影响磁盘上的文件。": "Вкладка всё ещё указывает на старое место; закрытие не затрагивает файл на диске.",
"标注测量": "Аннотировать измерение",
"标注选中文字": "Аннотировать выделение",
"并排对比（再按一次收起）": "Сравнить рядом (нажмите ещё раз, чтобы свернуть)",
"并排对比（Alt+\\\\\\\\）": "Сравнить рядом (Alt+\\)",
"并排时另一个窗格里的标注会一起发送": "Аннотации из другой панели тоже отправляются",
"并排时先退出并排": "Сначала выйдите из режима «рядом»",
"播放": "Воспроизвести",
"补上异常分支": "Добавьте отсутствующую ветку ошибки",
"不是有效的 JSON": "Некорректный JSON",
"不是有效的 zip 容器": "Некорректный zip-контейнер",
"测角": "Угол",
"测距": "Расстояние",
"测量": "Измерить",
"插入常用意见": "Вставить сохранённое замечание",
"查看": "Просмотр",
"查找…": "Поиск…",
"差异": "Различия",
"常用意见": "Сохранённые замечания",
"撤销": "Отменить",
"程序链接失败": "Не удалось связать программу",
"磁盘内容 ← → 我的修改": "На диске ← → мои правки",
"打开": "Открыть",
"当前环境不支持 WebGL": "WebGL здесь недоступен",
"当前文件还没有标注": "В этом файле пока нет аннотаций",
"当前运行时不支持内置 PDF 预览": "Эта среда не может показывать PDF встроенно",
"导出": "Экспорт",
"导出标注 JSON": "Экспортировать аннотации в JSON",
"导入": "Импорт",
"导入标注 JSON": "Импортировать аннотации из JSON",
"导入标注 JSON（相同位置复用原编号）": "Импортировать аннотации (то же место сохраняет свой номер)",
"等待会话连接后即可打开文件…": "Ожидание подключения сеанса…",
"点击标注这一段": "Аннотировать этот абзац",
"点击标注这一项": "Аннотировать этот элемент",
"点击标注这一页": "Аннотировать эту страницу",
"点两处测量距离": "Нажмите две точки, чтобы измерить",
"点两处量像素距离": "Нажмите две точки для расстояния в пикселях",
"点三处测量夹角（中间点为顶点）": "Нажмите три точки, чтобы измерить угол (средняя — вершина)",
"调整两侧比例": "Настроить разделение",
"读取不到文件内容": "Не удалось прочитать файл",
"对比": "Сравнить",
"发后清空": "Очищать после отправки",
"发送": "Отправить",
"发送标注后清空列表": "Очищать список после отправки",
"发送标注后自动清空列表（Ctrl+Enter 也能发送）": "Очищать список после отправки (Ctrl+Enter тоже отправляет)",
"发送后清空": "Очищать после отправки",
"复位取景（Shift+F 也复位视角）": "Сбросить вид (Shift+F сбрасывает камеру)",
"复制区域": "Скопировать область",
"复制失败，可在控制台执行 __dshCanvasReport()": "Не удалось скопировать; выполните __dshCanvasReport() в консоли",
"复制失败：当前环境不允许写剪贴板": "Не удалось скопировать: буфер обмена здесь недоступен для записи",
"复制这个颜色的 HEX": "Скопировать этот цвет как HEX",
"复制这一条的 Markdown": "Скопировать эту запись как Markdown",
"复制诊断信息": "Скопировать диагностику",
"该": "этот ",
"该 .ai 不含 PDF 兼容数据（可能是纯 EPS），请另存为 PDF 后再预览": "В этом .ai нет данных, совместимых с PDF (вероятно, чистый EPS); сохраните как PDF, чтобы посмотреть",
"该设计格式是私有封装，暂不支持解析，请导出为 PNG / PDF / .psd": "Этот формат дизайна — закрытый контейнер; экспортируйте в PNG / PDF / .psd",
"改成主动语态": "Используйте активный залог",
"跟随": "Следовать",
"更多操作": "Ещё",
"关闭帮助": "Закрыть справку",
"关闭帮助（Esc 或 ?）": "Закрыть справку (Esc или ?)",
"关闭当前标签": "Закрыть эту вкладку",
"关闭该交付物": "Закрыть этот результат",
"关闭所有标签": "Закрыть все вкладки",
"后": "Назад",
"后退 / 前进一帧（Shift 为 100ms）": "Предыдущий / следующий кадр (Shift: 100 мс)",
"后退一帧（JS 帧无法回退）": "Предыдущий кадр (JS-кадры не откатываются)",
"画布": "Холст",
"画布面板": "Панель холста",
"画布面板 / Canvas panel": "Панель холста",
"回到对话": "Назад к беседе",
"回滚": "Вернуть",
"或让模型调用 canvas 工具，打开的文件会自动出现在这里": "Или позвольте модели вызвать инструмент холста; открытые файлы появятся здесь",
"记住当前目录，下次打开直接回到这里": "Запоминать эту папку для следующего открытия",
"继续": "Продолжить",
"继续播放动图": "Продолжить анимацию",
"仅在线框模式下可用：隐藏被面挡住的边": "Только каркас: скрыть рёбра за гранями",
"旧版 Office / OpenDocument 暂不支持预览，请先另存为 .docx / .xlsx / .pptx": "Старые Office / OpenDocument не поддерживают предпросмотр; сохраните как .docx / .xlsx / .pptx",
"开启": "Вкл.",
"看快捷键": "Сочетания клавиш",
"可导出为 .glb / .obj / .stl（三维）或 .dxf（二维图纸）后在面板中查看：": "Экспортируйте в .glb / .obj / .stl (3D) или .dxf (2D-чертёж), чтобы увидеть здесь:",
"可能是缺少这种编码的解码器；换成 mp4（H.264）通常就能放，也可以用系统播放器打开。": "Возможно, нет декодера для этого кодека; mp4 (H.264) обычно воспроизводится, или откройте файл системным проигрывателем.",
"快捷键": "Сочетания клавиш",
"框选画面": "Выбрать область",
"没能调起播放器，可以手动从文件夹打开": "Не удалось запустить проигрыватель; откройте файл из его папки",
"没有解析到三角形，可能格式不受支持或模型为空": "Треугольники не найдены; возможно, формат не поддерживается или модель пуста",
"密码": "Пароль",
"密码错误，请重试": "Неверный пароль, попробуйте ещё раз",
"面": "Грань",
"前": "Спереди",
"前 / 后 / 右 / 左 / 顶 / 底 / 等轴测": "Спереди / сзади / справа / слева / сверху / снизу / изометрия",
"前进一帧": "Следующий кадр",
"前进一帧（含一个 JS 帧）": "Следующий кадр (включает один JS-кадр)",
"切换标签（加 Shift 反向）": "Переключение вкладок (Shift — в обратном порядке)",
"清除入出点": "Очистить точки входа/выхода",
"清空标注": "Очистить аннотации",
"缺少版本信息，本次保存无法检测外部改动": "Нет сведений о версии; при этом сохранении внешние изменения не обнаруживаются",
"删除标记": "Удалить отметку",
"删除这条模板": "Удалить этот шаблон",
"上一个匹配（Shift+Enter）": "Предыдущее совпадение (Shift+Enter)",
"设置": "Настройки",
"时间格式不对：试试 12.4、01:23.4 或 01:02:03.5": "Неверный формат времени: попробуйте 12.4, 01:23.4 или 01:02:03.5",
"视频还在准备，稍等一下再点": "Видео ещё готовится; попробуйте чуть позже",
"视频时长还没读取出来，稍等一下再点": "Длительность пока неизвестна; попробуйте чуть позже",
"输入时间后回车跳转：12.4 / 01:23.4 / 01:02:03.5": "Введите время и нажмите Enter: 12.4 / 01:23.4 / 01:02:03.5",
"术语前后不一致，请统一": "Терминология непоследовательна; приведите её к единому виду",
"搜索标注（跨文件）": "Поиск по аннотациям (все файлы)",
"搜索全文…": "Поиск по тексту…",
"跳到这一时刻": "Перейти к этому моменту",
"跳转": "Перейти",
"跳转到指定时间": "Перейти к времени",
"图片": "Изображение",
"退出编辑": "Выйти из редактирования",
"退出框选，恢复滚动": "Прекратить выделение и снова прокручивать",
"拖动调整比例 · 双击复位": "Перетащите для изменения размера · двойной щелчок — сброс",
"拖动调整标注区高度（双击复位）": "Перетащите, чтобы изменить высоту области аннотаций (двойной щелчок — сброс)",
"拖动选段 → 标注区间；单击跳转；右键插入入/出点；Alt+滚轮 放大时间轴": "Перетаскивание отмечает диапазон; щелчок переходит; правый щелчок задаёт вход/выход; Alt+колесо масштабирует шкалу",
"未取得文件绝对路径，无法保存": "Нет абсолютного пути к этому файлу; сохранить нельзя",
"文件不存在或已被移动": "Файл отсутствует или перемещён",
"文件超过一次读取量，点击继续加载": "Файл больше одного чтения; нажмите, чтобы загрузить ещё",
"文件里没有 marks 数组": "В файле нет массива marks",
"文件选择器下次回到上次目录": "Выбор файла открывает последнюю папку",
"文件已被外部修改": "Файл изменён вне панели",
"无动画": "Нет анимации",
"无法编码图像": "Не удалось закодировать изображение",
"无法读取该文件": "Не удалось прочитать этот файл",
"无法解析 SVG": "Не удалось разобрать SVG",
"无匹配": "Нет совпадений",
"下次打开回到这个目录（点击关闭）": "Снова открывается в этой папке (нажмите, чтобы отключить)",
"下一个匹配（Enter）": "Следующее совпадение (Enter)",
"显示 / 隐藏本帮助": "Показать / скрыть эту справку",
"显示 Markdown 原文": "Показать исходный Markdown",
"显示该图层": "Показать этот слой",
"显示全部工具": "Показать все инструменты",
"显示三角边": "Показать рёбра треугольников",
"显示三角形 / 绘制计数": "Треугольники / вызовы отрисовки",
"显示实体面（关掉后只看线框）": "Показывать грани (выкл. — только каркас)",
"显示渲染结果": "Показать результат отрисовки",
"消隐": "Скрыть грани",
"写修改意见，发送时按编号带上": "Напишите замечание; оно отправится с номером",
"新产物自动打开": "Автоматически открывать новые результаты",
"需要 .glb（或内嵌 data URI 的 .gltf）；外部 .bin 无法读取": "Нужен .glb (или .gltf со встроенным data URI); внешний .bin не читается",
"悬停标注时自动滚动到对应内容": "Прокручивать к содержимому при наведении на аннотацию",
"悬停标注行时高亮画布中的位置": "Подсвечивать позицию на холсте при наведении на строку",
"悬停高亮": "Подсветка при наведении",
"选择器未注入：右上角菜单里的「注入脚本」开关是关闭状态，打开后悬停元素才能选中。": "Выбор не внедрён: включите «Внедрить скрипт» в меню справа сверху, чтобы выбирать элементы наведением.",
"渲染": "Отрисовка",
"渲染调试计数": "Счётчики отладки отрисовки",
"页码": "Номер страницы",
"页数未知（压缩流）": "Число страниц неизвестно (сжатый поток)",
"已保存": "Сохранено",
"已处理，点击撤销": "Готово — нажмите, чтобы отменить",
"已存": "Сохранено",
"已交给系统播放器": "Передано системному проигрывателю",
"已截断 · 继续加载": "Обрезано · загрузить ещё",
"已取消": "Отменено",
"已重新读取": "Перечитано",
"隐藏被挡住的边（关闭则透视显示整个线架）": "Скрыть рёбра за гранями (выкл. — виден весь каркас)",
"隐藏该图层": "Скрыть этот слой",
"用入点与出点生成区间标注": "Отметить диапазон вход–выход",
"用系统播放器打开": "Открыть системным проигрывателем",
"与打开时的内容对比": "Сравнить с открытой версией",
"预览": "Просмотр",
"原文": "Исходник",
"再打开一个交付物，就能并排对比": "Откройте ещё один результат, чтобы сравнить рядом",
"在并排的两个窗格里切换焦点": "Переключить фокус между панелями",
"在出点处打点": "Отметить в точке выхода",
"在当前位置打点": "Отметить в текущей позиции",
"在入点处打点": "Отметить в точке входа",
"在暂停画面上框选一块区域": "Выделите область на кадре с паузой",
"在这里预览文件并逐处标注；每条标注自动编号，可一次性写回对话。": "Просматривайте файлы здесь и аннотируйте их по одному; каждое замечание получает номер и может уйти в чат одним сообщением.",
"暂不支持大端 PLY": "PLY с обратным порядком байтов пока не поддерживается",
"暂停 / 继续（单手，悬停面板即可）": "Пауза / продолжение (наведите на панель)",
"暂停动图（停在当前帧）": "Приостановить анимацию (удерживать этот кадр)",
"这次没能跳到那个位置，再点一次试试": "Переход не сработал; попробуйте ещё раз",
"这段太啰嗦，请精简": "Эта часть многословна; сократите её",
"这个 PDF 没有可搜索的文本层（可能是扫描件），需要 OCR 才能检索": "В этом PDF нет текстового слоя для поиска (вероятно, скан); нужен OCR",
"这个视频浏览器放不了": "Это видео не воспроизводится в браузере",
"这个视频没能打开": "Не удалось открыть это видео",
"这是点云数据，三维面片查看器暂不显示": "Данные облака точек; просмотрщик сеток их не показывает",
"着色器编译失败": "Не удалось скомпилировать шейдер",
"帧级": "На уровне кадра",
"诊断": "Диагностика",
"整份 PDF": "Весь PDF",
"正在保存…": "Сохранение…",
"正在打开系统播放器…": "Открывается системный проигрыватель…",
"知道了": "Понятно",
"只把这一条发送到对话框": "Отправить только эту в поле ввода",
"只看当前文件的标注": "Только этот файл",
"逐帧步进（备用，Shift 为 100ms）": "Покадровый шаг (запасной; Shift: 100 мс)",
"注入标注脚本": "Внедрить скрипт выбора",
"Alt+A/D 逐帧": "Alt+A/D покадровый шаг",
"Alt+S 暂停/继续": "Alt+S пауза/продолжение",
"Ctrl+F 搜索": "Ctrl+F поиск",
"HTML 预览内是否运行点选脚本": "Запускать скрипт выбора в HTML-просмотре",
"OFF 头部缺失": "Отсутствует заголовок OFF",
"pdf.js 不可用": "pdf.js недоступен",
"PLY 缺少 format 行": "В PLY нет строки format",
"PLY 头部缺失（找不到 end_header）": "Отсутствует заголовок PLY (нет end_header)",
"WebGL 调用出错，画面可能不完整；按 ? 打开帮助可查看渲染计数": "Вызов WebGL завершился ошибкой; вид может быть неполным. Нажмите ?, чтобы увидеть справку и счётчики отрисовки",
"{action}失败：请求没有到达本机服务（{origin}）。请确认 DSH 仍在运行，然后刷新页面重试。": "Не удалось выполнить: {action}. Запрос не дошёл до локальной службы ({origin}). Убедитесь, что DSH запущен, и перезагрузите страницу.",
"{action}失败：{message}": "Не удалось выполнить: {action}. {message}",
"本地状态过大（{kb} KB），已跳过加载以免卡顿。原有数据未被删除，请先导出或清理后再打开面板。": "Локальное состояние слишком велико ({kb} КБ); загрузка пропущена, чтобы панель оставалась отзывчивой. Ничего не удалено — экспортируйте или очистите часть данных и откройте панель снова.",
"打开的文档较多（{count} 个），可能影响性能；可关闭部分标签。": "Открыто много документов ({count}); это может замедлить работу — закройте несколько вкладок.",
"标注数量已超过上限（{count}/{max}），仍全部保留，但不会再新增。": "Аннотаций больше лимита ({count}/{max}); все сохранены, но новые не добавляются.",
"标注数量已达上限（{max}），本次没有新增。请先导出或清理一部分。": "Достигнут лимит аннотаций ({max}); ничего не добавлено. Сначала экспортируйте или очистите часть.",
"已打开 {count} 个文档，达到同时预览上限（{limit}）。请先关闭一些再打开新文件。": "Открыто {count} документов, достигнут лимит одновременного просмотра ({limit}). Закройте несколько, прежде чем открывать новый файл.",
"已打开 {count} 个文档，占用较多内存；建议关闭不用的标签。": "Открыто {count} документов, они занимают много памяти; закройте ненужные вкладки.",
"中部": "Середина",
"{anchor} · 距左 {left}%、距上 {top}% · {width}% × {height}%": "{anchor} · {left}% слева, {top}% сверху · {width}% × {height}%",
"第 {line} 行": "Строка {line}",
"第 {from}-{to} 行": "Строки {from}-{to}",
"第 {index} 段": "Абзац {index}",
"元素 `{selector}`": "Элемент `{selector}`",
"图层 `{selector}`": "Слой `{selector}`",
"第 {page} 页 · 引用文字（{lines} 行）": "Страница {page} · цитируемый текст ({lines} строк)",
"第 {page} 页 · {where}": "Страница {page} · {where}",
"区域 ({rect})": "Область ({rect})",
"顶点 {points}": "Вершина {points}",
"法线 {normal}": "Нормаль {normal}",
"面积 {area}": "Площадь {area}",
"位于模型 {place}": "На модели {place}",
"该模型共 {count} 个三角面": "В этой модели {count} треугольников",
"以下是我在画布面板中的标注（共 {count} 条），请按编号逐条处理：": "Это мои аннотации из панели холста ({count}); обработайте их по номерам:",
"视频 {size} MB，超过预览上限 {limit} MB；请先裁切，或用更低的码率重新导出。": "Видео {size} МБ превышает лимит просмотра {limit} МБ; обрежьте его или экспортируйте с меньшим битрейтом.",
"文件 {size} MB，超过预览上限 {limit} MB；请先转换或裁切后再看。": "Файл {size} МБ превышает лимит просмотра {limit} МБ; сначала преобразуйте или обрежьте его.",
"已标注为 #{number}": "Отмечено как #{number}",
"文件 {size} MB，超过可编辑上限 {limit} MB；可以只读查看，需要修改请用外部编辑器。": "Файл {size} МБ превышает лимит редактирования {limit} МБ; смотрите его только для чтения или правьте во внешнем редакторе.",
"无法读取磁盘内容：{error}": "Не удалось прочитать файл с диска: {error}",
"文件已被外部修改{size}，直接保存会覆盖对方的改动。": "Файл изменён вне панели{size}; сохранение перезапишет чужие изменения.",
"（磁盘上 {bytes} 字节）": " ({bytes} байт на диске)",
"标记 {range}": "Отметка {range}",
"已复制第 {n} 条": "Аннотация {n} скопирована",
"全部 {count}": "Все {count}",
" · {count} 条": " · {count} шт.",
"{current} ms / {span} ms{raf}": "{current} мс / {span} мс{raf}",
" · JS 帧 {raf}": " · JS-кадр {raf}",
"{count} 个动画{raf}": "{count} анимаций{raf}",
"当前运行时不支持解压 zip": "Эта среда не умеет распаковывать zip",
"工作表 {index}": "Лист {index}",
"{count} 段": "{count} абзацев",
"{count} 页": "{count} страниц",
"{count} 个工作表": "{count} листов",
"第 {page} 页": "Страница {page}",
"{count} 行": "{count} строк",
"没有找到「{term}」": "Нет совпадений для «{term}»",
"第 {page} 页区域": "Область страницы {page}",
"{count} 处 · 第 {index} 处": "{count} совпадений · {index}",
"已回退到系统阅读器：{reason}": "Использован системный просмотрщик: {reason}",
"文件已读取（{kb} KB），可用系统阅读器打开：": "Файл прочитан ({kb} КБ); откройте его системным просмотрщиком:",
"{kb} KB · {pages}": "{kb} КБ · {pages}",
"共 {pages} 页": "{pages} страниц",
"拖出一块区域即可标注；框选期间滚轮不可用，再点一次按钮退出": "Выделите область для аннотации; во время выделения колесо отключено — нажмите кнопку ещё раз, чтобы выйти",
"（当前页 {page}，该标注在第 {hover} 页）": " (текущая страница {page}; эта аннотация на странице {hover})",
"不是有效的 PSD 文件": "Некорректный файл PSD",
"仅支持 8 位/通道的 PSD（当前 {depth} 位）": "Поддерживаются только PSD с 8 битами на канал (этот — {depth} бит)",
"仅支持 RGB / 灰度 PSD（当前色彩模式 {mode}）": "Поддерживаются только PSD RGB / в градациях серого (этот — цветовой режим {mode})",
"PSD 尺寸 {width}×{height} 过大（超过 4000 万像素），请先缩小后再导出": "PSD {width}×{height} — больше 40 мегапикселей; уменьшите перед экспортом",
"不支持的 PSD 压缩方式：{mode}": "Неподдерживаемое сжатие PSD: {mode}",
"{width} × {height} · 合成图 · {channels} 通道": "{width} × {height} · композит · {channels} каналов",
"{count} 个图层/文本": "{count} слоёв/текста",
"像素 ({x}, {y})": "Пиксель ({x}, {y})",
"未知的 PLY 编码：{format}": "Неизвестная кодировка PLY: {format}",
"未知的 PLY 属性类型：{type}": "Неизвестный тип свойства PLY: {type}",
"距离 {value}": "Расстояние {value}",
"夹角 {value}°": "Угол {value}°",
"{count} 个三角形": "{count} треугольников",
"（已抽稀，原 {raw}{truncated}）": " (упрощено, изначально {raw}{truncated})",
"（缓存）": " (из кэша)",
" · 封闭性分析中": " · проверка герметичности",
"包围盒尺寸 / 表面积 / 体积 / 封闭性": "Габариты / площадь поверхности / объём / герметичность",
"尺寸 {size} · 面积 {area} · 体积 {volume}{closed} · 顶点 {vertices}": "Размер {size} · площадь {area} · объём {volume}{closed} · вершин {vertices}",
" · 封闭性未分析": " · герметичность не проверена",
" · 封闭": " · герметично",
" · 有破面": " · есть дыры",
"三角面 #{triangle}{faces}": "Треугольник #{triangle}{faces}",
"（共 {count} 面）": " ({count} граней)",
"模型 {size}，超过预览上限 {limit}（约 {triangles} 个三角形）。请先简化或分块导出后再打开。": "Модель {size} превышает лимит просмотра {limit} (около {triangles} треугольников). Упростите или разделите экспорт.",
"{entities} 个实体 · {shapes} 个可绘制元素": "{entities} объектов · {shapes} элементов для отрисовки",
"{extension} 需要专业内核，暂不支持预览": "{extension} требует собственного движка; предпросмотр не поддерживается",
"图片分辨率为 {pixels} 百万像素，超过预览上限（{limit} 百万像素）。可用图片编辑器缩小后查看。": "Изображение {pixels} мегапикселей превышает лимит просмотра ({limit} мегапикселей). Уменьшите его в графическом редакторе.",
"已复制 {width} × {height} 的图像": "Изображение {width} × {height} скопировано",
"已保存 {width} × {height} 的裁剪": "Фрагмент {width} × {height} сохранён",
"保存失败：{error}": "Не удалось сохранить: {error}",
"无法冻结动图：{error}": "Не удалось остановить анимацию: {error}",
"已复制 {value}": "Скопировано {value}",
"已标注 {from}–{to}": "Отмечено {from}–{to}",
".{ext} 这类格式需要先转成 mp4，或用系统播放器打开。": ".{ext} нужно сначала преобразовать в mp4 или открыть системным проигрывателем.",
"标注区域 {time}": "Область в {time}",
"超出片长：最长 {time}": "За пределами клипа: максимум {time}",
"跳转到 {time}": "Перейти к {time}",
"窗口 {from}–{to}（{scale}）· Alt+滚轮 继续缩放或收回": "Окно {from}–{to} ({scale}) · Alt+колесо — ещё увеличить или сбросить",
"插入入点（{time}）": "Вставить точку входа ({time})",
"插入出点（{time}）": "Вставить точку выхода ({time})",
"已填入输入框": "Вставлено в поле ввода",
"已复制到剪贴板": "Скопировано в буфер обмена",
"发送失败": "Не удалось отправить",
"没有可发送的标注": "Нет аннотаций для отправки",
"发送标注 ({count})": "Отправить аннотации ({count})",
"{state}悬停跟随": "Подсветка при наведении: {state}",
"已处理 {count} 条不参与发送": "{count} готово — не отправляется",
"把两个窗格的标注一起发送（其中 {count} 条来自另一窗格）": "Отправить аннотации обеих панелей (включая {count} из другой панели)",
"另有 {count} 条在另一侧": "Ещё {count} на другой стороне",
"已导入 {added} 条{updated}": "Импортировано {added}{updated}",
"，更新 {count} 条": ", обновлено {count}",
"改为左右并排": "Переключить на «рядом»",
"改为上下并排": "Переключить на «стопкой»",
"帮助 · 设置": "Справка · настройки",
"帮助 · 快捷键": "Справка · сочетания",
"模型产出新文件时切到画布并选中它；关闭后提示词也会改为不主动打开。同一开关也出现在插件配置里{memory}": "Новые результаты переключают на холст и выделяются; при выключении подсказка тоже перестанет это предлагать. Тот же переключатель есть в настройках плагина{memory}",
"（当前配置不可写，仅本次运行有效）": " (настройки только для чтения, поэтому это действует лишь до перезапуска)",
"回到上一个快照": "Вернуться к предыдущему снимку",
"丢弃修改，恢复打开时的内容": "Отменить изменения и восстановить открытую версию",
"与打开时的内容逐行对比": "Сравнить построчно с открытой версией",
"文件已改动，这条标注的位置可能已偏移": "Файл изменён; эта аннотация могла сместиться",
"文件改动后已按上下文重新定位": "Перепривязана по контексту после изменения файла",
"暂停 / 继续（Alt+S）": "Пауза / продолжение (Alt+S)",
"定格中：悬停任意元素 0.5 秒，其余元素淡化": "Заморожено: наведите на элемент на 0,5 с, чтобы приглушить остальное",
"Alt+S 暂停 / 继续": "Alt+S пауза / продолжение",
"按 ? 打开帮助可重新开启": "Нажмите ?, чтобы открыть справку и снова включить",
"标注脚本已禁用": "Скрипт выбора отключён",
"缩小（Ctrl+滚轮）": "Уменьшить (Ctrl+колесо)",
"放大（Ctrl+滚轮）": "Увеличить (Ctrl+колесо)",
"测量模式": "Режим измерения",
"数值来自点击位置的世界坐标": "Значения — мировые координаты в точке щелчка",
"按法线方向着色": "Раскраска по нормалям",
"法线": "Нормали",
"远近雾化": "Туман по расстоянию",
"雾": "Туман",
"显示世界坐标轴": "Показать мировые оси",
"坐标轴": "Оси",
"三角形数 · 线顶点数（调试）": "Треугольники · вершины линий (отладка)",
"面数超过 40 万时不生成描边，切到线框仍会显示全部边": "При более чем 400 тыс. граней контур не создаётся; в каркасе видны все рёбра",
"描边已省略": "Контур пропущен",
"后退一帧（←）": "Предыдущий кадр (←)",
"前进一帧（→）": "Следующий кадр (→)",
"播放速度": "Скорость воспроизведения",
"入点 {time}": "Вход {time}",
"出点 {time}": "Выход {time}",
"导出标注为 JSON": "Экспортировать аннотации в JSON",
"已打开 {count} 个交付物": "Открыто результатов: {count}",
"已打开的交付物": "Открытые результаты",
"在第二窗格": "Во второй панели",
"关闭 {name}": "Закрыть {name}",
"拖动调整宽度": "Перетащите для изменения размера",
"帮助：设置": "Справка: настройки",
"帮助：快捷键": "Справка: сочетания",
"帮助内容": "Содержание справки",
"   意见：{note}": "   Замечание: {note}",
"在画布面板中查看": "Показать в панели холста",
"已在画布面板中打开": "Уже открыто в панели холста",
"工作区": "Рабочая область",
"返回": "Назад",
"读取中…": "Загрузка…",
"空目录": "Пустая папка",
"两边内容一致": "Обе стороны совпадают",
"重试": "Повторить",
"关闭标签": "Закрыть вкладку",
"查看差异": "Показать различия",
"放弃我的修改并重读": "Отменить мои правки и перечитать",
"无法预览该 HTML": "Не удаётся показать этот HTML",
"渲染中…": "Отрисовка…",
"无法预览该 SVG": "Не удаётся показать этот SVG",
"解析中…": "Разбор…",
"仅显示前 {count} 行": "Показаны первые {count} строк",
"无法预览该文档": "Не удаётся показать этот документ",
"解析文档…": "Разбор документа…",
"第 {page} 页{title}": "Страница {page}{title}",
"已解析": "Разобрано",
"无法读取表格": "Не удаётся прочитать таблицу",
"无法渲染该 PDF": "Не удаётся отрисовать этот PDF",
"第 {current} / {pages} 页": "Страница {current} / {pages}",
"搜索中…": "Поиск…",
"搜索": "Поиск",
"上一个": "Назад",
"下一个": "Далее",
"该 PDF 已加密，请输入打开密码": "Этот PDF зашифрован; введите пароль, чтобы открыть",
"拖出一块区域即可标注；坐标按页面计算": "Выделите область для аннотации; координаты считаются от страницы",
"无法读取 PDF": "Не удаётся прочитать PDF",
"无法预览该设计文件": "Не удаётся показать этот файл дизайна",
"解析设计文件…": "Разбор файла дизайна…",
"没有解析到图层或文本": "Слои и текст не найдены",
"无法预览该模型": "Не удаётся показать эту модель",
"解析模型…": "Разбор модели…",
"左键旋转 · 右键/Shift 拖动平移 · 滚轮缩放 · 双击居中 · 1-5 前/后/右/左/顶 · 6 底 · 7 等轴测 · F 复位": "Левая кнопка — вращение · правая / Shift+перетаскивание — сдвиг · колесо — масштаб · двойной щелчок — центрировать · 1-5 спереди/сзади/справа/слева/сверху · 6 снизу · 7 изометрия · F сброс",
"无法读取该图纸": "Не удаётся прочитать чертёж",
"解析图纸…": "Разбор чертежа…",
"适应窗口": "По размеру окна",
"放大": "Увеличить",
"缩小": "Уменьшить",
"拖动平移 · 滚轮朝光标缩放 · 双击适应窗口": "Перетаскивание — сдвиг · колесо масштабирует у указателя · двойной щелчок — по размеру",
"无法读取图片": "Не удаётся прочитать изображение",
"框选中…": "Выделение…",
"框选区域": "Выбрать область",
"适应": "По размеру",
"Shift 悬停取样": "Shift+наведение для пробы цвета",
"{count} 个 SVG 图层": "{count} слоёв SVG",
"画布渲染出错，已隔离，界面其余部分不受影响": "Холст столкнулся с ошибкой и изолирован; остальная часть панели работает",
"加载中…": "Загрузка…",
"此窗口不支持嵌入对话": "Это окно не может встроить беседу",
"未打开交付物": "Результаты не открыты",
"画布 · 还没有打开交付物": "Холст · результаты пока не открыты",
"支持": "Поддерживается",
"对话加载中…": "Загрузка беседы…",
"开": "Вкл.",
"关": "Выкл.",
"整文件": "Весь файл",
"源代码": "Исходный код",
"流程图": "Блок-схема",
"已更新标注": "Аннотация обновлена",
"未能添加标注": "Не удалось добавить аннотацию",
"写下对这段代码的修改意见": "Напишите замечание к этому коду",
"更新标注": "Обновить аннотацию",
"添加标注": "Добавить аннотацию",
"点击节点可固定并添加标注": "Нажмите на узел, чтобы закрепить его и добавить аннотацию",
"顶层代码": "Код верхнего уровня",
"开始": "Начало",
"结束": "Конец",
"是": "Да",
"否": "Нет",
"循环": "Цикл",
"{count} 个函数": "Функций: {count}",
"纸墨": "Бумага и тушь",
"蓝图": "Чертеж",
"霓虹": "Неон",
"流程图节点：{label}": "Узел блок-схемы: {label}",
"无法生成流程图：{error}": "Не удалось построить блок-схему: {error}",
"正在读取代码…": "Чтение кода…",
"正在读取模块文件… {loaded}/{total}": "Чтение файлов модуля… {loaded}/{total}",
"正在生成流程图…": "Построение блок-схемы…",
"正在读取代码… {lines} 行": "Чтение кода… строк: {lines}",
"这一级没有可显示的代码行。": "На этом уровне нет строк кода для отображения.",
"流程粒度": "Детализация блок-схемы",
"模块": "Модуль",
"函数": "Функция",
"逐行": "Построчно",
"切换粒度": "Сменить детализацию",
"选择流程图样式": "Выберите стиль блок-схемы",
"样式": "Стиль",
"{nodes} 个节点 · {edges} 条连线": "Узлов: {nodes} · связей: {edges}",
"拖动平移 · Ctrl+滚轮缩放": "Перетаскивайте для перемещения · Ctrl+колесо для масштаба",
"已选第 {from}–{to} 行": "Выбраны строки {from}–{to}",
"已读取 {lines} 行": "Прочитано строк: {lines}",
"添加并发送": "Добавить и отправить",
"更新并发送": "Обновить и отправить",
"折叠类 {name}": "Свернуть класс {name}",
"展开类 {name}": "Развернуть класс {name}",
"自动识别": "Определять автоматически",
"未知语言": "Неизвестный язык",
"流程图语言": "Язык блок-схемы",
"手动指定语言": "Выбрать язык вручную",
"后缀 .{ext} 指向 {extLang}，内容更像 {lang}": "Расширение .{ext} указывает на {extLang}, но содержимое похоже на {lang}",
"内容较多，仅渲染视口附近的 {nodes} 个节点与 {edges} 条连线": "Большой файл: рисуются только {nodes} узлов и {edges} связей рядом с видимой областью",
"异常": "Исключение",
"跳出": "Выход",
"继续": "Продолжить",
"入口": "Вход",
"注": "Прим.",
"循环正常结束": "Цикл завершён нормально",
"出口": "Выход",
"图例": "Легенда",
"形状": "Фигуры",
"连线": "Линии",
"判断": "Условие",
"声明": "Объявление",
"语句": "Оператор",
"汇合点": "Точка слияния",
"输入 / 输出": "Ввод / вывод",
"返回 / 抛出": "return / throw",
"顺序 / 调用": "Последовательность / вызов",
"条件为否": "Условие ложно",
"依赖": "Зависимость",
"错误返回": "Возврат ошибки",
"回边": "Обратное ребро",
"递归": "Рекурсия",
"贯穿": "Проваливание",
"注释": "Комментарии",
"显示注释": "Показать комментарии",
"放大查看细节": "Приблизьте, чтобы увидеть детали",
"搜索节点或行号": "Поиск узлов или номера строки",
"上一个匹配": "Предыдущее совпадение",
"下一个匹配": "Следующее совпадение",
"{count} 个匹配": "Совпадений: {count}",
"没有匹配": "Совпадений нет",
"实际大小": "Фактический размер",
"回到初始视图": "Вернуться к исходному виду",
"小地图": "Миникарта",
"逐行模式有 {nodes} 个节点，超过 {limit} 个，已折叠为函数分组": "В построчном режиме {nodes} узлов, больше лимита {limit}; свёрнуто в группы функций",
"仍然逐行显示": "Всё равно показать построчно",
"模块文件 {total} 个，超过 {limit} 个，仅显示当前文件与直接依赖（{kept} 个）": "Файлов модуля {total}, больше лимита {limit}; показаны только текущий файл и его прямые зависимости ({kept})",
"展开分组 {name}": "Развернуть группу {name}",
"折叠分组 {name}": "Свернуть группу {name}",
"{count} 个节点": "{count} узлов",
"在源代码中打开第 {line} 行": "Открыть строку {line} в исходном коде",
"展开小地图": "Развернуть миникарту",
"收起小地图": "Свернуть миникарту",
});
Object.assign(CANVAS_DICTS.pt, {
"中": "Centro",
"等待会话…": "Aguardando a sessão…",
"退出框选": "Parar de selecionar",
"已复制": "Copiado",
" · 画面区域": " · região",
"保存": "Salvar",
"保存中…": "Salvando…",
"标记此页": "Marcar esta página",
"标注": "Anotar",
"打开方式": "Como abrir",
"打开工作区文件": "Abrir um arquivo do espaço de trabalho",
"关闭": "Fechar",
"记住路径": "Lembrar caminho",
"空标注": "Anotação vazia",
"框选标注": "Anotação de região",
"上": "Acima",
"下": "Abaixo",
"先框选一块区域": "Selecione uma região primeiro",
"选取": "Selecionar",
"右": "Direita",
"在页面上拖出一块区域并标注": "Arraste uma região na página e anote",
"暂停": "Pausar",
"诊断信息已复制": "Diagnóstico copiado",
"左": "Esquerda",
"　点左上「打开工作区文件」，或由模型工具打开；同一文件只保留一个标签。": "Use «Abrir um arquivo do espaço de trabalho» no canto superior esquerdo, ou deixe o modelo abrir; cada arquivo fica em uma única aba.",
"　文本划选行、HTML 点选元素、图片框选区域、表格点选单元格、三维点选三角面、DXF 点选图元、PSD 点取样像素。": "Selecione linhas de texto, clique em elementos HTML, arraste uma região em imagens, escolha células de tabela, clique em triângulos 3D, entidades DXF ou pixels PSD.",
"　在下方标注里写意见 → 点「发送标注」，按编号写入输入框；「清空」从 1 重新编号。": "Escreva uma nota em uma anotação e clique em «Enviar anotações» para inseri-las numeradas no campo de texto; «Limpar» reinicia a numeração em 1.",
"，已达上限截断": ", truncado no limite",
"? 全部键位": "? todos os atalhos",
"（未填写，请按引用判断）": "(sem nota — julgue pela citação)",
"＋ 把当前意见存为模板": "+ Salvar esta nota como modelo",
"3MF 里没有找到 .model 文件": "Nenhum arquivo .model dentro do 3MF",
"把框选区域保存为 <文件名>.crop.png": "Salvar a região como <name>.crop.png",
"把框选区域复制为 PNG": "Copiar a região como PNG",
"把全部标注发送到对话框": "Enviar todas as anotações para o campo de texto",
"把选中的文字标注下来（引用原文）": "Anotar o texto selecionado (citar)",
"帮助与键位": "Ajuda e atalhos",
"保存区域": "Salvar região",
"边": "Aresta",
"编辑": "Editar",
"标尺": "Régua",
"标记出点": "Marcar ponto de saída",
"标记此刻": "Marcar aqui",
"标记区间": "Marcar intervalo",
"标记入点": "Marcar ponto de entrada",
"标记为已处理": "Marcar como feito",
"标记整份文档": "Marcar o documento inteiro",
"标签还指向旧位置；把它关掉即可，不会影响磁盘上的文件。": "A aba ainda aponta para o local antigo; fechá-la não altera o arquivo no disco.",
"标注测量": "Anotar medição",
"标注选中文字": "Anotar seleção",
"并排对比（再按一次收起）": "Comparar lado a lado (pressione de novo para recolher)",
"并排对比（Alt+\\\\\\\\）": "Comparar lado a lado (Alt+\\)",
"并排时另一个窗格里的标注会一起发送": "As anotações do outro painel também são enviadas",
"并排时先退出并排": "Saia do modo lado a lado primeiro",
"播放": "Reproduzir",
"补上异常分支": "Adicione o ramo de erro que falta",
"不是有效的 JSON": "JSON inválido",
"不是有效的 zip 容器": "Contêiner zip inválido",
"测角": "Ângulo",
"测距": "Distância",
"测量": "Medir",
"插入常用意见": "Inserir uma nota salva",
"查看": "Ver",
"查找…": "Localizar…",
"差异": "Diferenças",
"常用意见": "Notas salvas",
"撤销": "Desfazer",
"程序链接失败": "Falha ao vincular o programa",
"磁盘内容 ← → 我的修改": "No disco ← → minhas edições",
"打开": "Abrir",
"当前环境不支持 WebGL": "WebGL não está disponível aqui",
"当前文件还没有标注": "Ainda não há anotações neste arquivo",
"当前运行时不支持内置 PDF 预览": "Este ambiente não consegue pré-visualizar PDFs embutidos",
"导出": "Exportar",
"导出标注 JSON": "Exportar anotações como JSON",
"导入": "Importar",
"导入标注 JSON": "Importar anotações de JSON",
"导入标注 JSON（相同位置复用原编号）": "Importar anotações (o mesmo local reutiliza o número)",
"等待会话连接后即可打开文件…": "Aguardando a conexão da sessão…",
"点击标注这一段": "Anotar este parágrafo",
"点击标注这一项": "Anotar este item",
"点击标注这一页": "Anotar esta página",
"点两处测量距离": "Clique em dois pontos para medir",
"点两处量像素距离": "Clique em dois pontos para uma distância em pixels",
"点三处测量夹角（中间点为顶点）": "Clique em três pontos para medir o ângulo (o do meio é o vértice)",
"调整两侧比例": "Ajustar a divisão",
"读取不到文件内容": "Não foi possível ler o arquivo",
"对比": "Comparar",
"发后清空": "Limpar após enviar",
"发送": "Enviar",
"发送标注后清空列表": "Limpar a lista após enviar",
"发送标注后自动清空列表（Ctrl+Enter 也能发送）": "Limpar a lista após enviar (Ctrl+Enter também envia)",
"发送后清空": "Limpar após enviar",
"复位取景（Shift+F 也复位视角）": "Restaurar a vista (Shift+F restaura a câmera)",
"复制区域": "Copiar região",
"复制失败，可在控制台执行 __dshCanvasReport()": "Falha ao copiar; execute __dshCanvasReport() no console",
"复制失败：当前环境不允许写剪贴板": "Falha ao copiar: a área de transferência não é gravável aqui",
"复制这个颜色的 HEX": "Copiar esta cor como HEX",
"复制这一条的 Markdown": "Copiar esta entrada como Markdown",
"复制诊断信息": "Copiar diagnóstico",
"该": "este ",
"该 .ai 不含 PDF 兼容数据（可能是纯 EPS），请另存为 PDF 后再预览": "Este .ai não tem dados compatíveis com PDF (provavelmente EPS puro); salve como PDF para visualizar",
"该设计格式是私有封装，暂不支持解析，请导出为 PNG / PDF / .psd": "Este formato de design é um contêiner proprietário; exporte como PNG / PDF / .psd",
"改成主动语态": "Use a voz ativa",
"跟随": "Seguir",
"更多操作": "Mais",
"关闭帮助": "Fechar ajuda",
"关闭帮助（Esc 或 ?）": "Fechar ajuda (Esc ou ?)",
"关闭当前标签": "Fechar esta aba",
"关闭该交付物": "Fechar este entregável",
"关闭所有标签": "Fechar todas as abas",
"后": "Voltar",
"后退 / 前进一帧（Shift 为 100ms）": "Quadro anterior / seguinte (Shift: 100 ms)",
"后退一帧（JS 帧无法回退）": "Quadro anterior (quadros JS não voltam)",
"画布": "Tela",
"画布面板": "Painel da tela",
"画布面板 / Canvas panel": "Painel da tela",
"回到对话": "Voltar à conversa",
"回滚": "Reverter",
"或让模型调用 canvas 工具，打开的文件会自动出现在这里": "Ou deixe o modelo chamar a ferramenta de tela; os arquivos abertos aparecem aqui",
"记住当前目录，下次打开直接回到这里": "Lembrar esta pasta para a próxima abertura",
"继续": "Continuar",
"继续播放动图": "Retomar a animação",
"仅在线框模式下可用：隐藏被面挡住的边": "Somente malha: ocultar arestas atrás das faces",
"旧版 Office / OpenDocument 暂不支持预览，请先另存为 .docx / .xlsx / .pptx": "Office antigo / OpenDocument não podem ser pré-visualizados; salve como .docx / .xlsx / .pptx",
"开启": "Ligado",
"看快捷键": "Atalhos",
"可导出为 .glb / .obj / .stl（三维）或 .dxf（二维图纸）后在面板中查看：": "Exporte como .glb / .obj / .stl (3D) ou .dxf (desenho 2D) para ver aqui:",
"可能是缺少这种编码的解码器；换成 mp4（H.264）通常就能放，也可以用系统播放器打开。": "Pode faltar o decodificador deste codec; mp4 (H.264) costuma funcionar, ou abra com o reprodutor do sistema.",
"快捷键": "Atalhos",
"框选画面": "Selecionar região",
"没能调起播放器，可以手动从文件夹打开": "Não foi possível abrir o reprodutor; abra o arquivo pela pasta",
"没有解析到三角形，可能格式不受支持或模型为空": "Nenhum triângulo lido; o formato pode não ser suportado ou o modelo está vazio",
"密码": "Senha",
"密码错误，请重试": "Senha incorreta, tente novamente",
"面": "Face",
"前": "Frente",
"前 / 后 / 右 / 左 / 顶 / 底 / 等轴测": "Frente / trás / direita / esquerda / topo / base / isométrica",
"前进一帧": "Próximo quadro",
"前进一帧（含一个 JS 帧）": "Próximo quadro (inclui um quadro JS)",
"切换标签（加 Shift 反向）": "Trocar de aba (Shift inverte)",
"清除入出点": "Limpar pontos de entrada/saída",
"清空标注": "Limpar anotações",
"缺少版本信息，本次保存无法检测外部改动": "Sem informação de versão; esta gravação não detecta alterações externas",
"删除标记": "Excluir marca",
"删除这条模板": "Excluir este modelo",
"上一个匹配（Shift+Enter）": "Ocorrência anterior (Shift+Enter)",
"设置": "Configurações",
"时间格式不对：试试 12.4、01:23.4 或 01:02:03.5": "Formato de tempo inválido: tente 12.4, 01:23.4 ou 01:02:03.5",
"视频还在准备，稍等一下再点": "O vídeo ainda está sendo preparado; tente de novo em instantes",
"视频时长还没读取出来，稍等一下再点": "A duração ainda é desconhecida; tente de novo em instantes",
"输入时间后回车跳转：12.4 / 01:23.4 / 01:02:03.5": "Digite um tempo e pressione Enter: 12.4 / 01:23.4 / 01:02:03.5",
"术语前后不一致，请统一": "Terminologia inconsistente; padronize",
"搜索标注（跨文件）": "Pesquisar anotações (todos os arquivos)",
"搜索全文…": "Pesquisar no texto…",
"跳到这一时刻": "Ir para este momento",
"跳转": "Ir",
"跳转到指定时间": "Ir para um tempo",
"图片": "Imagem",
"退出编辑": "Sair da edição",
"退出框选，恢复滚动": "Parar de selecionar e rolar novamente",
"拖动调整比例 · 双击复位": "Arraste para redimensionar · clique duplo para restaurar",
"拖动调整标注区高度（双击复位）": "Arraste para redimensionar a área de anotações (clique duplo restaura)",
"拖动选段 → 标注区间；单击跳转；右键插入入/出点；Alt+滚轮 放大时间轴": "Arraste para marcar um intervalo; clique para ir; clique direito define entrada/saída; Alt+roda amplia a linha do tempo",
"未取得文件绝对路径，无法保存": "Sem caminho absoluto para este arquivo; não é possível salvar",
"文件不存在或已被移动": "O arquivo não existe ou foi movido",
"文件超过一次读取量，点击继续加载": "O arquivo passa de uma leitura; clique para carregar mais",
"文件里没有 marks 数组": "Não há array marks no arquivo",
"文件选择器下次回到上次目录": "O seletor volta à última pasta",
"文件已被外部修改": "O arquivo mudou fora do painel",
"无动画": "Sem animação",
"无法编码图像": "Não foi possível codificar a imagem",
"无法读取该文件": "Não foi possível ler este arquivo",
"无法解析 SVG": "Não foi possível analisar o SVG",
"无匹配": "Nenhum resultado",
"下次打开回到这个目录（点击关闭）": "Reabre nesta pasta (clique para desativar)",
"下一个匹配（Enter）": "Próxima ocorrência (Enter)",
"显示 / 隐藏本帮助": "Mostrar / ocultar esta ajuda",
"显示 Markdown 原文": "Mostrar a fonte Markdown",
"显示该图层": "Mostrar esta camada",
"显示全部工具": "Mostrar todas as ferramentas",
"显示三角边": "Mostrar arestas dos triângulos",
"显示三角形 / 绘制计数": "Triângulos / chamadas de desenho",
"显示实体面（关掉后只看线框）": "Mostrar faces sólidas (desligado: só malha)",
"显示渲染结果": "Mostrar o resultado renderizado",
"消隐": "Ocultar faces",
"写修改意见，发送时按编号带上": "Escreva um pedido de mudança; ele é enviado numerado",
"新产物自动打开": "Abrir novos entregáveis automaticamente",
"需要 .glb（或内嵌 data URI 的 .gltf）；外部 .bin 无法读取": "Precisa de .glb (ou .gltf com data URI embutida); um .bin externo não pode ser lido",
"悬停标注时自动滚动到对应内容": "Rolar até o conteúdo ao passar o mouse numa anotação",
"悬停标注行时高亮画布中的位置": "Destacar a posição na tela ao passar o mouse numa linha",
"悬停高亮": "Destaque ao passar o mouse",
"选择器未注入：右上角菜单里的「注入脚本」开关是关闭状态，打开后悬停元素才能选中。": "Seletor não injetado: ative «Injetar script» no menu superior direito para selecionar elementos ao passar o mouse.",
"渲染": "Renderizar",
"渲染调试计数": "Contadores de depuração da renderização",
"页码": "Número da página",
"页数未知（压缩流）": "Número de páginas desconhecido (fluxo comprimido)",
"已保存": "Salvo",
"已处理，点击撤销": "Feito — clique para desfazer",
"已存": "Salvo",
"已交给系统播放器": "Entregue ao reprodutor do sistema",
"已截断 · 继续加载": "Truncado · carregar mais",
"已取消": "Cancelado",
"已重新读取": "Recarregado",
"隐藏被挡住的边（关闭则透视显示整个线架）": "Ocultar arestas atrás das faces (desligado: ver toda a malha)",
"隐藏该图层": "Ocultar esta camada",
"用入点与出点生成区间标注": "Marcar o intervalo entrada–saída",
"用系统播放器打开": "Abrir com o reprodutor do sistema",
"与打开时的内容对比": "Comparar com a versão que você abriu",
"预览": "Pré-visualizar",
"原文": "Fonte",
"再打开一个交付物，就能并排对比": "Abra outro entregável para comparar lado a lado",
"在并排的两个窗格里切换焦点": "Alternar o foco entre os painéis",
"在出点处打点": "Marcar no ponto de saída",
"在当前位置打点": "Marcar na posição atual",
"在入点处打点": "Marcar no ponto de entrada",
"在暂停画面上框选一块区域": "Arraste uma região no quadro pausado",
"在这里预览文件并逐处标注；每条标注自动编号，可一次性写回对话。": "Pré-visualize arquivos aqui e anote um a um; cada nota é numerada e pode voltar ao chat em uma única mensagem.",
"暂不支持大端 PLY": "PLY big-endian ainda não é suportado",
"暂停 / 继续（单手，悬停面板即可）": "Pausar / retomar (passe o mouse no painel)",
"暂停动图（停在当前帧）": "Pausar a animação (manter este quadro)",
"这次没能跳到那个位置，再点一次试试": "Esse salto não funcionou; tente de novo",
"这段太啰嗦，请精简": "Esta parte está prolixa; enxugue",
"这个 PDF 没有可搜索的文本层（可能是扫描件），需要 OCR 才能检索": "Este PDF não tem camada de texto pesquisável (provavelmente um scan); é preciso OCR",
"这个视频浏览器放不了": "Este vídeo não toca no navegador",
"这个视频没能打开": "Não foi possível abrir este vídeo",
"这是点云数据，三维面片查看器暂不显示": "Dados de nuvem de pontos; o visualizador de malhas não os mostra",
"着色器编译失败": "Falha na compilação do shader",
"帧级": "Nível de quadro",
"诊断": "Diagnóstico",
"整份 PDF": "PDF inteiro",
"正在保存…": "Salvando…",
"正在打开系统播放器…": "Abrindo o reprodutor do sistema…",
"知道了": "Entendi",
"只把这一条发送到对话框": "Enviar só esta para o campo de texto",
"只看当前文件的标注": "Somente este arquivo",
"逐帧步进（备用，Shift 为 100ms）": "Passo de quadro (alternativo; Shift: 100 ms)",
"注入标注脚本": "Injetar o script de seleção",
"Alt+A/D 逐帧": "Alt+A/D passo de quadro",
"Alt+S 暂停/继续": "Alt+S pausar/retomar",
"Ctrl+F 搜索": "Ctrl+F pesquisar",
"HTML 预览内是否运行点选脚本": "Executar o script de seleção dentro da pré-visualização HTML",
"OFF 头部缺失": "Cabeçalho OFF ausente",
"pdf.js 不可用": "pdf.js indisponível",
"PLY 缺少 format 行": "O PLY não tem a linha format",
"PLY 头部缺失（找不到 end_header）": "Cabeçalho PLY ausente (sem end_header)",
"WebGL 调用出错，画面可能不完整；按 ? 打开帮助可查看渲染计数": "Falha numa chamada WebGL; a vista pode estar incompleta. Pressione ? para ver a ajuda e os contadores de renderização",
"{action}失败：请求没有到达本机服务（{origin}）。请确认 DSH 仍在运行，然后刷新页面重试。": "{action} falhou: a solicitação não chegou ao serviço local ({origin}). Verifique se o DSH continua em execução e recarregue a página.",
"{action}失败：{message}": "{action} falhou: {message}",
"本地状态过大（{kb} KB），已跳过加载以免卡顿。原有数据未被删除，请先导出或清理后再打开面板。": "O estado local está grande demais ({kb} KB); o carregamento foi ignorado para manter o painel ágil. Nada foi apagado — exporte ou limpe alguns dados e reabra o painel.",
"打开的文档较多（{count} 个），可能影响性能；可关闭部分标签。": "Há muitos documentos abertos ({count}); isso pode deixar tudo lento — feche algumas abas.",
"标注数量已超过上限（{count}/{max}），仍全部保留，但不会再新增。": "Há mais anotações que o limite ({count}/{max}); todas foram mantidas, mas novas não serão adicionadas.",
"标注数量已达上限（{max}），本次没有新增。请先导出或清理一部分。": "Limite de anotações atingido ({max}); nada foi adicionado. Exporte ou limpe algumas antes.",
"已打开 {count} 个文档，达到同时预览上限（{limit}）。请先关闭一些再打开新文件。": "Há {count} documentos abertos, atingindo o limite de pré-visualização simultânea ({limit}). Feche alguns antes de abrir outro arquivo.",
"已打开 {count} 个文档，占用较多内存；建议关闭不用的标签。": "Há {count} documentos abertos usando muita memória; feche as abas que não precisa.",
"中部": "Meio",
"{anchor} · 距左 {left}%、距上 {top}% · {width}% × {height}%": "{anchor} · {left}% da esquerda, {top}% do topo · {width}% × {height}%",
"第 {line} 行": "Linha {line}",
"第 {from}-{to} 行": "Linhas {from}-{to}",
"第 {index} 段": "Parágrafo {index}",
"元素 `{selector}`": "Elemento `{selector}`",
"图层 `{selector}`": "Camada `{selector}`",
"第 {page} 页 · 引用文字（{lines} 行）": "Página {page} · texto citado ({lines} linhas)",
"第 {page} 页 · {where}": "Página {page} · {where}",
"区域 ({rect})": "Região ({rect})",
"顶点 {points}": "Vértice {points}",
"法线 {normal}": "Normal {normal}",
"面积 {area}": "Área {area}",
"位于模型 {place}": "No modelo {place}",
"该模型共 {count} 个三角面": "Este modelo tem {count} triângulos",
"以下是我在画布面板中的标注（共 {count} 条），请按编号逐条处理：": "Estas são minhas anotações do painel da tela ({count}); trate por número:",
"视频 {size} MB，超过预览上限 {limit} MB；请先裁切，或用更低的码率重新导出。": "O vídeo tem {size} MB, acima do limite de pré-visualização de {limit} MB; corte-o ou reexporte com bitrate menor.",
"文件 {size} MB，超过预览上限 {limit} MB；请先转换或裁切后再看。": "O arquivo tem {size} MB, acima do limite de pré-visualização de {limit} MB; converta ou corte primeiro.",
"已标注为 #{number}": "Marcado como #{number}",
"文件 {size} MB，超过可编辑上限 {limit} MB；可以只读查看，需要修改请用外部编辑器。": "O arquivo tem {size} MB, acima do limite de edição de {limit} MB; veja em somente leitura ou edite num editor externo.",
"无法读取磁盘内容：{error}": "Não foi possível ler o arquivo do disco: {error}",
"文件已被外部修改{size}，直接保存会覆盖对方的改动。": "O arquivo mudou fora do painel{size}; salvar agora sobrescreveria a outra alteração.",
"（磁盘上 {bytes} 字节）": " ({bytes} bytes no disco)",
"标记 {range}": "Marca {range}",
"已复制第 {n} 条": "Anotação {n} copiada",
"全部 {count}": "Todas {count}",
" · {count} 条": " · {count} itens",
"{current} ms / {span} ms{raf}": "{current} ms / {span} ms{raf}",
" · JS 帧 {raf}": " · quadro JS {raf}",
"{count} 个动画{raf}": "{count} animações{raf}",
"当前运行时不支持解压 zip": "Este ambiente não descompacta arquivos zip",
"工作表 {index}": "Planilha {index}",
"{count} 段": "{count} parágrafos",
"{count} 页": "{count} páginas",
"{count} 个工作表": "{count} planilhas",
"第 {page} 页": "Página {page}",
"{count} 行": "{count} linhas",
"没有找到「{term}」": "Nenhum resultado para «{term}»",
"第 {page} 页区域": "Região da página {page}",
"{count} 处 · 第 {index} 处": "{count} ocorrências · {index}",
"已回退到系统阅读器：{reason}": "Usando o leitor do sistema: {reason}",
"文件已读取（{kb} KB），可用系统阅读器打开：": "Arquivo lido ({kb} KB); abra com o leitor do sistema:",
"{kb} KB · {pages}": "{kb} KB · {pages}",
"共 {pages} 页": "{pages} páginas",
"拖出一块区域即可标注；框选期间滚轮不可用，再点一次按钮退出": "Arraste uma região para anotar; a roda fica desativada durante a seleção — pressione o botão de novo para parar",
"（当前页 {page}，该标注在第 {hover} 页）": " (página atual {page}; essa anotação está na página {hover})",
"不是有效的 PSD 文件": "Arquivo PSD inválido",
"仅支持 8 位/通道的 PSD（当前 {depth} 位）": "Só PSD de 8 bits por canal é suportado (este tem {depth} bits)",
"仅支持 RGB / 灰度 PSD（当前色彩模式 {mode}）": "Só PSD RGB / tons de cinza é suportado (este está no modo de cor {mode})",
"PSD 尺寸 {width}×{height} 过大（超过 4000 万像素），请先缩小后再导出": "O PSD tem {width}×{height} — mais de 40 megapixels; reduza antes de exportar",
"不支持的 PSD 压缩方式：{mode}": "Compressão PSD não suportada: {mode}",
"{width} × {height} · 合成图 · {channels} 通道": "{width} × {height} · composto · {channels} canais",
"{count} 个图层/文本": "{count} camadas/texto",
"像素 ({x}, {y})": "Pixel ({x}, {y})",
"未知的 PLY 编码：{format}": "Codificação PLY desconhecida: {format}",
"未知的 PLY 属性类型：{type}": "Tipo de propriedade PLY desconhecido: {type}",
"距离 {value}": "Distância {value}",
"夹角 {value}°": "Ângulo {value}°",
"{count} 个三角形": "{count} triângulos",
"（已抽稀，原 {raw}{truncated}）": " (decimado, originalmente {raw}{truncated})",
"（缓存）": " (em cache)",
" · 封闭性分析中": " · analisando estanqueidade",
"包围盒尺寸 / 表面积 / 体积 / 封闭性": "Caixa delimitadora / área de superfície / volume / estanqueidade",
"尺寸 {size} · 面积 {area} · 体积 {volume}{closed} · 顶点 {vertices}": "Tamanho {size} · área {area} · volume {volume}{closed} · vértices {vertices}",
" · 封闭性未分析": " · estanqueidade não analisada",
" · 封闭": " · estanque",
" · 有破面": " · tem furos",
"三角面 #{triangle}{faces}": "Triângulo #{triangle}{faces}",
"（共 {count} 面）": " ({count} faces)",
"模型 {size}，超过预览上限 {limit}（约 {triangles} 个三角形）。请先简化或分块导出后再打开。": "O modelo tem {size}, acima do limite de pré-visualização de {limit} (cerca de {triangles} triângulos). Simplifique ou divida a exportação primeiro.",
"{entities} 个实体 · {shapes} 个可绘制元素": "{entities} entidades · {shapes} elementos desenháveis",
"{extension} 需要专业内核，暂不支持预览": "{extension} precisa de um motor proprietário; a pré-visualização não é suportada",
"图片分辨率为 {pixels} 百万像素，超过预览上限（{limit} 百万像素）。可用图片编辑器缩小后查看。": "A imagem tem {pixels} megapixels, acima do limite de pré-visualização ({limit} megapixels). Reduza-a num editor de imagens.",
"已复制 {width} × {height} 的图像": "Imagem de {width} × {height} copiada",
"已保存 {width} × {height} 的裁剪": "Recorte de {width} × {height} salvo",
"保存失败：{error}": "Falha ao salvar: {error}",
"无法冻结动图：{error}": "Não foi possível congelar a animação: {error}",
"已复制 {value}": "{value} copiado",
"已标注 {from}–{to}": "Marcado {from}–{to}",
".{ext} 这类格式需要先转成 mp4，或用系统播放器打开。": ".{ext} precisa ser convertido para mp4 primeiro, ou aberto com o reprodutor do sistema.",
"标注区域 {time}": "Região em {time}",
"超出片长：最长 {time}": "Além do clipe: o máximo é {time}",
"跳转到 {time}": "Ir para {time}",
"窗口 {from}–{to}（{scale}）· Alt+滚轮 继续缩放或收回": "Janela {from}–{to} ({scale}) · Alt+roda para ampliar mais ou restaurar",
"插入入点（{time}）": "Inserir ponto de entrada ({time})",
"插入出点（{time}）": "Inserir ponto de saída ({time})",
"已填入输入框": "Inserido no campo de texto",
"已复制到剪贴板": "Copiado para a área de transferência",
"发送失败": "Falha ao enviar",
"没有可发送的标注": "Nenhuma anotação para enviar",
"发送标注 ({count})": "Enviar anotações ({count})",
"{state}悬停跟随": "Destaque ao passar o mouse: {state}",
"已处理 {count} 条不参与发送": "{count} feitas — não enviadas",
"把两个窗格的标注一起发送（其中 {count} 条来自另一窗格）": "Enviar as anotações dos dois painéis (incluindo {count} do outro painel)",
"另有 {count} 条在另一侧": "Mais {count} do outro lado",
"已导入 {added} 条{updated}": "{added} importadas{updated}",
"，更新 {count} 条": ", {count} atualizadas",
"改为左右并排": "Mudar para lado a lado",
"改为上下并排": "Mudar para empilhado",
"帮助 · 设置": "Ajuda · configurações",
"帮助 · 快捷键": "Ajuda · atalhos",
"模型产出新文件时切到画布并选中它；关闭后提示词也会改为不主动打开。同一开关也出现在插件配置里{memory}": "Novos entregáveis mudam para a tela e são selecionados; desativar isso também impede que o prompt peça. O mesmo interruptor está nas configurações do plugin{memory}",
"（当前配置不可写，仅本次运行有效）": " (as configurações são somente leitura, então vale só para esta execução)",
"回到上一个快照": "Voltar ao instantâneo anterior",
"丢弃修改，恢复打开时的内容": "Descartar alterações e restaurar a versão aberta",
"与打开时的内容逐行对比": "Comparar linha a linha com a versão aberta",
"文件已改动，这条标注的位置可能已偏移": "O arquivo mudou; esta anotação pode ter se deslocado",
"文件改动后已按上下文重新定位": "Reancorada pelo contexto após a mudança do arquivo",
"暂停 / 继续（Alt+S）": "Pausar / retomar (Alt+S)",
"定格中：悬停任意元素 0.5 秒，其余元素淡化": "Congelado: passe 0,5 s sobre um elemento para escurecer o resto",
"Alt+S 暂停 / 继续": "Alt+S pausar / retomar",
"按 ? 打开帮助可重新开启": "Pressione ? para abrir a ajuda e ativar de novo",
"标注脚本已禁用": "Script de seleção desativado",
"缩小（Ctrl+滚轮）": "Diminuir (Ctrl+roda)",
"放大（Ctrl+滚轮）": "Aumentar (Ctrl+roda)",
"测量模式": "Modo de medição",
"数值来自点击位置的世界坐标": "Os valores são coordenadas de mundo no ponto clicado",
"按法线方向着色": "Colorir por normal",
"法线": "Normais",
"远近雾化": "Névoa por distância",
"雾": "Névoa",
"显示世界坐标轴": "Mostrar os eixos do mundo",
"坐标轴": "Eixos",
"三角形数 · 线顶点数（调试）": "Triângulos · vértices de linhas (depuração)",
"面数超过 40 万时不生成描边，切到线框仍会显示全部边": "Acima de 400 mil faces nenhum contorno é gerado; a malha ainda mostra todas as arestas",
"描边已省略": "Contorno omitido",
"后退一帧（←）": "Quadro anterior (←)",
"前进一帧（→）": "Próximo quadro (→)",
"播放速度": "Velocidade de reprodução",
"入点 {time}": "Entrada {time}",
"出点 {time}": "Saída {time}",
"导出标注为 JSON": "Exportar anotações como JSON",
"已打开 {count} 个交付物": "{count} entregáveis abertos",
"已打开的交付物": "Entregáveis abertos",
"在第二窗格": "No segundo painel",
"关闭 {name}": "Fechar {name}",
"拖动调整宽度": "Arraste para redimensionar",
"帮助：设置": "Ajuda: configurações",
"帮助：快捷键": "Ajuda: atalhos",
"帮助内容": "Conteúdo da ajuda",
"   意见：{note}": "   Nota: {note}",
"在画布面板中查看": "Ver no painel da tela",
"已在画布面板中打开": "Já aberto no painel da tela",
"工作区": "Espaço de trabalho",
"返回": "Voltar",
"读取中…": "Carregando…",
"空目录": "Pasta vazia",
"两边内容一致": "Os dois lados são idênticos",
"重试": "Tentar de novo",
"关闭标签": "Fechar aba",
"查看差异": "Ver diferenças",
"放弃我的修改并重读": "Descartar minhas edições e recarregar",
"无法预览该 HTML": "Não é possível pré-visualizar este HTML",
"渲染中…": "Renderizando…",
"无法预览该 SVG": "Não é possível pré-visualizar este SVG",
"解析中…": "Analisando…",
"仅显示前 {count} 行": "Mostrando as primeiras {count} linhas",
"无法预览该文档": "Não é possível pré-visualizar este documento",
"解析文档…": "Analisando o documento…",
"第 {page} 页{title}": "Página {page}{title}",
"已解析": "Analisado",
"无法读取表格": "Não é possível ler a tabela",
"无法渲染该 PDF": "Não é possível renderizar este PDF",
"第 {current} / {pages} 页": "Página {current} / {pages}",
"搜索中…": "Pesquisando…",
"搜索": "Pesquisar",
"上一个": "Anterior",
"下一个": "Próximo",
"该 PDF 已加密，请输入打开密码": "Este PDF está criptografado; digite a senha para abri-lo",
"拖出一块区域即可标注；坐标按页面计算": "Arraste uma região para anotar; as coordenadas são relativas à página",
"无法读取 PDF": "Não é possível ler o PDF",
"无法预览该设计文件": "Não é possível pré-visualizar este arquivo de design",
"解析设计文件…": "Analisando o arquivo de design…",
"没有解析到图层或文本": "Nenhuma camada ou texto analisado",
"无法预览该模型": "Não é possível pré-visualizar este modelo",
"解析模型…": "Analisando o modelo…",
"左键旋转 · 右键/Shift 拖动平移 · 滚轮缩放 · 双击居中 · 1-5 前/后/右/左/顶 · 6 底 · 7 等轴测 · F 复位": "Arrastar com o botão esquerdo para orbitar · direito / Shift para deslocar · roda para zoom · clique duplo para centralizar · 1-5 frente/trás/direita/esquerda/topo · 6 base · 7 isométrica · F restaurar",
"无法读取该图纸": "Não é possível ler este desenho",
"解析图纸…": "Analisando o desenho…",
"适应窗口": "Ajustar à janela",
"放大": "Aumentar",
"缩小": "Diminuir",
"拖动平移 · 滚轮朝光标缩放 · 双击适应窗口": "Arraste para deslocar · a roda dá zoom no ponteiro · clique duplo para ajustar",
"无法读取图片": "Não é possível ler a imagem",
"框选中…": "Selecionando…",
"框选区域": "Selecionar região",
"适应": "Ajustar",
"Shift 悬停取样": "Shift+passar o mouse para amostrar",
"{count} 个 SVG 图层": "{count} camadas SVG",
"画布渲染出错，已隔离，界面其余部分不受影响": "A tela encontrou um erro e foi isolada; o resto do painel continua funcionando",
"加载中…": "Carregando…",
"此窗口不支持嵌入对话": "Esta janela não pode incorporar a conversa",
"未打开交付物": "Nenhum entregável aberto",
"画布 · 还没有打开交付物": "Tela · nenhum entregável aberto ainda",
"支持": "Suportado",
"对话加载中…": "Carregando a conversa…",
"开": "Ligado",
"关": "Desligado",
"整文件": "Arquivo inteiro",
"源代码": "Código-fonte",
"流程图": "Fluxograma",
"已更新标注": "Anotação atualizada",
"未能添加标注": "Não foi possível adicionar a anotação",
"写下对这段代码的修改意见": "Escreva um comentário sobre este código",
"更新标注": "Atualizar anotação",
"添加标注": "Adicionar anotação",
"点击节点可固定并添加标注": "Clique em um nó para fixá-lo e adicionar uma anotação",
"顶层代码": "Código de nível superior",
"开始": "Início",
"结束": "Fim",
"是": "Sim",
"否": "Não",
"循环": "Laço",
"{count} 个函数": "{count} funções",
"纸墨": "Papel e tinta",
"蓝图": "Planta",
"霓虹": "Neon",
"流程图节点：{label}": "Nó do fluxograma: {label}",
"无法生成流程图：{error}": "Não foi possível gerar o fluxograma: {error}",
"正在读取代码…": "Lendo o código…",
"正在读取模块文件… {loaded}/{total}": "Lendo arquivos do módulo… {loaded}/{total}",
"正在生成流程图…": "Gerando o fluxograma…",
"正在读取代码… {lines} 行": "Lendo o código… {lines} linhas",
"这一级没有可显示的代码行。": "Não há linhas de código para mostrar neste nível.",
"流程粒度": "Granularidade do fluxograma",
"模块": "Módulo",
"函数": "Função",
"逐行": "Linha por linha",
"切换粒度": "Mudar granularidade",
"选择流程图样式": "Escolher o estilo do fluxograma",
"样式": "Estilo",
"{nodes} 个节点 · {edges} 条连线": "{nodes} nós · {edges} ligações",
"拖动平移 · Ctrl+滚轮缩放": "Arraste para mover · Ctrl+roda para zoom",
"已选第 {from}–{to} 行": "Linhas {from}–{to} selecionadas",
"已读取 {lines} 行": "{lines} linhas lidas",
"添加并发送": "Adicionar e enviar",
"更新并发送": "Atualizar e enviar",
"折叠类 {name}": "Recolher classe {name}",
"展开类 {name}": "Expandir classe {name}",
"自动识别": "Detecção automática",
"未知语言": "Idioma desconhecido",
"流程图语言": "Idioma do fluxograma",
"手动指定语言": "Escolher o idioma manualmente",
"后缀 .{ext} 指向 {extLang}，内容更像 {lang}": "A extensão .{ext} aponta para {extLang}, mas o conteúdo parece {lang}",
"内容较多，仅渲染视口附近的 {nodes} 个节点与 {edges} 条连线": "Arquivo grande: apenas {nodes} nós e {edges} linhas perto da visualização são desenhados",
"异常": "Exceção",
"跳出": "Sair",
"继续": "Continuar",
"入口": "Entrada",
"注": "Nota",
"循环正常结束": "Laço concluído normalmente",
"出口": "Saída",
"图例": "Legenda",
"形状": "Formas",
"连线": "Linhas",
"判断": "Decisão",
"声明": "Declaração",
"语句": "Instrução",
"汇合点": "Ponto de junção",
"输入 / 输出": "Entrada / saída",
"返回 / 抛出": "return / throw",
"顺序 / 调用": "Sequência / chamada",
"条件为否": "Condição falsa",
"依赖": "Dependência",
"错误返回": "Retorno de erro",
"回边": "Aresta de retorno",
"递归": "Recursão",
"贯穿": "Queda",
"注释": "Comentários",
"显示注释": "Mostrar comentários",
"放大查看细节": "Amplie para ver os detalhes",
"搜索节点或行号": "Pesquisar nós ou um número de linha",
"上一个匹配": "Correspondência anterior",
"下一个匹配": "Próxima correspondência",
"{count} 个匹配": "{count} correspondências",
"没有匹配": "Sem correspondências",
"实际大小": "Tamanho real",
"回到初始视图": "Voltar à vista inicial",
"小地图": "Minimapa",
"逐行模式有 {nodes} 个节点，超过 {limit} 个，已折叠为函数分组": "O modo por linhas tem {nodes} nós, acima do limite de {limit}; recolhido em grupos de funções",
"仍然逐行显示": "Mostrar por linhas mesmo assim",
"模块文件 {total} 个，超过 {limit} 个，仅显示当前文件与直接依赖（{kept} 个）": "{total} arquivos de módulo, acima do limite de {limit}; mostrando apenas o arquivo atual e suas dependências diretas ({kept})",
"展开分组 {name}": "Expandir o grupo {name}",
"折叠分组 {name}": "Recolher o grupo {name}",
"{count} 个节点": "{count} nós",
"在源代码中打开第 {line} 行": "Abrir a linha {line} no código-fonte",
"展开小地图": "Ampliar o minimapa",
"收起小地图": "Reduzir o minimapa",
});
let pdfjsPromise = null;
const VENDOR_PREFIX = '/dsh-canvas/vendor/pdfjs/';
const VENDOR_EXACT = '/dsh-canvas/vendor?f=';
let vendorShape = 'prefix';
const vendorUrl = (name, shape) =>
shape === 'exact' ? VENDOR_EXACT + encodeURIComponent(name) : VENDOR_PREFIX + name;
const loadPdfJs = () => {
if (pdfjsPromise) return pdfjsPromise;
const attempt = (shape) =>
import(vendorUrl('pdf.min.mjs', shape)).then((mod) => {
vendorShape = shape;
mod.GlobalWorkerOptions.workerSrc = vendorUrl('pdf.worker.min.mjs', shape);
return mod;
});
pdfjsPromise = attempt('prefix').catch(() => attempt('exact'));
return pdfjsPromise;
};
const pageTextCache = new WeakMap();
const textContentOf = async (pdf, pageNumber) => {
let bucket = pageTextCache.get(pdf);
if (!bucket) {
bucket = new Map();
pageTextCache.set(pdf, bucket);
}
if (bucket.has(pageNumber)) return bucket.get(pageNumber);
const page = await pdf.getPage(pageNumber);
const content = await page.getTextContent();
bucket.set(pageNumber, content);
return content;
};
const selectedTextInVisualOrder = (wrap, range) => {
if (!wrap || !range) return "";
const parts = [];
const spans = wrap.querySelectorAll(".dshcv-pdftext span");
for (let index = 0; index < spans.length; index += 1) {
const span = spans[index];
const node = span.firstChild;
if (!node || node.nodeType !== 3) continue;
let start = -1;
let end = -1;
for (let offset = 0; offset < node.length; offset += 1) {
if (range.comparePoint(node, offset) !== 0) continue;
if (start < 0) start = offset;
end = offset + 1;
}
if (start < 0) continue;
const box = span.getBoundingClientRect();
parts.push({ text: node.nodeValue.slice(start, end), top: box.top, left: box.left });
}
if (!parts.length) return String(range.toString() || "");
const joined = parts.map((part) => part.text).join("");
return joined.trim() ? joined : String(range.toString() || "");
parts.sort((a, b) => (Math.abs(a.top - b.top) > 4 ? a.top - b.top : a.left - b.left));
};
const MEASURE_FONT = "Arial, Helvetica, sans-serif";
let measureCtx = null;
const advanceTable = (text, fontSize, family) => {
if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d");
if (!measureCtx || !text) return null;
measureCtx.font = fontSize + "px " + (family || MEASURE_FONT);
const chars = Array.from(text);
const cumulative = [0];
let running = 0;
for (const ch of chars) {
running += measureCtx.measureText(ch).width;
cumulative.push(running);
}
if (!(running > 0)) return null;
return { cumulative, total: running, chars };
};
const KATEX_PREFIX = '/dsh-canvas/vendor/katex/';
const KATEX_EXACT = '/dsh-canvas/vendor?f=';
let katexShape = 'prefix';
let katexModule = null;
let katexPromise = null;
let katexCssFrom = '';
const katexUrl = (name, shape) =>
shape === 'exact' ? KATEX_EXACT + encodeURIComponent('katex/' + name) : KATEX_PREFIX + name;
const ensureKatexCss = (shape) => {
if (katexCssFrom === shape) return;
try {
if (typeof document === 'undefined' || !document.head) return;
let link = document.querySelector('link[data-dshcv-katex]');
if (!link) {
link = document.createElement('link');
link.rel = 'stylesheet';
link.setAttribute('data-dshcv-katex', '1');
document.head.appendChild(link);
}
link.href = katexUrl('katex.min.css', shape);
katexCssFrom = shape;
} catch {
}
};
const loadKatex = () => {
if (katexPromise) return katexPromise;
const attempt = (shape) =>
import(katexUrl('katex.mjs', shape)).then((mod) => {
katexShape = shape;
katexModule = mod && mod.default && mod.default.renderToString ? mod.default : mod;
ensureKatexCss(shape);
return katexModule;
});
katexPromise = attempt('prefix').catch(() => attempt('exact'));
return katexPromise;
};
const renderTex = (tex, display) => {
if (!katexModule || typeof katexModule.renderToString !== 'function') return '';
try {
return katexModule.renderToString(String(tex || ''), {
displayMode: Boolean(display),
throwOnError: false,
trust: false,
strict: 'warn',
output: 'htmlAndMathml',
errorColor: 'var(--dsw-alias-label-secondary)',
});
} catch {
return '';
}
};
const isInlineMath = (tex) => {
const value = String(tex == null ? '' : tex);
if (!value.trim() || value.length > 200) return false;
if (/^\s|\s$/.test(value)) return false;
if (/^[\d.,]+$/.test(value.trim())) return false;
if (/^(元|块|美元|rmb|usd|cny)$/i.test(value.trim())) return false;
return true;
};
const readMathBlock = (source, index) => {
const line = String(source[index] == null ? '' : source[index]);
const single = /^\s*(\$\$|\\\[)([\s\S]+?)(\$\$|\\\])\s*$/.exec(line);
if (single) return { tex: single[2], line: index + 1, end: index };
const openOnly = /^\s*(\$\$|\\\[)\s*$/.exec(line);
if (!openOnly) return null;
const closer = openOnly[1] === '$$' ? /^\s*\$\$\s*$/ : /^\s*\\\]\s*$/;
const body = [];
for (let cursor = index + 1; cursor < source.length; cursor += 1) {
if (closer.test(source[cursor])) return { tex: body.join('\n'), line: index + 1, end: cursor };
body.push(source[cursor]);
}
return null;
};
const MathTex = (props) => {
const tex = String(props.tex == null ? '' : props.tex);
const display = Boolean(props.display);
const [html, setHtml] = React.useState('');
React.useEffect(() => {
let alive = true;
loadKatex()
.then(() => {
if (!alive) return;
setHtml(renderTex(tex, display));
})
.catch(() => {
});
return () => {
alive = false;
};
}, [tex, display]);
const className = 'dshcv-math' + (display ? ' dshcv-math-display' : '');
if (!html) {
return h('code', { className: className + ' dshcv-math-source', 'data-tex': tex, title: tex }, tex);
}
return h('span', {
className,
'data-tex': tex,
dangerouslySetInnerHTML: { __html: html },
});
};
function PdfPage(props) {
const {
pdf,
pageNumber,
scale,
baseSize,
markMode,
onRegion,
onSelect,
onClear,
onVisible,
registerEl,
pageHits,
activeHit,
pageMarks,
hoverBands,
hoverRect,
pdfjs,
} = props;
const known = Boolean(baseSize && baseSize.width && baseSize.height);
const width = known ? Math.max(0, baseSize.width * scale) : 0;
const height = known ? Math.max(0, baseSize.height * scale) : 0;
const [items, setItems] = React.useState([]);
const [visible, setVisible] = React.useState(pageNumber <= 2);
const [drag, setDrag] = React.useState(null);
const [live, setLive] = React.useState([]);
const canvasRef = React.useRef(null);
const wrapRef = React.useRef(null);
const pressRef = React.useRef(null);
const tokenRef = React.useRef(0);
React.useEffect(() => {
if (registerEl) registerEl(pageNumber, wrapRef.current);
return () => {
if (registerEl) registerEl(pageNumber, null);
};
}, [pageNumber]);
React.useEffect(() => {
const node = wrapRef.current;
if (!node || typeof IntersectionObserver !== 'function') {
setVisible(true);
return undefined;
}
const observer = new IntersectionObserver(
(entries) => {
const entry = entries[0];
if (!entry) return;
if (entry.isIntersecting) {
setVisible(true);
if (onVisible) onVisible(pageNumber, entry.intersectionRatio);
}
},
{ rootMargin: '600px 0px' },
);
observer.observe(node);
return () => observer.disconnect();
}, [pageNumber]);
React.useEffect(() => {
if (!visible || !pdf || !width || !known) return undefined;
const token = tokenRef.current + 1;
tokenRef.current = token;
let cancelled = false;
let renderTask = null;
let pageRef = null;
(async () => {
const page = await pdf.getPage(pageNumber);
pageRef = page;
if (cancelled || tokenRef.current !== token) return;
const viewport = page.getViewport({ scale: known ? width / baseSize.width : 1 });
const ratio = Math.min(2, window.devicePixelRatio || 1);
const buffer = document.createElement('canvas');
buffer.width = Math.max(1, Math.round(viewport.width * ratio));
buffer.height = Math.max(1, Math.round(viewport.height * ratio));
const bufferCtx = buffer.getContext('2d');
if (!bufferCtx) return;
bufferCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
renderTask = page.render({ canvasContext: bufferCtx, viewport });
count('pdfTasks', 1);
try {
await renderTask.promise;
} catch (error) {
if (cancelled || tokenRef.current !== token) return;
throw error;
}
if (cancelled || tokenRef.current !== token) return;
const canvas = canvasRef.current;
if (!canvas) return;
canvas.width = buffer.width;
canvas.height = buffer.height;
const ctx = canvas.getContext('2d');
if (!ctx) return;
ctx.drawImage(buffer, 0, 0);
const content = await textContentOf(pdf, pageNumber);
if (cancelled || tokenRef.current !== token) return;
const Util = pdfjs && pdfjs.Util;
if (!Util) {
setItems([]);
return;
}
const measure = document.createElement("canvas").getContext("2d");
const spans = [];
const rawItems = content.items || [];
const itemStyles = content.styles || {};
for (let index = 0; index < rawItems.length; index += 1) {
const item = rawItems[index];
if (!item || typeof item.str !== "string" || !item.str.trim()) continue;
const transform = Util.transform(viewport.transform, item.transform);
const fontHeight = Math.hypot(transform[2], transform[3]);
if (!fontHeight) continue;
const declared = Math.max(0, Number(item.width) || 0) * viewport.scale;
spans.push({
str: item.str,
family: (itemStyles[item.fontName] && itemStyles[item.fontName].fontFamily) || "",
left: transform[4],
top: transform[5] - fontHeight,
baseline: transform[5],
fontHeight,
width: declared,
});
}
const glyphs = [];
for (const span of spans) {
const chars = Array.from(span.str);
const table = chars.length > 1 ? advanceTable(span.str, span.fontHeight, span.family) : null;
const shares = table ? table.cumulative : null;
const total = table ? table.total : 0;
if (!shares || !(total > 0)) {
const natural = measure ? measure.measureText(span.str).width : 0;
const one = natural > 0 ? span.width / natural : 1;
glyphs.push({
str: span.str,
left: span.left,
top: span.top,
fontHeight: span.fontHeight,
width: span.width,
scaleX: one,
layoutWidth: one ? span.width / one : span.width,
});
continue;
}
for (let index = 0; index < chars.length; index += 1) {
const from = shares[index] / total;
const to = shares[index + 1] / total;
const left = span.left + span.width * from;
const width = span.width * (to - from);
const natural = shares[index + 1] - shares[index];
const scaleX = natural > 0 ? width / natural : 1;
glyphs.push({
str: chars[index],
left,
top: span.top,
fontHeight: span.fontHeight,
width,
scaleX,
layoutWidth: scaleX ? width / scaleX : width,
});
}
}
setItems(glyphs);
})().catch(() => setItems([]));
return () => {
cancelled = true;
if (renderTask) count('pdfTasks', -1);
if (renderTask && typeof renderTask.cancel === 'function') {
try {
renderTask.cancel();
} catch (error) {
}
}
if (pageRef && typeof pageRef.cleanup === 'function') {
try {
pageRef.cleanup();
} catch (error) {
}
}
};
}, [visible, pageNumber, width, pdf]);
React.useEffect(() => {
const handler = () => readSelection();
document.addEventListener("selectionchange", handler);
return () => document.removeEventListener("selectionchange", handler);
}, []);
React.useEffect(() => {
if (!live.length) return;
readSelection(true);
}, [width, items]);
const toFraction = (event) => {
const wrap = wrapRef.current;
if (!wrap) return null;
const rect = wrap.getBoundingClientRect();
if (!rect.width || !rect.height) return null;
return {
x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
};
};
const onDown = (event) => {
if (event.button !== 0) return;
const at = toFraction(event);
if (!at) return;
event.preventDefault();
pressRef.current = at;
setDrag({ from: at, to: at });
try {
event.currentTarget.setPointerCapture(event.pointerId);
} catch (error) {
}
};
const onMove = (event) => {
if (!pressRef.current) return;
const at = toFraction(event);
if (!at) return;
setDrag({ from: pressRef.current, to: at });
};
const onUp = (event) => {
const from = pressRef.current;
pressRef.current = null;
const box = drag;
setDrag(null);
if (!from || !box) return;
const at = toFraction(event) || box.to;
const x = Math.min(from.x, at.x);
const y = Math.min(from.y, at.y);
const w = Math.abs(at.x - from.x);
const h = Math.abs(at.y - from.y);
if (w * h < 0.0004) return;
if (onRegion) onRegion(pageNumber, [x, y, w, h]);
};
const readSelection = (keepIfLost) => {
const wrap = wrapRef.current;
const active = window.getSelection ? window.getSelection() : null;
if (!wrap || !active || !active.rangeCount || active.isCollapsed) {
if (!keepIfLost) {
setLive([]);
if (onClear) onClear(pageNumber);
}
return;
}
const range = active.getRangeAt(0);
if (!range || !wrap.contains(range.commonAncestorContainer)) {
if (!keepIfLost) {
setLive([]);
if (onClear) onClear(pageNumber);
}
return;
}
const spans = wrap.querySelectorAll(".dshcv-pdftext span");
const box = wrap.getBoundingClientRect();
if (!box.width || !box.height) return;
const raw = [];
const parts = [];
for (let index = 0; index < spans.length && index < items.length; index += 1) {
const node = spans[index].firstChild;
if (!node || node.nodeType !== 3) continue;
let from = -1;
let to = -1;
for (let offset = 0; offset < node.length; offset += 1) {
if (range.comparePoint(node, offset) !== 0) continue;
if (from < 0) from = offset;
to = offset + 1;
}
if (from < 0) continue;
const glyph = items[index];
const total = Math.max(1, node.length);
raw.push({
left: glyph.left + glyph.width * (from / total),
top: glyph.top,
width: Math.max(glyph.width * ((to - from) / total), 1),
height: Math.max(glyph.fontHeight, 1),
});
parts.push({ text: node.nodeValue.slice(from, to), top: glyph.top, left: glyph.left });
}
if (!raw.length) {
for (const span of spans) {
if (!range.intersectsNode || !range.intersectsNode(span)) continue;
const rect = span.getBoundingClientRect();
if (!rect.width || !rect.height) continue;
raw.push({
left: rect.left - box.left,
top: rect.top - box.top,
width: rect.width,
height: rect.height,
});
parts.push({ text: span.textContent || "", top: rect.top, left: rect.left });
}
}
if (!raw.length) {
if (!keepIfLost) {
setLive([]);
if (onClear) onClear(pageNumber);
}
return;
}
const merged = [];
for (const rect of raw.slice().sort((a, b) => a.top - b.top || a.left - b.left)) {
const last = merged[merged.length - 1];
const sameLine = last && Math.abs(rect.top - last.top) < Math.max(2, rect.height * 0.4);
if (sameLine && rect.left <= last.left + last.width + 0.75) {
const right = Math.max(last.left + last.width, rect.left + rect.width);
last.width = right - last.left;
last.height = Math.max(last.height, rect.height);
continue;
}
merged.push({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
}
const bands = merged.map((item) => [
item.left / box.width,
item.top / box.height,
item.width / box.width,
item.height / box.height,
]);
setLive(bands);
if (!onSelect) return;
parts.sort((a, b) => (Math.abs(a.top - b.top) > 4 ? a.top - b.top : a.left - b.left));
let text = parts.map((part) => part.text).join("").replace(/\s+$/g, "");
if (!text.trim()) {
try {
text = selectedTextInVisualOrder(wrap, range).replace(/\s+$/g, "");
} catch (error) {
text = "";
}
}
if (!text.trim()) text = String(range.toString() || "").replace(/\s+$/g, "");
const left = Math.min(...bands.map((item) => item[0]));
const top = Math.min(...bands.map((item) => item[1]));
const right = Math.max(...bands.map((item) => item[0] + item[2]));
const bottom = Math.max(...bands.map((item) => item[1] + item[3]));
onSelect(
pageNumber,
[left, top, right - left, bottom - top],
bands.map((item) => item.map((value) => Math.round(value * 10000) / 10000)),
text,
);
};
return h(
'div',
{
ref: wrapRef,
className: 'dshcv-pdfpagebox',
style: width ? { width: width + 'px', height: height + 'px' } : null,
'data-page': pageNumber,
},
h('canvas', { ref: canvasRef, className: 'dshcv-pdfcanvas' }),
h(
'div',
{ className: 'dshcv-pdftext', 'data-own': live.length ? '1' : '0' },
items.map((item, index) =>
h(
'span',
{
key: index,
style: {
left: item.left + 'px',
top: item.top + 'px',
fontSize: item.fontHeight + 'px',
width: item.layoutWidth ? item.layoutWidth + 'px' : undefined,
transform: item.scaleX && item.scaleX !== 1 ? 'scaleX(' + item.scaleX + ')' : undefined,
transformOrigin: '0 0',
display: 'block',
},
},
item.str,
),
),
),
live.map((band, bandIndex) =>
h("div", {
key: "live" + bandIndex,
className: "dshcv-pdfsel",
style: {
left: band[0] * 100 + "%",
top: band[1] * 100 + "%",
width: band[2] * 100 + "%",
height: band[3] * 100 + "%",
},
}),
),
pageHits.map((hit, index) =>
(hit.rects || [hit.rect]).map((rect, rectIndex) =>
h('div', {
key: 'hit' + index + '-' + rectIndex,
className: 'dshcv-pdfhit',
'data-active':
activeHit && activeHit.page === pageNumber && activeHit.index === hit.index ? '1' : '0',
style: {
left: rect[0] * 100 + '%',
top: rect[1] * 100 + '%',
width: rect[2] * 100 + '%',
height: rect[3] * 100 + '%',
},
}),
),
),
pageMarks.map((mark, index) =>
mark.text
? null
: h('div', {
key: 'mark' + index,
className: 'dshcv-pdfregion',
style: {
left: mark.rect[0] * 100 + '%',
top: mark.rect[1] * 100 + '%',
width: mark.rect[2] * 100 + '%',
height: mark.rect[3] * 100 + '%',
},
}),
),
hoverBands && hoverBands.length
? hoverBands.map((band, bandIndex) =>
h('div', {
key: 'hover' + bandIndex,
className: 'dshcv-pdftexthit dshcv-pdftexthit-hot',
style: {
left: band[0] * 100 + '%',
top: band[1] * 100 + '%',
width: band[2] * 100 + '%',
height: band[3] * 100 + '%',
},
}),
)
: hoverRect
? h('div', {
className: 'dshcv-pdfregion dshcv-pdfregion-hot',
style: {
left: hoverRect[0] * 100 + '%',
top: hoverRect[1] * 100 + '%',
width: hoverRect[2] * 100 + '%',
height: hoverRect[3] * 100 + '%',
},
})
: null,
drag
? h('div', {
className: 'dshcv-pdfmarquee',
style: {
left: Math.min(drag.from.x, drag.to.x) * 100 + '%',
top: Math.min(drag.from.y, drag.to.y) * 100 + '%',
width: Math.abs(drag.to.x - drag.from.x) * 100 + '%',
height: Math.abs(drag.to.y - drag.from.y) * 100 + '%',
},
})
: null,
h('div', {
className: markMode ? 'dshcv-pdflayer dshcv-pdflayer-on' : 'dshcv-pdflayer',
style: { pointerEvents: markMode ? 'auto' : 'none' },
onPointerDown: onDown,
onPointerMove: onMove,
onPointerUp: onUp,
onPointerCancel: onUp,
}),
);
}
function PdfThumb(props) {
const { pdf, pageNumber, current, onPick, width } = props;
const canvasRef = React.useRef(null);
const [drawn, setDrawn] = React.useState(false);
React.useEffect(() => {
if (drawn || !pdf) return undefined;
let cancelled = false;
let renderTask = null;
let pageRef = null;
(async () => {
const page = await pdf.getPage(pageNumber);
pageRef = page;
const base = page.getViewport({ scale: 1 });
const scale = width / base.width;
const viewport = page.getViewport({ scale });
const canvas = canvasRef.current;
if (cancelled || !canvas) return;
const ratio = Math.min(2, window.devicePixelRatio || 1);
canvas.width = Math.round(viewport.width * ratio);
canvas.height = Math.round(viewport.height * ratio);
canvas.style.width = viewport.width + 'px';
canvas.style.height = viewport.height + 'px';
const context = canvas.getContext('2d');
if (!context) return;
context.setTransform(ratio, 0, 0, ratio, 0, 0);
renderTask = page.render({ canvasContext: context, viewport });
count('pdfTasks', 1);
renderTask.promise.then(
() => count('pdfTasks', -1),
() => count('pdfTasks', -1),
);
await renderTask.promise;
if (!cancelled) setDrawn(true);
})().catch(() => {});
return () => {
cancelled = true;
if (renderTask && typeof renderTask.cancel === 'function') {
try {
renderTask.cancel();
} catch (error) {
}
}
if (pageRef && typeof pageRef.cleanup === 'function') {
try {
pageRef.cleanup();
} catch (error) {
}
}
};
}, [pageNumber, pdf, width]);
return h(
'button',
{
type: 'button',
className: 'dshcv-pdfthumb' + (current ? ' dshcv-pdfthumb-on' : ''),
title: t('第 {page} 页', { page: pageNumber }),
onClick: () => onPick(pageNumber),
},
h('canvas', { ref: canvasRef }),
h('span', { className: 'dshcv-pdfthumbnum' }, String(pageNumber)),
);
}
const FLOW_GRANULARITIES = ['module', 'function', 'line'];
const FLOW_STYLES = ['paper', 'blueprint', 'neon'];
const FLOW_FUNCTION_KINDS = new Set(['function', 'method', 'constructor', 'arrow', 'subroutine', 'top']);
const FLOW_TERMINAL_KINDS = new Set(['start', 'end', 'terminal']);
const flowIsFunctionKind = (kind) => FLOW_FUNCTION_KINDS.has(kind);
const flowIsTerminalKind = (kind) => FLOW_TERMINAL_KINDS.has(kind);
function flowSlashPath(path) {
return String(path || '').replace(/\\/g, '/');
}
function flowBaseName(path) {
const value = flowSlashPath(path);
return value.split('/').pop() || value;
}
function flowDirOf(path) {
const value = flowSlashPath(path);
return value.includes('/') ? value.slice(0, value.lastIndexOf('/')) : '';
}
function flowIndentOf(line) {
let width = 0;
const text = String(line || '');
for (let i = 0; i < text.length; i += 1) {
if (text[i] === ' ') width += 1;
else if (text[i] === '\t') width += 4;
else break;
}
return width;
}
const FLOW_CSS = [
'.dshcv-flow{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;min-width:0;--flow-canvas:var(--dsw-alias-bg-base);--flow-grid:color-mix(in srgb,var(--dsw-alias-label-primary) 9%,transparent);--flow-grid-image:radial-gradient(circle,var(--flow-grid) 1px,transparent 1.2px);--flow-ink:var(--dsw-alias-label-primary);--flow-sub:var(--dsw-alias-label-secondary);--flow-node-bg:var(--dsw-alias-bg-layer-1);--flow-node-border:color-mix(in srgb,var(--dsw-alias-label-primary) 17%,transparent);--flow-edge:color-mix(in srgb,var(--dsw-alias-label-primary) 40%,transparent);--flow-edge-soft:color-mix(in srgb,var(--dsw-alias-label-primary) 26%,transparent);--flow-accent:var(--dsw-alias-brand-primary);--flow-function:#6f5df6;--flow-decision:#d98316;--flow-terminal:#1d9a6c;--flow-io:#2f7bd6;--flow-module:#0e8f8a;--flow-mark:#cf4b8b;--flow-mark-ink:#fff;--flow-shadow:color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent)}',
'.dshcv-flow[data-style="blueprint"]{--flow-canvas:#0b1f35;--flow-grid-image:linear-gradient(rgba(120,170,220,.14) 1px,transparent 1px),linear-gradient(90deg,rgba(120,170,220,.14) 1px,transparent 1px);--flow-ink:#dcecff;--flow-sub:#8eb6d6;--flow-node-bg:rgba(13,43,72,.92);--flow-node-border:rgba(125,190,245,.45);--flow-edge:#69b7ff;--flow-edge-soft:rgba(105,183,255,.55);--flow-accent:#7ec8ff;--flow-function:#67d5ff;--flow-decision:#ffcc66;--flow-terminal:#7ef0b2;--flow-io:#7fb6ff;--flow-module:#63e1d8;--flow-mark:#ff8fbc;--flow-mark-ink:#172a3e;--flow-shadow:rgba(0,0,0,.35)}',
'.dshcv-flow[data-style="neon"]{--flow-canvas:#080713;--flow-grid:rgba(154,129,255,.25);--flow-ink:#f0eaff;--flow-sub:#b4a7dc;--flow-node-bg:rgba(24,20,46,.94);--flow-node-border:rgba(176,141,255,.55);--flow-edge:#b58cff;--flow-edge-soft:rgba(181,140,255,.5);--flow-accent:#ff6bd6;--flow-function:#b58cff;--flow-decision:#ffcf6b;--flow-terminal:#62f2c1;--flow-io:#6bdcff;--flow-module:#ff84e6;--flow-mark:#ffd166;--flow-mark-ink:#241a32;--flow-shadow:rgba(255,92,224,.28)}',
'.dshcv-flowtools{flex:0 0 auto;flex-wrap:wrap;row-gap:4px;gap:6px;padding:4px 10px;border-top:1px solid var(--dsw-alias-border-l1)}',
'.dshcv-flowseg{display:inline-flex;flex:0 0 auto;overflow:hidden;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}',
'.dshcv-flowsegbtn{border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;height:26px;padding:0 10px;cursor:pointer}',
'.dshcv-flowsegbtn[aria-pressed="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);color:var(--dsw-alias-label-primary);font-weight:600}',
'.dshcv-flowsegbtn:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:-2px}',
'.dshcv-flowstyle{position:relative;display:inline-flex;flex:0 0 auto}',
'.dshcv-flowstylemenu{position:absolute;left:0;top:calc(100% + 4px);z-index:70;min-width:150px;padding:4px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-2);box-shadow:0 10px 28px rgba(0,0,0,.2);display:flex;flex-direction:column;gap:2px}',
'.dshcv-flowstyleitem{display:flex;align-items:center;gap:8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;text-align:left;padding:6px 8px;cursor:pointer}',
'.dshcv-flowstyleitem:hover,.dshcv-flowstyleitem.is-current{background:var(--dsw-alias-bg-layer-1)}',
'.dshcv-flowstyleitem.is-current{font-weight:600}',
'.dshcv-flowswatch{flex:0 0 auto;width:18px;height:18px;border-radius:5px;border:1px solid color-mix(in srgb,var(--dsw-alias-label-primary) 22%,transparent)}',
'.dshcv-flowswatch[data-style="paper"]{background:linear-gradient(135deg,#f8f2e5,#cdbb97)}',
'.dshcv-flowswatch[data-style="blueprint"]{background:linear-gradient(135deg,#0b1f35,#1f5077)}',
'.dshcv-flowswatch[data-style="neon"]{background:linear-gradient(135deg,#150d2c,#ff4fd8 55%,#58e6ff)}',
'.dshcv-flowzoom{min-width:38px;text-align:center;font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
'.dshcv-flowzoomgroup{display:inline-flex;align-items:center;gap:6px;flex:0 0 auto;white-space:nowrap}',
'.dshcv-flowzoomgroup>*{flex:0 0 auto}',
'.dshcv-flowstage{position:relative;flex:1 1 auto;min-height:220px;min-width:0;overflow:hidden;isolation:isolate;cursor:grab;touch-action:none;user-select:none;color:var(--flow-ink);background:var(--flow-canvas)}',
'.dshcv-flowstage:active{cursor:grabbing}',
'.dshcv-flowgrid{position:absolute;inset:0;z-index:0;pointer-events:none;background-image:var(--flow-grid-image)}',
'.dshcv-flowedges{position:absolute;inset:0;z-index:1;overflow:visible;display:block;pointer-events:none}',
'.dshcv-flowshapes{position:absolute;inset:0;z-index:1;overflow:visible;display:block;pointer-events:none}',
'.dshcv-flowworld{position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0;z-index:2;text-rendering:geometricPrecision}',
'.dshcv-flowworld.is-moving{will-change:transform}',
'.dshcv-flowhints{position:absolute;left:50%;top:12px;z-index:21;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none}',
'.dshcv-flowhint{display:flex;align-items:center;gap:8px;padding:4px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-bg-overlay) 92%,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.4;white-space:nowrap;pointer-events:auto;box-shadow:0 6px 18px rgba(0,0,0,.14)}',
'.dshcv-flowworld.is-back{z-index:0}',
'.dshcv-flowedgegroup{pointer-events:none}',
'.dshcv-flowedge{fill:none;stroke:var(--flow-edge);stroke-width:1.55;stroke-linecap:round;stroke-linejoin:round;vector-effect:non-scaling-stroke;opacity:.92}',
'.dshcv-flowedge.is-false{stroke-dasharray:4 4;stroke:var(--flow-edge-soft)}',
'.dshcv-flowedge.is-loop{stroke-dasharray:7 4;stroke:var(--flow-accent);opacity:.7}',
'.dshcv-flowedge.is-call{stroke:var(--flow-edge)}',
'.dshcv-flowedge.is-import{stroke-dasharray:2 4;stroke:var(--flow-edge-soft)}',
'.dshcv-flowedgegroup.is-hot .dshcv-flowedge{stroke:var(--flow-accent);stroke-width:2.2;opacity:1}',
'.dshcv-flowedgegroup.is-chain .dshcv-flowedge{stroke:var(--flow-accent);opacity:1}',
'.dshcv-flowsearch{display:inline-flex;align-items:center;gap:4px;margin-left:8px}',
'.dshcv-flowsearchinput{width:150px;height:24px;box-sizing:border-box;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px}',
'.dshcv-flowsearchinput:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}',
'.dshcv-flowsearchcount{color:var(--dsw-alias-label-secondary);font-size:11px;white-space:nowrap}',
'.dshcv-flowminimapdock{position:absolute;right:12px;bottom:12px;z-index:15;display:flex;flex-direction:column;align-items:flex-end;gap:6px;pointer-events:auto}',
'.dshcv-flowminimapbtn{pointer-events:auto;height:24px;padding:0 9px;font-size:11px}',
'.dshcv-flowminimap{position:relative;box-sizing:border-box;pointer-events:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-bg-overlay) 88%,var(--dsw-alias-bg-base));overflow:hidden;cursor:crosshair;touch-action:none}',
'.dshcv-flowminimapmap{position:absolute;left:0;top:0;display:block;overflow:visible;pointer-events:none}',
'.dshcv-flowminimapmap .dshcv-flowmininode{stroke:none;fill:color-mix(in srgb,var(--node-accent) 72%,transparent);transition:none;filter:none}',
'.dshcv-flowminimapmap .dshcv-flowmineedge{stroke-width:1px;opacity:.55;filter:none}',
'.dshcv-flowminimapframe{position:absolute;left:0;top:0;box-sizing:border-box;border:1.5px solid var(--flow-accent);border-radius:3px;background:color-mix(in srgb,var(--flow-accent) 12%,transparent);pointer-events:none}',
'.dshcv-flowedges.has-chain .dshcv-flowedgegroup:not(.is-chain):not(.is-hot){opacity:.32}',
'.dshcv-flowworld.has-chain .dshcv-flownode:not(.is-chain):not(.is-pinned):not(.is-hovered){opacity:.42}',
'.dshcv-flowshapes.has-chain .dshcv-flowshape:not(.is-chain):not(.is-pinned):not(.is-hovered){opacity:.42}',
'.dshcv-flowshape.is-chain{stroke:var(--node-accent);stroke-width:1.9px}',
'.dshcv-flowgroup{position:absolute;z-index:0;box-sizing:border-box;border:1px solid color-mix(in srgb,var(--flow-node-border) 82%,transparent);border-radius:14px;background:color-mix(in srgb,var(--flow-node-bg) 42%,transparent);overflow:hidden;pointer-events:none}',
'.dshcv-flow[data-granularity="line"] .dshcv-flowgroup{background:color-mix(in srgb,var(--flow-node-bg) 26%,transparent)}',
'.dshcv-flowgrouptitle{position:absolute;left:14px;top:10px;right:14px;display:flex;align-items:center;gap:7px;height:16px;font:650 11px/1.2 ui-sans-serif,system-ui,sans-serif;letter-spacing:.01em;color:var(--flow-sub);white-space:nowrap;overflow:hidden}',
'.dshcv-flowgrouptitle>span:last-child{overflow:hidden;text-overflow:ellipsis}',
'.dshcv-flowgroupdot{flex:0 0 auto;width:7px;height:7px;border-radius:3.5px;background:var(--flow-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--flow-accent) 14%,transparent)}',
'.dshcv-flowclass{position:absolute;z-index:0;box-sizing:border-box;border:1px solid color-mix(in srgb,var(--flow-module) 42%,var(--flow-node-border));border-radius:16px;background:color-mix(in srgb,var(--flow-module) 5%,var(--flow-node-bg) 34%,transparent);box-shadow:0 8px 24px color-mix(in srgb,var(--flow-shadow) 55%,transparent);pointer-events:none;color:var(--flow-ink);overflow:hidden}',
'.dshcv-flowclass.is-collapsed{border-color:color-mix(in srgb,var(--flow-module) 62%,var(--flow-node-border))}',
'.dshcv-flowclasshead{position:absolute;left:0;top:0;right:0;height:36px;width:100%;display:flex;align-items:center;gap:7px;box-sizing:border-box;padding:0 11px;border:0;border-bottom:1px solid color-mix(in srgb,var(--flow-module) 24%,transparent);border-radius:0;background:color-mix(in srgb,var(--flow-module) 8%,transparent);color:var(--flow-ink);font:inherit;font-size:12px;line-height:1;cursor:pointer;pointer-events:auto;text-align:left}',
'.dshcv-flowclass.is-collapsed .dshcv-flowclasshead{height:100%;border-bottom:0;border-radius:15px}',
'.dshcv-flowclasshead:hover{background:color-mix(in srgb,var(--flow-module) 15%,transparent)}',
'.dshcv-flowclasshead:focus-visible{outline:2px solid var(--flow-accent);outline-offset:-3px}',
'.dshcv-flowclasschev{flex:0 0 auto;width:12px;text-align:center;color:var(--flow-sub);font-size:11px}',
'.dshcv-flowclassbadge{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:18px;height:18px;border-radius:5px;background:color-mix(in srgb,var(--flow-module) 20%,transparent);color:var(--flow-ink);font:700 10px/1 ui-monospace,SFMono-Regular,Menlo,monospace}',
'.dshcv-flowclasstitle{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:650;font-size:12px}',
'.dshcv-flowclasscount{margin-left:auto;flex:0 0 auto;color:var(--flow-sub);font-size:10px;font-weight:500;white-space:nowrap}',
'.dshcv-flowarrow{fill:var(--flow-edge)}',
'.dshcv-flowarrow.is-soft{fill:var(--flow-edge-soft)}',
'.dshcv-flowarrow.is-accent,.dshcv-flowarrow.is-hot{fill:var(--flow-accent)}',
'.dshcv-flowedgelabel{font:600 10.5px/1.2 ui-sans-serif,system-ui,sans-serif;fill:var(--flow-sub);paint-order:stroke;stroke:var(--flow-canvas);stroke-width:6px;stroke-linejoin:round;stroke-linecap:round;user-select:none}',
'.dshcv-flow[data-style="blueprint"] .dshcv-flowgrid{background-image:linear-gradient(rgba(120,170,220,.14) 1px,transparent 1px),linear-gradient(90deg,rgba(120,170,220,.14) 1px,transparent 1px)}',
'.dshcv-flow[data-style="neon"] .dshcv-flowedgegroup.is-hot .dshcv-flowedge{filter:drop-shadow(0 0 3px color-mix(in srgb,var(--flow-edge) 65%,transparent))}',
'.dshcv-flow[data-style="neon"] .dshcv-flowedge.is-call{stroke-dasharray:8 5;animation:dshcv-flowdash 1.4s linear infinite}',
'.dshcv-flownode{position:absolute;z-index:2;display:flex;align-items:center;justify-content:center;box-sizing:border-box;padding:0 22px;color:var(--flow-ink);cursor:pointer;outline:none;pointer-events:auto;--node-accent:var(--flow-accent)}',
'.dshcv-flownode.kind-function,.dshcv-flownode.kind-method,.dshcv-flownode.kind-constructor,.dshcv-flownode.kind-arrow,.dshcv-flownode.kind-subroutine,.dshcv-flownode.kind-top{--node-accent:var(--flow-function)}',
'.dshcv-flownode.kind-module{--node-accent:var(--flow-module)}',
'.dshcv-flownode.kind-decision{--node-accent:var(--flow-decision)}',
'.dshcv-flownode.kind-terminal,.dshcv-flownode.kind-start,.dshcv-flownode.kind-end{--node-accent:var(--flow-terminal)}',
'.dshcv-flownode.kind-io{--node-accent:var(--flow-io)}',
'.dshcv-flownode.kind-guard,.dshcv-flownode.kind-jump,.dshcv-flownode.kind-comment,.dshcv-flownode.kind-connector,.dshcv-flownode.kind-declare{--node-accent:var(--flow-sub)}',
'.dshcv-flowshape{--node-accent:var(--flow-accent)}',
'.dshcv-flowshape.kind-function,.dshcv-flowshape.kind-method,.dshcv-flowshape.kind-constructor,.dshcv-flowshape.kind-arrow,.dshcv-flowshape.kind-subroutine,.dshcv-flowshape.kind-top{--node-accent:var(--flow-function)}',
'.dshcv-flowshape.kind-module,.dshcv-flowshape.kind-class,.dshcv-flowtabshape{--node-accent:var(--flow-module)}',
'.dshcv-flowshape.kind-decision{--node-accent:var(--flow-decision)}',
'.dshcv-flowshape.kind-terminal,.dshcv-flowshape.kind-start,.dshcv-flowshape.kind-end{--node-accent:var(--flow-terminal)}',
'.dshcv-flowshape.kind-io{--node-accent:var(--flow-io)}',
'.dshcv-flowshape.kind-guard,.dshcv-flowshape.kind-jump,.dshcv-flowshape.kind-comment,.dshcv-flowshape.kind-connector,.dshcv-flowshape.kind-declare{--node-accent:var(--flow-sub)}',
'.dshcv-flowshape.kind-declare{stroke-dasharray:5 4}',
'.dshcv-flowedge.is-jump{stroke-dasharray:2 3;stroke:var(--flow-sub)}',
'.dshcv-flownote{position:absolute;left:-5px;bottom:-8px;z-index:4;padding:1px 5px;border:1px solid var(--flow-node-border);border-radius:6px;background:var(--flow-node-bg);color:var(--flow-sub);font:600 9px/1.2 ui-sans-serif,system-ui,sans-serif;white-space:nowrap;pointer-events:none}',
'.dshcv-flowentry{position:absolute;right:-6px;bottom:-8px;z-index:4;padding:1px 5px;border-radius:6px;background:var(--flow-accent);color:var(--flow-mark-ink);font:700 9px/1.2 ui-sans-serif,system-ui,sans-serif;white-space:nowrap;pointer-events:none}',
'.dshcv-flownode.is-synthetic{pointer-events:none;cursor:default}',
'.dshcv-flownode.is-isolated{opacity:.78}',
'.dshcv-flownode.is-active{z-index:3}',
'.dshcv-flownode.is-hovered,.dshcv-flownode.is-pinned{z-index:5}',
'.dshcv-flownode.is-mark-hot{z-index:4}',
'.dshcv-flownodeshape{position:absolute;inset:0;overflow:visible;z-index:0;pointer-events:none}',
'.dshcv-flownode::before{content:"";position:absolute;left:3px;top:12px;bottom:12px;width:3px;border-radius:2px;background:var(--node-accent);opacity:.9;pointer-events:none;z-index:1}',
'.dshcv-flownode.kind-decision::before,.dshcv-flownode.kind-io::before,.dshcv-flownode.kind-jump::before,.dshcv-flownode.kind-guard::before,.dshcv-flownode.kind-connector::before,.dshcv-flownode.kind-start::before,.dshcv-flownode.kind-end::before,.dshcv-flownode.kind-terminal::before{content:none}',
'.dshcv-flowshape{fill:color-mix(in srgb,var(--node-accent) 13%,var(--flow-node-bg));stroke:color-mix(in srgb,var(--node-accent) 78%,var(--flow-node-border));stroke-width:1.7px;transition:stroke .16s ease,stroke-width .16s ease,fill .16s ease}',
'.dshcv-flowshape.kind-comment{fill:transparent;stroke-dasharray:5 4}',
'.dshcv-flowruleshape{fill:none;stroke:color-mix(in srgb,var(--node-accent) 74%,var(--flow-node-border));stroke-width:1.1px;opacity:.7}',
'.dshcv-flowtabshape{fill:color-mix(in srgb,var(--node-accent) 30%,var(--flow-node-bg));stroke:color-mix(in srgb,var(--node-accent) 78%,var(--flow-node-border));stroke-width:1px}',
'.dshcv-flowshape.is-hovered,.dshcv-flowshape.is-pinned,.dshcv-flowshape.is-focus{stroke:var(--node-accent);stroke-width:2.25px;filter:drop-shadow(0 0 12px color-mix(in srgb,var(--node-accent) 46%,transparent))}',
'.dshcv-flowshape.is-mark-hot{stroke:var(--flow-mark);stroke-width:2.3px;filter:drop-shadow(0 0 12px color-mix(in srgb,var(--flow-mark) 38%,transparent))}',
'.dshcv-flow[data-style="neon"] .dshcv-flowshape.is-hovered,.dshcv-flow[data-style="neon"] .dshcv-flowshape.is-pinned{stroke:var(--node-accent)}',
'.dshcv-flownode{text-align:center}',
'.dshcv-flownode.kind-decision{padding:0 16%}',
'.dshcv-flow[data-granularity="line"] .dshcv-flownode{justify-content:flex-start;text-align:left;padding-left:28px;padding-right:14px}',
'.dshcv-flow[data-granularity="line"] .dshcv-flownode.kind-terminal,.dshcv-flow[data-granularity="line"] .dshcv-flownode.kind-start,.dshcv-flow[data-granularity="line"] .dshcv-flownode.kind-end,.dshcv-flow[data-granularity="line"] .dshcv-flownode.kind-jump,.dshcv-flow[data-granularity="line"] .dshcv-flownode.kind-connector{justify-content:center;text-align:center;padding-left:14px;padding-right:14px}',
'.dshcv-flow[data-granularity="line"] .dshcv-flownode.kind-decision{justify-content:center;text-align:center;padding:0 15%}',
'.dshcv-flowlabel{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;pointer-events:none;font:600 12px/1.25 ui-sans-serif,system-ui,sans-serif;letter-spacing:.003em}',
'.dshcv-flow[data-granularity="line"] .dshcv-flowlabel{font:500 11px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace}',
'.dshcv-flow[data-granularity="module"] .dshcv-flowlabel{font-weight:650}',
'.dshcv-flowsub{position:absolute;left:0;right:0;bottom:6px;z-index:1;padding:0 12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center;font-size:9.5px;color:var(--flow-sub);pointer-events:none;opacity:.9}',
'.dshcv-flow[data-granularity="line"] .dshcv-flowsub{display:none}',
'.dshcv-flowlinenum{position:absolute;left:-5px;top:-8px;z-index:4;padding:2px 5px;border:1px solid var(--flow-node-border);border-radius:6px;background:var(--flow-node-bg);color:var(--flow-sub);font:600 9px/1.1 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;pointer-events:none}',
'.dshcv-flowbadges{position:absolute;top:-7px;right:-6px;z-index:3;display:flex;gap:2px;pointer-events:none}',
'.dshcv-flowbadge{min-width:16px;height:16px;line-height:16px;padding:0 4px;border-radius:8px;background:var(--flow-mark);color:var(--flow-mark-ink);font:700 9.5px/16px ui-sans-serif,system-ui,sans-serif;text-align:center;box-shadow:0 2px 6px color-mix(in srgb,var(--flow-mark) 45%,transparent)}',
'.dshcv-flowcard{position:absolute;z-index:20;display:flex;flex-direction:column;box-sizing:border-box;padding:11px 12px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;background:color-mix(in srgb,var(--dsw-alias-bg-overlay) 92%,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);box-shadow:0 18px 48px rgba(0,0,0,.24),0 2px 8px rgba(0,0,0,.12);pointer-events:auto;overflow:hidden;user-select:text;animation:dshcv-flowcard-in .18s cubic-bezier(.2,.8,.2,1) both}',
'.dshcv-flowcard.is-left{transform-origin:100% 0}',
'.dshcv-flowcard.is-leaving{animation:dshcv-flowcard-out .18s ease-in both}',
'.dshcv-flowcardhead{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex:0 0 auto}',
'.dshcv-flowcardtitlewrap{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 auto}',
'.dshcv-flowcardkind{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:19px;height:19px;border-radius:6px;background:color-mix(in srgb,var(--flow-accent) 13%,transparent);color:var(--dsw-alias-label-primary);font:700 10px/1 ui-monospace,SFMono-Regular,Menlo,monospace}',
'.dshcv-flowcardtitle{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:650;line-height:1.35}',
'.dshcv-flowcardmeta{display:flex;align-items:center;gap:4px;flex-wrap:wrap;flex:0 0 auto;margin:3px 0 8px;overflow:hidden;color:var(--dsw-alias-label-secondary);font-size:10.5px;line-height:1.3}',
'.dshcv-flowcardpath{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}',
'.dshcv-flowcardtags{display:inline-flex;gap:4px;margin-left:6px}',
'.dshcv-flowtag{color:var(--dsw-alias-brand-primary);font-weight:650;font-size:10.5px}',
'.dshcv-flowcodewrap{flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;margin-bottom:8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}',
'.dshcv-flowcodewrap::-webkit-scrollbar{width:14px;height:14px}',
'.dshcv-flowcodewrap::-webkit-scrollbar-track{background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);border-radius:8px}',
'.dshcv-flowcodewrap::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--dsw-alias-label-secondary) 62%,transparent);border:2px solid transparent;border-radius:999px;background-clip:padding-box;min-height:36px}',
'.dshcv-flowcodewrap::-webkit-scrollbar-thumb:hover{background:color-mix(in srgb,var(--dsw-alias-label-secondary) 82%,transparent);border:2px solid transparent;background-clip:padding-box}',
'.dshcv-flowcodewrap::-webkit-scrollbar-thumb:active{background:color-mix(in srgb,var(--dsw-alias-label-primary) 72%,transparent);border:2px solid transparent;background-clip:padding-box}',
'.dshcv-flowcodewrap::-webkit-scrollbar-corner{background:transparent}',
'.dshcv-flowcode{padding:6px 0;font:11px/1.65 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dsw-alias-label-primary)}',
'.dshcv-flowline{display:flex;gap:10px;padding:0 10px;white-space:pre}',
'.dshcv-flowline.is-picked{background:color-mix(in srgb,var(--flow-accent) 16%,transparent)}',
'.dshcv-flownumcol{flex:0 0 auto;min-width:34px;text-align:right;opacity:.65;color:var(--dsw-alias-label-secondary);user-select:none}',
'.dshcv-flowtextcol{white-space:pre}',
'.dshcv-flowcodeplain{margin:0;padding:10px;min-height:0;overflow:visible;white-space:pre;font:11px/1.65 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dsw-alias-label-primary)}',
'.dshcv-flowannot{display:flex;flex-direction:column;gap:6px;flex:0 0 auto}',
'.dshcv-flowpicked{display:flex;align-items:center;justify-content:space-between;gap:8px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.4}',
'.dshcv-flowcardnote{width:100%;box-sizing:border-box;min-height:52px;max-height:150px;resize:vertical;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.45}',
'.dshcv-flowcardnote:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}',
'.dshcv-flowcardactions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
'.dshcv-flowstate{position:absolute;inset:0;z-index:30;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;text-align:center;background:color-mix(in srgb,var(--flow-canvas) 78%,transparent);color:var(--flow-ink);font-size:12px;line-height:1.6}',
'.dshcv-flowstate.is-error{color:var(--flow-ink)}',
'.dshcv-flowspinner{width:20px;height:20px;border:2px solid color-mix(in srgb,var(--flow-accent) 24%,transparent);border-top-color:var(--flow-accent);border-radius:50%;animation:dshcv-flowspin .9s linear infinite}',
'.dshcv-flowfoot{display:flex;align-items:center;justify-content:space-between;gap:10px;flex:0 0 auto;min-width:0;padding:5px 10px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dshcv-bg,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.4;white-space:nowrap;overflow:hidden}',
'.dshcv-flowfoot span{overflow:hidden;text-overflow:ellipsis}',
'.dshcv-flowfootright{display:inline-flex;align-items:center;gap:8px;flex:0 1 auto;min-width:0}',
'.dshcv-flowfootwarn{color:var(--flow-sub)}',
'.dshcv-flowlang{display:inline-flex;align-items:center;gap:6px;flex:0 0 auto}',
'.dshcv-flowlangname{font-weight:600;color:var(--flow-ink)}',
'.dshcv-flowlangwarn{color:var(--flow-decision)}',
'.dshcv-flowlangselect{height:20px;max-width:118px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:11px}',
'@keyframes dshcv-flowcard-in{from{opacity:0;transform:translateY(5px) scale(.94)}to{opacity:1;transform:translateY(0) scale(1)}}',
'@keyframes dshcv-flowcard-out{from{opacity:1;transform:translateY(0) scale(1)}to{opacity:0;transform:translateY(3px) scale(.95)}}',
'@keyframes dshcv-flowspin{to{transform:rotate(360deg)}}',
'@keyframes dshcv-flowdash{to{stroke-dashoffset:-26}}',
'@media (prefers-reduced-motion: reduce){.dshcv-flowcard,.dshcv-flowspinner,.dshcv-flowedge,.dshcv-flowshape{animation:none!important;transition:none!important}}',
'.dshcv-flownode.kind-connector .dshcv-flowshape{fill:transparent}',
'.dshcv-flowexit{position:absolute;right:-6px;top:-8px;z-index:4;padding:1px 5px;border-radius:6px;background:var(--flow-terminal);color:var(--flow-mark-ink);font:700 9px/1.2 ui-sans-serif,system-ui,sans-serif;white-space:nowrap;pointer-events:none}',
'.dshcv-flownotecap{position:absolute;left:0;right:0;top:100%;z-index:1;padding:2px 6px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;font:500 9.5px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--flow-sub);pointer-events:none}',
'.dshcv-flowedge.is-back{stroke-dasharray:7 4;stroke:var(--flow-accent);opacity:.7}',
'.dshcv-flowedge.is-early{stroke-dasharray:5 3;stroke:var(--flow-sub)}',
'.dshcv-flowlegend{position:absolute;right:10px;top:10px;z-index:25;max-width:236px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-bg-overlay) 92%,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);font-size:11px;line-height:1.4;pointer-events:auto;box-shadow:0 8px 24px rgba(0,0,0,.18)}',
'.dshcv-flowlegendtitle{font-weight:650;margin-bottom:4px}',
'.dshcv-flowlegendgroup{margin-top:6px;color:var(--dsw-alias-label-secondary);font-weight:600}',
'.dshcv-flowlegendrow{display:flex;align-items:center;gap:8px;padding:1px 0}',
'.dshcv-flowlegendrow>span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
'.dshcv-flowlegenditem{position:relative;flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:40px;height:18px;--node-accent:var(--flow-accent)}',
'.dshcv-flowlegenditem.kind-guard,.dshcv-flowlegenditem.kind-jump,.dshcv-flowlegenditem.kind-connector,.dshcv-flowlegenditem.kind-declare{--node-accent:var(--flow-sub)}',
'.dshcv-flowlegenditem .dshcv-flowexit.is-mini{right:-3px;top:-4px;width:9px;height:9px;padding:0;border-radius:3px}',
'.dshcv-flowlegenditem.kind-start,.dshcv-flowlegenditem.kind-end,.dshcv-flowlegenditem.kind-terminal{--node-accent:var(--flow-terminal)}',
'.dshcv-flowlegenditem.kind-decision{--node-accent:var(--flow-decision)}',
'.dshcv-flowlegenditem.kind-io{--node-accent:var(--flow-io)}',
'.dshcv-flowlegenditem.kind-module{--node-accent:var(--flow-module)}',
'.dshcv-flowlegenditem.kind-function{--node-accent:var(--flow-function)}',
'.dshcv-flowlegenditem.kind-declare .dshcv-flowshape{stroke-dasharray:5 4}',
'.dshcv-flowlegenditem.kind-connector .dshcv-flowshape{fill:transparent}',
'.dshcv-flowlegendsvg{flex:0 0 auto;display:block}',
'.dshcv-flow[data-lod="compact"] .dshcv-flowgrouptitle,.dshcv-flow[data-lod="block"] .dshcv-flowgrouptitle,.dshcv-flow[data-lod="density"] .dshcv-flowgrouptitle{height:auto;min-height:max(16px,calc(16px * var(--flow-inv-zoom,1)));overflow:visible;font-size:max(11px,calc(11px * var(--flow-inv-zoom,1)));line-height:1.2}',
'.dshcv-flowoverviewpath{fill:color-mix(in srgb,var(--node-accent) 34%,var(--flow-node-bg));stroke:color-mix(in srgb,var(--node-accent) 85%,var(--flow-node-border));stroke-width:1.2px;transition:none}',
'.dshcv-flowoverviewedge{stroke:var(--flow-edge-soft);opacity:.5;stroke-width:1px}',
'.dshcv-flowlodhint{position:absolute;left:50%;bottom:14px;z-index:20;transform:translateX(-50%);padding:4px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-bg-overlay) 92%,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.4;white-space:nowrap;pointer-events:none}',
'.dshcv-flowgroup,.dshcv-flowclass{transition:left .25s ease,top .25s ease,width .25s ease,height .25s ease}',
'.dshcv-flowgroup .dshcv-flowgrouptitle{border:0;background:transparent;padding:0;cursor:pointer;pointer-events:auto;text-align:left}',
'.dshcv-flowgrouptitle:focus-visible{outline:2px solid var(--flow-accent);outline-offset:2px;border-radius:6px}',
'.dshcv-flowgroupchev{flex:0 0 auto;width:10px;text-align:center;color:var(--flow-sub);font-size:10px}',
'.dshcv-flowgrouptitletext{min-width:0;overflow:hidden;text-overflow:ellipsis}',
'.dshcv-flowgroupcount{margin-left:auto;flex:0 0 auto;color:var(--flow-sub);font-size:10px;font-weight:500;white-space:nowrap}',
'.dshcv-flowrail{position:absolute;width:1px;border-radius:1px;background:color-mix(in srgb,var(--flow-sub) 34%,transparent);pointer-events:none}',
'.dshcv-flowchip{flex:0 0 auto;margin-right:5px;padding:1px 5px;border-radius:5px;background:color-mix(in srgb,var(--chip-tone,var(--flow-sub)) 16%,transparent);color:var(--chip-tone,var(--flow-sub));pointer-events:none;font:700 9.5px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.02em}',
'.dshcv-flowchip.tone-branch{--chip-tone:var(--flow-decision)}',
'.dshcv-flowchip.tone-loop{--chip-tone:var(--flow-accent)}',
'.dshcv-flowchip.tone-exit{--chip-tone:var(--flow-terminal)}',
'.dshcv-flowchip.tone-declare,.dshcv-flowchip.tone-io{--chip-tone:var(--flow-io)}',
'.dshcv-flowchip.tone-subroutine{--chip-tone:var(--flow-function)}',
'.dshcv-flowcardlink{position:absolute;inset:0;z-index:19;pointer-events:none;overflow:visible}',
'.dshcv-flowcardlink path{fill:none;stroke:var(--flow-accent);stroke-width:1.4;stroke-dasharray:3 3;opacity:.75}',
'@media (prefers-reduced-motion: reduce){.dshcv-flowgroup,.dshcv-flowclass,.dshcv-flowcardlink path{animation:none!important;transition:none!important}}',
'.dshcv-flow[data-lod="compact"] .dshcv-flownode{padding-left:max(14px,calc(10px * var(--flow-inv-zoom,1)));padding-right:max(14px,calc(10px * var(--flow-inv-zoom,1)))}',
'.dshcv-flow[data-lod="compact"] .dshcv-flownode.kind-decision{padding:0 15%}',
'.dshcv-flow[data-lod="compact"] .dshcv-flowlabel{font-size:max(12px,calc(11px * var(--flow-inv-zoom,1)));line-height:1.25}',
'.dshcv-flow[data-lod="compact"] .dshcv-flowchip{font-size:max(9.5px,calc(8.5px * var(--flow-inv-zoom,1)));padding:calc(1px * var(--flow-inv-zoom,1)) calc(4px * var(--flow-inv-zoom,1));border-radius:calc(5px * var(--flow-inv-zoom,1));margin-right:calc(4px * var(--flow-inv-zoom,1))}',
'.dshcv-flow[data-lod="block"] .dshcv-flownode{padding-left:max(4px,calc(5px * var(--flow-inv-zoom,1)));padding-right:max(4px,calc(5px * var(--flow-inv-zoom,1)))}',
'.dshcv-flow[data-lod="block"] .dshcv-flownode.kind-decision{padding:0 14%}',
'.dshcv-flow[data-lod="block"] .dshcv-flowlabel{font-size:max(10px,calc(9.5px * var(--flow-inv-zoom,1)));line-height:1.05}',
'.dshcv-flow[data-lod="block"] .dshcv-flowchip{font-size:max(8.5px,calc(8px * var(--flow-inv-zoom,1)));padding:calc(0.5px * var(--flow-inv-zoom,1)) calc(3px * var(--flow-inv-zoom,1));border-radius:calc(4px * var(--flow-inv-zoom,1));margin-right:calc(3px * var(--flow-inv-zoom,1))}',
'.dshcv-flow[data-lod="compact"] .dshcv-flowclasshead,.dshcv-flow[data-lod="block"] .dshcv-flowclasshead{padding-left:max(8px,calc(8px * var(--flow-inv-zoom,1)));padding-right:max(8px,calc(8px * var(--flow-inv-zoom,1)));gap:max(5px,calc(6px * var(--flow-inv-zoom,1)))}',
'.dshcv-flow[data-lod="compact"] .dshcv-flowclasstitle,.dshcv-flow[data-lod="block"] .dshcv-flowclasstitle,.dshcv-flow[data-lod="compact"] .dshcv-flowclasschev,.dshcv-flow[data-lod="block"] .dshcv-flowclasschev{font-size:max(12px,calc(11px * var(--flow-inv-zoom,1)))}',
'.dshcv-flow[data-lod="compact"] .dshcv-flowclassbadge,.dshcv-flow[data-lod="block"] .dshcv-flowclassbadge{width:max(18px,calc(16px * var(--flow-inv-zoom,1)));height:max(18px,calc(16px * var(--flow-inv-zoom,1)));font-size:max(10px,calc(10px * var(--flow-inv-zoom,1)))}',
'.dshcv-flow[data-lod="block"] .dshcv-flowclassbadge,.dshcv-flow[data-lod="block"] .dshcv-flowclasscount{display:none}',
'.dshcv-flow[data-lod="compact"] .dshcv-flowgroupchev,.dshcv-flow[data-lod="block"] .dshcv-flowgroupchev,.dshcv-flow[data-lod="density"] .dshcv-flowgroupchev{width:max(10px,calc(10px * var(--flow-inv-zoom,1)));font-size:max(10px,calc(10px * var(--flow-inv-zoom,1)))}',
'.dshcv-flow[data-lod="compact"] .dshcv-flowgroupcount,.dshcv-flow[data-lod="block"] .dshcv-flowgroupcount,.dshcv-flow[data-lod="density"] .dshcv-flowgroupcount{font-size:max(10px,calc(10px * var(--flow-inv-zoom,1)))}',
'.dshcv-flow[data-lod="density"] .dshcv-flownode{padding:0}',
'.dshcv-flow[data-lod="density"] .dshcv-flownode::before{content:none}',
].join('\n');
function flowExtOf(path) {
const match = /\.([A-Za-z0-9]+)$/.exec(flowSlashPath(path));
return match ? match[1].toLowerCase() : '';
}
const FLOW_LANG_FAMILY = {
js: 'brace', ts: 'brace', c: 'brace', java: 'brace', go: 'brace', rs: 'brace', php: 'brace',
py: 'indent', rb: 'end', lua: 'end', sh: 'shell',
};
const FLOW_LANG_NAMES = {
js: 'JavaScript', ts: 'TypeScript', py: 'Python', rs: 'Rust', go: 'Go', java: 'Java', c: 'C/C++', php: 'PHP', rb: 'Ruby', lua: 'Lua', sh: 'Shell',
};
const FLOW_LANG_BASE = { ts: 'js' };
const FLOW_LANG_VARIANTS = { js: ['ts'], ts: ['js'] };
const FLOW_SHEBANG_LANGS = [
[/\b(?:ts-node|tsx)\b/, 'ts'],
[/\bpython[0-9.]*\b/, 'py'],
[/\b(?:node|nodejs|deno|bun)\b/, 'js'],
[/\b(?:bash|zsh|dash|ksh|fish|sh)\b/, 'sh'],
[/\blua(?:jit)?\b/, 'lua'],
[/\bruby\b/, 'rb'],
[/\bphp\b/, 'php'],
];
const FLOW_LANG_FEATURES = [
{ langs: ['py'], w: 3, strong: true, re: /^(?:async\s+)?def\s+[A-Za-z_]\w*\s*\(/ },
{ langs: ['py'], w: 3, strong: true, re: /^class\s+[A-Za-z_]\w*\s*(?:\([^)]*\))?\s*:/ },
{ langs: ['py'], w: 3, strong: true, re: /^(?:from\s+[.\w]+\s+import\b|import\s+[.\w]+)/ },
{ langs: ['py'], w: 3, strong: true, re: /^(?:elif|except|finally)\b/ },
{ langs: ['py'], w: 3, strong: true, re: /\bself\.\w/ },
{ langs: ['py'], w: 3, strong: true, re: /\b__name__\b|\b__init__\b/ },
{ langs: ['py'], w: 2, strong: true, re: /\bprint\s*\(/ },
{ langs: ['py'], w: 2, strong: false, re: /\b(?:None|True|False)\b/ },
{ langs: ['py'], w: 1, strong: false, cap: 3, re: /:\s*(?:#.*)?$/ },
{ langs: ['js', 'ts'], w: 2, strong: false, re: /\bfunction\s*\*?\s*[A-Za-z_$][\w$]*\s*\(/ },
{ langs: ['js', 'ts'], w: 2, strong: false, re: /\b(?:const|let|var)\s+[A-Za-z_$]/ },
{ langs: ['js', 'ts'], w: 2, strong: true, re: /=>\s*[{(\w]/ },
{ langs: ['js', 'ts'], w: 3, strong: true, re: /\brequire\s*\(\s*['"]/ },
{ langs: ['js', 'ts'], w: 3, strong: true, re: /^import\s+.*\bfrom\s+['"]|^import\s+['"]/ },
{ langs: ['js', 'ts'], w: 3, strong: true, re: /\bexport\s+(?:default|const|let|function|class|async|\{)/ },
{ langs: ['js', 'ts'], w: 3, strong: true, re: /\bconsole\.(?:log|error|warn|info)\s*\(/ },
{ langs: ['js', 'ts'], w: 3, strong: true, re: /[^=!<>]==[^=]|[^=!]!==[^=]/ },
{ langs: ['js', 'ts'], w: 2, strong: true, re: /\?\.\w|\?\?/ },
{ langs: ['js', 'ts'], w: 3, strong: true, re: /\x60[^\x60]*\$\{/ },
{ langs: ['js', 'ts'], w: 2, strong: true, re: /\b(?:document|window|localStorage)\./ },
{ langs: ['js', 'ts'], w: 2, strong: false, re: /\b(?:undefined|NaN)\b/ },
{ langs: ['js', 'ts'], w: 1, strong: false, re: /\b(?:async|await)\b/ },
{ langs: ['ts'], w: 3, strong: true, re: /^(?:export\s+)?(?:declare\s+)?(?:interface|type)\s+[A-Za-z_$][\w$]*/ },
{ langs: ['ts'], w: 3, strong: true, re: /^(?:export\s+)?(?:const\s+)?enum\s+[A-Z]\w*/ },
{ langs: ['ts'], w: 3, strong: true, re: /\bimplements\s+[A-Z]\w*/ },
{ langs: ['ts'], w: 3, strong: true, re: /\breadonly\s+[A-Za-z_$]/ },
{ langs: ['ts'], w: 3, strong: true, re: /:\s*(?:string|number|boolean|void|any|unknown|never|Record<|Array<|Promise<|Map<|Set<)\b/ },
{ langs: ['ts'], w: 2, strong: true, re: /\bas\s+(?:const|[A-Z]\w*)/ },
{ langs: ['ts'], w: 3, strong: true, re: /\bsatisfies\b|\bkeyof\b|\binfer\b/ },
{ langs: ['ts'], w: 2, strong: true, re: /^(?:public|private|protected)\s+(?:readonly\s+)?\w/ },
{ langs: ['ts'], w: 2, strong: true, re: /\bdeclare\s+(?:const|function|module|global|namespace)\b/ },
{ langs: ['c'], w: 3, strong: true, re: /^#include\s*[<"]/ },
{ langs: ['c'], w: 3, strong: true, re: /^#define\s+\w/ },
{ langs: ['c'], w: 3, strong: true, re: /\b(?:struct|typedef|union)\s+\w/ },
{ langs: ['c'], w: 2, strong: true, re: /\b(?:printf|scanf|puts|gets|malloc|free|memcpy|strlen)\s*\(/ },
{ langs: ['c'], w: 2, strong: false, re: /\b(?:unsigned|signed|size_t|NULL)\b/ },
{ langs: ['c'], w: 2, strong: false, re: /\bsizeof\s*\(/ },
{ langs: ['c'], w: 1, strong: false, re: /\b(?:int|char|float|double|void)\s+\*?\s*\w+\s*\(/ },
{ langs: ['java'], w: 3, strong: true, re: /\bpublic\s+(?:static\s+)?(?:final\s+)?(?:class|interface|enum|record)\s+[A-Z]\w*/ },
{ langs: ['java'], w: 3, strong: true, re: /\bpublic\s+static\s+void\s+main\s*\(/ },
{ langs: ['java'], w: 3, strong: true, re: /\bSystem\.out\.print/ },
{ langs: ['java'], w: 3, strong: true, re: /^package\s+[\w.]+\s*;/ },
{ langs: ['java'], w: 3, strong: true, re: /^import\s+(?:static\s+)?[\w.]+\s*;/ },
{ langs: ['java'], w: 2, strong: true, re: /\b(?:extends|implements)\s+[A-Z]\w*/ },
{ langs: ['java'], w: 2, strong: false, re: /^(?:public|private|protected)\s+(?:static\s+)?(?:final\s+)?[\w<>\[\]]+\s+\w+\s*[({=;]/ },
{ langs: ['java'], w: 2, strong: false, re: /\b(?:String|Integer|Boolean|Double|List<|Map<|ArrayList<)\b/ },
{ langs: ['go'], w: 3, strong: true, re: /^package\s+\w+/ },
{ langs: ['go'], w: 3, strong: true, re: /^import\s+\(/ },
{ langs: ['go'], w: 3, strong: true, re: /\bfunc\s+(?:\([^)]*\)\s*)?[A-Za-z_]\w*\s*\(/ },
{ langs: ['go'], w: 3, strong: true, re: /\w\s*:=\s*\S/ },
{ langs: ['go'], w: 3, strong: true, re: /\bfmt\.\w+\s*\(/ },
{ langs: ['go'], w: 3, strong: true, re: /\bdefer\s+/ },
{ langs: ['go'], w: 3, strong: true, re: /\berr\s*!=\s*nil\b/ },
{ langs: ['go'], w: 2, strong: true, re: /\bgo\s+[\w.]+\s*\(/ },
{ langs: ['go'], w: 2, strong: false, re: /\bchan\s+\w|\binterface\s*\{\s*\}/ },
{ langs: ['go'], w: 2, strong: false, re: /\bfor\s+.*\brange\b/ },
{ langs: ['rs'], w: 3, strong: true, re: /\bfn\s+[A-Za-z_]\w*\s*(?:<[^>]*>)?\s*\(/ },
{ langs: ['rs'], w: 3, strong: true, re: /\blet\s+mut\s+\w/ },
{ langs: ['rs'], w: 3, strong: true, re: /\bimpl(?:<[^>]*>)?\s+\w/ },
{ langs: ['rs'], w: 3, strong: true, re: /\bmatch\s+[\w(]/ },
{ langs: ['rs'], w: 3, strong: true, re: /^use\s+[\w:]+(?:::\{|\s*;)/ },
{ langs: ['rs'], w: 3, strong: true, re: /#\[(?:derive|cfg|allow|test|inline)\b/ },
{ langs: ['rs'], w: 3, strong: true, re: /\b(?:println!|format!|vec!)\s*[\(\[]/ },
{ langs: ['rs'], w: 3, strong: true, re: /&mut\s+\w/ },
{ langs: ['rs'], w: 2, strong: true, re: /\b(?:Some|None|Ok|Err)\s*\(/ },
{ langs: ['rs'], w: 2, strong: false, re: /\b(?:pub\s+)?(?:struct|enum|trait|mod)\s+\w+/ },
{ langs: ['rs'], w: 2, strong: false, re: /\.(?:unwrap|expect)\s*\(/ },
{ langs: ['rs'], w: 2, strong: false, re: /->\s*(?:Result|Option|Vec|String|Box|&)/ },
{ langs: ['php'], w: 3, strong: true, re: /<\?php/ },
{ langs: ['php'], w: 3, strong: true, re: /\b(?:require|include)(?:_once)?\s*\(?\s*['"]/ },
{ langs: ['php'], w: 3, strong: true, re: /\b(?:isset|unset|empty)\s*\(/ },
{ langs: ['php'], w: 3, strong: true, re: /\bpublic\s+function\s+\w+\s*\(/ },
{ langs: ['php'], w: 2, strong: true, re: /\$\w+\s*=[^=]/ },
{ langs: ['php'], w: 2, strong: false, re: /\becho\s+/ },
{ langs: ['php'], w: 1, strong: false, re: /->\s*\w+\s*\(|::\w+\s*\(/ },
{ langs: ['rb'], w: 3, strong: true, re: /^def\s+(?:self\.)?[A-Za-z_]\w*[!?=]?(?!\s*\()/ },
{ langs: ['rb'], w: 3, strong: true, re: /\bputs\b|\brequire_relative\b/ },
{ langs: ['rb'], w: 3, strong: true, re: /\bdo\s*\|[^|]*\|/ },
{ langs: ['rb'], w: 3, strong: true, re: /^(?:elsif|rescue|ensure)\b/ },
{ langs: ['rb'], w: 3, strong: true, re: /\battr_(?:reader|writer|accessor)\b/ },
{ langs: ['rb', 'lua'], w: 2, strong: true, re: /^end\b/ },
{ langs: ['rb'], w: 2, strong: false, re: /@@?\w+/ },
{ langs: ['rb'], w: 2, strong: false, re: /\bnil\b/ },
{ langs: ['rb'], w: 2, strong: false, re: /^module\s+[A-Z]\w*/ },
{ langs: ['rb'], w: 1, strong: false, re: /\b(?:each|map|select|reject)\s*(?:do|\{)\s*\|/ },
{ langs: ['lua'], w: 3, strong: true, re: /\blocal\s+function\s+[\w.:]+\s*\(/ },
{ langs: ['lua'], w: 3, strong: true, re: /\bthen\s*(?:--.*)?$/ },
{ langs: ['lua'], w: 3, strong: true, re: /^elseif\b/ },
{ langs: ['lua'], w: 3, strong: true, re: /~=/ },
{ langs: ['lua'], w: 2, strong: true, re: /\bfunction\s+[\w.]+[.:]\w+\s*\(/ },
{ langs: ['lua'], w: 2, strong: false, re: /^--|\bnil\b|\b(?:pairs|ipairs)\s*\(/ },
{ langs: ['lua'], w: 2, strong: false, re: /\brepeat\b|\buntil\b/ },
{ langs: ['sh'], w: 3, strong: true, re: /^(?:fi|done|esac)\s*(?:#.*)?$/ },
{ langs: ['sh'], w: 3, strong: true, re: /^set\s+-[a-zA-Z]+/ },
{ langs: ['sh'], w: 3, strong: true, re: /^\w+\s*\(\)\s*\{/ },
{ langs: ['sh'], w: 3, strong: true, re: /^function\s+\w+\s*(?:\(\))?\s*\{/ },
{ langs: ['sh'], w: 2, strong: true, re: /\bthen\s*(?:#.*)?$/ },
{ langs: ['sh'], w: 2, strong: true, re: /\$\{\w+|\$\w+/ },
{ langs: ['sh'], w: 2, strong: true, re: /\[\[.*\]\]/ },
{ langs: ['sh'], w: 2, strong: false, re: /\becho\s+/ },
{ langs: ['sh'], w: 2, strong: false, re: /^(?:export|local|readonly)\s+\w+=/ },
{ langs: ['sh'], w: 2, strong: false, re: /^(?:source|\.)\s+\S/ },
{ langs: ['sh'], w: 1, strong: false, re: /\|\s*\w+|\|\|/ },
{ langs: ['py', 'rb', 'lua', 'sh'], w: -1, strong: false, re: /[;{]\s*$|^\s*[{}]\s*$/ },
{ langs: ['js', 'ts', 'c', 'java', 'go', 'rs', 'php'], w: -2, strong: false, cap: 2, re: /^end\b/ },
{ langs: ['js', 'ts', 'c', 'java', 'go', 'rs', 'php', 'rb', 'lua', 'sh'], w: -1, strong: false, cap: 3, re: /:\s*(?:#.*)?$/ },
];
const FLOW_DETECT_MIN_SCORE = 12;
const FLOW_DETECT_MIN_RATIO = 2;
const FLOW_DETECT_MAX_LINES = 400;
const FLOW_DETECT_MAX_BYTES = 65536;
function flowLangSample(lines) {
const sample = [];
let budget = FLOW_DETECT_MAX_BYTES;
for (let index = 0; index < lines.length; index += 1) {
const raw = String(lines[index] || '');
if (!raw.trim()) continue;
if (budget <= 0 || sample.length >= FLOW_DETECT_MAX_LINES) break;
const text = raw.length > 4000 ? raw.slice(0, 4000) : raw;
sample.push(text);
budget -= text.length + 1;
}
return sample;
}
function flowNonCodeReason(sample) {
if (!sample.length) return 'empty';
const first = sample[0].trim();
if (/^(?:<!DOCTYPE\s|<html[\s>]|<svg[\s>]|<\?xml)/i.test(first)) return 'markup';
if (/^\x60\x60\x60/.test(first)) return 'markdown';
if (first[0] === '{' || first[0] === '[') {
try {
JSON.parse(sample.join('\n'));
return 'json';
} catch {
}
}
for (const line of sample) if (/^\x60\x60\x60/.test(line.trim())) return 'markdown';
return '';
}
function flowLangScores(sample) {
const raw = {};
const strong = {};
const hits = new Array(FLOW_LANG_FEATURES.length).fill(0);
for (const line of sample) {
const text = line.trim();
if (!text) continue;
for (let index = 0; index < FLOW_LANG_FEATURES.length; index += 1) {
const feature = FLOW_LANG_FEATURES[index];
if (hits[index] >= (feature.cap || 4)) continue;
if (!feature.re.test(text)) continue;
hits[index] += 1;
for (const lang of feature.langs) {
raw[lang] = (raw[lang] || 0) + feature.w;
if (feature.strong && feature.w > 0) strong[lang] = true;
}
}
}
const scale = 100 / Math.max(40, sample.length);
const scores = {};
for (const lang of Object.keys(raw)) scores[lang] = Math.round(raw[lang] * scale * 10) / 10;
return { scores, strong };
}
function flowDetectLang(lines, path, override) {
const extensionLang = flowLangOf(path);
const base = { lang: extensionLang, source: extensionLang ? 'extension' : 'none', conflict: false, extensionLang, scores: {} };
if (override && FLOW_LANG_FAMILY[override]) {
return Object.assign(base, { lang: override, source: 'override', conflict: Boolean(extensionLang) && extensionLang !== override });
}
const rows = Array.isArray(lines) ? lines : [];
const first = String(rows[0] || '').trim();
if (/^#!/.test(first)) {
for (const [pattern, lang] of FLOW_SHEBANG_LANGS) {
if (pattern.test(first)) return Object.assign(base, { lang, source: 'shebang', conflict: Boolean(extensionLang) && extensionLang !== lang });
}
} else if (/^<\?php/.test(first)) {
return Object.assign(base, { lang: 'php', source: 'shebang', conflict: extensionLang !== 'php' });
}
const sample = flowLangSample(rows);
if (flowNonCodeReason(sample)) return base;
const { scores, strong } = flowLangScores(sample);
base.scores = scores;
const ranked = Object.keys(scores).filter((lang) => scores[lang] > 0).sort((left, right) => scores[right] - scores[left]);
if (!ranked.length) return base;
let top = ranked[0];
const baseOfTop = FLOW_LANG_BASE[top];
if (baseOfTop && scores[baseOfTop] !== undefined && Math.abs(scores[baseOfTop] - scores[top]) < 0.5) top = baseOfTop;
const variants = FLOW_LANG_VARIANTS[top] || [];
const runnerUp = ranked.reduce((best, lang) => (lang === top || variants.includes(lang) ? best : Math.max(best, scores[lang])), 0);
if (!strong[top] || scores[top] < FLOW_DETECT_MIN_SCORE || scores[top] < runnerUp * FLOW_DETECT_MIN_RATIO) return base;
return Object.assign(base, { lang: top, source: 'content', conflict: Boolean(extensionLang) && extensionLang !== top });
}
const FLOW_LANG_BY_EXT = {
js: 'js', jsx: 'js', mjs: 'js', cjs: 'js',
ts: 'ts', tsx: 'ts', mts: 'ts', cts: 'ts',
py: 'py', pyw: 'py', pyi: 'py',
rs: 'rs',
go: 'go',
java: 'java', kt: 'java', kts: 'java', scala: 'java', groovy: 'java', swift: 'java', dart: 'java',
c: 'c', h: 'c', cc: 'c', cpp: 'c', cxx: 'c', hpp: 'c', hh: 'c', hxx: 'c', cs: 'c', m: 'c', mm: 'c',
php: 'php',
rb: 'rb',
lua: 'lua',
sh: 'sh', bash: 'sh', zsh: 'sh', fish: 'sh', ps1: 'sh', psm1: 'sh', bat: 'sh', cmd: 'sh',
};
function flowLangOf(path) {
const raw = flowSlashPath(path);
const base = flowBaseName(raw).toLowerCase();
if (base === 'dockerfile' || base === 'makefile') return 'sh';
const match = /\.([a-z0-9]+)$/i.exec(raw);
if (!match) return '';
return FLOW_LANG_BY_EXT[match[1].toLowerCase()] || '';
}
const FLOW_JS_SYNTAX = { line: ['//'], blocks: [['/*', '*/']], quotes: ['"', "'", '`'], multiline: ['`'] };
const FLOW_C_STYLE_SYNTAX = { line: ['//'], blocks: [['/*', '*/']], quotes: ['"', "'"], multiline: [] };
const FLOW_SYNTAX = {
js: FLOW_JS_SYNTAX,
ts: FLOW_JS_SYNTAX,
py: { line: ['#'], blocks: [], quotes: ['"', "'"], multiline: ['"""', "'''"] },
rs: FLOW_C_STYLE_SYNTAX,
go: { line: ['//'], blocks: [['/*', '*/']], quotes: ['"', "'", '`'], multiline: ['`'] },
java: FLOW_C_STYLE_SYNTAX,
c: FLOW_C_STYLE_SYNTAX,
php: { line: ['//', '#'], blocks: [['/*', '*/']], quotes: ['"', "'"], multiline: [] },
rb: { line: ['#'], blocks: [], quotes: ['"', "'"], multiline: [] },
lua: { line: ['--'], blocks: [['--[[', ']]']], quotes: ['"', "'"], multiline: [] },
sh: { line: ['#'], blocks: [], quotes: ['"', "'"], multiline: [] },
};
function flowLexer(lang) {
const syntax = FLOW_SYNTAX[lang] || FLOW_SYNTAX.js;
return {
line: syntax.line,
blocks: syntax.blocks.slice().sort((a, b) => b[0].length - a[0].length),
quotes: syntax.quotes,
multiline: syntax.multiline,
blockClose: null,
quoteClose: null,
quoteIsMultiline: false,
};
}
function flowMaskLine(rawLine, lex) {
const line = String(rawLine || '');
let out = '';
let i = 0;
while (i < line.length) {
if (lex.blockClose) {
const at = line.indexOf(lex.blockClose, i);
if (at === -1) {
out += ' '.repeat(line.length - i);
break;
}
const end = at + lex.blockClose.length;
out += ' '.repeat(end - i);
i = end;
lex.blockClose = null;
continue;
}
if (lex.quoteClose) {
let j = i;
let closed = false;
if (lex.quoteIsMultiline) {
while (j < line.length) {
if (line[j] === '\\') {
j += 2;
continue;
}
if (line.startsWith(lex.quoteClose, j)) {
j += lex.quoteClose.length;
closed = true;
break;
}
j += 1;
}
if (!closed) j = line.length;
out += ' '.repeat(j - i);
i = j;
if (closed) lex.quoteClose = null;
continue;
}
j = i + 1;
while (j < line.length) {
if (line[j] === '\\') {
j += 2;
continue;
}
if (line[j] === lex.quoteClose) {
j += 1;
break;
}
j += 1;
}
out += ' '.repeat(Math.min(j, line.length) - i);
i = Math.min(j, line.length);
lex.quoteClose = null;
continue;
}
let startedBlock = false;
for (const pair of lex.blocks) {
if (line.startsWith(pair[0], i)) {
lex.blockClose = pair[1];
out += ' '.repeat(pair[0].length);
i += pair[0].length;
startedBlock = true;
break;
}
}
if (startedBlock) continue;
let comment = null;
for (const marker of lex.line) {
if (line.startsWith(marker, i)) {
comment = marker;
break;
}
}
if (comment) {
out += ' '.repeat(line.length - i);
break;
}
let startedQuote = false;
for (const delim of lex.quotes) {
if (!line.startsWith(delim, i)) continue;
const multiline = lex.multiline.includes(delim);
let j = i + delim.length;
let closed = false;
while (j < line.length) {
if (line[j] === '\\') {
j += 2;
continue;
}
if (line.startsWith(delim, j)) {
j += delim.length;
closed = true;
break;
}
j += 1;
}
if (!closed) j = line.length;
out += ' '.repeat(Math.min(j, line.length) - i);
i = Math.min(j, line.length);
if (!closed && multiline) {
lex.quoteClose = delim;
lex.quoteIsMultiline = true;
}
startedQuote = true;
break;
}
if (startedQuote) continue;
out += line[i];
i += 1;
}
return out;
}
function flowCommentMaskedLines(lines, lang) {
const lex = flowLexer(lang);
lex.quotes = [];
lex.multiline = [];
const out = [];
for (let i = 0; i < lines.length; i += 1) out.push(flowMaskLine(lines[i], lex));
return out;
}
function flowMaskedLines(lines, lang) {
const lex = flowLexer(lang);
const out = [];
for (let i = 0; i < lines.length; i += 1) out.push(flowMaskLine(lines[i], lex));
return out;
}
const FLOW_KEYWORDS = new Set(
'if else for foreach while do switch case default catch finally try throw throws return break continue function def fn func fun class interface struct enum record impl trait use import package from require include new delete typeof instanceof in of void static public private protected internal sealed abstract virtual override async await yield typeof let const var true false null nil this self super sizeof goto lambda where with as is not and or'.split(' '),
);
const FLOW_EXTRA_CALL_IGNORE = {
js: 'console require import export from default get set'.split(' '),
ts: 'console require import export from default get set interface type enum declare namespace readonly public private protected abstract implements'.split(' '),
py: 'print self len range str int float list dict tuple set super'.split(' '),
go: 'make new append len cap copy delete panic recover print println'.split(' '),
rs: 'println format vec vec panic matches assert Some None Ok Err'.split(' '),
java: 'System out println print String Integer Long Double'.split(' '),
c: 'printf scanf cout cin std vector string'.split(' '),
php: 'echo print isset unset empty'.split(' '),
rb: 'puts print p require_relative'.split(' '),
lua: 'print require pairs ipairs'.split(' '),
sh: 'echo printf read test source'.split(' '),
};
const FLOW_CALL_IGNORE_CACHE = new Map();
const FLOW_JS_CALL_IGNORE = new Set(
'if else for while do switch case catch finally try throw return break continue function new typeof instanceof in of void delete await yield super this'.split(' '),
);
function flowCallIgnore(lang) {
const cached = FLOW_CALL_IGNORE_CACHE.get(lang);
if (cached) return cached;
if (lang === 'js' || lang === 'ts') {
FLOW_CALL_IGNORE_CACHE.set(lang, FLOW_JS_CALL_IGNORE);
return FLOW_JS_CALL_IGNORE;
}
const set = new Set(FLOW_KEYWORDS);
for (const word of FLOW_EXTRA_CALL_IGNORE[lang] || []) set.add(word);
FLOW_CALL_IGNORE_CACHE.set(lang, set);
return set;
}
function flowCollectCalls(maskedText, lang) {
const ignore = flowCallIgnore(lang);
const text = String(maskedText || '');
const calls = [];
const seen = new Set();
const re = /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
let match;
while ((match = re.exec(text))) {
const name = match[1];
if (ignore.has(name)) continue;
let dotted = false;
let receiver = '';
let cursor = match.index - 1;
while (cursor >= 0 && /\s/.test(text[cursor])) cursor -= 1;
if (cursor >= 0 && text[cursor] === '.') {
dotted = true;
cursor -= 1;
while (cursor >= 0 && /[\s?]/.test(text[cursor])) cursor -= 1;
const end = cursor;
while (cursor >= 0 && /[A-Za-z0-9_$]/.test(text[cursor])) cursor -= 1;
receiver = text.slice(cursor + 1, end + 1);
}
const key = (dotted ? (receiver || '?') + '.' : '') + name;
if (seen.has(key)) continue;
seen.add(key);
calls.push({ name, dotted, receiver });
}
return calls;
}
const FLOW_PROFILE_BRACE = {
scaffold: /^[{}()[\];,]+$/,
branch: /^(?:if|else\s+if|elseif|elif|else|switch|case|default)\b/,
loop: /^(?:for|foreach|while|do)\b/,
guard: /^(?:try|catch|finally)\b/,
exit: /^(?:return|throw|raise|panic|exit)\b/,
jumpBreak: /^break\b/,
jumpContinue: /^continue\b/,
declare: /^(?:import|from|require|include|#include|#import)\b/,
io: /\b(?:print|println|printf|console\.\w+|cout|cin|scanf|input|prompt|readline)\b/,
entry: /^(?:function\s+main|int\s+main|void\s+main|func\s+main|fn\s+main|def\s+main|main\s*\()/,
subroutine: /^(?:function|def|fn|func|fun|class|interface|struct|impl|trait|enum|record|object)\b/,
};
const FLOW_LANG_PROFILE = {
js: FLOW_PROFILE_BRACE,
ts: FLOW_PROFILE_BRACE,
c: Object.assign({}, FLOW_PROFILE_BRACE, {
declare: /^(?:import|from|require|include|#include|#import|using)\b/,
io: /\b(?:printf|puts|fprintf|cout|cin|scanf|gets|perror)\b/,
entry: /^(?:int|void)\s+main\s*\(/,
}),
java: Object.assign({}, FLOW_PROFILE_BRACE, {
declare: /^(?:import|from|require|include|#include|#import|package)\b/,
io: /\b(?:System\.(?:out|err)\.print\w*|print|println|printf|Scanner|BufferedReader)\b/,
entry: /^(?:public\s+static\s+void|static\s+void|public\s+void)\s+main\s*\(/,
}),
php: Object.assign({}, FLOW_PROFILE_BRACE, {
declare: /^(?:import|from|require|include|#include|#import|use|namespace)\b/,
io: /\b(?:echo|print|printf|var_dump|fwrite|file_get_contents)\b/,
}),
go: Object.assign({}, FLOW_PROFILE_BRACE, {
declare: /^(?:import|from|require|include|#include|#import|package)\b/,
branch: /^(?:if|else|switch|case|default|select)\b/,
loop: /^for\b/,
guard: /^(?:defer|go)\b/,
fallthrough: /^fallthrough\b/,
io: /\b(?:fmt\.(?:Print|Println|Printf|Fprint\w*)|println|print|log\.\w+)\b/,
entry: /^func\s+main\s*\(/,
}),
rs: Object.assign({}, FLOW_PROFILE_BRACE, {
declare: /^(?:import|from|require|include|#include|#import|use|mod|extern)\b/,
branch: /^(?:if|else\s+if|else|match)\b/,
loop: /^(?:for|while|loop)\b/,
guard: null,
earlyReturn: /\?\s*[;,]?\s*$/,
exit: /^(?:return|panic!|unreachable!|std::process::exit)\b/,
io: /\b(?:println!|print!|eprintln!|eprint!|write!|writeln!|read_line)\b/,
entry: /^fn\s+main\s*\(/,
}),
py: {
scaffold: null,
branch: /^(?:if|elif|else|match|case)\b/,
loop: /^(?:for|while)\b/,
guard: /^(?:try|except|finally|with)\b/,
exit: /^(?:return|raise|exit|sys\.exit)\b/,
jumpBreak: /^break\b/,
jumpContinue: /^continue\b/,
declare: /^(?:import|from)\b/,
io: /\b(?:print|input|open|read|write|readlines?)\b/,
entry: /^if\s+__name__\b/,
subroutine: /^(?:def|class|async\s+def)\b/,
},
rb: {
scaffold: /^end\b/,
branch: /^(?:if|elsif|else|unless|case|when)\b/,
loop: /^(?:while|until|for|each|loop)\b/,
guard: /^(?:begin|rescue|ensure)\b/,
exit: /^(?:return|raise|exit|abort)\b/,
jumpBreak: /^break\b/,
jumpContinue: /^(?:next|redo|retry)\b/,
declare: /^(?:require|require_relative|include|load|autoload)\b/,
io: /\b(?:puts|print|p|gets|read|write)\b/,
entry: /^def\s+(?:self\.)?main\b/,
subroutine: /^(?:def|class|module)\b/,
},
lua: {
scaffold: /^end\b/,
branch: /^(?:if|elseif|else)\b/,
loop: /^(?:for|while|repeat|until)\b/,
guard: null,
exit: /^(?:return|error|os\.exit)\b/,
jumpBreak: /^break\b/,
jumpContinue: null,
declare: /^(?:require|local\s+[\w.,\s]+\s*=\s*require)\b/,
io: /\b(?:print|io\.(?:write|read|open))\b/,
entry: /^(?:local\s+)?function\s+main\b/,
subroutine: /^(?:function|local\s+function)\b/,
},
sh: {
scaffold: /^(?:(?:fi|done|esac|then|do)\b|[;&]+$)/,
branch: /^(?:if|elif|else|case)\b/,
loop: /^(?:for|while|until)\b/,
guard: /^trap\b/,
shortCircuit: /&&|\|\|/,
exit: /^(?:exit|return)\b/,
jumpBreak: /^break\b/,
jumpContinue: /^continue\b/,
declare: /^(?:source|\.)\s+\S/,
io: /\b(?:echo|printf|read)\b/,
entry: /^main\s*\(\)/,
subroutine: /^(?:function\s+\w+|[\w.]+\s*\(\)\s*\{)/,
},
};
function flowLangProfile(lang) {
return FLOW_LANG_PROFILE[lang] || FLOW_PROFILE_BRACE;
}
function flowChainFollows(current, candidate) {
const kind = current.kind;
const next = candidate.kind;
if (kind === 'if' || kind === 'elif') return next === 'elif' || next === 'else';
if (kind === 'try') return next === 'catch' || next === 'except' || next === 'rescue' || next === 'finally' || next === 'ensure' || next === 'else';
if (kind === 'catch' || kind === 'except' || kind === 'rescue') return next === 'finally' || next === 'ensure' || next === 'else';
return false;
}
const FLOW_CHAIN_TAIL_KINDS = new Set(['else', 'catch', 'except', 'rescue', 'finally', 'ensure']);
const FLOW_CHIP_FAMILY = {
js: 'brace',
ts: 'brace',
c: 'brace',
java: 'brace',
php: 'brace',
go: 'brace',
rs: 'brace',
py: 'py',
rb: 'rb',
lua: 'lua',
sh: 'sh',
};
const FLOW_CHIP_WORDS = {
brace: [
'else if', 'elseif', 'elif', 'if', 'else', 'switch', 'case', 'default', 'match', 'select',
'for', 'foreach', 'while', 'do', 'try', 'catch', 'finally', 'defer', 'go',
'return', 'throw', 'raise', 'panic', 'break', 'continue', 'goto',
'import', 'from', 'require', 'include', 'using', 'namespace', 'package',
'function', 'func', 'fn', 'class', 'interface', 'struct', 'impl', 'trait', 'enum', 'record',
],
py: [
'async def', 'if', 'elif', 'else', 'match', 'case', 'for', 'while', 'try', 'except',
'finally', 'with', 'raise', 'return', 'break', 'continue', 'pass', 'yield', 'assert',
'import', 'from', 'def', 'class', 'lambda', 'global', 'nonlocal', 'del',
],
rb: [
'if', 'elsif', 'else', 'unless', 'case', 'when', 'while', 'until', 'for', 'each', 'begin',
'rescue', 'ensure', 'raise', 'return', 'break', 'next', 'redo', 'retry', 'yield',
'require', 'require_relative', 'include', 'def', 'class', 'module',
],
lua: [
'local function', 'if', 'elseif', 'else', 'for', 'while', 'repeat', 'until', 'do', 'function',
'local', 'return', 'break', 'require', 'error',
],
sh: [
'if', 'elif', 'else', 'case', 'for', 'while', 'until', 'function', 'return', 'exit', 'break',
'continue', 'trap', 'source', 'export', 'local', 'set', 'echo',
],
};
const flowChipRegexCache = new Map();
function flowChipRegex(family) {
if (flowChipRegexCache.has(family)) return flowChipRegexCache.get(family);
const words = (FLOW_CHIP_WORDS[family] || []).slice().sort((left, right) => right.length - left.length);
const regex = words.length ? new RegExp('^(' + words.join('|') + ')(?=\\s|[(:{]|$)') : null;
flowChipRegexCache.set(family, regex);
return regex;
}
function flowChipTone(word, lang) {
const profile = flowLangProfile(lang);
const probe = word + ' ';
if (profile.branch && profile.branch.test(probe)) return 'branch';
if (profile.loop && profile.loop.test(probe)) return 'loop';
if (profile.guard && profile.guard.test(probe)) return 'guard';
if (profile.exit && profile.exit.test(probe)) return 'exit';
if ((profile.jumpBreak && profile.jumpBreak.test(probe)) || (profile.jumpContinue && profile.jumpContinue.test(probe))) return 'jump';
if (profile.declare && profile.declare.test(probe)) return 'declare';
if (profile.io && profile.io.test(probe)) return 'io';
if (profile.subroutine && profile.subroutine.test(probe)) return 'subroutine';
return 'plain';
}
function flowLabelChip(label, lang) {
const text = String(label || '');
if (!text) return null;
const regex = flowChipRegex(FLOW_CHIP_FAMILY[lang] || 'brace');
if (!regex) return null;
const core = text.replace(/^[}{)\]\s]+/, '');
const match = regex.exec(core);
if (!match) return null;
return { word: match[1], rest: core.slice(match[1].length), tone: flowChipTone(match[1], lang) };
}
function flowBraceScan(maskedLines) {
const before = new Array(maskedLines.length).fill(0);
const after = new Array(maskedLines.length).fill(0);
const eventsByLine = [];
const stack = [];
let depth = 0;
for (let lineIndex = 0; lineIndex < maskedLines.length; lineIndex += 1) {
before[lineIndex] = depth;
const line = maskedLines[lineIndex];
const events = [];
for (let pos = 0; pos < line.length; pos += 1) {
const ch = line[pos];
if (ch === '{') {
const event = { ch: '{', line: lineIndex + 1, index: lineIndex, pos, depthBefore: depth, depthAfter: depth + 1 };
depth += 1;
stack.push(event);
events.push(event);
} else if (ch === '}') {
depth -= 1;
const event = { ch: '}', line: lineIndex + 1, index: lineIndex, pos, depthBefore: depth + 1, depthAfter: depth };
const open = stack.pop();
if (open) {
open.close = event;
event.open = open;
}
events.push(event);
}
}
after[lineIndex] = depth;
eventsByLine.push(events);
}
return { before, after, eventsByLine };
}
function flowDepthAt(scan, maskedLines, lineIndex, pos) {
let depth = scan.before[lineIndex] || 0;
const line = maskedLines[lineIndex] || '';
for (let i = 0; i < pos; i += 1) {
if (line[i] === '{') depth += 1;
else if (line[i] === '}') depth -= 1;
}
return depth;
}
function flowFindOpenBraceForHeader(maskedLines, scan, startLine, startPos) {
for (let lineIndex = startLine; lineIndex < maskedLines.length; lineIndex += 1) {
const line = maskedLines[lineIndex];
let pos = lineIndex === startLine ? startPos : 0;
while (pos < line.length && /\s/.test(line[pos])) pos += 1;
if (pos >= line.length) continue;
if (line[pos] !== '{') return null;
const events = scan.eventsByLine[lineIndex] || [];
for (const event of events) {
if (event.ch === '{' && event.pos === pos) return event;
}
return null;
}
return null;
}
function flowFindNextNonSpace(maskedLines, startLine, startPos) {
for (let lineIndex = startLine; lineIndex < maskedLines.length; lineIndex += 1) {
const line = maskedLines[lineIndex];
let pos = lineIndex === startLine ? startPos : 0;
while (pos < line.length && /\s/.test(line[pos])) pos += 1;
if (pos < line.length) return { lineIndex, pos };
}
return null;
}
function flowFindMatchingParen(maskedLines, startLine, startPos) {
let depth = 0;
let started = false;
for (let lineIndex = startLine; lineIndex < maskedLines.length; lineIndex += 1) {
const line = maskedLines[lineIndex];
let pos = lineIndex === startLine ? startPos : 0;
for (; pos < line.length; pos += 1) {
const ch = line[pos];
if (ch === '(') {
depth += 1;
started = true;
} else if (ch === ')') {
depth -= 1;
if (started && depth === 0) return { lineIndex, pos };
if (depth < 0) return null;
}
}
if (lineIndex - startLine > 80) return null;
}
return null;
}
function flowLeadingStart(lines, headerLine, lang) {
let start = headerLine;
let cursor = headerLine - 2;
while (cursor >= 0) {
const trimmed = String(lines[cursor] || '').trim();
if (!trimmed) break;
const comment =
trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('#') ||
(lang === 'lua' && trimmed.startsWith('--')) || trimmed.startsWith('@') || trimmed.startsWith('#[');
if (!comment) break;
start = cursor + 1;
cursor -= 1;
}
return start;
}
function flowCleanHeaderText(maskedLine) {
let text = String(maskedLine || '').trim();
text = text.replace(/@[A-Za-z_$][\w$]*(?:\([^)]*\))?\s*/g, '');
return text;
}
function flowHeaderNameFromCallLike(text, ignore) {
const firstParen = text.indexOf('(');
if (firstParen < 0) return '';
const before = text.slice(0, firstParen);
if (before.includes('=')) return '';
if (/^[#]/.test(text)) return '';
const words = before.trim().split(/\s+/);
let last = words[words.length - 1] || '';
last = last.replace(/<.*>$/, '');
if (last.includes('::')) last = last.split('::').pop();
const base = /([A-Za-z_~$][A-Za-z0-9_$~]*)$/.exec(last);
if (!base) return '';
const name = base[1];
if (ignore.has(name)) return '';
return name;
}
function flowFindFunctionHeader(maskedLine, lang, depthBefore, classContext) {
const trimmed = maskedLine.trim();
if (!trimmed) return null;
const ignore = flowCallIgnore(lang);
if (lang === 'js' || lang === 'ts') {
if (depthBefore === 0) {
let match = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)?\s*\(/.exec(trimmed);
if (match) {
if (!match[1] && !/\bdefault\b/.test(trimmed)) return null;
return { name: match[1] || 'default', kind: 'function', arrow: false };
}
match = /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\(|[A-Za-z_$][\w$]*\s*=>)/.exec(trimmed);
if (match) {
const arrow = !/\bfunction\b/.test(trimmed) && /=>/.test(trimmed);
return { name: match[1], kind: arrow ? 'arrow' : 'function', arrow };
}
return null;
}
if (classContext) {
if (/^\s*class\b/.test(trimmed)) return null;
const firstParen = trimmed.indexOf('(');
const beforeParen = firstParen >= 0 ? trimmed.slice(0, firstParen) : '';
if (!beforeParen.includes('=')) {
const match = /^(?:(?:public|private|protected|static|async|get|set|override|abstract|readonly|declare|accessor|final|native)\s+)*\*?\s*#?([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/.exec(trimmed);
if (match) {
return { name: match[1], kind: match[1] === 'constructor' ? 'constructor' : 'method', arrow: false };
}
}
const match = /^(?:(?:public|private|protected|static|readonly|override|declare|abstract)\s+)*#?([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\(|[A-Za-z_$][\w$]*\s*=>)/.exec(trimmed);
if (match) {
const arrow = !/\bfunction\b/.test(trimmed) && /=>/.test(trimmed);
return { name: match[1], kind: arrow ? 'arrow' : 'function', arrow };
}
return null;
}
return null;
}
if (lang === 'go') {
if (depthBefore !== 0) return null;
const match = /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/.exec(trimmed);
if (!match || ignore.has(match[1])) return null;
return { name: match[1], kind: /^func\s+\(/.test(trimmed) ? 'method' : 'function', arrow: false };
}
if (lang === 'rs') {
if (depthBefore !== 0 && !classContext) return null;
const match = /^(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(/.exec(trimmed);
if (!match || ignore.has(match[1])) return null;
return { name: match[1], kind: classContext ? 'method' : 'function', arrow: false };
}
if (lang === 'php') {
if (depthBefore !== 0 && !classContext) return null;
const match = /^(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?\s*([A-Za-z_]\w*)\s*\(/.exec(trimmed);
if (!match || ignore.has(match[1])) return null;
return { name: match[1], kind: classContext ? 'method' : 'function', arrow: false };
}
if (lang === 'sh') {
if (depthBefore !== 0) return null;
let match = /^(?:function\s+)?([A-Za-z_][\w]*)\s*\(\s*\)\s*\{?/.exec(trimmed);
if (match && !ignore.has(match[1])) return { name: match[1], kind: 'function', arrow: false };
match = /^function\s+([A-Za-z_][\w]*)/.exec(trimmed);
if (match && !ignore.has(match[1])) return { name: match[1], kind: 'function', arrow: false };
return null;
}
if (lang === 'java' || lang === 'c') {
if (depthBefore !== 0 && !classContext) return null;
const keyword = /^(?:(?:public|private|protected|static|async|override|mutating|final|open|sealed|suspend|internal|virtual|extern|inline|constexpr|const|unsafe)\s+)*(?:fun|func)\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)\s*\(/.exec(trimmed);
if (keyword && !ignore.has(keyword[1])) return { name: keyword[1], kind: classContext ? 'method' : 'function', arrow: false };
const text = flowCleanHeaderText(trimmed);
if (!text || text.startsWith('#') || text.startsWith('@')) return null;
if (/^(?:class|interface|enum|record|object|struct|union|namespace|trait|impl|type|using|import|package|module|extension|export|const|let|var)\b/.test(text)) return null;
if (/^(?:if|for|foreach|while|switch|catch|else|do|try|finally|synchronized|lock|using)\b/.test(text)) return null;
const name = flowHeaderNameFromCallLike(text, ignore);
if (!name) return null;
if (lang === 'java' && depthBefore === 0) {
if (!/^(?:fun|func)\b/.test(trimmed) && !/^[A-Za-z_$][\w$<>\[\].?\s]*\s+[A-Za-z_]\w*\s*\(/.test(text)) return null;
}
if (!/\(/.test(text)) return null;
return { name, kind: classContext ? 'method' : 'function', arrow: false };
}
return null;
}
function flowFindContainerHeader(maskedLine, lang, path) {
const trimmed = maskedLine.trim();
if (!trimmed) return null;
if (lang === 'js' || lang === 'ts') {
const named = /(?:^|\s)class\s+(?!extends\b|implements\b)([A-Za-z_$][\w$]*)/.exec(trimmed);
if (named) return { name: named[1], kind: 'class' };
if (/(?:^|\s)class(?:\s+extends\b|\s*\{)/.test(trimmed)) {
const assigned = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/.exec(trimmed);
if (assigned) return { name: assigned[1], kind: 'class' };
const base = flowBaseName(path || '').replace(/\.[^.]+$/, '');
return { name: base || 'AnonymousClass', kind: 'class' };
}
return null;
}
if (lang === 'java') {
const match = /(?:^|\s)(class|interface|enum|record|object)\s+([A-Za-z_]\w*)/.exec(trimmed);
return match ? { name: match[2], kind: match[1] } : null;
}
if (lang === 'c') {
const match = /(?:^|\s)(class|struct|union|namespace)\s+([A-Za-z_]\w*)/.exec(trimmed);
return match ? { name: match[2], kind: match[1] } : null;
}
if (lang === 'php') {
const match = /(?:^|\s)(class|interface|trait|enum)\s+([A-Za-z_]\w*)/.exec(trimmed);
return match ? { name: match[2], kind: match[1] } : null;
}
if (lang === 'rs') {
const match = /(?:^|\s)(impl(?:\s*<[^>]*>)?\s+(?:[A-Za-z_]\w*::)*([A-Za-z_]\w*)|trait\s+([A-Za-z_]\w*))/.exec(trimmed);
return match ? { name: match[2] || match[3], kind: match[1].startsWith('impl') ? 'impl' : 'trait' } : null;
}
return null;
}
function flowBuildContainers(maskedLines, scan, lang, path) {
const containers = [];
for (let lineIndex = 0; lineIndex < maskedLines.length; lineIndex += 1) {
const header = flowFindContainerHeader(maskedLines[lineIndex], lang, path);
if (!header) continue;
const baseDepth = scan.before[lineIndex] || 0;
let open = null;
for (const event of scan.eventsByLine[lineIndex] || []) {
if (event.ch === '{' && event.depthBefore === baseDepth) {
open = event;
break;
}
}
if (!open) {
const next = flowFindNextNonSpace(maskedLines, lineIndex, 0);
if (next) {
const lineNext = maskedLines[next.lineIndex] || '';
if (lineNext[next.pos] === '{') {
for (const event of scan.eventsByLine[next.lineIndex] || []) {
if (event.ch === '{' && event.pos === next.pos) {
open = event;
break;
}
}
}
}
}
if (!open || !open.close) continue;
containers.push({
name: header.name,
kind: header.kind || 'class',
headerLine: lineIndex + 1,
baseDepth,
openLine: open.line,
closeLine: open.close.line,
closePos: open.close.pos,
});
}
return containers;
}
function flowContainerAt(containers, lineNumber, depthBefore) {
let found = null;
for (const item of containers) {
if (item.kind === 'namespace') continue;
if (lineNumber > item.headerLine && lineNumber <= item.closeLine && depthBefore === item.baseDepth + 1) {
if (!found || item.baseDepth >= found.baseDepth) found = item;
}
}
return found;
}
function flowFindFunctionBodyOpen(maskedLines, scan, lineIndex, baseDepth, headerPos) {
let fromLine = lineIndex;
let fromPos = headerPos;
const paren = flowFindNextNonSpace(maskedLines, lineIndex, headerPos);
if (paren && (maskedLines[paren.lineIndex] || '')[paren.pos] === '(') {
const close = flowFindMatchingParen(maskedLines, paren.lineIndex, paren.pos);
if (close) {
fromLine = close.lineIndex;
fromPos = close.pos + 1;
}
}
const events = scan.eventsByLine[fromLine] || [];
for (const event of events) {
if (event.ch === '{' && event.pos >= fromPos && event.depthBefore === baseDepth) return event;
}
for (let ahead = fromLine + 1; ahead < Math.min(maskedLines.length, fromLine + 12); ahead += 1) {
const line = maskedLines[ahead];
if (!line.trim()) continue;
if (/;/.test(line) && scan.before[ahead] === baseDepth && !/\{/.test(line)) return null;
for (const event of scan.eventsByLine[ahead] || []) {
if (event.ch === '{' && event.depthBefore === baseDepth) return event;
}
if (scan.before[ahead] === baseDepth && /\S/.test(line) && !/^[\s,)]*$/.test(line) && !/\{/.test(line) && ahead > fromLine + 3) {
return null;
}
}
return null;
}
function flowBodyMaskedText(maskedLines, open, close) {
if (!open || !close) return '';
const parts = [];
if (open.line === close.line) {
parts.push((maskedLines[open.index] || '').slice(open.pos + 1, close.pos));
return parts.join('\n');
}
parts.push((maskedLines[open.index] || '').slice(open.pos + 1));
for (let line = open.index + 1; line < close.index; line += 1) parts.push(maskedLines[line] || '');
parts.push((maskedLines[close.index] || '').slice(0, close.pos));
return parts.join('\n');
}
function flowClassContainerStart(lines, container, lang) {
if (container.startLine !== undefined) return Math.max(1, Math.min(Number(container.startLine) || 1, container.headerLine));
return Math.max(1, flowLeadingStart(lines, container.headerLine, lang));
}
function flowBuildClassNodes(lines, lang, path, rawContainers, nodes) {
const containers = [];
for (const raw of rawContainers || []) {
if (!raw || !raw.name || raw.kind === 'namespace') continue;
const headerLine = Math.max(1, Number(raw.headerLine) || 1);
const endLine = Math.max(headerLine, Number(raw.endLine) || Number(raw.closeLine) || headerLine);
containers.push({
name: String(raw.name),
kind: raw.kind || 'class',
headerLine,
startLine: flowClassContainerStart(lines, Object.assign({ headerLine }, raw), lang),
endLine,
baseDepth: Number(raw.baseDepth) || 0,
});
}
const outermost = containers.filter((candidate) => !containers.some((other) => {
if (other === candidate) return false;
if (other.headerLine > candidate.headerLine || other.endLine < candidate.endLine) return false;
return other.headerLine < candidate.headerLine || other.endLine > candidate.endLine || other.baseDepth < candidate.baseDepth;
}));
outermost.sort((left, right) => left.headerLine - right.headerLine || left.startLine - right.startLine);
const classes = outermost.map((container, index) => ({
id: 'class:' + container.headerLine + ':' + container.name + ':' + index,
kind: 'class',
containerKind: container.kind,
name: container.name,
label: container.name,
path,
headerLine: container.headerLine,
startLine: container.startLine,
endLine: container.endLine,
code: lines.slice(container.startLine - 1, container.endLine).join('\n'),
methodIds: [],
synthetic: false,
}));
for (const node of nodes || []) {
if (!flowIsRealFunctionNode(node)) continue;
let owner = null;
for (const cls of classes) {
if (node.headerLine < cls.startLine || node.headerLine > cls.endLine) continue;
if (!owner || cls.endLine - cls.startLine < owner.endLine - owner.startLine) owner = cls;
}
if (!owner) continue;
node.classId = owner.id;
if (!node.className) node.className = owner.name;
owner.methodIds.push(node.id);
}
return classes;
}
function flowMarkEntryNodes(lines, lang, nodes) {
const profile = flowLangProfile(lang);
for (const node of nodes) {
if (node.kind === 'top') {
node.entry = true;
continue;
}
const header = String(lines[(node.headerLine || 1) - 1] || '').trim();
node.entry = Boolean(
/^(?:main|__main__|_main|Main)$/.test(String(node.name || '')) || (profile.entry && profile.entry.test(header)),
);
}
return nodes;
}
function flowFinalizeFunctionAnalysis(lines, masked, lang, labels, path, nodes, edges, rawContainers) {
const classes = flowBuildClassNodes(lines, lang, path, rawContainers, nodes);
if (!nodes.length && !classes.length) {
const top = flowTopLevelResult(lines, masked, labels, path, lang);
return { nodes: flowMarkEntryNodes(lines, lang, top.nodes), edges: top.edges, classes: top.classes };
}
return { nodes: flowMarkEntryNodes(lines, lang, nodes), edges: edges || [], classes };
}
function flowTopNode(lines, labels, path) {
let last = lines.length;
while (last > 0 && !String(lines[last - 1] || '').trim()) last -= 1;
if (last < 1) last = 1;
return {
id: 'fn:top',
kind: 'top',
name: '@top',
label: labels.top || 'Top-level code',
path,
startLine: 1,
endLine: last,
headerLine: 1,
code: lines.slice(0, last).join('\n'),
calls: [],
synthetic: false,
};
}
const flowIsRealFunctionNode = (node) => node.kind !== 'top' && !node.synthetic;
function flowTopLevelResult(lines, masked, labels, path, lang) {
const top = flowTopNode(lines, labels, path);
top.calls = flowCollectCalls(masked.join('\n'), lang);
return { nodes: [top], edges: [], classes: [] };
}
function flowLinkFunctionNodes(nodes, lang, labels) {
const byName = new Map();
for (const node of nodes) {
if (!flowIsRealFunctionNode(node)) continue;
if (!byName.has(node.name)) byName.set(node.name, []);
byName.get(node.name).push(node);
}
const edges = [];
const seen = new Set();
const selfReceivers = new Set(['this', 'self', 'cls', 'super', 'base']);
const add = (from, to) => {
const key = from.id + '>' + to.id;
if (seen.has(key)) return;
seen.add(key);
const recursive = from.id === to.id;
edges.push({
id: 'call:' + key,
from: from.id,
to: to.id,
kind: 'call',
recursive,
label: recursive ? (labels && labels.recursiveLabel) || 'recursive' : '',
});
};
for (const node of nodes) {
if (!flowIsRealFunctionNode(node)) continue;
for (const call of node.calls || []) {
const candidates = byName.get(call.name) || [];
if (!candidates.length) continue;
let targets = candidates;
const sameClass = candidates.filter((item) => item.className && node.className && item.className === node.className);
const selfLike = !call.dotted || selfReceivers.has(call.receiver) || (node.className && call.receiver === node.className);
if (call.dotted && node.className && !selfLike) continue;
if (call.dotted && sameClass.length && selfLike) targets = sameClass;
else if (call.dotted) {
const methods = candidates.filter((item) => item.kind === 'method' || item.kind === 'constructor');
if (methods.length !== 1) continue;
targets = methods;
} else if (sameClass.length) targets = sameClass;
else if (candidates.length > 1) targets = [candidates[0]];
for (const target of targets) add(node, target);
}
}
return edges;
}
function flowAnalyzeFunctions(lines, lang, labels, path) {
const allLines = lines || [];
const masked = flowMaskedLines(allLines, lang);
if (lang === 'py') return flowAnalyzeFunctionsPython(allLines, masked, labels, path);
if (lang === 'rb' || lang === 'lua') return flowAnalyzeFunctionsEnd(allLines, masked, lang, labels, path);
const scan = flowBraceScan(masked);
const containers = flowBuildContainers(masked, scan, lang, path);
const nodes = [];
const seen = new Set();
for (let lineIndex = 0; lineIndex < masked.length; lineIndex += 1) {
const depthBefore = scan.before[lineIndex] || 0;
const classContext = flowContainerAt(containers, lineIndex + 1, depthBefore);
if (depthBefore > 1 && !classContext) continue;
const header = flowFindFunctionHeader(masked[lineIndex] || '', lang, depthBefore, classContext);
if (!header) continue;
const trimmed = (masked[lineIndex] || '').trim();
if (!header.arrow && trimmed.endsWith(';')) continue;
let arrowTail = '';
if (header.arrow) {
const arrowAt = trimmed.indexOf('=>');
if (arrowAt >= 0) arrowTail = trimmed.slice(arrowAt + 2).trim();
}
let open = null;
if (!arrowTail || arrowTail.startsWith('{')) {
if (header.arrow && !arrowTail) {
const next = flowFindNextNonSpace(masked, lineIndex + 1, 0);
if (next && (masked[next.lineIndex] || '')[next.pos] === '{') {
for (const event of scan.eventsByLine[next.lineIndex] || []) {
if (event.ch === '{' && event.pos === next.pos) {
open = event;
break;
}
}
}
} else {
open = flowFindFunctionBodyOpen(masked, scan, lineIndex, depthBefore, trimmed.indexOf(header.name) + header.name.length);
}
}
let endLine;
let bodyText;
let expression = false;
if (open && open.close) {
endLine = open.close.line;
bodyText = flowBodyMaskedText(masked, open, open.close);
} else if (header.arrow && arrowTail) {
if (!arrowTail || /[,({\\[]$/.test(arrowTail)) continue;
endLine = lineIndex + 1;
bodyText = arrowTail;
expression = true;
} else {
continue;
}
const headerLine = lineIndex + 1;
if (endLine < headerLine) continue;
const codeStart = flowLeadingStart(allLines, headerLine, lang);
const key = headerLine + ':' + header.name;
if (seen.has(key)) continue;
seen.add(key);
const node = {
id: 'fn:' + headerLine + ':' + header.name,
kind: header.kind,
name: header.name,
label: classContext ? classContext.name + '.' + header.name : header.name,
className: classContext ? classContext.name : undefined,
path,
headerLine,
startLine: codeStart,
endLine,
code: allLines.slice(codeStart - 1, endLine).join('\n'),
expression,
calls: flowCollectCalls(bodyText, lang),
synthetic: false,
};
nodes.push(node);
}
return flowFinalizeFunctionAnalysis(allLines, masked, lang, labels, path, nodes, flowLinkFunctionNodes(nodes, lang, labels), containers);
}
function flowAnalyzeFunctionsPython(lines, masked, labels, path) {
const nodes = [];
const defs = [];
const classStack = [];
const classDefs = [];
let lastCodeLine = 0;
const closeDef = (def) => {
if (!def) return;
const endLine = Math.max(def.headerLine, def.lastLine || def.headerLine);
const bodyStart = def.headerLine + 1;
const body = bodyStart <= endLine ? masked.slice(def.headerLine, endLine).join('\n') : '';
nodes.push({
id: 'fn:' + def.headerLine + ':' + def.name,
kind: def.className ? 'method' : 'function',
name: def.name,
label: def.className ? def.className + '.' + def.name : def.name,
className: def.className,
path,
headerLine: def.headerLine,
startLine: def.startLine,
endLine,
code: lines.slice(def.startLine - 1, endLine).join('\n'),
calls: flowCollectCalls(body, 'py'),
synthetic: false,
});
};
for (let index = 0; index < lines.length; index += 1) {
const raw = lines[index];
const maskedLine = masked[index] || '';
const rawTrim = String(raw || '').trim();
const indent = flowIndentOf(raw);
if (!rawTrim) continue;
if (!maskedLine.trim()) {
for (const def of defs) if (indent > def.indent) def.lastLine = index + 1;
for (const cls of classStack) if (indent > cls.indent) cls.lastLine = index + 1;
continue;
}
while (defs.length && defs[defs.length - 1].indent >= indent) closeDef(defs.pop());
while (classStack.length && classStack[classStack.length - 1].indent >= indent) classStack.pop();
for (const cls of classStack) if (indent > cls.indent) cls.lastLine = index + 1;
const trimmed = maskedLine.trim();
let match = /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(trimmed);
if (match) {
const className = classStack.length ? classStack[classStack.length - 1].name : undefined;
const startLine = flowLeadingStart(lines, index + 1, 'py');
const def = { name: match[1], indent, headerLine: index + 1, startLine, lastLine: index + 1, className };
defs.push(def);
continue;
}
match = /^class\s+([A-Za-z_]\w*)/.exec(trimmed);
if (match) {
const cls = { name: match[1], indent, headerLine: index + 1, startLine: flowLeadingStart(lines, index + 1, 'py'), lastLine: index + 1 };
classStack.push(cls);
classDefs.push(cls);
continue;
}
for (const def of defs) if (indent > def.indent) def.lastLine = index + 1;
lastCodeLine = index + 1;
}
while (defs.length) closeDef(defs.pop());
nodes.sort((a, b) => a.headerLine - b.headerLine);
const classContainers = classDefs.map((cls) => ({
name: cls.name,
kind: 'class',
headerLine: cls.headerLine,
startLine: cls.startLine,
endLine: Math.max(cls.headerLine, cls.lastLine || cls.headerLine),
baseDepth: cls.indent,
}));
return flowFinalizeFunctionAnalysis(lines, masked, 'py', labels, path, nodes, flowLinkFunctionNodes(nodes, 'py', labels), classContainers);
}
function flowAnalyzeFunctionsEnd(lines, masked, lang, labels, path) {
const nodes = [];
for (let index = 0; index < lines.length; index += 1) {
const raw = lines[index];
const trimmed = String(raw || '').trim();
if (!trimmed) continue;
let name = '';
if (lang === 'rb') {
const match = /^def\s+(?:self\.)?([A-Za-z_]\w*[!?=]?)/.exec(trimmed);
if (match) name = match[1];
} else {
const match = /^(?:local\s+)?function\s+([A-Za-z_][\w.:]*)\s*\(/.exec(trimmed);
if (match) name = match[1];
}
if (!name) continue;
const indent = flowIndentOf(raw);
let endIndex = lines.length - 1;
for (let scanIndex = index + 1; scanIndex < lines.length; scanIndex += 1) {
const candidate = String(lines[scanIndex] || '');
if (!candidate.trim()) continue;
if (flowIndentOf(candidate) <= indent && /^\s*end\b/.test(candidate)) {
endIndex = scanIndex;
break;
}
}
const startLine = flowLeadingStart(lines, index + 1, lang);
const body = masked.slice(index + 1, endIndex).join('\n');
nodes.push({
id: 'fn:' + (index + 1) + ':' + name,
kind: 'function',
name,
label: name,
path,
headerLine: index + 1,
startLine,
endLine: endIndex + 1,
code: lines.slice(startLine - 1, endIndex + 1).join('\n'),
calls: flowCollectCalls(body, lang),
synthetic: false,
});
}
return flowFinalizeFunctionAnalysis(lines, masked, lang, labels, path, nodes, flowLinkFunctionNodes(nodes, lang, labels), []);
}
function flowImportSpecifiers(lines, lang) {
const specs = [];
const all = [];
const add = (value) => {
const clean = String(value || '').trim();
if (clean && !all.includes(clean)) {
all.push(clean);
specs.push(clean);
}
};
let inGoBlock = false;
for (const raw of lines) {
const line = String(raw || '');
const trimmed = line.trim();
if (!trimmed) continue;
if (/^(?:\/\/|\/\*|\*\/|\*|--)/.test(trimmed)) continue;
if (trimmed.startsWith('#') && lang !== 'c') continue;
if (lang === 'js' || lang === 'ts') {
let match = /^\s*import\s+['"]([^'"]+)['"]/.exec(line);
if (match) add(match[1]);
for (const m of line.matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]/g)) add(m[1]);
for (const m of line.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) add(m[1]);
continue;
}
if (lang === 'py') {
let match = /^\s*from\s+([.A-Za-z_][\w.]*)\s+import\s+(.+)$/.exec(line);
if (match) {
const moduleName = match[1];
if (/^\.+$/.test(moduleName)) {
for (const part of match[2].split(',')) {
const name = part.trim().split(/\s+as\s+/)[0].trim();
if (/^[A-Za-z_]\w*$/.test(name)) add(moduleName + name);
}
} else add(moduleName);
}
match = /^\s*import\s+(.+)$/.exec(line);
if (match) for (const part of match[1].split(',')) add(part.trim().split(/\s+as\s+/)[0].trim());
continue;
}
if (lang === 'go') {
if (/^\s*import\s*\(/.test(line)) {
inGoBlock = true;
continue;
}
if (inGoBlock) {
if (/^\s*\)/.test(line)) {
inGoBlock = false;
continue;
}
const match = /"([^"]+)"/.exec(line);
if (match) add(match[1]);
continue;
}
const match = /^\s*import\s+(?:\w+\s+)?"([^"]+)"/.exec(line);
if (match) add(match[1]);
continue;
}
if (lang === 'rs') {
let match = /^\s*use\s+([^;]+);/.exec(line);
if (match) add(match[1]);
match = /^\s*(?:pub\s+)?mod\s+(\w+)\s*;/.exec(line);
if (match) add('./' + match[1]);
continue;
}
if (lang === 'c') {
const match = /^\s*#include\s*[<"]([^>"]+)[>"]/.exec(line);
if (match) add(match[1]);
continue;
}
if (lang === 'java') {
const match = /^\s*import\s+(?:static\s+)?([^;]+);/.exec(line);
if (match) add(match[1]);
continue;
}
if (lang === 'php') {
for (const m of line.matchAll(/(?:require|include)(?:_once)?\s*\(?\s*['"]([^'"]+)['"]/g)) add(m[1]);
continue;
}
if (lang === 'rb') {
for (const m of line.matchAll(/require(?:_relative)?\s*\(?\s*['"]([^'"]+)['"]/g)) add(m[1]);
continue;
}
if (lang === 'lua') {
for (const m of line.matchAll(/require\s*\(?\s*['"]([^'"]+)['"]/g)) add(m[1]);
continue;
}
if (lang === 'sh') {
const match = /^\s*(?:source|\.)\s+([^\s;]+)/.exec(line);
if (match) add(match[1].replace(/^['"]|['"]$/g, ''));
}
}
return specs;
}
function flowRelativeNormalize(fromPath, specifier) {
const source = flowSlashPath(fromPath);
const dir = source.includes('/') ? source.slice(0, source.lastIndexOf('/')) : '';
const parts = (dir ? dir.split('/') : []).concat(flowSlashPath(specifier).split('/'));
const out = [];
for (const part of parts) {
if (!part || part === '.') continue;
if (part === '..') out.pop();
else out.push(part);
}
return out.join('/');
}
function flowStripExtension(value) {
return String(value || '').replace(/\.(?:[A-Za-z0-9]+)$/i, '');
}
function flowResolveModuleSpecifier(specifier, fromPath, files) {
let clean = String(specifier || '').trim().replace(/\\/g, '/');
if (!clean) return '';
const byRelative = new Map();
const byBase = new Map();
for (const file of files) {
const rel = String(file.path || '');
const noExt = flowStripExtension(rel);
byRelative.set(noExt, rel);
const base = flowStripExtension(rel.split('/').pop());
if (!byBase.has(base)) byBase.set(base, []);
byBase.get(base).push(rel);
}
if (clean.startsWith('.')) {
const rel = flowRelativeNormalize(fromPath, clean);
if (byRelative.has(rel)) return byRelative.get(rel);
if (byRelative.has(rel + '/index')) return byRelative.get(rel + '/index');
const stripped = flowStripExtension(rel);
if (byRelative.has(stripped)) return byRelative.get(stripped);
return '';
}
if (clean.includes('::')) {
const parts = clean.split('::');
const last = flowStripExtension(parts[parts.length - 1]);
const candidates = byBase.get(last) || [];
if (candidates.length === 1) return candidates[0];
}
const base = flowStripExtension(clean.split('/').pop().split('.').pop());
const candidates = byBase.get(base) || [];
if (candidates.length === 1) return candidates[0];
return '';
}
function flowModuleSubset(paths, specifiers, fromPath, limit) {
const all = (paths || []).map((path) => String(path || '')).filter(Boolean);
const total = all.length;
if (total <= (Number(limit) || 0)) return { paths: all, truncated: false, total, kept: total };
const candidates = all.map((path) => ({ path }));
const keep = new Set();
for (const specifier of specifiers || []) {
const hit = flowResolveModuleSpecifier(specifier, fromPath, candidates);
if (hit) keep.add(hit);
}
const kept = all.filter((path) => keep.has(path));
return { paths: kept, truncated: true, total, kept: kept.length };
}
function flowAnalyzeModule(files, activePath, labels) {
const modules = files.map((file) => {
const lines = String(file.text || '').split('\n');
const lang = flowDetectLang(lines, file.path, flowReadLangOverride(file.path)).lang;
const analysis = flowAnalyzeFunctions(lines, lang || 'js', labels, file.path);
return { path: file.path, text: file.text, lang, lines, analysis, imports: flowImportSpecifiers(lines, lang) };
});
const nodes = modules.map((module) => {
const functions = module.analysis.nodes.filter(flowIsRealFunctionNode);
const name = flowBaseName(module.path);
return {
id: 'mod:' + module.path,
kind: 'module',
name,
label: name,
path: module.path,
startLine: 1,
endLine: Math.max(1, module.lines.length),
code: module.text,
functions,
imports: module.imports,
active: module.path === activePath,
synthetic: false,
};
});
const byPath = new Map(nodes.map((node) => [node.path, node]));
const edges = [];
const seen = new Set();
const add = (from, to, kind) => {
if (!from || !to || from === to) return;
const key = from + '>' + to + '>' + kind;
if (seen.has(key)) return;
seen.add(key);
edges.push({ id: 'mod:' + key, from: 'mod:' + from, to: 'mod:' + to, kind });
};
for (const module of modules) {
const source = module.path;
for (const specifier of module.imports) {
const target = flowResolveModuleSpecifier(specifier, source, modules);
if (target && byPath.has(target)) add(source, target, 'import');
}
}
const definitions = new Map();
for (const module of modules) {
for (const fn of module.analysis.nodes) {
if (!flowIsRealFunctionNode(fn)) continue;
if (!definitions.has(fn.name)) definitions.set(fn.name, new Map());
const map = definitions.get(fn.name);
map.set(module.path, true);
}
}
for (const module of modules) {
const imported = new Set();
for (const edge of edges) {
if (edge.from === 'mod:' + module.path) imported.add(edge.to.slice(4));
}
for (const fn of module.analysis.nodes) {
if (!flowIsRealFunctionNode(fn)) continue;
for (const call of fn.calls || []) {
if (call.dotted) continue;
const owners = definitions.get(call.name);
if (!owners) continue;
const others = [...owners.keys()].filter((item) => item !== module.path);
if (!others.length) continue;
let target = '';
if (others.length === 1) target = others[0];
else {
const preferred = others.filter((item) => imported.has(item));
if (preferred.length === 1) target = preferred[0];
}
if (target) add(module.path, target, 'call');
}
}
}
return { nodes, edges };
}
function PdfCanvasDoc(props) {
const { doc, sessionId, onFail } = props;
const [state, setState] = React.useState({ status: 'loading', error: '', pages: 0 });
const [zoom, setZoom] = React.useState(1);
const [markMode, setMarkMode] = React.useState(false);
const [current, setCurrent] = React.useState(1);
const [query, setQuery] = React.useState('');
const [hits, setHits] = React.useState([]);
const [hitIndex, setHitIndex] = React.useState(0);
const [selection, setSelection] = React.useState(null);
const [width, setWidth] = React.useState(760);
const [searching, setSearching] = React.useState(false);
const [searchNote, setSearchNote] = React.useState("");
const [pageSizes, setPageSizes] = React.useState({});
const [baseSize, setBaseSize] = React.useState(null);
const [unlock, setUnlock] = React.useState(null);
const [unlockInput, setUnlockInput] = React.useState("");
const unlockRef = React.useRef(null);
const docRef = React.useRef(null);
const pdfjsRef = React.useRef(null);
const scrollRef = React.useRef(null);
const boxRef = React.useRef(null);
const pageEls = React.useRef(new Map());
const zoomAnchor = React.useRef(null);
const zoomToken = React.useRef(0);
const scrollIntent = React.useRef(0);
const searchToken = React.useRef(0);
const hovered = useHoverMark(doc.path);
const marks = store.marks || [];
const pageMarksFor = (pageNumber) =>
marks.filter(
(mark) => mark.kind === 'region' && mark.norm && sameFile(mark.path, doc.path) && Number(mark.page) === pageNumber,
);
const hoverMark =
hovered && hovered.kind === 'region' && hovered.norm && sameFile(hovered.path, doc.path) ? hovered : null;
React.useEffect(() => {
if (!sessionId) return undefined;
const controller = new AbortController();
let cancelled = false;
let task = null;
setState({ status: 'loading', error: '', pages: 0 });
Promise.all([loadPdfJs(), readBytesFile(sessionId, doc.path, controller.signal)])
.then(async ([pdfjs, bytes]) => {
if (cancelled || !bytes) return;
pdfjsRef.current = pdfjs;
task = pdfjs.getDocument({
cMapUrl: vendorShape === 'prefix' ? VENDOR_PREFIX + 'cmaps/' : undefined,
cMapPacked: vendorShape === 'prefix',
standardFontDataUrl: vendorShape === 'prefix' ? VENDOR_PREFIX + 'standard_fonts/' : undefined,
data: bytes,
isEvalSupported: false,
});
task.onPassword = (updatePassword, reason) => {
if (cancelled) return;
unlockRef.current = updatePassword;
setUnlock({ wrong: reason === 2 });
};
const loaded = await task.promise;
if (cancelled) return;
docRef.current = loaded;
const first = await loaded.getPage(1);
const firstBox = first.getViewport({ scale: 1 });
setBaseSize({ width: firstBox.width, height: firstBox.height });
if (!cancelled) {
(async () => {
const table = { 1: { width: firstBox.width, height: firstBox.height } };
for (let n = 2; n <= loaded.numPages; n += 1) {
if (cancelled) return;
try {
const page = await loaded.getPage(n);
const box = page.getViewport({ scale: 1 });
table[n] = { width: box.width, height: box.height };
} catch (error) {
}
}
if (!cancelled) setPageSizes(table);
})();
}
unlockRef.current = null;
setUnlock(null);
setUnlockInput("");
setState({ status: 'ready', error: '', pages: loaded.numPages });
})
.catch((error) => {
if (cancelled) return;
if (onFail) onFail(errText(error));
else setState({ status: 'failed', error: errText(error), pages: 0 });
});
return () => {
cancelled = true;
controller.abort();
const done = (value) => {
if (value && typeof value.catch === 'function') value.catch(() => {});
};
try {
if (task && typeof task.destroy === 'function') done(task.destroy());
else if (docRef.current && typeof docRef.current.destroy === 'function') done(docRef.current.destroy());
} catch (error) {
}
docRef.current = null;
};
}, [doc.path, sessionId]);
React.useEffect(() => {
const node = boxRef.current;
if (!node) return undefined;
const measure = () => setWidth(Math.max(280, (node.clientWidth || 760) - 48));
measure();
let observer = null;
if (typeof ResizeObserver === 'function') {
observer = makeObserver(ResizeObserver, measure);
observer.observe(node);
} else {
window.addEventListener('resize', measure);
}
return () => {
if (observer) observer.disconnect();
else window.removeEventListener('resize', measure);
};
}, [state.status]);
const registerEl = (pageNumber, node) => {
if (node) pageEls.current.set(pageNumber, node);
else pageEls.current.delete(pageNumber);
};
const scrollToPage = (pageNumber, rect) => {
const scroller = scrollRef.current;
if (!scroller) return;
const centerOf = () => {
const node = pageEls.current.get(pageNumber);
if (!node) return null;
const pageRect = node.getBoundingClientRect();
const viewRect = scroller.getBoundingClientRect();
if (!pageRect.height) return null;
const offset = rect ? rect[1] * pageRect.height : 0;
const height = rect ? Math.max(8, rect[3] * pageRect.height) : pageRect.height;
const absolute = scroller.scrollTop + (pageRect.top - viewRect.top) + offset;
return { absolute, height };
};
const place = () => {
const box = centerOf();
if (!box) return false;
scroller.scrollTop = Math.max(0, box.absolute - (scroller.clientHeight - box.height) / 2);
return true;
};
if (!place()) {
const node = pageEls.current.get(pageNumber);
if (node && node.scrollIntoView) node.scrollIntoView({ block: "center" });
return;
}
zoomToken.current += 1;
const intent = scrollIntent.current + 1;
scrollIntent.current = intent;
window.requestAnimationFrame(() => {
if (scrollIntent.current === intent) place();
});
window.setTimeout(() => {
if (scrollIntent.current === intent) place();
}, 140);
};
React.useEffect(() => {
const node = scrollRef.current;
if (!node) return undefined;
let token = 0;
let pendingFactor = 1;
let frame = 0;
let anchor = null;
const applyZoom = () => {
frame = 0;
const factor = pendingFactor;
pendingFactor = 1;
if (factor !== 1) {
setZoom((z) => Math.min(4, Math.max(0.4, Math.round(z * factor * 100) / 100)));
}
if (!anchor) return;
const mine = token;
const until = Date.now() + 240;
const tick = () => {
if (mine !== token) return;
const target = scrollRef.current;
if (!target) return;
target.scrollTop = Math.max(0, anchor.ratio * target.scrollHeight - anchor.offset);
if (Date.now() < until) window.requestAnimationFrame(tick);
};
window.requestAnimationFrame(tick);
};
const onWheel = (event) => {
if (!event.ctrlKey && !event.metaKey) return;
event.preventDefault();
const node = scrollRef.current;
if (!node) return;
if (!frame) {
const rect = node.getBoundingClientRect();
anchor = {
ratio: (event.clientY - rect.top + node.scrollTop) / Math.max(1, node.scrollHeight),
offset: event.clientY - rect.top,
};
token += 1;
}
pendingFactor *= event.deltaY < 0 ? 1.1 : 1 / 1.1;
if (!frame) frame = window.requestAnimationFrame(applyZoom);
};
node.addEventListener("wheel", onWheel, { passive: false });
return () => {
token += 1;
if (frame) {
window.cancelAnimationFrame(frame);
frame = 0;
}
node.removeEventListener("wheel", onWheel);
};
}, []);
React.useEffect(() => {
if (!hoverMark || state.status !== "ready") return;
scrollToPage(Number(hoverMark.page) || 1, hoverMark.rect);
}, [hoverMark ? hoverMark.id : "", state.status]);
const onVisible = (pageNumber, ratio) => {
if (ratio > 0.35) setCurrent((now) => (now === pageNumber ? now : pageNumber));
};
const search = async () => {
const pdf = docRef.current;
const term = query.trim();
if (!pdf || !term) {
setHits([]);
setHitIndex(0);
return;
}
const token = searchToken.current + 1;
searchToken.current = token;
setSearchNote("");
setSearching(true);
const needle = term.toLowerCase();
const found = [];
let textChars = 0;
try {
for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
if (searchToken.current !== token) return;
if (pageNumber % 20 === 0) await new Promise((done) => setTimeout(done, 0));
const content = await textContentOf(pdf, pageNumber);
const page = await pdf.getPage(pageNumber);
const viewport = page.getViewport({ scale: 1 });
const Util = pdfjsRef.current && pdfjsRef.current.Util;
if (!Util) break;
let joined = "";
let previousRight = null;
let previousTop = null;
const pieces = [];
for (const item of content.items || []) {
if (!item || typeof item.str !== "string") continue;
const transform = Util.transform(viewport.transform, item.transform);
const height = Math.hypot(transform[2], transform[3]);
if (!height) continue;
const width = Math.max(1, (Number(item.width) || 0) * viewport.scale);
const left = transform[4];
const top = transform[5] - height;
if (previousRight !== null && Math.abs(top - previousTop) < height * 0.6 && left - previousRight > 1) {
joined += " ";
}
pieces.push({ start: joined.length, end: joined.length + item.str.length, left, top, width, height, length: item.str.length });
family: (content.styles && content.styles[item.fontName] && content.styles[item.fontName].fontFamily) || "",
joined += item.str;
previousRight = left + width;
previousTop = top;
}
textChars += joined.length;
if (!joined) continue;
const measureCtx2 = document.createElement("canvas").getContext("2d");
for (const piece of pieces) {
const cumulative = [0];
let running = 0;
if (measureCtx2) measureCtx2.font = Math.max(4, piece.height) + "px " + (piece.family || MEASURE_FONT);
for (const ch of piece.str) {
running += measureCtx2 ? measureCtx2.measureText(ch).width : 1;
cumulative.push(running);
}
piece.cumulative = cumulative;
piece.cumTotal = running;
}
const haystack = joined.toLowerCase();
let at = haystack.indexOf(needle);
while (at >= 0) {
const to = at + term.length;
const rects = [];
for (const piece of pieces) {
if (piece.end <= at || piece.start >= to) continue;
const from = Math.max(at, piece.start) - piece.start;
const tail = Math.min(to, piece.end) - piece.start;
const total = piece.cumTotal > 0 ? piece.cumTotal : Math.max(1, piece.length);
const a = piece.cumTotal > 0 ? piece.cumulative[from] / total : from / Math.max(1, piece.length);
const b = piece.cumTotal > 0 ? piece.cumulative[tail] / total : tail / Math.max(1, piece.length);
rects.push([
(piece.left + piece.width * a) / viewport.width,
piece.top / viewport.height,
Math.max(piece.width * (b - a), 2) / viewport.width,
piece.height / viewport.height,
]);
}
if (rects.length) {
found.push({
page: pageNumber,
index: found.length,
text: joined.slice(at, to),
rects,
rect: rects[0],
});
}
at = haystack.indexOf(needle, to);
}
}
if (searchToken.current !== token) return;
if (!found.length) {
setSearchNote(
textChars === 0
? t('这个 PDF 没有可搜索的文本层（可能是扫描件），需要 OCR 才能检索')
: t('没有找到「{term}」', { term }),
);
} else {
setSearchNote("");
}
setHits(found);
setHitIndex(0);
if (found.length) scrollToPage(found[0].page, found[0].rect || (found[0].rects && found[0].rects[0]));
} finally {
if (searchToken.current === token) setSearching(false);
}
};
const submitPassword = () => {
const update = unlockRef.current;
if (!update) return;
const value = unlockInput;
setUnlockInput("");
setUnlock({ wrong: false, waiting: true });
update(value);
};
const gotoHit = (next) => {
if (!hits.length) return;
const index = (next + hits.length) % hits.length;
setHitIndex(index);
const hit = hits[index];
scrollToPage(hit.page, hit.rect || (hit.rects && hit.rects[0]));
};
const onRegion = (pageNumber, rect) => {
addMark({
kind: 'region',
path: doc.path,
page: pageNumber,
norm: true,
rect: rect.map((value) => Math.round(value * 10000) / 10000),
quote: t('第 {page} 页区域', { page: pageNumber }),
});
};
const onSelect = (pageNumber, rect, bands, text) => {
setSelection({ page: pageNumber, rect, bands, text });
};
const markSelection = () => {
if (!selection) return;
addMark({
kind: 'region',
path: doc.path,
page: selection.page,
bands: selection.bands,
norm: true,
text: true,
rect: selection.rect.map((value) => Math.round(value * 10000) / 10000),
quote: selection.text,
});
setSelection(null);
};
if (state.status === 'failed') {
return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法渲染该 PDF')), h('div', null, state.error));
}
const pages = state.pages || 0;
const pdf = docRef.current;
const pagesOfHits = new Map();
for (const hit of hits) {
if (!pagesOfHits.has(hit.page)) pagesOfHits.set(hit.page, []);
pagesOfHits.get(hit.page).push(hit);
}
const activeHit = hits[hitIndex] || null;
return h(
'div',
{ className: 'dshcv-docwrap dshcv-pdfdocwrap', style: { minHeight: 0 } },
h(
'div',
{ className: 'dshcv-tools' },
h('span', { className: 'dshcv-msg' }, t('第 {current} / {pages} 页', { current, pages: pages || '…' })),
h('button', { type: 'button', className: 'dshcv-btn', title: t('缩小（Ctrl+滚轮）'), onClick: () => setZoom((z) => Math.max(0.4, Math.round((z - 0.1) * 100) / 100)) }, '−'),
h('button', { type: 'button', className: 'dshcv-btn', title: t('放大（Ctrl+滚轮）'), onClick: () => setZoom((z) => Math.min(4, Math.round((z + 0.1) * 100) / 100)) }, '+'),
h('input', {
type: 'search',
className: 'dshcv-searchinput',
placeholder: t('搜索全文…'),
value: query,
onChange: (event) => {
const value = event.target.value;
setQuery(value);
if (!value.trim()) {
setHits([]);
setHitIndex(0);
}
},
onKeyDown: (event) => {
if (event.key !== 'Enter') return;
event.preventDefault();
search();
},
style: { width: '150px' },
}),
h('button', { type: 'button', className: 'dshcv-btn', disabled: searching, onClick: search }, searching ? t('搜索中…') : t('搜索')),
hits.length
? h(
'span',
{ className: 'dshcv-msg' },
t('{count} 处 · 第 {index} 处', { count: hits.length, index: hitIndex + 1 }),
h('button', { type: 'button', className: 'dshcv-btn', onClick: () => gotoHit(hitIndex - 1) }, t('上一个')),
h('button', { type: 'button', className: 'dshcv-btn', onClick: () => gotoHit(hitIndex + 1) }, t('下一个')),
)
: null,
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': 'primary',
onClick: () =>
addMark({ kind: 'spot', path: doc.path, label: t('第 {page} 页', { page: current }), quote: '', page: current }),
},
t('标记此页'),
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': markMode ? 'primary' : 'quiet',
'aria-pressed': markMode,
title: markMode ? t('退出框选') : t('在页面上拖出一块区域并标注'),
onClick: () => setMarkMode((on) => !on),
},
markMode ? t('退出框选') : t('框选标注'),
),
selection
? h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': 'primary',
title: t('把选中的文字标注下来（引用原文）'),
onClick: markSelection,
},
t('标注选中文字'),
)
: null,
),
searchNote ? h('div', { className: 'dshcv-pdfnote' }, searchNote) : null,
unlock
? h(
'div',
{ className: 'dshcv-pdfunlock' },
h('div', { className: 'dshcv-pdfunlocktitle' }, t('该 PDF 已加密，请输入打开密码')),
h('input', {
type: 'password',
className: 'dshcv-searchinput',
placeholder: unlock.wrong ? t('密码错误，请重试') : t('密码'),
value: unlockInput,
onChange: (event) => setUnlockInput(event.target.value),
onKeyDown: (event) => {
if (event.key !== 'Enter') return;
event.preventDefault();
submitPassword();
},
}),
h('button', { type: 'button', className: 'dshcv-btn', 'data-kind': 'primary', onClick: submitPassword }, unlock.waiting ? '验证中…' : '打开'),
)
: null,
h(
'div',
{ className: 'dshcv-pdfmain' },
h(
'div',
{ className: 'dshcv-pdfthumbs' },
pages
? Array.from({ length: pages }, (item, index) =>
h(PdfThumb, {
key: index + 1,
pdf,
pageNumber: index + 1,
current: current === index + 1,
width: 104,
onPick: scrollToPage,
}),
)
: null,
),
h(
'div',
{ className: 'dshcv-pdfpages', ref: scrollRef },
h(
'div',
{ className: 'dshcv-pdfcolumn', ref: boxRef },
pages
? Array.from({ length: pages }, (item, index) => {
const pageNumber = index + 1;
const hit = activeHit && activeHit.page === pageNumber ? activeHit : null;
return h(PdfPage, {
key: pageNumber,
pdf,
pdfjs: pdfjsRef.current,
pageNumber,
scale: zoom,
baseSize: pageSizes[pageNumber] || baseSize,
markMode,
onRegion,
onSelect,
onClear: (pageNumber) => setSelection((now) => (now && now.page === pageNumber ? null : now)),
onVisible,
registerEl,
pageHits: pagesOfHits.get(pageNumber) || [],
activeHit: hit,
pageMarks: pageMarksFor(pageNumber),
hoverBands:
hoverMark && Number(hoverMark.page) === pageNumber && Array.isArray(hoverMark.bands)
? hoverMark.bands
: null,
hoverRect:
hoverMark && Number(hoverMark.page) === pageNumber && Array.isArray(hoverMark.rect)
? hoverMark.rect
: null,
});
})
: h('div', { className: 'dshcv-empty' }, h('div', null, t('读取中…'))),
),
),
),
markMode
? h('div', { className: 'dshcv-msg', style: { paddingTop: 4 } }, t('拖出一块区域即可标注；坐标按页面计算'))
: null,
);
}
function flowPatternText(text) {
const value = String(text || '').trim();
const unquoted = value.replace(/^(['"`])([\s\S]*)\1$/, '$2').trim();
return (unquoted || value).slice(0, 24);
}
function flowClauseWord(block) {
if (!block) return '';
const match = /^[A-Za-z_][\w]*(?:\s+[A-Za-z_][\w]*)?/.exec(String(block.text || '').trim());
if (match) {
const words = match[0].split(/\s+/);
if (words[0] === 'else' && words[1] === 'if') return 'else if';
return words[0];
}
return block.kind === 'elif' ? 'elif' : '';
}
function flowBlockRoot(block) {
return block.parentId || block.id;
}
function flowIndentBlocks(lines, masked) {
const blocks = [];
for (let index = 0; index < masked.length; index += 1) {
const raw = lines[index];
if (!String(raw || '').trim()) continue;
const trimmed = (masked[index] || '').trim();
let kind = '';
if (/^(?:if|elif)\b/.test(trimmed)) kind = trimmed.startsWith('elif') ? 'elif' : 'if';
else if (/^else\s*:/.test(trimmed)) kind = 'else';
else if (/^(?:for|while)\b/.test(trimmed)) kind = 'loop';
else if (/^try\s*:/.test(trimmed)) kind = 'try';
else if (/^except\b/.test(trimmed)) kind = 'except';
else if (/^finally\s*:/.test(trimmed)) kind = 'finally';
else if (/^match\b/.test(trimmed)) kind = 'match';
else if (/^case\b/.test(trimmed)) kind = 'case';
if (!kind) continue;
if (!trimmed.endsWith(':')) continue;
const indent = flowIndentOf(raw);
let bodyStart = 0;
let after = 0;
let last = 0;
for (let j = index + 1; j < lines.length; j += 1) {
if (!String(lines[j] || '').trim()) continue;
const indentJ = flowIndentOf(lines[j]);
if (indentJ > indent) {
if (!bodyStart) bodyStart = j + 1;
last = j + 1;
} else {
after = j + 1;
break;
}
}
if (!bodyStart) continue;
blocks.push({
id: 'b' + (index + 1),
kind,
python: true,
headerLine: index + 1,
headerPos: 0,
baseDepth: indent,
bodyStartLine: bodyStart,
bodyEndLine: last,
afterLine: after,
closeLine: last,
closePos: Infinity,
pattern: kind === 'case' ? flowPatternText(String(raw).trim().slice(4, -1)) : '',
});
}
return blocks;
}
function flowLineBlocks(lines, masked, lang, byLine) {
if (lang === 'py') return flowIndentBlocks(lines, masked);
if (lang === 'rb' || lang === 'lua' || lang === 'sh') return flowKeywordBlocks(lines, masked, lang, byLine);
const blocks = [];
const scan = flowBraceScan(masked);
const re = /\b(else\s+if|elseif|elif|if|else|for|foreach|while|switch|select|match|case|default|try|catch|finally|do)\b/g;
for (let lineIndex = 0; lineIndex < masked.length; lineIndex += 1) {
const line = masked[lineIndex] || '';
re.lastIndex = 0;
let match;
while ((match = re.exec(line))) {
const beforeChar = match.index > 0 ? line[match.index - 1] : '';
if (beforeChar === '.') continue;
const keyword = match[1].replace(/\s+/g, ' ');
let kind = '';
if (keyword === 'else if' || keyword === 'elseif' || keyword === 'elif') kind = 'elif';
else if (keyword === 'if') kind = 'if';
else if (keyword === 'else') kind = 'else';
else if (keyword === 'for' || keyword === 'foreach' || keyword === 'while') kind = 'loop';
else if (keyword === 'switch') kind = 'switch';
else if (keyword === 'select' && lang === 'go') kind = 'switch';
else if (keyword === 'match' && lang === 'rs') kind = 'match';
else if (keyword === 'try' || keyword === 'catch' || keyword === 'finally') kind = keyword;
else if (keyword === 'case' || keyword === 'default') kind = 'case';
else continue;
const baseDepth = flowDepthAt(scan, masked, lineIndex, match.index);
let cursor = match.index + match[0].length;
let endPos = cursor;
let braceLine = lineIndex;
let bracePos = cursor;
if (kind === 'case') {
const rest = line.slice(cursor);
const colon = rest.indexOf(':');
if (colon === -1) continue;
const owner = blocks.filter((block) => block.kind === 'switch' && block.headerLine <= lineIndex + 1 && block.closeLine >= lineIndex + 1).pop();
if (!owner) continue;
if (byLine && !byLine.has(lineIndex + 1)) continue;
const rawRest = String(lines[lineIndex] || '').slice(cursor);
blocks.push({
id: 'b' + (lineIndex + 1),
parentId: owner.id,
kind: 'case',
headerLine: lineIndex + 1,
headerPos: match.index,
baseDepth,
openLine: lineIndex,
closeLine: owner.closeLine,
closePos: owner.closePos,
afterLine: owner.afterLine,
pattern: keyword === 'default' ? 'default' : flowPatternText(rawRest.slice(0, colon)),
python: false,
text: line,
});
continue;
}
const loose = lang === 'go' || kind === 'match';
if (kind === 'if' || kind === 'elif' || kind === 'loop' || kind === 'switch' || kind === 'catch') {
const nextChar = flowFindNextNonSpace(masked, lineIndex, cursor);
if (!nextChar) continue;
if ((masked[nextChar.lineIndex] || '')[nextChar.pos] === '(') {
const closeParen = flowFindMatchingParen(masked, nextChar.lineIndex, nextChar.pos);
if (!closeParen) continue;
cursor = closeParen.pos + 1;
endPos = cursor;
braceLine = closeParen.lineIndex;
bracePos = cursor;
} else if (!loose) {
continue;
}
}
let brace = null;
if (loose) {
for (let ahead = lineIndex; ahead < Math.min(masked.length, lineIndex + 3); ahead += 1) {
for (const event of scan.eventsByLine[ahead] || []) {
if (event.ch === '{' && event.pos >= (ahead === lineIndex ? cursor : 0) && event.depthBefore === baseDepth) {
brace = event;
break;
}
}
if (brace) break;
}
} else {
brace = flowFindOpenBraceForHeader(masked, scan, braceLine, bracePos);
}
if (!brace || !brace.close) {
if (kind !== 'if' && kind !== 'elif' && kind !== 'loop') continue;
const rest = (masked[lineIndex] || '').slice(endPos).trim();
if (!rest || rest.startsWith('{') || /^[;)}\]]*$/.test(rest)) continue;
if (byLine && !byLine.has(lineIndex + 1)) continue;
blocks.push({
id: 'b' + (lineIndex + 1),
kind,
singleLine: true,
headerLine: lineIndex + 1,
headerPos: match.index,
baseDepth,
openLine: lineIndex,
closeLine: lineIndex,
closePos: (masked[lineIndex] || '').length,
afterLine: 0,
python: false,
text: line,
});
continue;
}
if (byLine && !byLine.has(lineIndex + 1)) continue;
const afterLine = (() => {
for (let j = brace.close.line; j < masked.length; j += 1) {
const ln = j + 1;
if (byLine && byLine.has(ln) && ln > brace.close.line) return ln;
}
return 0;
})();
blocks.push({
id: 'b' + (lineIndex + 1),
kind,
headerLine: lineIndex + 1,
headerPos: match.index,
baseDepth,
openLine: brace.line,
closeLine: brace.close.line,
closePos: brace.close.pos,
afterLine,
python: false,
text: line,
});
}
}
for (const owner of blocks.filter((block) => block.kind === 'match')) {
for (let lineIndex = owner.headerLine; lineIndex < owner.closeLine - 1; lineIndex += 1) {
const line = masked[lineIndex] || '';
const arrow = line.indexOf('=>');
if (arrow < 0) continue;
if (flowDepthAt(scan, masked, lineIndex, 0) !== owner.baseDepth + 1) continue;
const headerLine = lineIndex + 1;
if (byLine && !byLine.has(headerLine)) continue;
blocks.push({
id: 'b' + headerLine,
parentId: owner.id,
kind: 'case',
headerLine,
headerPos: 0,
baseDepth: owner.baseDepth + 1,
openLine: lineIndex,
closeLine: owner.closeLine,
closePos: owner.closePos,
afterLine: owner.afterLine,
pattern: flowPatternText(String(lines[lineIndex] || '').slice(0, arrow)),
python: false,
text: line,
});
}
}
return blocks;
}
function flowLoopTailLine(loop, blocks, groupNodes, byLine) {
const bodyEnd = loop.closeLine || loop.bodyEndLine || 0;
const span = (block) => block.closeLine || block.bodyEndLine || block.headerLine;
const nested = blocks.filter(
(block) => block !== loop && !block.singleLine && byLine.has(block.headerLine) && block.headerLine > loop.headerLine && span(block) <= bodyEnd,
);
const inside = (line) => nested.some((block) => line >= block.headerLine && line <= span(block));
let tail = 0;
for (const node of groupNodes) {
if (node.line > loop.headerLine && node.line <= bodyEnd && !inside(node.line)) tail = Math.max(tail, node.line);
}
return tail;
}
function flowExtraEdges(ctx) {
const { groupNodes, blocks, labels, endNode, addEdge, removeEdge, byLine, nextLineAfter, lastLineBefore, firstNodeAfter } = ctx;
const dispatchBlocks = blocks.filter((block) => block.kind === 'switch' || block.kind === 'match');
const ownerOf = (line, limit) =>
dispatchBlocks
.filter((block) => block.headerLine < line && line <= (limit || block.closeLine || 0))
.sort((left, right) => right.headerLine - left.headerLine)[0] || null;
const casesOf = (owner) =>
blocks
.filter((block) => block.kind === 'case' && block.parentId === owner.id)
.sort((left, right) => left.headerLine - right.headerLine);
for (const node of groupNodes) {
if (!node.fallthrough) continue;
const owner = ownerOf(node.line);
if (!owner) continue;
const nextCase = casesOf(owner).find((block) => block.headerLine > node.line);
const target = nextCase ? byLine.get(nextCase.headerLine) : null;
if (!target || target.id === node.id) continue;
const following = byLine.get(nextLineAfter(node.line));
if (following) removeEdge(node.id, following.id);
addEdge(node.id, target.id, 'case', labels.fallthroughLabel || 'fallthrough');
}
for (const node of groupNodes) {
if (!node.earlyReturn || node.id === endNode.id) continue;
addEdge(node.id, endNode.id, 'early', labels.earlyLabel || 'error return');
}
for (const node of groupNodes) {
if (!node.shortCircuit) continue;
const next = firstNodeAfter(node.line);
if (!next || next.id === node.id) continue;
const trueEdge = addEdge(node.id, next.id, 'true', labels.trueLabel || 'yes');
if (trueEdge) trueEdge.kind = 'true';
addEdge(node.id, next.id, 'false', labels.falseLabel || 'no');
}
for (const owner of blocks.filter((block) => block.noFallthrough && byLine.has(block.headerLine))) {
const cases = casesOf(owner);
const exit = (owner.afterLine && byLine.get(owner.afterLine)) || firstNodeAfter(owner.closeLine || owner.headerLine) || endNode;
for (let index = 0; index < cases.length; index += 1) {
const boundary = cases[index + 1] ? cases[index + 1].headerLine : owner.closeLine || 0;
const bodyLastLine = boundary ? lastLineBefore(boundary) : 0;
const bodyLast = bodyLastLine > cases[index].headerLine ? byLine.get(bodyLastLine) : null;
if (!bodyLast || bodyLast.terminal || bodyLast.jump) continue;
const following = byLine.get(nextLineAfter(bodyLast.line));
if (!following || !cases[index + 1] || following.line !== cases[index + 1].headerLine) continue;
const carried = ctx.edgeList().filter((edge) => edge.from === bodyLast.id && edge.to === following.id);
removeEdge(bodyLast.id, following.id);
if (!exit || exit.id === bodyLast.id) continue;
if (!carried.length) addEdge(bodyLast.id, exit.id, 'flow');
for (const edge of carried) addEdge(bodyLast.id, exit.id, edge.kind, edge.label);
}
}
const nodeLines = new Map(groupNodes.map((node) => [node.id, node.line]));
for (const loop of blocks.filter((block) => block.kind === 'loop' && !block.singleLine && byLine.has(block.headerLine))) {
const header = byLine.get(loop.headerLine);
if (!header) continue;
const bodyEnd = loop.closeLine || loop.bodyEndLine || 0;
const isRepeat = Boolean(loop.repeatUntil);
const target = isRepeat ? byLine.get(loop.closeLine) : header;
if (!target) continue;
const pending = [];
for (const edge of ctx.edgeList()) {
if (edge.kind !== 'flow' && edge.kind !== 'true' && edge.kind !== 'false') continue;
const fromLine = nodeLines.get(edge.from);
const toLine = nodeLines.get(edge.to);
if (!fromLine || !toLine) continue;
if (fromLine <= loop.headerLine || fromLine > bodyEnd) continue;
if (isRepeat && fromLine === loop.closeLine) continue;
if (toLine <= bodyEnd) continue;
pending.push(edge);
}
for (const edge of pending) {
const label = isRepeat ? '' : edge.label || labels.loopLabel || 'loop';
removeEdge(edge.from, edge.to);
addEdge(edge.from, target.id, isRepeat ? 'flow' : 'loop', label);
}
}
}
function flowLineLabel(text, max) {
const clean = String(text || '').trim();
const limit = max || 120;
if (clean.length <= limit) return clean;
return clean.slice(0, Math.max(1, limit - 1)) + '…';
}
function flowLineDepths(real) {
const indents = [...new Set(real.map((node) => flowIndentOf(node.code)))].sort((left, right) => left - right);
const levelOf = new Map(indents.map((value, index) => [value, index]));
for (const node of real) node.depth = levelOf.get(flowIndentOf(node.code)) || 0;
}
function flowCollapsedGroupNode(group, path) {
return {
id: 'flow:group:' + group.id,
kind: 'group',
label: group.title,
path,
group: group.id,
synthetic: true,
interactive: false,
terminal: false,
collapsed: true,
line: group.startLine,
startLine: group.startLine,
endLine: group.endLine,
depth: 0,
};
}
function flowDepthRails(group, nodes) {
if (!group || !Array.isArray(nodes)) return [];
const inside = nodes.filter((node) => node.group === group.id && !node.synthetic && node.depth > 0);
if (!inside.length) return [];
const firstX = inside.reduce((min, node) => Math.min(min, node.x), Infinity);
const maxDepth = inside.reduce((max, node) => Math.max(max, node.depth), 0);
const rails = [];
for (let depth = 1; depth <= maxDepth; depth += 1) {
const x = group.x + 6 + (depth - 1) * 5;
if (x > firstX - 6) break;
const atDepth = inside.filter((node) => node.depth >= depth);
const top = atDepth.reduce((min, node) => Math.min(min, node.y), Infinity);
const bottom = atDepth.reduce((max, node) => Math.max(max, node.y + node.h), -Infinity);
rails.push({ depth, x, y: top, h: Math.max(1, bottom - top) });
}
return rails;
}
function flowLineGroups(real, lines, lang, labels, path) {
const units = flowAnalyzeFunctions(lines, lang, labels, path).nodes
.filter((node) => node.kind !== 'top' && !node.synthetic)
.map((node) => {
const startLine = Math.max(1, Number(node.startLine) || Number(node.headerLine) || 1);
const endLine = Math.max(startLine, Number(node.endLine) || Number(node.headerLine) || startLine);
return { id: node.id, title: node.label || node.name || '', startLine, endLine, span: endLine - startLine };
})
.sort((left, right) => left.span - right.span || left.startLine - right.startLine);
const byOwner = new Map();
const topLevel = [];
for (const node of real) {
const owner = units.find((unit) => node.line >= unit.startLine && node.line <= unit.endLine);
if (!owner) {
topLevel.push(node);
continue;
}
if (!byOwner.has(owner.id)) {
byOwner.set(owner.id, { id: owner.id, title: owner.title, startLine: owner.startLine, endLine: owner.endLine, nodes: [] });
}
byOwner.get(owner.id).nodes.push(node);
}
const groups = [];
if (topLevel.length) {
groups.push({
id: 'top',
title: labels.top || 'Top-level code',
startLine: topLevel[0].line,
endLine: topLevel[topLevel.length - 1].line,
nodes: topLevel,
});
}
for (const group of byOwner.values()) groups.push(group);
groups.sort((left, right) => left.nodes[0].line - right.nodes[0].line);
return groups;
}
const FLOW_KEYWORD_RULES = {
rb: {
open: /^(?:def|class|module|if|unless|case|while|until|for|begin)\b/,
doBlock: /\bdo\s*(?:\|[^|]*\|)?\s*$/,
clause: /^(?:elsif|else|when|rescue|ensure)\b/,
closes: (text) => (text.match(/(?:^|\s)end\b/g) || []).length,
until: null,
},
lua: {
open: /^(?:local\s+function|function|if|for|while|repeat|do)\b/,
doBlock: null,
clause: /^(?:elseif|else)\b/,
closes: (text) => (text.match(/(?:^|\s)end\b/g) || []).length,
until: /^until\b/,
},
sh: {
open: /^(?:if|for|while|until|case)\b/,
doBlock: null,
clause: /^(?:elif|else)\b/,
closes: (text) => (/^(?:fi|done|esac)\b/.test(text) ? 1 : 0),
until: null,
},
};
function flowKeywordKind(lang, word) {
if (lang === 'rb') {
if (word === 'def' || word === 'class' || word === 'module') return 'subroutine';
if (word === 'if' || word === 'unless') return 'if';
if (word === 'case') return 'switch';
if (word === 'while' || word === 'until' || word === 'for' || word === 'do') return 'loop';
if (word === 'begin') return 'try';
if (word === 'elsif') return 'elif';
if (word === 'else') return 'else';
if (word === 'when') return 'case';
if (word === 'rescue') return 'rescue';
if (word === 'ensure') return 'ensure';
return '';
}
if (lang === 'lua') {
if (word === 'function') return 'subroutine';
if (word === 'if') return 'if';
if (word === 'for' || word === 'while' || word === 'repeat') return 'loop';
if (word === 'do') return 'block';
if (word === 'elseif') return 'elif';
if (word === 'else') return 'else';
return '';
}
if (word === 'if') return 'if';
if (word === 'for' || word === 'while' || word === 'until') return 'loop';
if (word === 'case') return 'switch';
if (word === 'elif') return 'elif';
if (word === 'else') return 'else';
return '';
}
function flowKeywordPattern(lang, rawTrimmed, word) {
if (lang === 'rb' && word === 'when') {
const match = /^when\s+(.+?)(?:\s+then)?\s*$/.exec(rawTrimmed);
return match ? flowPatternText(match[1]) : '';
}
if (lang === 'sh') {
const match = /^([^()]*)\)\s*(?:;;)?\s*$/.exec(rawTrimmed);
return match ? flowPatternText(match[1]) : '';
}
return '';
}
function flowKeywordBlocks(lines, masked, lang, byLine) {
const rules = FLOW_KEYWORD_RULES[lang];
if (!rules) return [];
const blocks = [];
const stack = [];
const record = (block) => {
if (byLine && !byLine.has(block.headerLine)) return null;
blocks.push(block);
return block;
};
const closeTop = (lineNumber) => {
const block = stack.pop();
if (!block) return;
block.closeLine = lineNumber;
block.closePos = 0;
block.afterLine = lineNumber + 1;
let bodyEnd = lineNumber - 1;
while (bodyEnd > block.headerLine && !String(lines[bodyEnd - 1] || '').trim()) bodyEnd -= 1;
block.bodyEndLine = bodyEnd;
for (const clause of block.clauses) {
clause.closeLine = block.closeLine;
clause.closePos = block.closePos;
clause.afterLine = block.afterLine;
clause.bodyEndLine = block.bodyEndLine;
}
};
for (let index = 0; index < masked.length; index += 1) {
const rawTrimmed = String(lines[index] || '').trim();
const maskedLine = String(masked[index] || '');
const trimmed = maskedLine.trim();
if (!trimmed) continue;
const lineNumber = index + 1;
const depth = stack.length;
const top = stack[stack.length - 1] || null;
const openMatch = rules.open.exec(trimmed);
const doBlock = !openMatch && Boolean(rules.doBlock && rules.doBlock.test(trimmed));
const opens = openMatch || doBlock ? 1 : 0;
const closes = rules.closes(trimmed);
const untilClose = Boolean(rules.until && top && top.repeatUntil && rules.until.test(trimmed));
const clauseMatch = !opens && !closes && !untilClose && rules.clause ? rules.clause.exec(trimmed) : null;
const word = openMatch ? openMatch[0].trim().split(/\s+/).pop() : doBlock ? 'do' : '';
const kind = opens ? flowKeywordKind(lang, word) : '';
const inSwitch = Boolean(top && top.kind === 'switch');
if (!opens && !closes && !untilClose && !clauseMatch && inSwitch && lang === 'sh') {
const pattern = flowKeywordPattern('sh', rawTrimmed, '');
if (pattern) {
const arm = record({
id: 'b' + lineNumber,
parentId: top.id,
kind: 'case',
headerLine: lineNumber,
headerPos: 0,
baseDepth: depth,
bodyStartLine: lineNumber + 1,
bodyEndLine: 0,
closeLine: 0,
closePos: 0,
afterLine: 0,
pattern,
python: false,
text: trimmed,
});
if (arm) top.clauses.push(arm);
continue;
}
}
if (clauseMatch && top) {
const clauseWord = clauseMatch[0].trim().split(/\s+/)[0];
const asArm = inSwitch && clauseWord === 'else';
const clause = record({
id: 'b' + lineNumber,
parentId: top.id,
kind: asArm ? 'case' : flowKeywordKind(lang, clauseWord),
headerLine: lineNumber,
headerPos: 0,
baseDepth: depth,
bodyStartLine: lineNumber + 1,
bodyEndLine: 0,
closeLine: 0,
closePos: 0,
afterLine: 0,
pattern: asArm ? 'else' : flowKeywordPattern(lang, rawTrimmed, clauseWord),
python: false,
text: trimmed,
});
if (clause) top.clauses.push(clause);
continue;
}
if (opens && closes) {
record({
id: 'b' + lineNumber,
kind,
singleLine: true,
headerLine: lineNumber,
headerPos: 0,
baseDepth: depth,
bodyStartLine: lineNumber,
bodyEndLine: lineNumber,
closeLine: lineNumber,
closePos: maskedLine.length,
afterLine: 0,
pattern: '',
python: false,
text: trimmed,
});
for (let extra = closes - opens; extra > 0; extra -= 1) closeTop(lineNumber);
continue;
}
for (let count = closes + (untilClose ? 1 : 0); count > 0; count -= 1) closeTop(lineNumber);
if (opens) {
const block = {
id: 'b' + lineNumber,
kind,
headerLine: lineNumber,
headerPos: 0,
baseDepth: depth,
bodyStartLine: lineNumber + 1,
bodyEndLine: 0,
closeLine: 0,
closePos: 0,
afterLine: 0,
pattern: '',
python: false,
text: trimmed,
clauses: [],
repeatUntil: lang === 'lua' && word === 'repeat',
noFallthrough: kind === 'switch',
};
stack.push(block);
record(block);
}
}
while (stack.length) closeTop(masked.length + 1);
return blocks;
}
function flowLineClassify(trimmedMasked, lang) {
if (!trimmedMasked) return 'process';
const profile = flowLangProfile(lang);
if (profile.scaffold && profile.scaffold.test(trimmedMasked.replace(/\s/g, ''))) return 'scaffold';
const core = trimmedMasked.replace(/^[}{)\]\s]+/, '');
if (!core) return 'connector';
const hit = (pattern) => Boolean(pattern && pattern.test(core));
if (hit(profile.branch) || hit(profile.loop)) return 'decision';
if (hit(profile.guard)) return 'guard';
if (hit(profile.exit)) return 'terminal';
if (hit(profile.jumpBreak) || hit(profile.jumpContinue)) return 'jump';
if (hit(profile.declare)) return 'declare';
if (hit(profile.io)) return 'io';
if (hit(profile.subroutine)) return 'subroutine';
return 'process';
}
function flowLineGroupEdges(groupNodes, blocks, labels, startNode, endNode) {
const byLine = new Map(groupNodes.map((node) => [node.line, node]));
const linesSorted = groupNodes.map((node) => node.line);
const nextLineAfter = (line) => {
for (const candidate of linesSorted) if (candidate > line) return candidate;
return 0;
};
const lastLineBefore = (line) => {
let found = 0;
for (const candidate of linesSorted) if (candidate < line) found = candidate;
return found;
};
const firstNodeAfter = (line) => byLine.get(nextLineAfter(line)) || endNode;
const edgeMap = new Map();
const pairFirst = new Map();
const pairCount = new Map();
const addEdge = (from, to, kind, label) => {
if (!from || !to || from === to) return null;
const pair = from + '>' + to;
const wanted = kind || 'flow';
const existing = pairFirst.get(pair);
const plain = existing && existing.kind === 'flow' && !existing.label;
const same = existing && existing.kind === wanted && (existing.label || '') === (label || '');
if (existing && (plain || same)) {
if (label) existing.label = label;
if (kind === 'loop' || kind === 'false' || kind === 'jump' || kind === 'case') existing.kind = kind;
return existing;
}
const order = pairCount.get(pair) || 0;
pairCount.set(pair, order + 1);
const edge = { id: order ? 'e:' + pair + '#' + order : 'e:' + pair, from, to, kind: wanted, label: label || '', order };
edgeMap.set(edge.id, edge);
if (!pairFirst.has(pair)) pairFirst.set(pair, edge);
return edge;
};
const removeEdge = (from, to) => {
const pair = from + '>' + to;
let droppedFirst = false;
for (const [id, edge] of [...edgeMap.entries()]) {
if (edge.from !== from || edge.to !== to) continue;
edgeMap.delete(id);
if (pairFirst.get(pair) === edge) droppedFirst = true;
}
if (!droppedFirst) return;
const next = [...edgeMap.values()].find((edge) => edge.from === from && edge.to === to);
if (next) pairFirst.set(pair, next);
else pairFirst.delete(pair);
};
for (let index = 0; index < groupNodes.length; index += 1) {
const node = groupNodes[index];
if (node.terminal) addEdge(node.id, endNode.id, 'flow');
else if (node.jump) continue;
else if (index + 1 < groupNodes.length) addEdge(node.id, groupNodes[index + 1].id, 'flow');
}
addEdge(startNode.id, groupNodes[0].id, 'flow');
for (const block of blocks) {
if (!block.singleLine || !byLine.has(block.headerLine)) continue;
const headerNode = byLine.get(block.headerLine);
const next = firstNodeAfter(block.headerLine);
if (!headerNode || !next || next.id === headerNode.id) continue;
const trueEdge = addEdge(headerNode.id, next.id, 'true', labels.trueLabel || 'yes');
if (trueEdge) trueEdge.kind = 'true';
addEdge(headerNode.id, next.id, 'false', labels.falseLabel || 'no');
}
const dispatchHeaders = blocks.filter((block) => (block.kind === 'switch' || block.kind === 'match') && byLine.has(block.headerLine));
for (const block of dispatchHeaders) {
const headerNode = byLine.get(block.headerLine);
if (!headerNode) continue;
const candidates = blocks
.filter((candidate) => candidate.kind === 'case' && candidate.headerLine > block.headerLine)
.sort((left, right) => left.headerLine - right.headerLine);
const cases = [];
if (block.python) {
for (const candidate of candidates) {
if (candidate.parentId && candidate.parentId !== block.id) continue;
if (candidate.headerLine > (block.bodyEndLine || block.closeLine || 0)) break;
if (candidate.baseDepth <= block.baseDepth) break;
cases.push(candidate);
}
} else {
for (const candidate of candidates) {
if (candidate.parentId && candidate.parentId !== block.id) continue;
if (candidate.headerLine > (block.closeLine || 0)) break;
cases.push(candidate);
}
}
for (const caseBlock of cases) {
const caseNode = byLine.get(caseBlock.headerLine);
if (caseNode && caseNode.id !== headerNode.id) addEdge(headerNode.id, caseNode.id, 'case', caseBlock.pattern || '');
}
}
const chainHeaders = blocks.filter(
(block) =>
!block.singleLine &&
(block.kind === 'if' || block.kind === 'elif' || block.kind === 'try' || FLOW_CHAIN_TAIL_KINDS.has(block.kind)) &&
byLine.has(block.headerLine),
);
const consumed = new Set();
const loopHeaders = blocks.filter((block) => block.kind === 'loop' && !block.singleLine && byLine.has(block.headerLine));
for (const header of chainHeaders) {
if (FLOW_CHAIN_TAIL_KINDS.has(header.kind) || consumed.has(header)) continue;
const chain = [header];
consumed.add(header);
let current = header;
for (let guard = 0; guard < 64; guard += 1) {
const next = chainHeaders.find((candidate) => {
if (candidate === current || consumed.has(candidate)) return false;
if (!flowChainFollows(current, candidate)) return false;
if (candidate.parentId || current.parentId) return flowBlockRoot(candidate) === flowBlockRoot(current);
if (candidate.python) return candidate.headerLine === current.afterLine;
if (candidate.headerLine === current.closeLine && candidate.headerPos > current.closePos) return true;
return candidate.headerLine === current.afterLine;
});
if (!next) break;
chain.push(next);
consumed.add(next);
current = next;
}
const chainEndLine = current.afterLine;
const chainEnd = chainEndLine ? (byLine.get(chainEndLine) || firstNodeAfter(current.closeLine || current.afterLine - 1)) : endNode;
const finallyBlock = chain.find((item) => item.kind === 'finally' || item.kind === 'ensure') || null;
const finallyNode = finallyBlock ? byLine.get(finallyBlock.headerLine) || null : null;
for (let chainIndex = 0; chainIndex < chain.length; chainIndex += 1) {
const block = chain[chainIndex];
const headerNode = byLine.get(block.headerLine);
const bodyStart = firstNodeAfter(block.headerLine);
const nextBranch = chain[chainIndex + 1] || null;
const falseTarget = nextBranch ? (byLine.get(nextBranch.headerLine) || firstNodeAfter(nextBranch.headerLine)) : chainEnd;
if (!FLOW_CHAIN_TAIL_KINDS.has(block.kind)) {
const isGuard = block.kind === 'try';
if (bodyStart.id !== headerNode.id) {
const trueEdge = addEdge(headerNode.id, bodyStart.id, 'flow', isGuard ? '' : labels.trueLabel || 'yes');
if (trueEdge) trueEdge.kind = 'true';
}
if (falseTarget && falseTarget.id !== headerNode.id && falseTarget.id !== bodyStart.id) {
const clause = nextBranch && nextBranch.kind === 'elif' ? flowClauseWord(nextBranch) : '';
const base = isGuard ? labels.errorLabel || 'error' : labels.falseLabel || 'no';
addEdge(headerNode.id, falseTarget.id, 'false', clause ? base + ' → ' + clause : base);
}
}
const boundaryLine = nextBranch ? nextBranch.headerLine : (chainEndLine || 0);
const bodyLastLine = boundaryLine
? lastLineBefore(boundaryLine)
: (block.afterLine ? lastLineBefore(block.afterLine) : (linesSorted.length ? linesSorted[linesSorted.length - 1] : 0));
const bodyLast = bodyLastLine > block.headerLine ? byLine.get(bodyLastLine) : null;
const fallTarget = finallyNode && block.headerLine < finallyBlock.headerLine ? finallyNode : chainEnd;
if (bodyLast && fallTarget && bodyLast.id !== fallTarget.id && bodyLast.id !== headerNode.id) {
if (nextBranch && byLine.has(nextBranch.headerLine)) {
const nextAfterBody = nextLineAfter(bodyLast.line);
const nextNode = byLine.get(nextAfterBody);
if (nextNode && nextAfterBody === nextBranch.headerLine && nextNode.id !== fallTarget.id) removeEdge(bodyLast.id, nextNode.id);
}
if (!bodyLast.terminal && !bodyLast.jump) addEdge(bodyLast.id, fallTarget.id, 'flow');
}
}
}
for (const block of loopHeaders) {
const headerNode = byLine.get(block.headerLine);
const bodyStart = firstNodeAfter(block.headerLine);
if (block.repeatUntil) {
const untilNode = byLine.get(block.closeLine);
const exitNode = block.afterLine ? byLine.get(block.afterLine) || firstNodeAfter(block.closeLine || block.headerLine) : endNode;
if (bodyStart.id !== headerNode.id) addEdge(headerNode.id, bodyStart.id, 'flow');
if (untilNode && untilNode.id !== headerNode.id) {
if (exitNode && exitNode.id !== untilNode.id) {
const trueEdge = addEdge(untilNode.id, exitNode.id, 'true', labels.trueLabel || 'yes');
if (trueEdge) trueEdge.kind = 'true';
}
addEdge(untilNode.id, headerNode.id, 'loop', labels.falseLabel || 'no');
}
continue;
}
const loopElse = block.python
? blocks.find((candidate) => candidate.kind === 'else' && candidate.headerLine === block.afterLine && candidate.baseDepth === block.baseDepth && byLine.has(candidate.headerLine))
: null;
const exitNode = block.afterLine ? (byLine.get(block.afterLine) || firstNodeAfter(block.closeLine || block.headerLine)) : endNode;
if (bodyStart.id !== headerNode.id) {
const trueEdge = addEdge(headerNode.id, bodyStart.id, 'flow', labels.trueLabel || 'yes');
if (trueEdge) trueEdge.kind = 'true';
}
if (exitNode && exitNode.id !== headerNode.id && exitNode.id !== bodyStart.id) {
addEdge(headerNode.id, exitNode.id, 'false', loopElse ? labels.loopElseLabel || 'loop else' : labels.falseLabel || 'no');
}
const bodyLastLine = flowLoopTailLine(block, blocks, groupNodes, byLine);
const bodyLast = bodyLastLine > block.headerLine ? byLine.get(bodyLastLine) : null;
if (bodyLast) {
const nextAfter = nextLineAfter(bodyLast.line);
if (nextAfter && (!block.afterLine || nextAfter === block.afterLine)) {
removeEdge(bodyLast.id, byLine.get(nextAfter) ? byLine.get(nextAfter).id : '');
}
if (bodyLast.id !== headerNode.id && !bodyLast.jump) addEdge(bodyLast.id, headerNode.id, 'loop', labels.loopLabel || 'loop');
}
}
for (const node of groupNodes) {
if (!node.jump) continue;
let enclosing = blocks
.filter((block) => (block.kind === 'loop' || block.kind === 'switch') && block.headerLine < node.line && node.line <= (block.closeLine || block.bodyEndLine || 0))
.sort((left, right) => right.headerLine - left.headerLine);
if (node.jumpLabel) {
const marked = enclosing.filter((block) => new RegExp('(?:^|\\s)' + node.jumpLabel + '\\s*:').test(block.text || ''));
if (marked.length) enclosing = marked;
}
const nearestLoop = enclosing.find((block) => block.kind === 'loop');
let target = null;
if (node.jump === 'continue') target = nearestLoop ? byLine.get(nearestLoop.headerLine) || null : null;
else if (enclosing.length) {
const block = enclosing[0];
target = (block.afterLine && byLine.get(block.afterLine)) || firstNodeAfter(block.closeLine || block.headerLine);
}
if (!target) target = endNode;
if (target.id !== node.id) {
addEdge(node.id, target.id, 'jump', node.jump === 'continue' ? labels.continueLabel || 'continue' : labels.breakLabel || 'break');
}
if (node.jumpModifier) {
const following = byLine.get(nextLineAfter(node.line));
if (following && following.id !== node.id) addEdge(node.id, following.id, 'false', labels.falseLabel || 'no');
}
}
flowExtraEdges({
groupNodes,
blocks,
labels,
endNode,
addEdge,
removeEdge,
byLine,
nextLineAfter,
lastLineBefore,
firstNodeAfter,
edgeList: () => [...edgeMap.values()],
});
for (const node of groupNodes) {
let hasOut = false;
for (const edge of edgeMap.values()) {
if (edge.from === node.id) {
hasOut = true;
break;
}
}
if (!hasOut) addEdge(node.id, endNode.id, 'flow');
}
return [...edgeMap.values()];
}
function flowLineFlowParts(lines, lang, labels, path, options) {
const opts = options || {};
const collapsedGroups = new Set(opts.collapsedGroups || []);
const masked = flowMaskedLines(lines, lang);
const codeOnly = flowCommentMaskedLines(lines, lang);
const profile = flowLangProfile(lang);
const real = [];
const notes = [];
for (let index = 0; index < lines.length; index += 1) {
const raw = String(lines[index] || '');
const trimmed = raw.trim();
if (!trimmed) continue;
if (!String(codeOnly[index] || '').trim()) {
notes.push(trimmed);
continue;
}
const maskedLine = String(masked[index] || '');
const kind = flowLineClassify(maskedLine.trim(), lang);
if (kind === 'scaffold') continue;
const core = maskedLine.trim().replace(/^[}{)\]\s]+/, '');
real.push({
id: 'ln:' + (index + 1),
kind,
line: index + 1,
index,
label: flowLineLabel(trimmed, 200),
text: trimmed,
code: raw,
note: notes.join('\n'),
entry: Boolean(profile.entry && profile.entry.test(core)),
jump: kind === 'jump' ? (profile.jumpContinue && profile.jumpContinue.test(core) ? 'continue' : 'break') : '',
jumpLabel: kind === 'jump' ? ((/^(?:break|continue)\s+([A-Za-z_$][\w$]*)/.exec(core) || [])[1] || '') : '',
jumpModifier: kind === 'jump' && /^(?:break|continue|next|redo|retry)\b[\s\S]*\b(?:if|unless)\b/.test(core),
fallthrough: Boolean(profile.fallthrough && profile.fallthrough.test(core)),
earlyReturn: Boolean(profile.earlyReturn && profile.earlyReturn.test(core)),
shortCircuit: Boolean(profile.shortCircuit && profile.shortCircuit.test(core)),
path,
startLine: index + 1,
endLine: index + 1,
terminal: kind === 'terminal',
synthetic: false,
});
notes.length = 0;
}
if (!real.length) return { steps: [], result: () => ({ nodes: [], edges: [], groups: [] }) };
flowLineDepths(real);
const allByLine = new Map(real.map((node) => [node.line, node]));
const blocks = flowLineBlocks(lines, masked, lang, allByLine);
const groups = flowLineGroups(real, lines, lang, labels, path);
const multi = groups.length > 1;
const nodes = [];
const edges = [];
const steps = groups.map((group, groupIndex) => () => {
if (collapsedGroups.has(group.id)) {
nodes.push(flowCollapsedGroupNode(group, path));
return;
}
const startNode = {
id: multi ? 'flow:start:' + (groupIndex + 1) : 'flow:start',
kind: 'start',
label: labels.start || 'Start',
path,
synthetic: true,
interactive: false,
terminal: false,
group: group.id,
};
const endNode = {
id: multi ? 'flow:end:' + (groupIndex + 1) : 'flow:end',
kind: 'end',
label: labels.end || 'End',
path,
synthetic: true,
interactive: false,
terminal: false,
group: group.id,
};
const groupNodes = group.nodes.map((node) => Object.assign({}, node, { group: group.id }));
nodes.push(startNode, ...groupNodes, endNode);
edges.push(...flowLineGroupEdges(groupNodes, blocks, labels, startNode, endNode));
});
return {
steps,
result: () => ({
nodes,
edges,
groups: groups.map((group) => ({
id: group.id,
title: group.title,
startLine: group.startLine,
endLine: group.endLine,
nodeCount: group.nodes.length,
collapsed: collapsedGroups.has(group.id),
})),
depthRails: lang === 'py',
}),
};
}
function flowLineFlow(lines, lang, labels, path, options) {
const job = flowLineFlowParts(lines, lang, labels, path, options);
for (const step of job.steps) step();
return job.result();
}
const FLOW_CLASS_PAD_X = 16;
const FLOW_CLASS_PAD_TOP = 46;
const FLOW_CLASS_PAD_BOTTOM = 18;
const FLOW_CLASS_COLLAPSED_HEIGHT = 58;
function flowClassMethodLabel(node, cls) {
const full = String(node.label || node.name || '');
const prefix = cls.name + '.';
if (node.className === cls.name && full.startsWith(prefix)) return full.slice(prefix.length) || node.name || full;
return full;
}
function flowShiftInnerEdge(edge, dx, dy) {
const points = (edge.points || []).map((point) => ({ x: point.x + dx, y: point.y + dy }));
return Object.assign({}, edge, {
points,
d: flowRoundedPath(points, 10),
labelX: (edge.labelX || 0) + dx,
labelY: (edge.labelY || 0) + dy,
bbox: [edge.bbox[0] + dx, edge.bbox[1] + dy, edge.bbox[2] + dx, edge.bbox[3] + dy],
});
}
function flowBuildClassLayout(analysis, labels, direction, options) {
const opts = options || {};
const collapsed = opts.collapsed || {};
const prepared = (analysis.nodes || []).map((node) => Object.assign({}, node, { subtitle: flowNodeSubtitle(node, labels) }));
const byId = new Map(prepared.map((node) => [node.id, node]));
const classes = (analysis.classes || []).slice().sort((left, right) => left.headerLine - right.headerLine || String(left.id).localeCompare(String(right.id)));
const classEntries = [];
const frameNodes = [];
for (const cls of classes) {
const isCollapsed = Boolean(collapsed[cls.id]);
const methods = prepared
.filter((node) => node.classId === cls.id)
.map((node) => Object.assign({}, node, { label: flowClassMethodLabel(node, cls) }));
const methodIds = new Set(methods.map((node) => node.id));
const internalEdges = (analysis.edges || [])
.filter((edge) => methodIds.has(edge.from) && methodIds.has(edge.to))
.map((edge) => Object.assign({}, edge));
let innerLayout = null;
if (!isCollapsed && methods.length) {
innerLayout = flowLayout(methods, internalEdges, { direction: 'TB', maxRowWidth: 920, effort: opts.effort });
}
const count = methods.length;
const headerWidth = flowEstimateTextWidth(cls.label, 13) + 170;
let width;
let height;
let offsetX = 0;
if (isCollapsed) {
width = Math.min(300, Math.max(190, headerWidth - 40));
height = FLOW_CLASS_COLLAPSED_HEIGHT;
} else if (innerLayout && innerLayout.nodes.length) {
width = Math.max(220, headerWidth, innerLayout.width + FLOW_CLASS_PAD_X * 2);
height = FLOW_CLASS_PAD_TOP + innerLayout.height + FLOW_CLASS_PAD_BOTTOM;
offsetX = (width - innerLayout.width) / 2;
} else {
width = Math.max(220, headerWidth);
height = FLOW_CLASS_PAD_TOP + FLOW_CLASS_PAD_BOTTOM;
}
const frameNode = {
id: cls.id,
kind: 'class',
containerKind: cls.containerKind || 'class',
name: cls.name,
label: cls.label,
className: cls.name,
path: cls.path,
headerLine: cls.headerLine,
startLine: cls.startLine,
endLine: cls.endLine,
code: cls.code,
w: Math.ceil(width),
h: Math.ceil(height),
classInfo: { memberCount: count, collapsed: isCollapsed },
synthetic: false,
};
frameNodes.push(frameNode);
classEntries.push({ cls, frameNode, methods, innerLayout, innerOffsetX: offsetX });
}
const rootNodes = frameNodes.concat(prepared.filter((node) => !node.classId).map((node) => Object.assign({}, node)));
rootNodes.sort((left, right) => (left.headerLine || 0) - (right.headerLine || 0) || String(left.id).localeCompare(String(right.id)));
const rootIds = new Set(rootNodes.map((node) => node.id));
const outerEdges = new Map();
const addOuter = (from, to, kind) => {
if (!rootIds.has(from) || !rootIds.has(to)) return;
const key = from + '>' + to;
if (outerEdges.has(key)) return;
outerEdges.set(key, { id: 'hier:' + key, from, to, kind: kind || 'call' });
};
for (const edge of analysis.edges || []) {
const fromNode = byId.get(edge.from);
const toNode = byId.get(edge.to);
if (!fromNode || !toNode) continue;
if (fromNode.classId && fromNode.classId === toNode.classId) continue;
addOuter(fromNode.classId || edge.from, toNode.classId || edge.to, edge.kind || 'call');
}
const classByName = new Map(classes.map((cls) => [cls.name, cls]));
for (const node of prepared) {
const owner = node.classId || node.id;
for (const call of node.calls || []) {
if (call.dotted) continue;
const cls = classByName.get(call.name);
if (cls && owner !== cls.id) addOuter(owner, cls.id, 'call');
}
}
const outerLayout = flowLayout(rootNodes, [...outerEdges.values()], { direction: direction === 'TB' ? 'TB' : 'LR', effort: opts.effort });
const placedById = new Map(outerLayout.nodes.map((node) => [node.id, node]));
const nodes = outerLayout.nodes.slice();
const edges = outerLayout.edges.slice();
const classMeta = [];
for (const entry of classEntries) {
const frame = placedById.get(entry.frameNode.id);
if (!frame) continue;
const baseX = frame.x + entry.innerOffsetX;
const baseY = frame.y + FLOW_CLASS_PAD_TOP;
if (entry.innerLayout) {
for (const method of entry.innerLayout.nodes) {
nodes.push(Object.assign({}, method, { x: method.x + baseX, y: method.y + baseY, classId: entry.cls.id, parentClass: entry.cls.id }));
}
for (const edge of entry.innerLayout.edges) edges.push(flowShiftInnerEdge(edge, baseX, baseY));
}
classMeta.push({
id: entry.cls.id,
name: entry.cls.name,
kind: entry.cls.containerKind || 'class',
x: frame.x,
y: frame.y,
w: frame.w,
h: frame.h,
collapsed: Boolean(entry.frameNode.classInfo && entry.frameNode.classInfo.collapsed),
memberCount: entry.methods.length,
});
}
return {
nodes,
edges,
width: outerLayout.width,
height: outerLayout.height,
direction: outerLayout.direction,
groups: [],
classes: classMeta,
effort: outerLayout.effort,
fitKey: opts.fitKey || null,
};
}
function flowLayoutComponent(comp, layer, validEdges, backEdges, direction, metrics, byId, effortOverride) {
const compIds = new Set(comp.map((node) => node.id));
const compEdges = validEdges.filter((edge) => compIds.has(edge.from) && compIds.has(edge.to));
const layers = new Map();
const items = [];
const realItems = new Map();
for (const node of comp) {
const item = { id: node.id, real: true, node, layer: layer.get(node.id) || 0, index: node.index, w: node.w, h: node.h, cross: 0, main: 0 };
items.push(item);
realItems.set(node.id, item);
if (!layers.has(item.layer)) layers.set(item.layer, []);
layers.get(item.layer).push(item);
}
const edgeInfo = new Map();
for (const edge of compEdges) {
const fromItem = realItems.get(edge.from);
const toItem = realItems.get(edge.to);
const self = edge.from === edge.to;
const back = !self && (backEdges.has(edge.id) || toItem.layer <= fromItem.layer);
const info = { back, self, dummies: [], lane: 0 };
edge.back = back;
edge.self = self;
if (!self && !back) {
for (let key = fromItem.layer + 1; key < toItem.layer; key += 1) {
const dummy = {
id: '__d:' + edge.id + ':' + key,
real: false,
layer: key,
index: 1e9 + (edge.index || 0),
order: edge.index || 0,
w: direction === 'TB' ? metrics.dummyCross : metrics.dummyMain,
h: direction === 'TB' ? metrics.dummyMain : metrics.dummyCross,
cross: 0,
main: 0,
};
items.push(dummy);
info.dummies.push(dummy);
if (!layers.has(key)) layers.set(key, []);
layers.get(key).push(dummy);
}
}
edgeInfo.set(edge.id, info);
}
const itemsById = new Map(items.map((item) => [item.id, item]));
const layerKeys = [...layers.keys()].sort((left, right) => left - right);
const prevLinks = new Map(items.map((item) => [item.id, []]));
const nextLinks = new Map(items.map((item) => [item.id, []]));
const link = (from, to) => {
nextLinks.get(from.id).push(to);
prevLinks.get(to.id).push(from);
};
for (const edge of compEdges) {
const info = edgeInfo.get(edge.id);
if (info.back || info.self) continue;
let previous = realItems.get(edge.from);
for (const dummy of info.dummies) {
link(previous, dummy);
previous = dummy;
}
link(previous, realItems.get(edge.to));
}
const entryRank = (item) => (item.real && item.node && item.node.entry ? 0 : 1);
const positions = new Map();
for (const key of layerKeys) layers.get(key).sort((left, right) => entryRank(left) - entryRank(right) || left.index - right.index || left.order - right.order);
const assignPositions = () => {
for (const key of layerKeys) layers.get(key).forEach((item, index) => positions.set(item.id, index));
};
assignPositions();
const barycentre = (item, neighbours) => {
const near = neighbours.get(item.id);
if (!near.length) return positions.get(item.id);
let sum = 0;
let count = 0;
for (const other of near) {
const position = positions.get(other.id);
if (position === undefined) continue;
sum += position;
count += 1;
}
return count ? sum / count : positions.get(item.id);
};
const sortLayer = (key, neighbours) => {
const group = layers.get(key).slice();
group.sort((left, right) => entryRank(left) - entryRank(right) || barycentre(left, neighbours) - barycentre(right, neighbours) || (positions.get(left.id) || 0) - (positions.get(right.id) || 0));
layers.set(key, group);
group.forEach((item, index) => positions.set(item.id, index));
};
const crossingCount = () => {
let total = 0;
for (let index = 1; index < layerKeys.length; index += 1) {
const previous = layers.get(layerKeys[index - 1]);
const currentPositions = new Map(layers.get(layerKeys[index]).map((item, position) => [item.id, position]));
const links = [];
previous.forEach((item, position) => {
for (const next of nextLinks.get(item.id)) {
const target = currentPositions.get(next.id);
if (target !== undefined) links.push([position, target]);
}
});
for (let a = 0; a < links.length; a += 1) {
for (let b = a + 1; b < links.length; b += 1) {
if (links[a][0] < links[b][0] && links[a][1] > links[b][1]) total += 1;
}
}
}
return total;
};
const snapshot = () => new Map(layerKeys.map((key) => [key, layers.get(key).map((item) => item.id)]));
const effort = flowLayoutEffort(comp.length, effortOverride);
let best = { count: effort.crossings ? crossingCount() : 0, order: snapshot() };
for (let iteration = 0; iteration < effort.sweeps; iteration += 1) {
for (let index = 1; index < layerKeys.length; index += 1) sortLayer(layerKeys[index], prevLinks);
for (let index = layerKeys.length - 2; index >= 0; index -= 1) sortLayer(layerKeys[index], nextLinks);
const total = effort.crossings ? crossingCount() : 0;
if (!effort.crossings || total < best.count) best = { count: total, order: snapshot() };
}
for (const key of layerKeys) layers.set(key, best.order.get(key).map((id) => itemsById.get(id)));
assignPositions();
const crossSize = (item) => (direction === 'TB' ? item.w : item.h);
const mainSize = (item) => (direction === 'TB' ? item.h : item.w);
const initialCross = new Map();
for (const key of layerKeys) {
const group = layers.get(key);
const total = group.reduce((sum, item) => sum + crossSize(item), 0) + metrics.crossGap * Math.max(0, group.length - 1);
let cursor = -total / 2;
for (const item of group) {
const size = crossSize(item);
initialCross.set(item.id, cursor + size / 2);
cursor += size + metrics.crossGap;
}
}
const centers = new Map();
for (let layerIndex = 0; layerIndex < layerKeys.length; layerIndex += 1) {
const key = layerKeys[layerIndex];
const group = layers.get(key);
const desired = group.map((item) => {
if (layerIndex === 0) return initialCross.get(item.id);
const parents = prevLinks.get(item.id).filter((other) => other.layer === layerKeys[layerIndex - 1]);
if (!parents.length) return initialCross.get(item.id);
let sum = 0;
for (const parent of parents) sum += centers.get(parent.id);
return sum / parents.length;
});
const actual = [];
let previousCenter = null;
for (let index = 0; index < group.length; index += 1) {
const item = group[index];
let center = desired[index];
if (previousCenter !== null) {
center = Math.max(center, previousCenter + crossSize(group[index - 1]) / 2 + metrics.crossGap + crossSize(item) / 2);
}
actual.push(center);
previousCenter = center;
}
const shift = desired.reduce((sum, value, index) => sum + value - actual[index], 0) / group.length;
group.forEach((item, index) => centers.set(item.id, actual[index] + shift));
}
const ports = flowPortAssignments(compEdges, byId, layer, direction);
const layerIndexByKey = new Map(layerKeys.map((key, index) => [key, index]));
const FLOW_TOP_GAP = '__top';
const gapBefore = (key) => {
const index = layerIndexByKey.get(key);
return index === undefined || index === 0 ? FLOW_TOP_GAP : layerKeys[index - 1];
};
const gapKeys = { out: (key) => (direction === 'TB' ? key : gapBefore(key)), in: (key) => gapBefore(key) };
const gapUsage = flowGapUsage(compEdges, edgeInfo, realItems, gapKeys, () => 0);
const bands = new Map();
let mainCursor = 0;
for (const key of layerKeys) {
const group = layers.get(key);
const bandSize = Math.max(...group.map(mainSize));
bands.set(key, direction === 'TB' ? { top: mainCursor, bottom: mainCursor + bandSize } : { left: mainCursor, right: mainCursor + bandSize });
for (const item of group) {
item.main = mainCursor + (bandSize - mainSize(item)) / 2;
if (direction === 'TB') {
item.x = centers.get(item.id) - item.w / 2;
item.y = item.main;
} else {
item.x = item.main;
item.y = centers.get(item.id) - item.h / 2;
}
}
mainCursor += bandSize + Math.max(metrics.layerGap, ((gapUsage.get(key) || []).length + 1) * FLOW_TRACK_GAP + 8);
}
for (const item of items) {
if (item.real) {
item.node.x = item.x;
item.node.y = item.y;
}
}
let nodeMinX = Infinity;
let nodeMinY = Infinity;
let nodeMaxX = -Infinity;
let nodeMaxY = -Infinity;
for (const node of comp) {
nodeMinX = Math.min(nodeMinX, node.x);
nodeMinY = Math.min(nodeMinY, node.y);
nodeMaxX = Math.max(nodeMaxX, node.x + node.w);
nodeMaxY = Math.max(nodeMaxY, node.y + node.h);
}
const loopEdges = compEdges.filter((edge) => {
const info = edgeInfo.get(edge.id);
return info.back || info.self;
});
const compMidX = (nodeMinX + nodeMaxX) / 2;
let leftLanes = 0;
let rightLanes = 0;
let bottomLanes = 0;
for (const edge of loopEdges) {
const info = edgeInfo.get(edge.id);
if (direction === 'TB') {
if (!info.self) {
const source = byId.get(edge.from);
const target = byId.get(edge.to);
const average = (source.x + source.w / 2 + target.x + target.w / 2) / 2;
info.laneSide = average < compMidX ? 'left' : 'right';
} else {
info.laneSide = 'right';
}
info.lane = info.laneSide === 'left' ? nodeMinX - 28 - leftLanes * 18 : nodeMaxX + 28 + rightLanes * 18;
if (info.laneSide === 'left') leftLanes += 1;
else rightLanes += 1;
} else if (!info.self) {
info.laneSide = 'bottom';
info.lane = nodeMaxY + 28 + bottomLanes * 18;
bottomLanes += 1;
} else {
info.laneSide = 'right';
}
}
const neighbourBand = (key, delta) => {
const index = layerIndexByKey.get(key);
if (index === undefined) return null;
const nextKey = layerKeys[index + delta];
return nextKey === undefined ? null : bands.get(nextKey);
};
const band = (key) => bands.get(key) || { top: 0, bottom: 0, left: 0, right: 0 };
const gaps = direction === 'TB'
? {
below(key) {
const current = band(key);
const next = neighbourBand(key, 1);
return next ? (current.bottom + next.top) / 2 : current.bottom + metrics.layerGap / 2;
},
above(key) {
const current = band(key);
const previous = neighbourBand(key, -1);
return previous ? (previous.bottom + current.top) / 2 : current.top - metrics.layerGap / 2;
},
}
: {
right(key) {
const current = band(key);
const next = neighbourBand(key, 1);
return next ? (current.right + next.left) / 2 : current.right + metrics.layerGap / 2;
},
left(key) {
const current = band(key);
const previous = neighbourBand(key, -1);
return previous ? (previous.right + current.left) / 2 : current.left - metrics.layerGap / 2;
},
};
const gapSpan = (gapKey) => {
const first = band(layerKeys[0]);
if (gapKey === FLOW_TOP_GAP) return direction === 'TB' ? { from: first.top - metrics.layerGap, to: first.top } : { from: first.left - metrics.layerGap, to: first.left };
const current = band(gapKey);
const next = neighbourBand(gapKey, 1);
if (!next) return direction === 'TB' ? { from: current.bottom, to: current.bottom + metrics.layerGap } : { from: current.right, to: current.right + metrics.layerGap };
return direction === 'TB' ? { from: current.bottom, to: next.top } : { from: current.right, to: next.left };
};
const entryCross = (edge, item, isSource) => {
const port = ports.get(edge.id);
const offset = item.real && port ? (isSource ? port.fromOffset : port.toOffset) : 0;
return direction === 'TB' ? item.x + item.w / 2 + offset : item.y + item.h / 2 + offset;
};
const edgeTracks = flowGapTracks(flowGapUsage(compEdges, edgeInfo, realItems, gapKeys, entryCross), gapSpan);
const selfIndexes = flowSelfIndexes(compEdges, edgeInfo);
const trackOf = (edgeId, gapKey, slot) => {
const map = edgeTracks.get(edgeId);
return map && gapKey !== undefined && gapKey !== null ? map.get(gapKey + (slot ? '#1' : '#0')) : undefined;
};
const routes = new Map();
for (const edge of compEdges) {
const info = edgeInfo.get(edge.id);
const port = ports.get(edge.id) || { fromOffset: 0, toOffset: 0 };
const route = flowRouteEdge(edge, byId.get(edge.from), byId.get(edge.to), {
direction,
fromOffset: port.fromOffset,
toOffset: port.toOffset,
fromLayer: realItems.get(edge.from).layer,
toLayer: realItems.get(edge.to).layer,
dummies: info.dummies,
gaps,
trackAt: (key) => trackOf(edge.id, key, 0) ?? (direction === 'TB' ? gaps.below(key) : gaps.right(key)),
trackOut: (key) => trackOf(edge.id, gapKeys.out(key), 0) ?? (direction === 'TB' ? gaps.below(key) : gaps.left(key)),
trackIn: (key) => trackOf(edge.id, gapKeys.in(key), 1) ?? (direction === 'TB' ? gaps.above(key) : gaps.left(key)),
selfIndex: selfIndexes.get(edge.id),
self: info.self,
back: info.back,
lane: info.lane,
laneSide: info.laneSide,
});
routes.set(edge.id, route);
}
flowSeparateLabels(compEdges, routes, comp);
let rawMinX = nodeMinX;
let rawMinY = nodeMinY;
let rawMaxX = nodeMaxX;
let rawMaxY = nodeMaxY;
for (const route of routes.values()) {
rawMinX = Math.min(rawMinX, route.bbox[0]);
rawMinY = Math.min(rawMinY, route.bbox[1]);
rawMaxX = Math.max(rawMaxX, route.bbox[2]);
rawMaxY = Math.max(rawMaxY, route.bbox[3]);
}
return { comp, compEdges, routes, rawMinX, rawMinY, rawMaxX, rawMaxY, effort: effort.level };
}
function flowLayout(nodes, edges, options) {
const opts = options || {};
const direction = opts.direction === 'TB' ? 'TB' : 'LR';
const metrics = flowLayoutMetrics(direction);
const list = (nodes || []).map((node, index) => Object.assign({}, node, { index }));
const byId = new Map(list.map((node) => [node.id, node]));
for (const node of list) {
const box = flowNodeBox(node);
node.w = box.w;
node.h = box.h;
node.x = 0;
node.y = 0;
}
const validEdges = (edges || [])
.filter((edge) => byId.has(edge.from) && byId.has(edge.to))
.map((edge, index) => Object.assign({}, edge, { index: edge.index === undefined ? index : edge.index }));
const components = flowWeakComponents(list, validEdges, byId);
const backEdges = flowBackEdgeIds(list, validEdges);
const layer = flowAssignLayers(list, validEdges, backEdges);
const groupsMeta = new Map((opts.groups || []).map((group) => [group.id, group]));
const useFrames = (opts.groups || []).length > 1 && list.some((node) => node.group);
const layoutItems = components.map((comp) => {
const result = flowLayoutComponent(comp, layer, validEdges, backEdges, direction, metrics, byId, opts.effort);
const groupId = useFrames && comp.length && comp.every((node) => node.group && node.group === comp[0].group) && groupsMeta.has(comp[0].group) ? comp[0].group : '';
const padX = groupId ? 20 : 0;
const padTop = groupId ? 36 : 0;
const padBottom = groupId ? 20 : 0;
const boxW = result.rawMaxX - result.rawMinX + padX * 2;
const boxH = result.rawMaxY - result.rawMinY + padTop + padBottom;
const meta = groupId ? groupsMeta.get(groupId) : null;
const frame = meta ? { id: groupId, title: meta.title || groupId, x: 0, y: 0, w: boxW, h: boxH, collapsed: Boolean(meta.collapsed), count: meta.nodeCount || 0 } : null;
return { result, frame, shiftX: -result.rawMinX + padX, shiftY: -result.rawMinY + padTop, boxW, boxH, packX: 0, packY: 0 };
});
const packed = flowPackItems(layoutItems, metrics, opts, useFrames);
const width = packed.width;
const height = packed.height;
const placed = [];
const layoutEdges = [];
const groupFrames = [];
for (const item of layoutItems) {
const offsetX = item.packX + item.shiftX;
const offsetY = item.packY + item.shiftY;
for (const node of item.result.comp) {
node.x += offsetX;
node.y += offsetY;
placed.push(node);
}
if (item.frame) {
item.frame.x = item.packX;
item.frame.y = item.packY;
groupFrames.push(item.frame);
}
for (const edge of item.result.compEdges) {
const geometry = flowRouteToSvg(item.result.routes.get(edge.id), offsetX, offsetY);
layoutEdges.push(Object.assign({}, edge, geometry));
}
}
layoutEdges.sort((left, right) => (left.index || 0) - (right.index || 0));
const effortRank = { full: 0, reduced: 1, minimal: 2 };
const effort = layoutItems.reduce((worst, item) => (effortRank[item.result.effort] > effortRank[worst] ? item.result.effort : worst), 'full');
return { nodes: placed, edges: layoutEdges, width: Math.ceil(width), height: Math.ceil(height), direction, groups: groupFrames, effort };
}
function flowPackItems(layoutItems, metrics, opts, useFrames) {
let width = 0;
let height = 0;
if (useFrames && layoutItems.length) {
const gap = metrics.groupGap;
const maxRowWidth = opts.maxRowWidth || 1640;
const cellWidth = Math.max(...layoutItems.map((item) => item.boxW));
const columnsByWidth = Math.max(1, Math.floor((maxRowWidth + gap) / (cellWidth + gap)));
const maxColumns = Math.min(columnsByWidth, cellWidth <= 420 ? 3 : 2);
const rowCount = Math.ceil(layoutItems.length / maxColumns);
const base = Math.floor(layoutItems.length / rowCount);
const extra = layoutItems.length % rowCount;
const widestRow = base + (extra > 0 ? 1 : 0);
const gridWidth = widestRow * cellWidth + (widestRow - 1) * gap;
let cursorY = 0;
let itemIndex = 0;
for (let row = 0; row < rowCount; row += 1) {
const count = base + (row < extra ? 1 : 0);
const rowWidth = count * cellWidth + (count - 1) * gap;
const startX = (gridWidth - rowWidth) / 2;
let rowHeight = 0;
for (let column = 0; column < count; column += 1) {
const item = layoutItems[itemIndex];
itemIndex += 1;
item.packX = startX + column * (cellWidth + gap) + (cellWidth - item.boxW) / 2;
item.packY = cursorY;
rowHeight = Math.max(rowHeight, item.boxH);
}
cursorY += rowHeight + gap;
height = cursorY - gap;
}
width = gridWidth;
} else {
const gap = metrics.compGap;
const maxRowWidth = opts.maxRowWidth || 1640;
const isOrphan = (item) => !item.result.compEdges.length && item.result.comp.length <= 1;
const connected = layoutItems.filter((item) => !isOrphan(item));
const orphans = layoutItems.filter(isOrphan);
for (const item of orphans) for (const node of item.result.comp) node.isolated = true;
let componentX = 0;
let componentY = 0;
let rowHeight = 0;
const place = (item) => {
if (componentX > 0 && componentX + item.boxW > maxRowWidth) {
componentX = 0;
componentY += rowHeight + gap;
rowHeight = 0;
}
item.packX = componentX;
item.packY = componentY;
componentX += item.boxW + gap;
rowHeight = Math.max(rowHeight, item.boxH);
width = Math.max(width, item.packX + item.boxW);
height = Math.max(height, item.packY + item.boxH);
};
for (const item of connected) place(item);
if (orphans.length && connected.length) {
componentX = 0;
componentY += rowHeight + gap * 2;
rowHeight = 0;
}
for (const item of orphans) place(item);
}
return { width, height };
}
function flowEstimateTextWidth(text, size) {
const value = String(text || '');
const fontSize = size || 12;
let width = 0;
for (const char of value) {
const cp = char.codePointAt(0) || 0;
if (cp >= 0x2e80) width += fontSize;
else if (char === ' ') width += fontSize * 0.34;
else if (/[ilI1.,:;|!]/.test(char)) width += fontSize * 0.34;
else if (/[MW@#%&]/.test(char)) width += fontSize * 0.9;
else width += fontSize * 0.6;
}
return width;
}
const FLOW_TRACK_GAP = 7;
function flowNodeBox(node) {
if (node.kind === 'class' && node.w && node.h) return { w: Math.round(node.w), h: Math.round(node.h) };
const lineLevel = node.line !== undefined;
const kind = node.kind || 'process';
const decision = kind === 'decision';
const labelSize = decision ? (lineLevel ? 11.5 : 13) : lineLevel ? 11 : 12;
const label = flowEstimateTextWidth(node.label, labelSize);
const subtitle = node.subtitle ? flowEstimateTextWidth(node.subtitle, 10) : 0;
let width;
let height;
if (kind === 'start' || kind === 'end') {
width = Math.min(240, Math.max(lineLevel ? 84 : 96, label + (lineLevel ? 38 : 48)));
height = lineLevel ? 34 : 36;
} else if (kind === 'connector') {
width = Math.min(180, Math.max(46, label + 30));
height = 30;
} else if (decision) {
width = lineLevel ? Math.min(480, Math.max(196, label * 1.52 + 58)) : Math.min(600, Math.max(210, label * 1.55 + 70));
height = lineLevel ? 74 : 84;
} else if (kind === 'terminal') {
width = lineLevel ? Math.min(500, Math.max(132, label + 54)) : Math.min(520, Math.max(150, label + 64));
height = lineLevel ? 40 : 44;
} else if (kind === 'jump') {
width = lineLevel ? Math.min(300, Math.max(104, label + 38)) : Math.min(340, Math.max(118, label + 46));
height = lineLevel ? 32 : 34;
} else if (kind === 'module') {
width = Math.min(420, Math.max(168, Math.max(label, subtitle) + 58));
height = 70;
} else if (flowIsFunctionKind(kind)) {
if (lineLevel) {
width = Math.min(440, Math.max(150, label + 54));
height = 48;
} else {
width = Math.min(420, Math.max(158, Math.max(label, subtitle) + 60));
height = node.subtitle ? 68 : 54;
}
} else if (kind === 'io') {
width = lineLevel ? Math.min(500, Math.max(148, label + 54)) : Math.min(520, Math.max(160, label + 64));
height = lineLevel ? 48 : 52;
} else if (kind === 'comment') {
width = lineLevel ? Math.min(520, Math.max(140, label + 42)) : Math.min(560, Math.max(150, label + 44));
height = lineLevel ? 42 : 46;
} else if (kind === 'guard') {
width = lineLevel ? Math.min(380, Math.max(116, label + 42)) : Math.min(400, Math.max(120, label + 44));
height = lineLevel ? 38 : 40;
} else {
width = lineLevel ? Math.min(540, Math.max(148, label + 42)) : Math.min(560, Math.max(156, label + 48));
height = lineLevel ? 44 : subtitle ? 60 : 48;
}
return { w: Math.round(width), h: Math.round(height) };
}
function flowAnchorOffsets(count, span) {
if (count <= 1) return [0];
const usable = Math.min(span * 0.5, 150);
const offset = [];
for (let index = 0; index < count; index += 1) offset.push(-usable / 2 + (usable * index) / (count - 1));
return offset;
}
function flowPortAssignments(edges, byId, layer, direction) {
const outgoing = new Map();
const incoming = new Map();
for (const edge of edges) {
if (edge.from === edge.to) continue;
if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
if (!incoming.has(edge.to)) incoming.set(edge.to, []);
outgoing.get(edge.from).push(edge);
incoming.get(edge.to).push(edge);
}
const offsets = new Map();
const slot = (edge) => {
if (!offsets.has(edge.id)) offsets.set(edge.id, { fromOffset: 0, toOffset: 0 });
return offsets.get(edge.id);
};
for (const [nodeId, list] of outgoing) {
const node = byId.get(nodeId);
if (!node) continue;
const sorted = list.slice().sort((left, right) => (layer.get(left.to) || 0) - (layer.get(right.to) || 0) || left.index - right.index);
const values = flowAnchorOffsets(sorted.length, direction === 'TB' ? node.w : node.h);
sorted.forEach((edge, index) => {
slot(edge).fromOffset = values[index];
});
}
for (const [nodeId, list] of incoming) {
const node = byId.get(nodeId);
if (!node) continue;
const sorted = list.slice().sort((left, right) => (layer.get(left.from) || 0) - (layer.get(right.from) || 0) || left.index - right.index);
const values = flowAnchorOffsets(sorted.length, direction === 'TB' ? node.w : node.h);
sorted.forEach((edge, index) => {
slot(edge).toOffset = values[index];
});
}
return offsets;
}
function flowRoundedPath(points, radius) {
const rounded = [];
for (const point of points) {
const previous = rounded[rounded.length - 1];
if (!previous || Math.abs(previous.x - point.x) > 0.01 || Math.abs(previous.y - point.y) > 0.01) rounded.push(point);
}
if (!rounded.length) return '';
const clean = [rounded[0]];
for (let index = 1; index < rounded.length - 1; index += 1) {
const previous = clean[clean.length - 1];
const current = rounded[index];
const next = rounded[index + 1];
const vertical = Math.abs(previous.x - current.x) <= 0.01 && Math.abs(current.x - next.x) <= 0.01;
const horizontal = Math.abs(previous.y - current.y) <= 0.01 && Math.abs(current.y - next.y) <= 0.01;
if (!vertical && !horizontal) clean.push(current);
}
if (rounded.length > 1) clean.push(rounded[rounded.length - 1]);
if (clean.length === 1) return 'M' + clean[0].x.toFixed(2) + ' ' + clean[0].y.toFixed(2);
const limit = radius || 10;
let path = 'M' + clean[0].x.toFixed(2) + ' ' + clean[0].y.toFixed(2);
for (let index = 1; index < clean.length - 1; index += 1) {
const previous = clean[index - 1];
const current = clean[index];
const next = clean[index + 1];
const d1 = Math.hypot(current.x - previous.x, current.y - previous.y);
const d2 = Math.hypot(next.x - current.x, next.y - current.y);
const r = Math.min(limit, d1 / 2, d2 / 2);
if (r < 0.5) {
path += ' L' + current.x.toFixed(2) + ' ' + current.y.toFixed(2);
continue;
}
const before = { x: current.x + ((previous.x - current.x) * r) / d1, y: current.y + ((previous.y - current.y) * r) / d1 };
const after = { x: current.x + ((next.x - current.x) * r) / d2, y: current.y + ((next.y - current.y) * r) / d2 };
path += ' L' + before.x.toFixed(2) + ' ' + before.y.toFixed(2) + ' Q' + current.x.toFixed(2) + ' ' + current.y.toFixed(2) + ' ' + after.x.toFixed(2) + ' ' + after.y.toFixed(2);
}
const last = clean[clean.length - 1];
return path + ' L' + last.x.toFixed(2) + ' ' + last.y.toFixed(2);
}
function flowRouteBounds(points, labelPoint, padding) {
let minX = Infinity;
let minY = Infinity;
let maxX = -Infinity;
let maxY = -Infinity;
for (const point of points) {
minX = Math.min(minX, point.x);
minY = Math.min(minY, point.y);
maxX = Math.max(maxX, point.x);
maxY = Math.max(maxY, point.y);
}
if (labelPoint) {
minX = Math.min(minX, labelPoint.x - 14);
maxX = Math.max(maxX, labelPoint.x + 14);
minY = Math.min(minY, labelPoint.y - 8);
maxY = Math.max(maxY, labelPoint.y + 8);
}
const pad = padding === undefined ? 10 : padding;
return [minX - pad, minY - pad, maxX + pad, maxY + pad];
}
function flowGapUsage(compEdges, edgeInfo, realItems, keys, crossAt) {
const usage = new Map();
const add = (gapKey, id, cross, order, slot) => {
if (gapKey === undefined || gapKey === null) return;
if (!usage.has(gapKey)) usage.set(gapKey, []);
usage.get(gapKey).push({ id, cross, order, slot });
};
for (const edge of compEdges) {
const info = edgeInfo.get(edge.id);
const from = realItems.get(edge.from);
const to = realItems.get(edge.to);
if (info.self || info.back) {
add(keys.out(from.layer), edge.id, crossAt(edge, from, true), 0, 0);
add(keys.in(to.layer), edge.id, crossAt(edge, to, false), 1, 1);
continue;
}
const chain = [from, ...info.dummies, to];
for (let index = 0; index + 1 < chain.length; index += 1) {
add(chain[index].layer, edge.id, crossAt(edge, chain[index], index === 0), index, 0);
}
}
return usage;
}
function flowSelfIndexes(compEdges, edgeInfo) {
const counts = new Map();
const indexes = new Map();
for (const edge of compEdges) {
const info = edgeInfo.get(edge.id);
if (!info || !info.self) continue;
const seen = counts.get(edge.from) || 0;
indexes.set(edge.id, seen);
counts.set(edge.from, seen + 1);
}
return indexes;
}
function flowGapTracks(usage, spanAt) {
const tracks = new Map();
for (const [key, list] of usage) {
const span = spanAt(key);
if (!span) continue;
const size = span.to - span.from;
const step = Math.min(FLOW_TRACK_GAP, size / (list.length + 1));
const start = span.from + (size - step * (list.length - 1)) / 2;
list
.slice()
.sort((left, right) => left.cross - right.cross || left.order - right.order || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
.forEach((entry, position) => {
if (!tracks.has(entry.id)) tracks.set(entry.id, new Map());
tracks.get(entry.id).set(entry.slot ? key + '#1' : key + '#0', start + step * position);
});
}
return tracks;
}
function flowRouteEdge(edge, from, to, options) {
const direction = options.direction;
const points = [];
let label = null;
if (options.self) {
if (direction === 'TB') {
const centerX = from.x + from.w / 2 + (options.selfIndex || 0) * 10;
const downY = options.trackOut ? options.trackOut(options.fromLayer) : options.gaps.below(options.fromLayer);
const upY = options.trackIn ? options.trackIn(options.toLayer) : options.gaps.above(options.toLayer);
points.push(
{ x: centerX, y: from.y + from.h },
{ x: centerX, y: downY },
{ x: options.lane, y: downY },
{ x: options.lane, y: upY },
{ x: centerX, y: upY },
{ x: centerX, y: from.y },
);
if (edge.label) label = { x: options.lane - 16, y: (downY + upY) / 2 };
} else {
const loopX = from.x + from.w + 28 + (options.selfIndex || 0) * 12;
const centerY = from.y + from.h / 2 + (options.selfIndex || 0) * 10;
const drop = Math.min(18, from.h * 0.28);
points.push({ x: from.x + from.w, y: centerY }, { x: loopX, y: centerY }, { x: loopX, y: centerY + drop }, { x: from.x + from.w, y: centerY + drop });
if (edge.label) label = { x: loopX + 14, y: centerY + drop / 2 };
}
} else if (direction === 'TB') {
const sourceX = from.x + from.w / 2 + (options.fromOffset || 0);
const targetX = to.x + to.w / 2 + (options.toOffset || 0);
const sourceY = from.y + from.h;
const targetY = to.y;
if (options.back) {
const downY = options.trackOut ? options.trackOut(options.fromLayer) : options.gaps.below(options.fromLayer);
const upY = options.trackIn ? options.trackIn(options.toLayer) : options.gaps.above(options.toLayer);
const laneX = options.lane;
points.push({ x: sourceX, y: sourceY }, { x: sourceX, y: downY }, { x: laneX, y: downY }, { x: laneX, y: upY }, { x: targetX, y: upY }, { x: targetX, y: targetY });
if (edge.label) label = { x: laneX + (options.laneSide === 'left' ? 16 : -16), y: (downY + upY) / 2 };
} else {
let previousLayer = options.fromLayer;
let currentX = sourceX;
points.push({ x: sourceX, y: sourceY });
for (const dummy of options.dummies) {
const gapY = options.trackAt ? options.trackAt(previousLayer) : options.gaps.below(previousLayer);
const dummyX = dummy.x + dummy.w / 2;
const dummyY = dummy.y + dummy.h / 2;
points.push({ x: currentX, y: gapY }, { x: dummyX, y: gapY }, { x: dummyX, y: dummyY });
currentX = dummyX;
previousLayer = dummy.layer;
}
const endGapY = options.trackAt ? options.trackAt(previousLayer) : options.gaps.below(previousLayer);
points.push({ x: currentX, y: endGapY }, { x: targetX, y: endGapY }, { x: targetX, y: targetY });
if (edge.label) {
const side = Math.abs(targetX - sourceX) > 2 ? Math.sign(targetX - sourceX) : edge.kind === 'false' ? 1 : -1;
const gap = points[1] ? points[1].y - sourceY : 20;
label = { x: sourceX + side * 17, y: sourceY + Math.max(9, Math.min(20, gap * 0.6)) };
}
}
} else {
const sourceY = from.y + from.h / 2 + (options.fromOffset || 0);
const targetY = to.y + to.h / 2 + (options.toOffset || 0);
if (options.back) {
const sourceGap = options.trackOut ? options.trackOut(options.fromLayer) : options.gaps.left(options.fromLayer);
const targetGap = options.trackIn ? options.trackIn(options.toLayer) : options.gaps.left(options.toLayer);
const laneY = options.lane;
points.push({ x: from.x, y: sourceY }, { x: sourceGap, y: sourceY }, { x: sourceGap, y: laneY }, { x: targetGap, y: laneY }, { x: targetGap, y: targetY }, { x: to.x, y: targetY });
if (edge.label) label = { x: sourceGap - 14, y: laneY + 14 };
} else {
const sourceX = from.x + from.w;
const targetX = to.x;
let previousLayer = options.fromLayer;
let currentY = sourceY;
points.push({ x: sourceX, y: sourceY });
for (const dummy of options.dummies) {
const gapX = options.trackAt ? options.trackAt(previousLayer) : options.gaps.right(previousLayer);
const dummyX = dummy.x + dummy.w / 2;
const dummyY = dummy.y + dummy.h / 2;
points.push({ x: gapX, y: currentY }, { x: gapX, y: dummyY }, { x: dummyX, y: dummyY });
currentY = dummyY;
previousLayer = dummy.layer;
}
const endGapX = options.trackAt ? options.trackAt(previousLayer) : options.gaps.right(previousLayer);
points.push({ x: endGapX, y: currentY }, { x: endGapX, y: targetY }, { x: targetX, y: targetY });
if (edge.label) label = { x: sourceX + 16, y: sourceY - 10 };
}
}
return { points, label, bbox: flowRouteBounds(points, label, 10) };
}
const FLOW_LABEL_OFFSETS = [[0, 0], [14, 0], [-14, 0], [0, 13], [0, -13], [14, 13], [-14, 13], [28, 0], [-28, 0], [0, 26], [0, -26]];
function flowLabelBox(point, text) {
return { x: point.x, y: point.y, w: flowEstimateTextWidth(text, 10.5) + 10, h: 15 };
}
function flowBoxesOverlap(left, right) {
return Math.abs(left.x - right.x) * 2 < left.w + right.w && Math.abs(left.y - right.y) * 2 < left.h + right.h;
}
function flowSeparateLabels(edges, routes, nodes) {
const placed = [];
const nodeBoxes = nodes.map((node) => ({ x: node.x + node.w / 2, y: node.y + node.h / 2, w: node.w, h: node.h }));
for (const edge of edges) {
const route = routes.get(edge.id);
if (!route || !route.label || !edge.label) continue;
const base = route.label;
let chosen = null;
for (const [dx, dy] of FLOW_LABEL_OFFSETS) {
const candidate = { x: base.x + dx, y: base.y + dy };
const box = flowLabelBox(candidate, edge.label);
if (placed.some((other) => flowBoxesOverlap(other, box))) continue;
if (nodeBoxes.some((nodeBox) => flowBoxesOverlap(nodeBox, box))) continue;
chosen = candidate;
placed.push(box);
break;
}
if (!chosen) {
placed.push(flowLabelBox(base, edge.label));
continue;
}
route.label = chosen;
route.bbox = flowRouteBounds(route.points, chosen, 10);
}
}
function flowRouteToSvg(route, offsetX, offsetY) {
const points = route.points.map((point) => ({ x: point.x + offsetX, y: point.y + offsetY }));
return {
d: flowRoundedPath(points, 10),
points,
labelX: route.label ? route.label.x + offsetX : 0,
labelY: route.label ? route.label.y + offsetY : 0,
bbox: [route.bbox[0] + offsetX, route.bbox[1] + offsetY, route.bbox[2] + offsetX, route.bbox[3] + offsetY],
};
}
function flowLayoutMetrics(direction) {
return direction === 'TB'
? { layerGap: 42, crossGap: 22, compGap: 44, groupGap: 24, dummyCross: 12, dummyMain: 12 }
: { layerGap: 68, crossGap: 22, compGap: 44, groupGap: 24, dummyCross: 12, dummyMain: 12 };
}
function flowWeakComponents(list, validEdges, byId) {
const neighbours = new Map(list.map((node) => [node.id, new Set()]));
for (const edge of validEdges) {
neighbours.get(edge.from).add(edge.to);
neighbours.get(edge.to).add(edge.from);
}
const components = [];
const seen = new Set();
for (const node of list) {
if (seen.has(node.id)) continue;
const comp = [];
const queue = [node.id];
seen.add(node.id);
for (let head = 0; head < queue.length; head += 1) {
const id = queue[head];
comp.push(byId.get(id));
for (const next of neighbours.get(id)) {
if (seen.has(next)) continue;
seen.add(next);
queue.push(next);
}
}
comp.sort((left, right) => left.index - right.index);
components.push(comp);
}
return components;
}
function flowBackEdgeIds(list, validEdges) {
const outgoing = new Map(list.map((node) => [node.id, []]));
for (const edge of validEdges) {
if (edge.from !== edge.to) outgoing.get(edge.from).push(edge);
}
const colour = new Map();
const backEdges = new Set();
for (const node of list) {
if (colour.get(node.id)) continue;
colour.set(node.id, 1);
const stack = [{ id: node.id, index: 0, edges: outgoing.get(node.id) }];
while (stack.length) {
const frame = stack[stack.length - 1];
if (frame.index >= frame.edges.length) {
colour.set(frame.id, 2);
stack.pop();
continue;
}
const edge = frame.edges[frame.index];
frame.index += 1;
const state = colour.get(edge.to) || 0;
if (state === 0) {
colour.set(edge.to, 1);
stack.push({ id: edge.to, index: 0, edges: outgoing.get(edge.to) });
} else if (state === 1) {
backEdges.add(edge.id);
}
}
}
return backEdges;
}
function flowAssignLayers(list, validEdges, backEdges) {
const outgoing = new Map(list.map((node) => [node.id, []]));
const indegree = new Map(list.map((node) => [node.id, 0]));
for (const edge of validEdges) {
if (backEdges.has(edge.id) || edge.from === edge.to) continue;
outgoing.get(edge.from).push(edge.to);
indegree.set(edge.to, indegree.get(edge.to) + 1);
}
const layer = new Map(list.map((node) => [node.id, 0]));
const queue = list.filter((node) => indegree.get(node.id) === 0).map((node) => node.id);
for (let head = 0; head < queue.length; head += 1) {
const id = queue[head];
const base = layer.get(id);
for (const next of outgoing.get(id)) {
if (layer.get(next) < base + 1) layer.set(next, base + 1);
indegree.set(next, indegree.get(next) - 1);
if (indegree.get(next) === 0) queue.push(next);
}
}
return layer;
}
function flowShapeRect(key, w, height, radius) {
return h('rect', {
key,
className: 'dshcv-flowshape',
x: 0.75,
y: 0.75,
width: Math.max(1, w - 1.5),
height: Math.max(1, height - 1.5),
rx: radius,
ry: radius,
});
}
function flowNodeGlyph(kind) {
if (kind === 'module') return 'M';
if (kind === 'class') return 'C';
if (kind === 'line') return 'L';
return 'ƒ';
}
function flowShapeElement(node, keyPrefix) {
const w = node.w;
const height = node.h;
const components = [];
const key = (name) => String(keyPrefix || 's') + ':' + name;
if (node.kind === 'decision') {
components.push(
h('polygon', {
key: key('shape'),
className: 'dshcv-flowshape',
points: w / 2 + ',0 ' + w + ',' + height / 2 + ' ' + w / 2 + ',' + height + ' 0,' + height / 2,
}),
);
} else if (node.kind === 'io') {
const skew = Math.min(20, w * 0.08);
components.push(
h('polygon', {
key: key('shape'),
className: 'dshcv-flowshape',
points: skew + ',0 ' + w + ',0 ' + (w - skew) + ',' + height + ' 0,' + height,
}),
);
} else if (flowIsTerminalKind(node.kind)) {
components.push(flowShapeRect(key('shape'), w, height, Math.min(height / 2, 24)));
} else if (node.kind === 'jump') {
const notch = Math.min(14, Math.max(6, w * 0.1));
components.push(
h('polygon', {
key: key('shape'),
className: 'dshcv-flowshape',
points: notch + ',0 ' + w + ',0 ' + w + ',' + height + ' ' + notch + ',' + height + ' 0,' + height / 2,
}),
);
} else if (node.kind === 'guard') {
const tip = Math.min(16, Math.max(8, w * 0.08));
components.push(
h('polygon', {
key: key('shape'),
className: 'dshcv-flowshape',
points: tip + ',0 ' + (w - tip) + ',0 ' + w + ',' + height / 2 + ' ' + (w - tip) + ',' + height + ' ' + tip + ',' + height + ' 0,' + height / 2,
}),
);
} else if (node.kind === 'connector') {
const half = Math.min(w, height) / 2;
const cx = w / 2;
const cy = height / 2;
components.push(
h('polygon', {
key: key('shape'),
className: 'dshcv-flowshape',
points: cx + ',' + (cy - half) + ' ' + (cx + half) + ',' + cy + ' ' + cx + ',' + (cy + half) + ' ' + (cx - half) + ',' + cy,
}),
);
} else {
const radius = node.kind === 'module' ? 10 : node.kind === 'jump' ? 8 : 12;
components.push(flowShapeRect(key('shape'), w, height, radius));
if (flowIsFunctionKind(node.kind)) {
components.push(
h('line', {
key: key('left'),
className: 'dshcv-flowruleshape',
x1: 11,
y1: 9,
x2: 11,
y2: Math.max(9, height - 9),
}),
);
components.push(
h('line', {
key: key('right'),
className: 'dshcv-flowruleshape',
x1: Math.max(11, w - 11),
y1: 9,
x2: Math.max(11, w - 11),
y2: Math.max(9, height - 9),
}),
);
}
if (node.kind === 'module') {
components.push(
h('path', {
key: key('tab'),
className: 'dshcv-flowtabshape',
d: 'M12,1 H' + Math.min(84, w - 14) + ' V9 H12 Z',
}),
);
}
}
return h(
'svg',
{
className: 'dshcv-flownodeshape',
width: node.w,
height: node.h,
viewBox: '0 0 ' + node.w + ' ' + node.h,
'aria-hidden': 'true',
focusable: 'false',
},
components,
);
}
function flowShapePathData(node) {
const x = node.x || 0;
const y = node.y || 0;
const w = node.w;
const h = node.h;
const point = (px, py) => x + px + ',' + (y + py);
const polygon = (points) => 'M' + points.map(([px, py]) => point(px, py)).join(' L') + ' Z';
const roundedRect = (radius) => {
const left = x + 0.75;
const top = y + 0.75;
const width = Math.max(1, w - 1.5);
const height = Math.max(1, h - 1.5);
const right = left + width;
const bottom = top + height;
const r = Math.max(0, Math.min(radius, width / 2, height / 2));
return (
'M' + (left + r) + ',' + top +
' H' + (right - r) +
' A' + r + ',' + r + ' 0 0 1 ' + right + ',' + (top + r) +
' V' + (bottom - r) +
' A' + r + ',' + r + ' 0 0 1 ' + (right - r) + ',' + bottom +
' H' + (left + r) +
' A' + r + ',' + r + ' 0 0 1 ' + left + ',' + (bottom - r) +
' V' + (top + r) +
' A' + r + ',' + r + ' 0 0 1 ' + (left + r) + ',' + top +
' Z'
);
};
const kind = node.kind;
let shape;
if (kind === 'decision') {
shape = polygon([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]);
} else if (kind === 'io') {
const skew = Math.min(20, w * 0.08);
shape = polygon([[skew, 0], [w, 0], [w - skew, h], [0, h]]);
} else if (flowIsTerminalKind(kind)) {
shape = roundedRect(Math.min(h / 2, 24));
} else if (kind === 'jump') {
const notch = Math.min(14, Math.max(6, w * 0.1));
shape = polygon([[notch, 0], [w, 0], [w, h], [notch, h], [0, h / 2]]);
} else if (kind === 'guard') {
const tip = Math.min(16, Math.max(8, w * 0.08));
shape = polygon([[tip, 0], [w - tip, 0], [w, h / 2], [w - tip, h], [tip, h], [0, h / 2]]);
} else if (kind === 'connector') {
const half = Math.min(w, h) / 2;
const cx = w / 2;
const cy = h / 2;
shape = polygon([[cx, cy - half], [cx + half, cy], [cx, cy + half], [cx - half, cy]]);
} else {
shape = roundedRect(kind === 'module' ? 10 : kind === 'jump' ? 8 : 12);
if (flowIsFunctionKind(kind)) {
const bottom = Math.max(9, h - 9);
shape += ' M' + point(11, 9) + ' V' + (y + bottom) + ' M' + point(Math.max(11, w - 11), 9) + ' V' + (y + bottom);
}
}
const tab = kind === 'module' ? 'M' + point(12, 1) + ' H' + (x + Math.min(84, w - 14)) + ' V' + (y + 9) + ' H' + (x + 12) + ' Z' : '';
return { shape, tab };
}
function flowShapePaths(node, state) {
const flags = state || {};
const parts = flowShapePathData(node);
const suffix =
' kind-' + node.kind +
(flags.hovered ? ' is-hovered' : '') +
(flags.pinned ? ' is-pinned' : '') +
(flags.markHot ? ' is-mark-hot' : '') +
(flags.focused ? ' is-focus' : '') +
(flags.chained ? ' is-chain' : '');
const out = [h('path', { key: node.id + ':shape', className: 'dshcv-flowshape' + suffix, d: parts.shape })];
if (parts.tab) out.push(h('path', { key: node.id + ':tab', className: 'dshcv-flowtabshape' + suffix, d: parts.tab }));
return out;
}
function flowOverviewShapes(layout) {
const groups = new Map();
for (const node of (layout && layout.nodes) || []) {
if (!node || node.kind === 'group' || !(node.w > 0) || !(node.h > 0)) continue;
const kind = String(node.kind || 'process');
const part = flowShapePathData(node);
if (!part || !part.shape) continue;
const group = groups.get(kind);
if (group) {
group.d += part.shape;
group.count += 1;
} else {
groups.set(kind, { key: kind, kind, d: part.shape, count: 1 });
}
}
return [...groups.values()];
}
function flowOverviewEdges(layout) {
return flowMergeEdges(layout && layout.edges, flowNodeMap(layout));
}
const flowOverviewChildCache = new WeakMap();
function flowOverviewChildren(layout) {
if (layout && typeof layout === 'object') {
const cached = flowOverviewChildCache.get(layout);
if (cached) return cached;
}
const edges = flowOverviewEdges(layout);
const nodes = flowOverviewShapes(layout);
const children = [
...edges.map((group) =>
h('path', {
key: 'overview-edge:' + group.key,
className: 'dshcv-flowedge dshcv-flowoverviewedge' + (group.line ? ' ' + group.line : ''),
d: group.d,
}),
),
...nodes.map((group) =>
h('path', {
key: 'overview-node:' + group.kind,
className: 'dshcv-flowshape dshcv-flowoverviewpath kind-' + group.kind,
d: group.d,
}),
),
];
if (layout && typeof layout === 'object') flowOverviewChildCache.set(layout, children);
return children;
}
function FlowCodePreview(props) {
const code = String(props.code || '');
const startLine = Number(props.startLine) || 1;
const lang = props.lang || '';
const pickedFrom = Number(props.pickedFrom) || 0;
const pickedTo = Number(props.pickedTo) || 0;
const manageable = code.length <= 240000 && code.split('\n').length <= 4000;
const rows = React.useMemo(() => {
if (!manageable) return null;
const lines = code.split('\n');
const tokens = buildCodeLines(code, lang);
return lines.map((line, index) =>
h(
'div',
{
key: 'line' + index,
className: 'dshcv-flowline' + (pickedFrom && startLine + index >= pickedFrom && startLine + index <= pickedTo ? ' is-picked' : ''),
'data-flow-line': startLine + index,
},
h('span', { className: 'dshcv-flownumcol' }, String(startLine + index)),
h(
'span',
{ className: 'dshcv-flowtextcol' },
tokens && tokens[index]
? tokens[index].map(([text, cls], tokenIndex) =>
h('span', { key: tokenIndex, className: cls ? 'dshcv-tok dshcv-tok-' + cls : undefined }, text),
)
: line || ' ',
),
),
);
}, [code, lang, startLine, manageable, pickedFrom, pickedTo]);
if (!manageable) {
return h('pre', { className: 'dshcv-flowcodeplain' }, code);
}
return h('div', { className: 'dshcv-flowcode' }, rows);
}
function flowCardPlacement(node, stage, view) {
if (!node || !stage.w || !stage.h) return null;
const screenX = view.x + node.x * view.zoom;
const screenY = view.y + node.y * view.zoom;
const nodeW = node.w * view.zoom;
const nodeH = node.h * view.zoom;
const edge = 8;
const gap = 18;
const width = Math.round(Math.max(260, Math.min(460, stage.w - 28)));
const height = Math.min(340, Math.max(180, Math.round(stage.h * 0.46)));
const fitX = (left) => Math.max(edge, Math.min(stage.w - width - edge, left));
const fitY = (top) => Math.max(edge, Math.min(stage.h - height - edge, top));
const wanted = [
{ side: 'right', left: screenX + nodeW + gap, top: screenY - 8 },
{ side: 'left', left: screenX - width - gap, top: screenY - 8 },
{ side: 'bottom', left: screenX + nodeW / 2 - width / 2, top: screenY + nodeH + gap },
{ side: 'top', left: screenX + nodeW / 2 - width / 2, top: screenY - height - gap },
];
let best = null;
wanted.forEach((candidate, order) => {
const left = fitX(candidate.left);
const top = fitY(candidate.top);
const pushed = Math.abs(left - candidate.left) + Math.abs(top - candidate.top);
const overlapX = Math.max(0, Math.min(left + width, screenX + nodeW) - Math.max(left, screenX));
const overlapY = Math.max(0, Math.min(top + height, screenY + nodeH) - Math.max(top, screenY));
const covers = overlapX * overlapY;
const offX = Math.max(left - (screenX + nodeW), screenX - (left + width), 0);
const offY = Math.max(top - (screenY + nodeH), screenY - (top + height), 0);
const score = (covers > 0 ? 1e6 + covers : 0) + pushed * 10 + Math.hypot(offX, offY) + order * 4;
if (!best || score < best.score) best = { side: candidate.side, left, top, score };
});
return {
side: best.side,
left: best.left,
top: best.top,
width,
height,
maxHeight: Math.max(160, stage.h - best.top - 14),
maxCodeHeight: Math.max(120, Math.min(420, stage.h - best.top - 150)),
};
}
const FLOW_SOFT_BUFFER = 28; // px around the card that still counts as on the way to it
const FLOW_SOFT_IDLE_MS = 320; // a pointer that stops moving ends the travel
const flowCardRectDistance = (rect, x, y) => {
const dx = Math.max(rect.left - x, 0, x - rect.right);
const dy = Math.max(rect.top - y, 0, y - rect.bottom);
return Math.sqrt(dx * dx + dy * dy);
};
const flowSoftBufferVerdict = (distance, lastDistance) => {
if (distance <= FLOW_SOFT_BUFFER) return 'keep';
if (lastDistance === null || distance < lastDistance) return 'keep';
return 'close';
};
const flowHoverCardRect = () => {
if (typeof document === 'undefined' || !document.querySelector) return null;
const element = document.querySelector('.dshcv-flowcard:not(.is-pinned)');
if (!element || typeof element.getBoundingClientRect !== 'function') return null;
return element.getBoundingClientRect();
};
function FlowCard(props) {
const node = props.node;
const pinned = Boolean(props.pinned);
const currentPath = props.currentPath;
const sourceLines = props.sourceLines || [];
useVersion();
const marks = store.marks;
const nodePath = flowNodePath(node, currentPath);
const nodeMarks = marks.filter((mark) => flowMarkHitsNode(node, mark, currentPath));
const [picked, setPicked] = React.useState(null);
const codeWrapRef = React.useRef(null);
const target = picked ? { from: picked.from, to: picked.to } : flowNodeLineRange(node);
const exactMark = picked
?
(marks || []).find(
(mark) =>
mark.kind === 'text' &&
Array.isArray(mark.lines) &&
sameFile(mark.path, nodePath) &&
mark.lines[0] === target.from &&
mark.lines[1] === target.to,
) || null
: flowNodeExactMark(node, marks, currentPath);
const [note, setNote] = React.useState(exactMark ? exactMark.note || '' : '');
const [message, setMessage] = React.useState('');
const exactIdRef = React.useRef(exactMark ? exactMark.id : '');
const noteRef = React.useRef(null);
React.useEffect(() => {
const currentId = exactMark ? exactMark.id : '';
if (currentId !== exactIdRef.current) {
exactIdRef.current = currentId;
setNote(exactMark ? exactMark.note || '' : '');
}
}, [exactMark && exactMark.id]);
const readPicked = () => {
const wrap = codeWrapRef.current;
const selection = typeof window !== 'undefined' && window.getSelection ? window.getSelection() : null;
if (!wrap || !selection || !selection.rangeCount || selection.isCollapsed) return;
const range = selection.getRangeAt(0);
if (!wrap.contains(range.commonAncestorContainer)) return;
const lineOf = (node) => {
const element = node && node.nodeType === 1 ? node : node && node.parentElement;
const row = element && element.closest ? element.closest('[data-flow-line]') : null;
return row ? Number(row.getAttribute('data-flow-line')) || 0 : 0;
};
const start = lineOf(range.startContainer);
const end = lineOf(range.endContainer);
const quote = String(selection.toString() || '').trim().slice(0, 1200);
if (!start || !end || !quote) return;
setPicked({ from: Math.min(start, end), to: Math.max(start, end), quote });
};
const nodeLang =
(sameFile(nodePath, currentPath) && props.lang) ||
flowDetectLang(String(node.code || '').split('\n'), nodePath, flowReadLangOverride(nodePath)).lang ||
flowLangOf(nodePath);
const codeStart = node.startLine || node.line || 1;
const noteLines = node.note ? String(node.note).split('\n') : [];
const previewCode = noteLines.length ? noteLines.join('\n') + '\n' + (node.code || '') : node.code || '';
const previewStart = Math.max(1, codeStart - noteLines.length);
const codeHeight = Math.max(120, Math.min(420, props.maxCodeHeight || 360));
const saveAnnotation = () => {
try {
if (exactMark) {
if (typeof setMarkNote === 'function') setMarkNote(exactMark.id, note);
return store.marks.find((mark) => mark.id === exactMark.id) || Object.assign({}, exactMark, { note });
}
const context = flowContextAround(
sameFile(nodePath, currentPath) && sourceLines.length ? sourceLines : String(node.code || '').split('\n'),
target.from,
target.to,
);
const number = addMark({
kind: 'text',
path: nodePath,
lines: [target.from, target.to],
quote: picked ? picked.quote : node.kind === 'module' ? '' : String(node.code || '').slice(0, 1200),
note: note || '',
flowLevel: props.granularity || 'function',
flowLabel: node.label || '',
context,
});
if (!number) return null;
return store.marks.find((mark) => mark.n === number) || null;
} catch (error) {
return null;
}
};
const saveOnly = () => {
const saved = saveAnnotation();
if (!saved) {
setMessage(t('未能添加标注'));
return;
}
setMessage(exactMark ? t('已更新标注') : t('已标注为 #{number}', { number: saved.n }));
};
const saveAndSend = () => {
const saved = saveAnnotation();
if (!saved) {
setMessage(t('未能添加标注'));
return;
}
let result = 'failed';
try {
if (typeof sendOneMark === 'function') result = sendOneMark(saved);
} catch (error) {
result = 'failed';
}
setMessage(result === 'ok' ? t('已填入输入框') : result === 'copied' ? t('已复制到剪贴板') : t('发送失败'));
};
const pathLine = node.kind === 'module' ? node.path : node.path && node.path !== currentPath ? node.path : '';
const header = h(
'div',
{ className: 'dshcv-flowcardhead' },
h(
'div',
{ className: 'dshcv-flowcardtitlewrap' },
h('span', { className: 'dshcv-flowcardkind', 'data-kind': node.kind }, flowNodeGlyph(node.kind)),
h('span', { className: 'dshcv-flowcardtitle', title: node.label }, node.label),
),
pinned
? h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': 'quiet',
title: t('关闭'),
'aria-label': t('关闭'),
onClick: props.onClose,
},
'×',
)
: null,
);
const meta = h(
'div',
{ className: 'dshcv-flowcardmeta' },
pathLine ? h('span', { className: 'dshcv-flowcardpath', title: pathLine }, pathLine) : null,
pathLine && node.subtitle ? ' · ' : null,
node.subtitle ? h('span', null, node.subtitle) : null,
nodeMarks.length
? h(
'span',
{ className: 'dshcv-flowcardtags' },
nodeMarks.slice(0, 6).map((mark) => h('span', { key: mark.id, className: 'dshcv-flowtag', title: mark.note || '' }, '#' + mark.n)),
nodeMarks.length > 6 ? h('span', { className: 'dshcv-flowtag' }, '+' + (nodeMarks.length - 6)) : null,
)
: null,
);
const editor = h(
'div',
{ className: 'dshcv-flowannot', onPointerDown: pinned ? undefined : props.onNoteFocus },
picked
? h(
'div',
{ className: 'dshcv-flowpicked' },
h('span', null, t('已选第 {from}–{to} 行', { from: picked.from, to: picked.to })),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': 'quiet',
title: t('关闭'),
'aria-label': t('关闭'),
onClick: () => setPicked(null),
},
'×',
),
)
: null,
h('textarea', {
ref: noteRef,
className: 'dshcv-flowcardnote',
value: note,
placeholder: t('写下对这段代码的修改意见'),
spellCheck: false,
onChange: (event) => setNote(event.target.value),
onFocus: pinned ? undefined : props.onNoteFocus,
}),
h(
'div',
{ className: 'dshcv-flowcardactions' },
h(
'button',
{ type: 'button', className: 'dshcv-btn', 'data-kind': 'primary', onClick: saveAndSend },
exactMark ? t('更新并发送') : t('添加并发送'),
),
h(
'button',
{ type: 'button', className: 'dshcv-btn', 'data-kind': 'quiet', onClick: saveOnly },
exactMark ? t('更新标注') : t('添加标注'),
),
props.onOpenSource
? h(
'button',
{ type: 'button', className: 'dshcv-btn', 'data-kind': 'quiet', onClick: () => props.onOpenSource(codeStart) },
t('在源代码中打开第 {line} 行', { line: codeStart }),
)
: null,
message ? h('span', { className: 'dshcv-msg' }, message) : null,
),
);
const style = {
left: props.left + 'px',
top: props.top + 'px',
width: props.width + 'px',
maxHeight: props.maxHeight + 'px',
};
return h(
'div',
{
className:
'dshcv-flowcard' +
(pinned ? ' is-pinned' : '') +
(props.leaving ? ' is-leaving' : '') +
(props.side === 'left' ? ' is-left' : ''),
style,
onPointerDown: (event) => event.stopPropagation(),
onPointerEnter: pinned ? undefined : props.onHoverEnter,
onPointerLeave: pinned ? undefined : props.onHoverLeave,
role: pinned ? 'dialog' : undefined,
tabIndex: pinned ? -1 : undefined,
'aria-label': node.label,
},
header,
meta,
h(
'div',
{
className: 'dshcv-flowcodewrap',
style: { maxHeight: codeHeight + 'px' },
ref: codeWrapRef,
onMouseUp: readPicked,
onKeyUp: readPicked,
},
h(FlowCodePreview, {
code: previewCode,
lang: nodeLang,
startLine: previewStart,
pickedFrom: picked ? picked.from : 0,
pickedTo: picked ? picked.to : 0,
}),
),
editor,
);
}
function flowNodeSubtitle(node, labels) {
if (node.kind === 'module') return labels.functionsCount.replace('{count}', String((node.functions || []).length));
if (node.kind === 'start' || node.kind === 'end' || node.synthetic) return '';
const from = node.headerLine || node.startLine || 1;
const to = node.endLine || from;
return labels.linesRange.replace('{from}', String(from)).replace('{to}', String(to));
}
function flowBuildLayout(analysis, labels, direction, options) {
const opts = options || {};
if (analysis && Array.isArray(analysis.classes) && analysis.classes.length) {
return flowBuildClassLayout(analysis, labels, direction, opts);
}
const nodes = analysis.nodes.map((node) => Object.assign({}, node, { subtitle: flowNodeSubtitle(node, labels) }));
const layout = flowLayout(nodes, analysis.edges, { direction, groups: analysis.groups || [], effort: opts.effort });
if (analysis.depthRails) layout.depthRails = true;
if (opts.fitKey) layout.fitKey = opts.fitKey;
return layout;
}
function flowComputeLayout(task) {
const job = flowComputeLayoutSteps(task);
for (const step of job.steps) step();
return job.result();
}
function flowComputeLayoutSteps(task) {
const labels = task.labels || {};
let layout = null;
if (task.kind === 'module') {
return {
steps: [
() => {
layout = flowBuildLayout(flowAnalyzeModule(task.files || [], task.docPath || '', labels), labels, 'LR', { fitKey: task.fitKey, effort: task.effort });
},
],
result: () => layout,
};
}
if (task.kind === 'line') {
const job = flowLineFlowParts(task.lines || [], task.lang, labels, task.docPath, { collapsedGroups: task.collapsedGroups });
return {
steps: job.steps.concat([
() => {
layout = flowBuildLayout(job.result(), labels, 'TB', { collapsed: task.collapsed || {}, fitKey: task.fitKey, effort: task.effort });
},
]),
result: () => layout,
};
}
return {
steps: [
() => {
const analysis = flowAnalyzeFunctions(task.lines || [], task.lang, labels, task.docPath);
layout = flowBuildLayout(analysis, labels, 'LR', { collapsed: task.collapsed || {}, fitKey: task.fitKey, effort: task.effort });
},
],
result: () => layout,
};
}
const FLOW_MIN_ZOOM = 0.02;
const FLOW_MAX_ZOOM = 2.4;
const FLOW_BUDGET = {
maxVisibleNodes: 600,
maxVisibleEdges: 1500,
maxDomElements: 4000,
overscanPx: 300,
maxLineNodes: 1500,
maxModuleFiles: 200,
layoutMs: 300,
workerMs: 2000,
};
function flowBudgetCheck(stats) {
const measured = stats || {};
const reasons = [];
if (measured.visibleNodes > FLOW_BUDGET.maxVisibleNodes) reasons.push('nodes');
if (measured.visibleEdges > FLOW_BUDGET.maxVisibleEdges) reasons.push('edges');
if (measured.domElements > FLOW_BUDGET.maxDomElements) reasons.push('dom');
if (measured.layoutMs > FLOW_BUDGET.layoutMs) reasons.push('layout-ms');
if (measured.lineNodes > FLOW_BUDGET.maxLineNodes) reasons.push('line-nodes');
if (measured.moduleFiles > FLOW_BUDGET.maxModuleFiles) reasons.push('module-files');
const truncating = reasons.includes('line-nodes') || reasons.includes('module-files');
return {
ok: reasons.length === 0,
level: reasons.length ? (truncating ? 'truncate' : 'degrade') : 'ok',
reasons,
limits: FLOW_BUDGET,
};
}
function flowReadPreference(name, fallback) {
try {
const raw = localStorage.getItem('dsh.canvas.flow.' + name);
if (raw === null) return fallback;
if (name === 'granularity' && !FLOW_GRANULARITIES.includes(raw)) return fallback;
if (name === 'style' && !FLOW_STYLES.includes(raw)) return fallback;
return raw;
} catch {
}
return fallback;
}
function flowWritePreference(name, value) {
try {
localStorage.setItem('dsh.canvas.flow.' + name, String(value));
} catch {
}
}
function flowLangOverrideKey(path) {
return 'dsh.canvas.flow.lang.' + flowSlashPath(path);
}
function flowReadLangOverride(path) {
try {
const raw = localStorage.getItem(flowLangOverrideKey(path));
return raw && FLOW_LANG_FAMILY[raw] ? raw : '';
} catch {
return '';
}
}
function flowWriteLangOverride(path, value) {
try {
const key = flowLangOverrideKey(path);
if (value && FLOW_LANG_FAMILY[value]) localStorage.setItem(key, value);
else localStorage.removeItem(key);
} catch {
}
}
async function flowReadWhole(sessionId, path, signal, onPage) {
const files = workspaceFiles();
if (!files || typeof files.read !== 'function') throw new Error('workspaceFiles.read unavailable');
const location = workspaceLocation(await workspaceRoot(sessionId, signal), path);
const lines = [];
let offset = 1;
let version;
let absolutePath = location.path;
let pages = 0;
for (;;) {
if (signal && signal.aborted) throw new Error('aborted');
const result = unwrap(await files.read(sessionId, location, { offset }, signal));
if (!result) throw new Error('empty read result');
if (result.absolutePath) absolutePath = String(result.absolutePath);
if (result.version !== undefined) version = result.version;
const count = Number(result.lines) || 0;
if (count > 0) {
const pageLines = String(result.text || '').split('\n');
const limit = Math.min(count, pageLines.length);
for (let i = 0; i < limit; i += 1) lines.push(pageLines[i]);
for (let i = limit; i < count; i += 1) lines.push('');
offset += count;
}
pages += 1;
if (onPage) onPage({ lines: lines.length, pages, eof: Boolean(result.eof) });
if (result.eof) break;
if (!count) break;
await new Promise((resolve) => setTimeout(resolve, 0));
}
return { lines, version, absolutePath };
}
function flowContextAround(lines, startLine, endLine) {
try {
const rows = lines || [];
const startIndex = Math.max(0, Number(startLine) - 1);
const offset = rows.slice(0, startIndex).reduce((sum, row) => sum + String(row).length + 1, 0);
const source = rows.join('\n');
const block = rows.slice(startIndex, Math.max(startIndex + 1, Number(endLine))).join('\n');
return {
before: source.slice(Math.max(0, offset - 24), offset),
after: source.slice(offset + block.length, offset + block.length + 24),
};
} catch {
return undefined;
}
}
function flowNodePath(node, currentPath) {
return String(node.path || currentPath || '');
}
function flowNodeLineRange(node) {
const from = Number(node.startLine) || 1;
return { from, to: Number(node.endLine) || from };
}
function flowTextMarkRange(mark, node, currentPath) {
if (!mark || mark.kind !== 'text' || !Array.isArray(mark.lines) || node.synthetic) return null;
if (!sameFile(mark.path, flowNodePath(node, currentPath))) return null;
return flowNodeLineRange(node);
}
function flowMarkHitsNode(node, mark, currentPath) {
const range = flowTextMarkRange(mark, node, currentPath);
if (!range) return false;
return mark.lines[0] <= range.to && mark.lines[1] >= range.from;
}
function flowNodeExactMark(node, marks, currentPath) {
return (marks || []).find((mark) => {
const range = flowTextMarkRange(mark, node, currentPath);
return range && mark.lines[0] === range.from && mark.lines[1] === range.to;
});
}
function flowInitialView(layout, stage, granularity) {
const padding = 54;
if (!layout || !layout.nodes.length) return { zoom: 1, x: 0, y: 0 };
if (layout.groups && layout.groups.length > 1) {
const sidePadding = 24;
const zoom = Math.max(FLOW_MIN_ZOOM, Math.min(1, (stage.w - sidePadding * 2) / layout.width));
const fitsHeight = layout.height * zoom <= stage.h - sidePadding * 2;
return { zoom, x: (stage.w - layout.width * zoom) / 2, y: fitsHeight ? (stage.h - layout.height * zoom) / 2 : sidePadding };
}
const fit = Math.min(stage.w / (layout.width + padding * 2), stage.h / (layout.height + padding * 2), 1);
if (fit >= 0.55) {
return { zoom: fit, x: (stage.w - layout.width * fit) / 2, y: (stage.h - layout.height * fit) / 2 };
}
const focus =
layout.nodes.find((node) => node.active) ||
layout.nodes.find((node) => !node.parentClass && node.kind === 'module') ||
layout.nodes.find((node) => !node.parentClass && node.kind === 'class') ||
layout.nodes.find((node) => !node.parentClass && (node.kind === 'function' || node.kind === 'method')) ||
layout.nodes.find((node) => node.kind === 'class' || node.kind === 'function' || node.kind === 'method') ||
layout.nodes.find((node) => node.kind === 'start') ||
layout.nodes[0];
const zoom = Math.max(0.62, Math.min(0.84, fit < 0.55 ? 0.78 : fit));
const anchorY = granularity === 'line' || (layout.direction === 'TB') ? stage.h * 0.22 : stage.h * 0.5;
return {
zoom,
x: stage.w / 2 - (focus.x + focus.w / 2) * zoom,
y: anchorY - (focus.y + focus.h / 2) * zoom,
};
}
function flowFitView(layout, stage) {
if (!layout || !layout.nodes.length) return { zoom: 1, x: 0, y: 0 };
const padding = 30;
const fit = Math.min(stage.w / (layout.width + padding * 2), stage.h / (layout.height + padding * 2), 1.2);
const zoom = Math.max(FLOW_MIN_ZOOM, fit);
return { zoom, x: (stage.w - layout.width * zoom) / 2, y: (stage.h - layout.height * zoom) / 2 };
}
function flowZoomAtPoint(view, nextZoom, px, py) {
const zoom = Math.max(FLOW_MIN_ZOOM, Math.min(FLOW_MAX_ZOOM, nextZoom));
const worldX = (px - view.x) / view.zoom;
const worldY = (py - view.y) / view.zoom;
return { zoom, x: px - worldX * zoom, y: py - worldY * zoom };
}
function flowCardLink(placement, node, view) {
if (!placement || !node || !view) return null;
const nodeX = view.x + (node.x + node.w / 2) * view.zoom;
const nodeY = view.y + (node.y + node.h / 2) * view.zoom;
const side = placement.side;
const fromX =
side === 'left'
? placement.left + placement.width
: side === 'right'
? placement.left
: Math.min(Math.max(nodeX, placement.left + 16), placement.left + placement.width - 16);
const fromY =
side === 'top'
? placement.top + (placement.height || 0)
: side === 'bottom'
? placement.top
: Math.min(Math.max(nodeY, placement.top + 12), placement.top + 40);
return { x1: fromX, y1: fromY, x2: nodeX, y2: nodeY };
}
function flowViewportRect(view, stage) {
return { x: -view.x / view.zoom, y: -view.y / view.zoom, w: stage.w / view.zoom, h: stage.h / view.zoom };
}
function flowWorldRect(view, stage, overscanPx) {
const margin = Math.max(90, (overscanPx === undefined ? FLOW_BUDGET.overscanPx : overscanPx) / view.zoom);
const viewport = flowViewportRect(view, stage);
return { x: viewport.x - margin, y: viewport.y - margin, w: viewport.w + margin * 2, h: viewport.h + margin * 2 };
}
function flowRectContains(outer, inner) {
if (!outer || !inner) return false;
return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}
const FLOW_EDGE_RANK = { loop: 0, true: 1, false: 1, case: 1, jump: 2, early: 2, call: 2, import: 3, flow: 4 };
function flowEdgeWeight(edge) {
if (!edge) return Number.MAX_SAFE_INTEGER;
const rank = FLOW_EDGE_RANK[edge.kind] === undefined ? FLOW_EDGE_RANK.flow : FLOW_EDGE_RANK[edge.kind];
const box = edge.bbox || [0, 0, 0, 0];
return rank * 1e6 - Math.hypot(box[2] - box[0], box[3] - box[1]);
}
function flowVisibleInRect(layout, world, index) {
if (!layout || !world) return { nodes: [], edges: [] };
const candidates = index ? flowIndexQuery(index, world) : { nodes: layout.nodes, edges: layout.edges };
let nodes = candidates.nodes.filter((node) => flowBoxHitsWorld([node.x, node.y, node.x + node.w, node.y + node.h], world));
let edges = candidates.edges.filter((edge) => flowBoxHitsWorld(edge.bbox, world));
const totalNodes = nodes.length;
const totalEdges = edges.length;
if (nodes.length > FLOW_BUDGET.maxVisibleNodes) {
const cx = world.x + world.w / 2;
const cy = world.y + world.h / 2;
const ranked = nodes.map((node, order) => ({
node,
order,
distance: Math.hypot(node.x + node.w / 2 - cx, node.y + node.h / 2 - cy),
}));
ranked.sort((left, right) => left.distance - right.distance || left.order - right.order);
nodes = ranked.slice(0, FLOW_BUDGET.maxVisibleNodes).sort((left, right) => left.order - right.order).map((entry) => entry.node);
}
if (edges.length > FLOW_BUDGET.maxVisibleEdges) {
const ranked = edges.map((edge, order) => ({ edge, order, weight: flowEdgeWeight(edge) }));
ranked.sort((left, right) => left.weight - right.weight || left.order - right.order);
edges = ranked.slice(0, FLOW_BUDGET.maxVisibleEdges).sort((left, right) => left.order - right.order).map((entry) => entry.edge);
}
return { nodes, edges, totalNodes, totalEdges };
}
function flowVisibleGraph(layout, stage, view, index) {
return flowVisibleInRect(layout, flowWorldRect(view, stage), index);
}
function flowViewTransform(view) {
return 'translate(' + view.x + 'px, ' + view.y + 'px) scale(' + view.zoom + ')';
}
function flowArrowSize(zoom) {
const value = Number(zoom);
if (!Number.isFinite(value) || value <= 0) return 40;
return Math.round(Math.max(8, Math.min(40, 5 / value)));
}
function flowSizeArrowheads(defs, zoom) {
if (!defs || typeof defs.querySelectorAll !== 'function') return;
const size = String(flowArrowSize(zoom));
const markers = defs.querySelectorAll('marker');
for (let index = 0; index < markers.length; index += 1) {
markers[index].setAttribute('markerWidth', size);
markers[index].setAttribute('markerHeight', size);
}
}
function flowApplyViewDom(refs, view) {
if (!refs || !view) return;
const world = refs.world && refs.world.current;
const back = refs.worldBack && refs.worldBack.current;
const grid = refs.grid && refs.grid.current;
const edgeGroup = refs.edgeGroup && refs.edgeGroup.current;
const transform = flowViewTransform(view);
if (world) world.style.transform = transform;
if (back) back.style.transform = transform;
if (edgeGroup) edgeGroup.setAttribute('transform', 'translate(' + view.x + ' ' + view.y + ') scale(' + view.zoom + ')');
const shapeGroup = refs.shapeGroup && refs.shapeGroup.current;
if (shapeGroup) shapeGroup.setAttribute('transform', 'translate(' + view.x + ' ' + view.y + ') scale(' + view.zoom + ')');
const coarseGrid = refs.gridCoarse && refs.gridCoarse.current;
if (grid || coarseGrid) {
const layers = flowGridLayers(view.zoom);
for (const [layer, spec] of [[grid, layers.fine], [coarseGrid, layers.coarse]]) {
if (!layer) continue;
layer.style.backgroundSize = spec.size + 'px ' + spec.size + 'px';
layer.style.backgroundPosition = view.x + 'px ' + view.y + 'px';
layer.style.opacity = String(spec.opacity);
}
}
const inverse = String(1 / view.zoom);
for (const layer of [world, back]) {
if (layer && layer.style && typeof layer.style.setProperty === 'function') layer.style.setProperty('--flow-inv-zoom', inverse);
}
flowSizeArrowheads(refs.defs && refs.defs.current, view.zoom);
const zoomLabel = refs.zoomLabel && refs.zoomLabel.current;
if (zoomLabel) zoomLabel.textContent = Math.round(view.zoom * 100) + '%';
const minimap = refs.minimap && refs.minimap.current;
const frame = minimap && minimap.frame && minimap.frame.current;
if (frame && minimap.geometry && minimap.stage) {
const rect = flowViewportRect(view, minimap.stage);
const scale = minimap.geometry.scale;
frame.style.left = (rect.x - minimap.geometry.x) * scale + 'px';
frame.style.top = (rect.y - minimap.geometry.y) * scale + 'px';
frame.style.width = rect.w * scale + 'px';
frame.style.height = rect.h * scale + 'px';
}
}
const flowDiagState = { last: null };
function flowDebugOn() {
try {
return localStorage.getItem('dsh.canvas.debug') === '1';
} catch {
return false;
}
}
function flowRecordDiag(stats) {
if (!flowDebugOn()) return;
flowDiagState.last = stats;
if (typeof window === 'undefined') return;
try {
window.__dshCanvasFlowReport = () => flowDiagState.last;
const base = window.__dshCanvasReport;
if (typeof base === 'function' && !base.flowPatched) {
const wrapped = () => Object.assign({}, base(), { flow: flowDiagState.last });
wrapped.flowPatched = true;
window.__dshCanvasReport = wrapped;
}
} catch {
}
}
const FLOW_LOD_TIERS = ['full', 'compact', 'block', 'density'];
const FLOW_LOD_ZOOM = { full: 0.9, compact: 0.5, block: 0.3 };
const FLOW_LOD_HYSTERESIS = 0.05;
function flowLodRank(tier) {
const rank = FLOW_LOD_TIERS.indexOf(tier);
return rank < 0 ? 0 : rank;
}
function flowLodNatural(zoom) {
if (zoom >= FLOW_LOD_ZOOM.full) return 'full';
if (zoom >= FLOW_LOD_ZOOM.compact) return 'compact';
if (zoom >= FLOW_LOD_ZOOM.block) return 'block';
return 'density';
}
function flowLodTier(zoom, previous) {
const value = Number.isFinite(zoom) ? zoom : 1;
const natural = flowLodNatural(value);
if (!previous || FLOW_LOD_TIERS.indexOf(previous) < 0 || previous === natural) return natural;
const from = flowLodRank(previous);
const to = flowLodRank(natural);
if (Math.abs(from - to) !== 1) return natural;
if (to > from) {
return value >= FLOW_LOD_ZOOM[previous] - FLOW_LOD_HYSTERESIS ? previous : natural;
}
return value < FLOW_LOD_ZOOM[natural] + FLOW_LOD_HYSTERESIS ? previous : natural;
}
function flowBudgetHeavy(budget) {
if (!budget || budget.ok) return false;
const reasons = budget.reasons || [];
return reasons.indexOf('nodes') >= 0 || reasons.indexOf('edges') >= 0 || reasons.indexOf('dom') >= 0;
}
function flowLodForBudget(lod, budget, settled) {
if (!flowBudgetHeavy(budget)) return lod;
const rank = flowLodRank(lod);
if (settled) return FLOW_LOD_TIERS[Math.max(rank, flowLodRank('block'))];
return FLOW_LOD_TIERS[Math.min(FLOW_LOD_TIERS.length - 1, rank + 1)];
}
const FLOW_INDEX_CELL = 512;
const FLOW_INDEX_OFFSET = 500000;
function flowCellKey(cx, cy) {
return (cx + FLOW_INDEX_OFFSET) * 1000001 + (cy + FLOW_INDEX_OFFSET);
}
function flowIndexInsert(buckets, box, item) {
const x0 = Math.floor(box[0] / FLOW_INDEX_CELL);
const x1 = Math.floor(box[2] / FLOW_INDEX_CELL);
const y0 = Math.floor(box[1] / FLOW_INDEX_CELL);
const y1 = Math.floor(box[3] / FLOW_INDEX_CELL);
for (let cx = x0; cx <= x1; cx += 1) {
for (let cy = y0; cy <= y1; cy += 1) {
const key = flowCellKey(cx, cy);
const bucket = buckets.get(key);
if (bucket) bucket.push(item);
else buckets.set(key, [item]);
}
}
}
function flowSpatialIndex(layout) {
const nodes = (layout && layout.nodes) || [];
const edges = (layout && layout.edges) || [];
const index = {
cell: FLOW_INDEX_CELL,
nodeBuckets: new Map(),
edgeBuckets: new Map(),
nodeOrder: new Map(),
edgeOrder: new Map(),
nodes: 0,
edges: 0,
};
for (let order = 0; order < nodes.length; order += 1) {
const node = nodes[order];
index.nodeOrder.set(node, order);
flowIndexInsert(index.nodeBuckets, [node.x, node.y, node.x + node.w, node.y + node.h], node);
index.nodes += 1;
}
for (let order = 0; order < edges.length; order += 1) {
const edge = edges[order];
if (!edge.bbox) continue;
index.edgeOrder.set(edge, order);
flowIndexInsert(index.edgeBuckets, edge.bbox, edge);
index.edges += 1;
}
return index;
}
function flowIndexQuery(index, world) {
const result = { nodes: [], edges: [] };
if (!index || !world) return result;
const x0 = Math.floor(world.x / index.cell);
const x1 = Math.floor((world.x + world.w) / index.cell);
const y0 = Math.floor(world.y / index.cell);
const y1 = Math.floor((world.y + world.h) / index.cell);
const collect = (buckets, order, into) => {
const seen = new Set();
for (let cx = x0; cx <= x1; cx += 1) {
for (let cy = y0; cy <= y1; cy += 1) {
const bucket = buckets.get(flowCellKey(cx, cy));
if (!bucket) continue;
for (const item of bucket) {
if (seen.has(item)) continue;
seen.add(item);
into.push(item);
}
}
}
into.sort((left, right) => order.get(left) - order.get(right));
};
collect(index.nodeBuckets, index.nodeOrder, result.nodes);
collect(index.edgeBuckets, index.edgeOrder, result.edges);
return result;
}
function flowBoxHitsWorld(box, world) {
if (!box || !world) return false;
return box[2] >= world.x && box[0] <= world.x + world.w && box[3] >= world.y && box[1] <= world.y + world.h;
}
const FLOW_LAYOUT_SCALE = { reduced: 400, minimal: 1500 };
const FLOW_EFFORT_LEVELS = {
full: { sweeps: 4, crossings: true },
reduced: { sweeps: 1, crossings: false },
minimal: { sweeps: 0, crossings: false },
};
function flowLayoutEffort(nodeCount, override) {
const count = Number(nodeCount) || 0;
const level = FLOW_EFFORT_LEVELS[override]
? override
: count > FLOW_LAYOUT_SCALE.minimal
? 'minimal'
: count > FLOW_LAYOUT_SCALE.reduced
? 'reduced'
: 'full';
return Object.assign({ level }, FLOW_EFFORT_LEVELS[level]);
}
function flowEdgeLook(edge) {
const kind = edge && edge.kind;
const line =
kind === 'false'
? 'is-false'
: kind === 'loop'
? 'is-loop'
: kind === 'call'
? 'is-call'
: kind === 'import'
? 'is-import'
: kind === 'jump'
? 'is-jump'
: kind === 'early'
? 'is-early'
: '';
const back = Boolean(edge && edge.back) && !line ? 'is-back' : '';
const style = line || back;
const soft = kind === 'false' || kind === 'import' || kind === 'jump' || kind === 'early';
return {
line: style,
group: kind === 'loop' ? 'is-loop' : '',
marker: style === 'is-back' || kind === 'loop' ? '-accent' : soft ? '-soft' : '',
};
}
function flowNodeMap(layout) {
const map = new Map();
for (const node of (layout && layout.nodes) || []) map.set(node.id, node);
return map;
}
function flowMergeEdges(edges, nodeMap) {
const groups = new Map();
for (const edge of edges || []) {
if (!edge || edge.from === edge.to) continue;
const from = nodeMap && nodeMap.get(edge.from);
const to = nodeMap && nodeMap.get(edge.to);
if (!from || !to) continue;
const look = flowEdgeLook(edge);
const key = look.line || 'plain';
const segment =
'M' + Math.round(from.x + from.w / 2) + ' ' + Math.round(from.y + from.h / 2) +
'L' + Math.round(to.x + to.w / 2) + ' ' + Math.round(to.y + to.h / 2);
const group = groups.get(key);
if (group) {
group.d += segment;
group.count += 1;
} else {
groups.set(key, { key, line: look.line, d: segment, count: 1 });
}
}
return [...groups.values()];
}
function flowMinimapGeometry(layout, boxW, boxH) {
const nodes = (layout && layout.nodes) || [];
if (!nodes.length) return null;
let minX = Infinity;
let minY = Infinity;
let maxX = -Infinity;
let maxY = -Infinity;
for (const node of nodes) {
minX = Math.min(minX, node.x);
minY = Math.min(minY, node.y);
maxX = Math.max(maxX, node.x + node.w);
maxY = Math.max(maxY, node.y + node.h);
}
const pad = 24;
const w = Math.max(1, maxX - minX + pad * 2);
const h = Math.max(1, maxY - minY + pad * 2);
const scale = Math.min(boxW / w, boxH / h);
return { x: minX - pad, y: minY - pad, w, h, scale, width: w * scale, height: h * scale };
}
function flowContentRect(layout) {
const nodes = (layout && layout.nodes) || [];
if (!nodes.length) return null;
let minX = Infinity;
let minY = Infinity;
let maxX = -Infinity;
let maxY = -Infinity;
for (const node of nodes) {
minX = Math.min(minX, node.x);
minY = Math.min(minY, node.y);
maxX = Math.max(maxX, node.x + node.w);
maxY = Math.max(maxY, node.y + node.h);
}
return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}
function flowMinZoom(layout, stage) {
if (!layout || !layout.nodes.length || !stage || !stage.w || !stage.h) return FLOW_MIN_ZOOM;
return Math.max(FLOW_MIN_ZOOM, flowFitView(layout, stage).zoom * 0.5);
}
function flowClampView(view, bounds) {
const limit = bounds || {};
const minZoom = limit.minZoom > 0 ? limit.minZoom : FLOW_MIN_ZOOM;
const maxZoom = limit.maxZoom > 0 ? limit.maxZoom : FLOW_MAX_ZOOM;
const zoom = Math.max(minZoom, Math.min(maxZoom, Number(view.zoom) || 1));
const stage = limit.stage;
const rect = limit.rect;
if (!stage || !stage.w || !stage.h || !rect) return { zoom, x: view.x, y: view.y };
const slackX = stage.w / zoom;
const slackY = stage.h / zoom;
const clampAxis = (value, low, high) => (low <= high ? Math.max(low, Math.min(high, value)) : (low + high) / 2);
return {
zoom,
x: clampAxis(view.x, stage.w - (rect.x + rect.w + slackX) * zoom, (slackX - rect.x) * zoom),
y: clampAxis(view.y, stage.h - (rect.y + rect.h + slackY) * zoom, (slackY - rect.y) * zoom),
};
}
const FLOW_DOM_PER_NODE = { full: 5, compact: 3, block: 3, density: 1 };
const FLOW_DOM_PER_EDGE = { full: 3, compact: 2, block: 0, density: 0 };
const FLOW_DOM_PER_GROUP = 4;
const FLOW_DOM_BASE = 40;
function flowDomEstimate(stats) {
const measured = stats || {};
const tier = FLOW_DOM_PER_NODE[measured.lod] ? measured.lod : 'full';
const nodes = Math.max(0, Number(measured.nodes) || 0);
const edges = Math.max(0, Number(measured.edges) || 0);
const groups = Math.max(0, Number(measured.groups) || 0);
const edgeElements = tier === 'block' ? Math.min(edges, 8) : edges * FLOW_DOM_PER_EDGE[tier];
return FLOW_DOM_BASE + groups * FLOW_DOM_PER_GROUP + nodes * FLOW_DOM_PER_NODE[tier] + edgeElements;
}
function flowLodStep(lod, steps) {
const total = Number(steps) || 0;
const rank = flowLodRank(lod) + (total > 0 ? Math.round(total) : 0);
return FLOW_LOD_TIERS[Math.max(0, Math.min(FLOW_LOD_TIERS.length - 1, rank))];
}
const FLOW_LOD_FRAME_PENALTY = 1;
function flowFramePenalty(previous) {
const value = Number(previous) || 0;
return Math.min(FLOW_LOD_FRAME_PENALTY, Math.max(0, value + 1));
}
const FLOW_GRID_BASE = 26;
function flowGridLayers(zoom) {
const value = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
const fine = FLOW_GRID_BASE * value;
const fineOpacity = Math.max(0, Math.min(1, (fine - 7) / 5));
return {
fine: { size: Math.max(4, fine), opacity: fineOpacity },
coarse: { size: Math.max(16, fine * 4), opacity: 1 - fineOpacity },
};
}
const FLOW_NAV_SIDE_PENALTY = 2.5;
function flowNearestNodeInDirection(layout, fromId, direction) {
if (!layout || !fromId || !Array.isArray(layout.nodes)) return '';
const from = layout.nodes.find((node) => node.id === fromId);
if (!from) return '';
const fx = from.x + from.w / 2;
const fy = from.y + from.h / 2;
let best = '';
let bestScore = Infinity;
for (const node of layout.nodes) {
if (node.id === fromId || node.interactive === false || node.synthetic || node.classInfo) continue;
const dx = node.x + node.w / 2 - fx;
const dy = node.y + node.h / 2 - fy;
let primary = 0;
let side = 0;
if (direction === 'left') {
primary = -dx;
side = Math.abs(dy);
} else if (direction === 'right') {
primary = dx;
side = Math.abs(dy);
} else if (direction === 'up') {
primary = -dy;
side = Math.abs(dx);
} else if (direction === 'down') {
primary = dy;
side = Math.abs(dx);
} else {
return '';
}
if (primary <= 0) continue;
const score = primary + side * FLOW_NAV_SIDE_PENALTY;
if (score < bestScore) {
bestScore = score;
best = node.id;
}
}
return best;
}
function flowPinchDistance(a, b) {
if (!a || !b) return 0;
return Math.hypot(a.x - b.x, a.y - b.y);
}
function flowPinchView(start, startDistance, startCenter, distance, center) {
if (!start || !startCenter || !center) return start || { zoom: 1, x: 0, y: 0 };
const base = Math.max(1, startDistance || 1);
const zoom = Math.max(FLOW_MIN_ZOOM, Math.min(FLOW_MAX_ZOOM, start.zoom * (Math.max(1, distance) / base)));
const worldX = (startCenter.x - start.x) / start.zoom;
const worldY = (startCenter.y - start.y) / start.zoom;
return { zoom, x: center.x - worldX * zoom, y: center.y - worldY * zoom };
}
function flowSearchNodes(layout, query) {
const text = String(query || '').trim();
if (!layout || !Array.isArray(layout.nodes) || !text) return [];
const lineMatch = /^l?(\d+)$/i.exec(text);
const line = lineMatch ? Number(lineMatch[1]) : 0;
const needle = text.toLowerCase();
const matches = [];
for (const node of layout.nodes) {
if (node.interactive === false || node.synthetic || node.classInfo) continue;
if (line > 0) {
const from = node.startLine || node.line || 0;
const to = node.endLine || from;
if (from > 0 && line >= from && line <= to) matches.push(node.id);
continue;
}
const haystack = [node.label, node.subtitle, node.path].map((value) => String(value || '').toLowerCase()).join('\u0000');
if (haystack.indexOf(needle) >= 0) matches.push(node.id);
}
return matches;
}
function flowAnchorNode(layout, anchor) {
if (!layout || !anchor || !Array.isArray(layout.nodes)) return null;
const nodes = layout.nodes.filter((node) => node.interactive !== false && !node.synthetic);
const name = String(anchor.name || '');
if (name) {
const byName = nodes.find((node) => node.label === name || node.name === name);
if (byName) return byName;
}
const line = Number(anchor.line) || 0;
if (line > 0) {
const byLine = nodes.find((node) => {
const from = node.startLine || node.line || 0;
const to = node.endLine || from;
return from > 0 && line >= from && line <= to;
});
if (byLine) return byLine;
}
return null;
}
function flowTweenView(from, to, progress) {
if (!from || !to) return to || from || { zoom: 1, x: 0, y: 0 };
const value = Math.max(0, Math.min(1, Number(progress) || 0));
const eased = value < 0.5 ? 2 * value * value : 1 - Math.pow(-2 * value + 2, 2) / 2;
const fromZoom = from.zoom > 0 ? from.zoom : 1;
const toZoom = to.zoom > 0 ? to.zoom : fromZoom;
return {
zoom: fromZoom * Math.pow(toZoom / fromZoom, eased),
x: from.x + (to.x - from.x) * eased,
y: from.y + (to.y - from.y) * eased,
};
}
const FLOW_CHAIN_LIMIT = 60;
function flowAdjacency(layout) {
const map = new Map();
if (!layout || !Array.isArray(layout.edges)) return map;
for (const edge of layout.edges) {
if (!edge || !edge.from || !edge.to) continue;
if (!map.has(edge.from)) map.set(edge.from, []);
map.get(edge.from).push(edge);
}
return map;
}
function flowChainFrom(adjacency, nodeId, limit) {
const nodes = new Set();
const edges = new Set();
if (!adjacency || !nodeId) return { nodes, edges };
const cap = limit > 0 ? limit : FLOW_CHAIN_LIMIT;
const queue = [nodeId];
nodes.add(nodeId);
while (queue.length && nodes.size < cap) {
const list = adjacency.get(queue.shift()) || [];
for (const edge of list) {
edges.add(edge.id);
if (nodes.has(edge.to) || nodes.size >= cap) continue;
nodes.add(edge.to);
queue.push(edge.to);
}
}
return { nodes, edges };
}
const FLOW_WORKER_PREFIX = '/dsh-canvas/vendor/flow-worker/';
const FLOW_WORKER_EXACT = '/dsh-canvas/vendor?f=';
let flowWorkerHandle = null;
let flowWorkerShape = 'prefix';
let flowWorkerFailed = false;
let flowWorkerSeq = 0;
const flowWorkerPending = new Map();
function flowWorkerUrl(shape) {
return shape === 'exact'
? FLOW_WORKER_EXACT + encodeURIComponent('flow-worker/flow-worker.js')
: FLOW_WORKER_PREFIX + 'flow-worker.js';
}
function flowWorkerSettle(id, result) {
const entry = flowWorkerPending.get(id);
if (!entry) return;
flowWorkerPending.delete(id);
clearTimeout(entry.timer);
entry.resolve(result);
}
function flowWorkerSend(id, entry) {
if (!flowWorkerHandle) return false;
try {
flowWorkerHandle.postMessage({ id, task: entry.task });
return true;
} catch {
return false;
}
}
function flowWorkerDrop() {
const handle = flowWorkerHandle;
flowWorkerHandle = null;
if (handle) {
try {
handle.terminate();
} catch {
}
}
for (const id of [...flowWorkerPending.keys()]) flowWorkerSettle(id, { ok: false, reason: 'cancelled' });
}
function flowWorkerAttach() {
try {
const worker = new Worker(flowWorkerUrl(flowWorkerShape));
worker.onmessage = (event) => {
const data = event.data || {};
if (!data.ok) {
flowWorkerSettle(data.id, { ok: false, reason: 'error', error: String(data.error || '') });
return;
}
let layout = null;
try {
layout = JSON.parse(data.layout);
} catch {
layout = null;
}
flowWorkerSettle(
data.id,
layout ? { ok: true, layout, ms: Number(data.ms) || 0, via: 'worker' } : { ok: false, reason: 'error', error: 'unreadable layout' },
);
};
worker.onerror = () => flowWorkerRetry();
return worker;
} catch {
return null;
}
}
function flowWorkerRetry() {
const entries = [...flowWorkerPending.entries()];
flowWorkerHandle = null;
if (flowWorkerShape === 'prefix') {
flowWorkerShape = 'exact';
const handle = flowWorkerAttach();
if (handle) {
flowWorkerHandle = handle;
for (const [id, entry] of entries) {
if (!flowWorkerSend(id, entry)) flowWorkerSettle(id, { ok: false, reason: 'unavailable' });
}
return;
}
}
flowWorkerFailed = true;
for (const [id] of entries) flowWorkerSettle(id, { ok: false, reason: 'unavailable' });
}
function flowWorkerInstance() {
if (flowWorkerFailed) return null;
if (flowWorkerHandle) return flowWorkerHandle;
if (typeof Worker !== 'function') {
flowWorkerFailed = true;
return null;
}
const handle = flowWorkerAttach();
if (!handle) {
flowWorkerFailed = true;
return null;
}
flowWorkerHandle = handle;
return handle;
}
function flowWorkerRun(task, options) {
const timeoutMs = (options && options.timeoutMs) || 2000;
const id = ++flowWorkerSeq;
const promise = new Promise((resolve) => {
if (!flowWorkerInstance()) {
resolve({ ok: false, reason: 'unavailable' });
return;
}
const entry = {
task,
resolve,
timer: setTimeout(() => {
flowWorkerSettle(id, { ok: false, reason: 'timeout' });
flowWorkerDrop();
}, timeoutMs),
};
flowWorkerPending.set(id, entry);
if (!flowWorkerSend(id, entry)) {
flowWorkerPending.delete(id);
clearTimeout(entry.timer);
resolve({ ok: false, reason: 'unavailable' });
}
});
return {
id,
promise,
cancel() {
if (flowWorkerPending.has(id)) flowWorkerDrop();
},
};
}
function flowLangOverrideMap(files) {
const map = {};
for (const file of files || []) {
const override = flowReadLangOverride(file.path);
if (override) map[file.path] = override;
}
return map;
}
function useFlowNodeActions(options) {
const latestRef = React.useRef(null);
latestRef.current = options;
const pinNode = (nodeId, viaKey) => {
const current = latestRef.current;
const layout = current.layout;
const node = layout ? layout.nodes.find((item) => item.id === nodeId) : null;
const hoverApi = current.hover;
if (hoverApi) hoverApi.clearEnterTimer();
const keyPinRef = current.keyPinRef;
if (!node || node.interactive === false || node.synthetic) {
if (keyPinRef) keyPinRef.current = false;
return;
}
if (current.pinnedRef.current === nodeId) {
if (keyPinRef) keyPinRef.current = false;
current.pinnedRef.current = null;
current.setPinnedId(null);
return;
}
if (keyPinRef) keyPinRef.current = Boolean(viaKey);
current.pinnedRef.current = nodeId;
current.setPinnedId(nodeId);
if (hoverApi) hoverApi.hideHoverNow();
};
const toggleClass = (classId) => {
const current = latestRef.current;
current.pinnedRef.current = null;
current.setPinnedId(null);
if (current.hover) current.hover.hideHoverNow();
current.setCollapsedClasses((state) => {
const next = Object.assign({}, state);
if (next[classId]) delete next[classId];
else next[classId] = true;
try {
localStorage.setItem('dsh.canvas.flow.collapsed.' + current.docPath, JSON.stringify(next));
} catch {
}
return next;
});
};
const toggleGroup = (groupId) => {
const current = latestRef.current;
current.pinnedRef.current = null;
current.setPinnedId(null);
if (current.hover) current.hover.hideHoverNow();
current.setCollapsedGroups((state) => {
const next = Object.assign({}, state);
if (next[groupId]) delete next[groupId];
else next[groupId] = true;
try {
localStorage.setItem('dsh.canvas.flow.groups.' + current.docPath, JSON.stringify(next));
} catch {
}
return next;
});
};
const clearPin = () => {
const current = latestRef.current;
if (!current.pinnedRef.current) return;
current.pinnedRef.current = null;
current.setPinnedId(null);
};
const handlers = React.useMemo(
() => ({
onEnter: (nodeId) => latestRef.current.hover.maybeOpenHover(nodeId),
onLeave: (nodeId) => latestRef.current.hover.leaveHoverNode(nodeId),
onPin: (nodeId, viaKey) => pinNode(nodeId, viaKey),
onToggleClass: (classId) => toggleClass(classId),
onToggleGroup: (groupId) => toggleGroup(groupId),
}),
[],
);
return { pinNode, toggleClass, toggleGroup, clearPin, handlers };
}
function useFlowAnchor(options) {
const { layout, stage, viewRef, applyView } = options;
const anchorRef = React.useRef(null);
React.useEffect(() => {
const anchor = anchorRef.current;
if (!anchor || !layout) return;
anchorRef.current = null;
const node = flowAnchorNode(layout, anchor);
if (!node) return;
const view = viewRef.current;
applyView({ zoom: view.zoom, x: stage.w / 2 - (node.x + node.w / 2) * view.zoom, y: stage.h / 2 - (node.y + node.h / 2) * view.zoom }, true);
}, [layout]);
return (node) => {
anchorRef.current = node ? { name: String(node.label || node.name || ''), line: node.startLine || node.line || 0 } : null;
};
}
function useFlowStageDrag(options) {
const { viewRef, applyView } = options;
const dragRef = React.useRef(null);
const pinchRef = React.useRef(null);
const pointersRef = React.useRef(null);
if (!pointersRef.current) pointersRef.current = new Map();
const apiRef = React.useRef(null);
apiRef.current = options;
const stagePoint = (event, point) => {
const element = event.currentTarget;
const rect = element && typeof element.getBoundingClientRect === 'function' ? element.getBoundingClientRect() : { left: 0, top: 0 };
return { x: point.x - rect.left, y: point.y - rect.top };
};
const pinchPoints = (event) => {
const list = Array.from(pointersRef.current.values());
if (list.length < 2) return null;
const a = stagePoint(event, list[0]);
const b = stagePoint(event, list[1]);
return { distance: flowPinchDistance(a, b), center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
};
const handlers = React.useMemo(
() => ({
onPointerDown: (event) => {
if (event.button !== undefined && event.button !== 0) return;
const pointers = pointersRef.current;
pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
const target = event.target;
const closest = (selector) => (target && typeof target.closest === 'function' ? target.closest(selector) : null);
if (pointers.size >= 2) {
const points = pinchPoints(event);
if (points) {
pinchRef.current = { view: viewRef.current, distance: Math.max(1, points.distance), center: points.center };
dragRef.current = null;
if (typeof document !== 'undefined' && document.body) document.body.style.userSelect = '';
try {
if (event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId);
} catch {
}
if (apiRef.current.onDragStart) apiRef.current.onDragStart();
}
return;
}
if (closest('.dshcv-flowcard, .dshcv-flowstate, button, textarea, input, select, a')) return;
const nodeElement = closest('[data-flow-node]');
dragRef.current = {
pointerId: event.pointerId,
startX: event.clientX,
startY: event.clientY,
x: viewRef.current.x,
y: viewRef.current.y,
moved: false,
nodeId: nodeElement ? nodeElement.getAttribute('data-flow-node') : '',
};
try {
if (event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId);
} catch {
}
event.preventDefault();
if (apiRef.current.onPress) apiRef.current.onPress();
},
onPointerMove: (event) => {
const pointers = pointersRef.current;
if (pointers.has(event.pointerId)) pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
const pinch = pinchRef.current;
if (pinch) {
const points = pinchPoints(event);
if (!points) return;
applyView(flowPinchView(pinch.view, pinch.distance, pinch.center, points.distance, points.center), false);
return;
}
const drag = dragRef.current;
if (!drag || drag.pointerId !== event.pointerId) return;
if (!drag.moved) {
if (Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) <= 4) return;
drag.moved = true;
drag.x = viewRef.current.x;
drag.y = viewRef.current.y;
if (apiRef.current.onDragStart) apiRef.current.onDragStart();
if (typeof document !== 'undefined' && document.body) document.body.style.userSelect = 'none';
}
const dx = event.clientX - drag.startX;
const dy = event.clientY - drag.startY;
applyView({ zoom: viewRef.current.zoom, x: drag.x + dx, y: drag.y + dy }, false);
},
onPointerUp: (event) => {
const pointers = pointersRef.current;
pointers.delete(event.pointerId);
if (pinchRef.current) {
if (pointers.size < 2) pinchRef.current = null;
return;
}
const drag = dragRef.current;
if (!drag || drag.pointerId !== event.pointerId) return;
dragRef.current = null;
if (typeof document !== 'undefined' && document.body) document.body.style.userSelect = '';
try {
if (event.currentTarget.releasePointerCapture) event.currentTarget.releasePointerCapture(event.pointerId);
} catch {
}
if (drag.moved) return;
if (drag.nodeId) {
if (apiRef.current.onTapNode) apiRef.current.onTapNode(drag.nodeId);
return;
}
if (apiRef.current.onTapBlank) apiRef.current.onTapBlank();
},
onPointerCancel: (event) => {
const pointers = pointersRef.current;
pointers.delete(event.pointerId);
if (pinchRef.current) {
if (pointers.size < 2) pinchRef.current = null;
return;
}
const drag = dragRef.current;
if (!drag || drag.pointerId !== event.pointerId) return;
dragRef.current = null;
if (typeof document !== 'undefined' && document.body) document.body.style.userSelect = '';
try {
if (event.currentTarget.releasePointerCapture) event.currentTarget.releasePointerCapture(event.pointerId);
} catch {
}
},
}),
[],
);
return { handlers, dragRef };
}
function flowReadCollapsedMap(key) {
try {
const raw = JSON.parse(localStorage.getItem(key) || '{}');
return raw && typeof raw === 'object' ? raw : {};
} catch {
return {};
}
}
function useFlowDocEffects(options) {
const { path, stageRef, styleOpen, setStyleOpen, keyPinRef, pinnedId, setCollapsedClasses, setCollapsedGroups, setLangOverride } = options;
React.useEffect(() => {
const next = flowReadCollapsedMap('dsh.canvas.flow.collapsed.' + path);
setCollapsedClasses((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
const nextGroups = flowReadCollapsedMap('dsh.canvas.flow.groups.' + path);
setCollapsedGroups((current) => (JSON.stringify(current) === JSON.stringify(nextGroups) ? current : nextGroups));
setLangOverride(flowReadLangOverride(path));
}, [path]);
React.useEffect(() => {
if (!keyPinRef.current || !pinnedId) return;
keyPinRef.current = false;
const stageElement = stageRef.current;
const card = stageElement && typeof stageElement.querySelector === 'function' ? stageElement.querySelector('.dshcv-flowcard') : null;
if (card && typeof card.focus === 'function') card.focus();
}, [pinnedId]);
React.useEffect(() => {
if (!styleOpen) return undefined;
const onDown = (event) => {
const target = event.target;
if (target && typeof target.closest === 'function' && target.closest('.dshcv-flowstyle')) return;
setStyleOpen(false);
};
window.addEventListener('pointerdown', onDown, true);
return () => window.removeEventListener('pointerdown', onDown, true);
}, [styleOpen]);
}
function useFlowFocusLines(options) {
const { lines, layout, focusNode, stop } = options;
const appliedRef = React.useRef(null);
React.useEffect(() => {
if (!lines || !layout || !layout.nodes.length || appliedRef.current === lines) return;
const node = flowAnchorNode(layout, { name: '', line: lines[0] });
if (!node) return;
appliedRef.current = lines;
if (typeof stop === 'function') stop();
focusNode(node.id);
}, [lines, layout]);
}
function useFlowFirstPaint(layout) {
const [textLayout, setTextLayout] = React.useState(null);
const heavy = Boolean(layout && layout.nodes && layout.nodes.length > 200);
React.useEffect(() => {
if (!heavy || textLayout === layout) return undefined;
const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
const handle = raf(() => setTextLayout(layout));
return () => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(handle) : clearTimeout(handle));
}, [heavy, layout, textLayout]);
return !heavy || textLayout === layout;
}
function useFlowFollowMark(options) {
const { mark, layout, path, stageRef, viewRef, applyView } = options;
const followRef = React.useRef('');
React.useEffect(() => {
if (!mark || !layout) {
followRef.current = '';
return;
}
if ((!followHoverOn() && !mark.focus) || followRef.current === mark.id) return;
const target = layout.nodes.find((node) => flowMarkHitsNode(node, mark, path));
if (!target || !stageRef.current) return;
followRef.current = mark.id;
const rect = stageRef.current.getBoundingClientRect();
const current = viewRef.current;
const cx = current.x + (target.x + target.w / 2) * current.zoom;
const cy = current.y + (target.y + target.h / 2) * current.zoom;
if (cx < 70 || cx > rect.width - 70 || cy < 70 || cy > rect.height - 70) {
applyView(
{
zoom: current.zoom,
x: rect.width / 2 - (target.x + target.w / 2) * current.zoom,
y: rect.height / 2 - (target.y + target.h / 2) * current.zoom,
},
true,
);
}
}, [mark && mark.id, layout]);
}
const FLOW_FRAME_WINDOW_MS = 1000;
const FLOW_FRAME_MIN_FPS = 40;
const FLOW_FRAME_IDLE_MS = 600;
function useFlowFrameWatch(onSlow, onIdle) {
const stateRef = React.useRef({ raf: 0, lastWrite: 0, windowStart: 0, frames: 0 });
const onSlowRef = React.useRef(onSlow);
onSlowRef.current = onSlow;
const onIdleRef = React.useRef(onIdle);
onIdleRef.current = onIdle;
const tick = (now) => {
const state = stateRef.current;
if (now - state.lastWrite > FLOW_FRAME_IDLE_MS) {
state.raf = 0;
state.windowStart = 0;
state.frames = 0;
if (typeof onIdleRef.current === 'function') onIdleRef.current();
return;
}
if (!state.windowStart) state.windowStart = now;
state.frames += 1;
if (now - state.windowStart >= FLOW_FRAME_WINDOW_MS) {
const fps = Math.round((state.frames * 1000) / (now - state.windowStart));
if (fps < FLOW_FRAME_MIN_FPS && typeof onSlowRef.current === 'function') onSlowRef.current(fps);
state.windowStart = now;
state.frames = 0;
}
state.raf = requestAnimationFrame(tick);
};
const mark = React.useCallback(() => {
const state = stateRef.current;
state.lastWrite = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
if (state.raf || typeof requestAnimationFrame !== 'function') return;
state.raf = requestAnimationFrame(tick);
}, []);
React.useEffect(
() => () => {
if (stateRef.current.raf) cancelAnimationFrame(stateRef.current.raf);
stateRef.current.raf = 0;
},
[],
);
return mark;
}
const flowEmptyHover = () => ({ id: '' });
function useFlowSource(sessionId, docPath, reloadKey) {
const [textState, setTextState] = React.useState({ status: 'loading', lines: [], revision: 0, error: '', count: 0 });
const [progress, setProgress] = React.useState({ lines: 0, pages: 0 });
React.useEffect(() => {
setTextState({ status: 'loading', lines: [], revision: 0, error: '', count: 0 });
setProgress({ lines: 0, pages: 0 });
if (!sessionId) return undefined;
const controller = new AbortController();
let cancelled = false;
let pages = 0;
(async () => {
try {
const info = await readFileInfo(sessionId, docPath, controller.signal);
if (info && info.mtimeMs) noteFileVersion(docPath, info.mtimeMs);
const loaded = await flowReadWhole(sessionId, docPath, controller.signal, (page) => {
pages = page.pages;
if (!cancelled) setProgress({ lines: page.lines, pages: page.pages });
});
if (cancelled) return;
if (loaded.version !== undefined) noteFileVersion(docPath, loaded.version);
try {
relocateMarks(docPath, loaded.lines.join('\n'), Number(loaded.version) || 0);
} catch {
}
setProgress({ lines: loaded.lines.length, pages });
setTextState({ status: 'ready', lines: loaded.lines, revision: Date.now(), error: '', count: loaded.lines.length });
} catch (error) {
if (cancelled) return;
setTextState({ status: 'error', lines: [], revision: Date.now(), error: errText(error), count: 0 });
}
})();
return () => {
cancelled = true;
controller.abort();
};
}, [docPath, sessionId, reloadKey]);
return { textState, progress };
}
function useFlowModel(options) {
const { granularity, textState, moduleState, docPath, lang, labels, flowLocaleKey, collapsedClasses, collapsedKey, collapsedGroups, groupsKey, idleRef } = options;
const [model, setModel] = React.useState({ status: 'loading', layout: null, granularity: 'function', error: '', layoutMs: 0, via: '' });
const keptRef = React.useRef(null);
const slowKeyRef = React.useRef('');
const refineRef = React.useRef({ timer: 0, request: null });
React.useEffect(() => {
const isModule = granularity === 'module';
const source = isModule ? moduleState : textState;
if (source.status !== 'ready') {
setModel({ status: 'loading', layout: null, granularity, error: '', layoutMs: 0, via: '' });
return undefined;
}
let cancelled = false;
let mainTimer = 0;
setModel({ status: 'analyzing', layout: null, granularity, error: '', layoutMs: 0, via: '' });
const task = isModule
? {
kind: 'module',
files: moduleState.files,
docPath: normalizePath(docPath),
labels,
fitKey: [docPath, 'module', String(moduleState.revision), flowLocaleKey].join('|'),
langOverrides: flowLangOverrideMap(moduleState.files),
}
: {
kind: granularity === 'line' ? 'line' : 'function',
lines: textState.lines,
lang,
labels,
docPath,
collapsed: collapsedClasses,
collapsedGroups: Object.keys(collapsedGroups || {}).filter((id) => collapsedGroups[id]),
fitKey: [docPath, granularity, String(textState.revision), lang, flowLocaleKey].join('|'),
};
const slowKey = [docPath, granularity, lang, flowLocaleKey].join('|');
const fastFirst = slowKeyRef.current === slowKey;
const firstTask = fastFirst ? Object.assign({}, task, { effort: 'reduced' }) : task;
const runRefine = () => {
const refine = flowWorkerRun(Object.assign({}, task, { effort: 'full' }), { timeoutMs: FLOW_BUDGET.workerMs });
refineRef.current.request = refine;
refine.promise.then((result) => {
refineRef.current.request = null;
if (cancelled || !result.ok) return;
setModel((current) =>
current.status === 'ready' && current.layout && current.layout.fitKey === task.fitKey
? Object.assign({}, current, { layout: result.layout, layoutMs: result.ms, via: result.via, refined: true })
: current,
);
});
};
const scheduleRefine = () => {
let tries = 0;
const wait = () => {
refineRef.current.timer = 0;
if (cancelled) return;
tries += 1;
const last = idleRef && idleRef.current ? idleRef.current : 0;
if (tries > 20 || Date.now() - last > 1200) {
runRefine();
return;
}
refineRef.current.timer = setTimeout(wait, 500);
};
refineRef.current.timer = setTimeout(wait, 1200);
};
const finish = (layout, layoutMs, via) => {
if (cancelled) return;
keptRef.current = { layout, docPath, granularity };
if (!fastFirst && layoutMs > FLOW_BUDGET.layoutMs) slowKeyRef.current = slowKey;
setModel({ status: 'ready', layout, granularity, error: '', layoutMs, via });
if (fastFirst) scheduleRefine();
};
const onMainThread = () => {
mainTimer = setTimeout(() => {
const started = Date.now();
flowRunSliced(firstTask, { isCancelled: () => cancelled })
.then((layout) => finish(layout, Date.now() - started, 'main'))
.catch((error) => {
if (cancelled) return;
setModel({ status: 'error', layout: null, granularity, error: errText(error), layoutMs: Date.now() - started, via: 'main' });
});
}, 0);
};
const request = flowWorkerRun(firstTask, { timeoutMs: FLOW_BUDGET.workerMs });
request.promise.then((result) => {
if (cancelled) return;
if (result.ok) {
finish(result.layout, result.ms, result.via);
return;
}
if (result.reason === 'cancelled') return;
const kept = keptRef.current;
if (result.reason === 'timeout' && kept && kept.docPath === docPath && kept.granularity === granularity) {
finish(kept.layout, 0, 'kept');
return;
}
onMainThread();
});
return () => {
cancelled = true;
request.cancel();
if (mainTimer) clearTimeout(mainTimer);
if (refineRef.current.timer) clearTimeout(refineRef.current.timer);
refineRef.current.timer = 0;
if (refineRef.current.request) refineRef.current.request.cancel();
refineRef.current.request = null;
};
}, [granularity, textState.status, textState.revision, moduleState.status, moduleState.revision, docPath, lang, flowLocaleKey, collapsedKey, groupsKey]);
return model;
}
function useFlowStageSize(stageRef) {
const [stage, setStage] = React.useState({ w: 0, h: 0 });
React.useEffect(() => {
const element = stageRef.current;
if (!element || typeof ResizeObserver === 'undefined') return undefined;
const measure = () => {
const w = element.clientWidth || 0;
const height = element.clientHeight || 0;
setStage((current) => (Math.abs(current.w - w) < 2 && Math.abs(current.h - height) < 2 ? current : { w, h: height }));
};
measure();
const observer = makeObserver(ResizeObserver, measure);
observer.observe(element);
return () => observer.disconnect();
}, []);
return stage;
}
function useFlowHover(pinnedRef) {
const [hover, setHover] = React.useState(flowEmptyHover);
const hoverRef = React.useRef(hover);
hoverRef.current = hover;
const enterTimer = React.useRef(0);
const softRef = React.useRef(null);
const commitHover = (next) => {
hoverRef.current = next;
setHover(next);
};
const clearEnterTimer = () => {
if (enterTimer.current) {
clearTimeout(enterTimer.current);
enterTimer.current = 0;
}
};
const disarmSoft = () => {
const soft = softRef.current;
if (!soft) return;
softRef.current = null;
if (soft.timer) clearTimeout(soft.timer);
if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('pointermove', soft.onMove);
};
const armSoft = (nodeId) => {
disarmSoft();
const soft = { timer: 0, last: null, onMove: null };
const close = () => {
disarmSoft();
if (hoverRef.current.id === nodeId) commitHover(flowEmptyHover());
};
const again = () => {
if (soft.timer) clearTimeout(soft.timer);
soft.timer = setTimeout(close, FLOW_SOFT_IDLE_MS);
};
soft.onMove = (event) => {
const rect = flowHoverCardRect();
if (!rect) {
close();
return;
}
const distance = flowCardRectDistance(rect, event.clientX, event.clientY);
const verdict = flowSoftBufferVerdict(distance, soft.last);
soft.last = distance;
if (verdict === 'close') close();
else again();
};
softRef.current = soft;
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pointermove', soft.onMove);
again();
};
const hideHoverNow = () => {
clearEnterTimer();
disarmSoft();
commitHover(flowEmptyHover());
};
const openHoverNode = (nodeId) => {
if (pinnedRef.current === nodeId) return;
disarmSoft();
commitHover({ id: nodeId });
};
const maybeOpenHover = (nodeId) => {
if (pinnedRef.current === nodeId) return;
clearEnterTimer();
disarmSoft();
if (hoverRef.current.id === nodeId) return;
enterTimer.current = setTimeout(() => {
enterTimer.current = 0;
if (pinnedRef.current === nodeId || hoverRef.current.id === nodeId) return;
openHoverNode(nodeId);
}, 800);
};
const leaveHoverNode = () => {
clearEnterTimer();
const openId = hoverRef.current.id;
if (openId) armSoft(openId);
};
const holdHoverOpen = () => {
clearEnterTimer();
disarmSoft();
};
React.useEffect(
() => () => {
clearEnterTimer();
disarmSoft();
},
[],
);
return { hover, clearEnterTimer, hideHoverNow, maybeOpenHover, leaveHoverNode, holdHoverOpen };
}
function useFlowViewport(stageRef, domRefs, commitRef, options) {
const settings = options || {};
const clampRef = settings.clampRef;
const onWriteRef = React.useRef(settings.onWrite);
onWriteRef.current = settings.onWrite;
const [view, setView] = React.useState({ zoom: 1, x: 0, y: 0 });
const viewRef = React.useRef(view);
const frameRef = React.useRef(0);
const pendingViewRef = React.useRef(null);
const movingRef = React.useRef(0);
const markMoving = () => {
const layers = [domRefs.world && domRefs.world.current, domRefs.worldBack && domRefs.worldBack.current];
for (const layer of layers) if (layer && layer.classList) layer.classList.add('is-moving');
if (movingRef.current) clearTimeout(movingRef.current);
movingRef.current = setTimeout(() => {
movingRef.current = 0;
for (const layer of layers) if (layer && layer.classList) layer.classList.remove('is-moving');
}, 220);
};
const applyView = React.useCallback((requested, immediate) => {
const next = clampRef && typeof clampRef.current === 'function' ? clampRef.current(requested) : requested;
viewRef.current = next;
markMoving();
if (typeof onWriteRef.current === 'function') onWriteRef.current();
flowApplyViewDom(domRefs, next);
const commit = immediate || !commitRef || typeof commitRef.current !== 'function' || commitRef.current(next);
if (!commit) {
if (frameRef.current) {
cancelAnimationFrame(frameRef.current);
frameRef.current = 0;
}
pendingViewRef.current = null;
return;
}
if (immediate) {
if (frameRef.current) {
cancelAnimationFrame(frameRef.current);
frameRef.current = 0;
}
pendingViewRef.current = null;
setView(next);
return;
}
pendingViewRef.current = next;
if (!frameRef.current && typeof requestAnimationFrame === 'function') {
frameRef.current = requestAnimationFrame(() => {
frameRef.current = 0;
if (pendingViewRef.current) setView(pendingViewRef.current);
});
}
}, [domRefs, commitRef]);
const zoomAt = (nextZoom, clientX, clientY) => {
const element = stageRef.current;
if (!element) return;
const rect = element.getBoundingClientRect();
applyView(flowZoomAtPoint(viewRef.current, nextZoom, clientX - rect.left, clientY - rect.top), true);
};
React.useEffect(
() => () => {
if (frameRef.current) cancelAnimationFrame(frameRef.current);
frameRef.current = 0;
if (movingRef.current) clearTimeout(movingRef.current);
movingRef.current = 0;
},
[],
);
return { view, viewRef, applyView, zoomAt };
}
function useFlowWheel(stageRef, viewRef, applyView) {
React.useEffect(() => {
const element = stageRef.current;
if (!element) return undefined;
const onWheel = (event) => {
const target = event.target;
if (target && typeof target.closest === 'function' && target.closest('.dshcv-flowcard')) return;
event.preventDefault();
const rect = element.getBoundingClientRect();
const current = viewRef.current;
if (event.ctrlKey || event.metaKey) {
const factor = Math.exp(-event.deltaY * 0.0015);
applyView(flowZoomAtPoint(current, current.zoom * factor, event.clientX - rect.left, event.clientY - rect.top), true);
return;
}
applyView({ zoom: current.zoom, x: current.x - event.deltaX, y: current.y - event.deltaY }, false);
};
element.addEventListener('wheel', onWheel, { passive: false });
return () => element.removeEventListener('wheel', onWheel);
}, [applyView]);
}
function flowNodeElement(stage, nodeId) {
if (!stage || !nodeId || typeof stage.querySelectorAll !== 'function') return null;
const list = stage.querySelectorAll('[data-flow-node]');
for (let index = 0; index < list.length; index += 1) {
if (list[index].getAttribute('data-flow-node') === nodeId) return list[index];
}
return null;
}
function useFlowNodeFocus(options) {
const [focusId, setFocusId] = React.useState('');
const pendingRef = React.useRef('');
const latestRef = React.useRef(null);
latestRef.current = options;
const focusNode = (nodeId) => {
if (!nodeId) return;
const current = latestRef.current;
pendingRef.current = nodeId;
setFocusId(nodeId);
const layout = current.layout;
const node = layout ? layout.nodes.find((item) => item.id === nodeId) : null;
const size = current.stage;
if (!node || !size.w || !size.h) return;
const view = current.viewRef.current;
const cx = node.x + node.w / 2;
const cy = node.y + node.h / 2;
const screenX = view.x + cx * view.zoom;
const screenY = view.y + cy * view.zoom;
const margin = 72;
if (screenX >= margin && screenX <= size.w - margin && screenY >= margin && screenY <= size.h - margin) return;
current.applyView({ zoom: view.zoom, x: size.w / 2 - cx * view.zoom, y: size.h / 2 - cy * view.zoom }, true);
};
const moveFocus = (fromId, direction) => {
const next = flowNearestNodeInDirection(latestRef.current.layout, fromId, direction);
if (next) focusNode(next);
};
React.useEffect(() => {
const nodeId = pendingRef.current;
if (!nodeId) return;
const element = flowNodeElement(latestRef.current.stageRef.current, nodeId);
if (!element || typeof element.focus !== 'function') return;
pendingRef.current = '';
element.focus();
});
return { focusId, setFocusId, focusNode, moveFocus };
}
function useFlowStageKeys(api) {
const apiRef = React.useRef(null);
apiRef.current = api;
return React.useCallback((event) => {
const current = apiRef.current;
if (!current || !event || event.defaultPrevented) return;
const target = event.target;
const closest = (selector) => (target && typeof target.closest === 'function' ? target.closest(selector) : null);
const key = event.key;
if (key === 'Escape') {
if (current.styleOpen) {
event.preventDefault();
current.closeStyle();
return;
}
if (current.hoverId) {
event.preventDefault();
current.hideHoverNow();
return;
}
const pinnedId = current.pinnedRef.current;
if (pinnedId) {
event.preventDefault();
current.clearPin();
current.focusNode(pinnedId);
}
return;
}
if (closest('.dshcv-flowcard, textarea, input, select')) return;
if (event.ctrlKey || event.metaKey || event.altKey) return;
const nodeElement = closest('[data-flow-node]');
const direction = key === 'ArrowLeft' ? 'left' : key === 'ArrowRight' ? 'right' : key === 'ArrowUp' ? 'up' : key === 'ArrowDown' ? 'down' : '';
if (direction) {
if (nodeElement && nodeElement.getAttribute('data-kind') === 'class') return;
const fromId = nodeElement ? nodeElement.getAttribute('data-flow-node') : current.focusId;
if (!fromId) return;
event.preventDefault();
current.moveFocus(fromId, direction);
return;
}
if (key === '+' || key === '=') {
event.preventDefault();
current.zoomBy(1.22);
return;
}
if (key === '-' || key === '_') {
event.preventDefault();
current.zoomBy(1 / 1.22);
return;
}
if (key === '0') {
event.preventDefault();
current.fit();
}
}, []);
}
const flowIdleModuleState = () => ({ status: 'idle', key: '', files: [], revision: 0, error: '', loaded: 0, total: 0, truncated: null });
function useFlowModuleFiles(options) {
const { sessionId, docPath, reloadKey, granularity, textState } = options;
const [moduleState, setModuleState] = React.useState(flowIdleModuleState);
const moduleLoadKeyRef = React.useRef('');
React.useEffect(() => {
setModuleState(flowIdleModuleState());
moduleLoadKeyRef.current = '';
}, [sessionId, docPath, reloadKey]);
React.useEffect(() => {
if (!sessionId) return undefined;
const key = sessionId + '|' + docPath + '|' + reloadKey;
if (granularity !== 'module' || textState.status !== 'ready') return undefined;
if (moduleState.status === 'ready' && moduleState.key === key) return undefined;
if (moduleLoadKeyRef.current === key) return undefined;
moduleLoadKeyRef.current = key;
const controller = new AbortController();
let cancelled = false;
setModuleState({ status: 'loading', key, files: [], revision: 0, error: '', loaded: 0, total: 0, truncated: null });
(async () => {
try {
const filesApi = workspaceFiles();
if (!filesApi) throw new Error('workspaceFiles.list unavailable');
const root = await workspaceRoot(sessionId, controller.signal);
const dir = flowDirOf(docPath);
const listing = unwrap(await filesApi.list(sessionId, workspaceLocation(root, dir || '.'))) || {};
if (cancelled) return;
const entries = (listing.entries || [])
.map((entry) => ({
name: String(entry.name || entry.path || ''),
dir: entry.type === 'directory' || entry.kind === 'directory' || entry.isDirectory === true,
}))
.filter((entry) => entry.name && !entry.name.startsWith('.') && !entry.dir && flowLangOf(entry.name));
const active = normalizePath(docPath);
const activeText = textState.lines.join('\n');
const paths = entries.map((entry) => (dir ? dir + '/' + entry.name : entry.name));
const activeLang = flowDetectLang(textState.lines, docPath, flowReadLangOverride(docPath)).lang || 'js';
const subset = flowModuleSubset(paths, flowImportSpecifiers(textState.lines, activeLang), active, FLOW_BUDGET.maxModuleFiles - 1);
const kept = new Set(subset.paths);
const chosen = entries.filter((entry, index) => kept.has(paths[index]));
const truncated = subset.truncated ? { total: subset.total + 1, kept: subset.kept + 1 } : null;
const files = [{ path: active, text: activeText }];
const total = chosen.length + 1;
let loaded = 1;
setModuleState({ status: 'loading', key, files, revision: 0, error: '', loaded, total, truncated });
for (const entry of chosen) {
const path = dir ? dir + '/' + entry.name : entry.name;
if (sameFile(path, active)) continue;
if (cancelled) return;
let text = '';
try {
const result = await flowReadWhole(sessionId, path, controller.signal);
text = result.lines.join('\n');
} catch {
}
loaded += 1;
if (cancelled) return;
files.push({ path, text });
setModuleState({ status: 'loading', key, files: files.slice(), revision: 0, error: '', loaded, total, truncated });
}
if (cancelled) return;
setModuleState({ status: 'ready', key, files, revision: Date.now(), error: '', loaded, total, truncated });
} catch (error) {
if (cancelled) return;
setModuleState({
status: 'ready',
key,
files: [{ path: normalizePath(docPath), text: textState.lines.join('\n') }],
revision: Date.now(),
error: '',
loaded: 1,
total: 1,
truncated: null,
});
} finally {
if (moduleLoadKeyRef.current === key) moduleLoadKeyRef.current = '';
}
})();
return () => {
cancelled = true;
controller.abort();
if (moduleLoadKeyRef.current === key) moduleLoadKeyRef.current = '';
};
}, [granularity, sessionId, docPath, reloadKey, textState.status, textState.revision]);
return moduleState;
}
function useFlowSearch(layout, focusNode) {
const [query, setQuery] = React.useState('');
const [index, setIndex] = React.useState(0);
const matches = React.useMemo(() => flowSearchNodes(layout, query), [layout, query]);
const latestRef = React.useRef(null);
latestRef.current = { matches, index, focusNode };
const jump = (step) => {
const current = latestRef.current;
const list = current.matches;
if (!list.length) return;
const next = (Math.min(current.index, list.length - 1) + step + list.length) % list.length;
setIndex(next);
if (typeof current.focusNode === 'function') current.focusNode(list[next]);
};
const change = (value) => {
setQuery(value);
setIndex(0);
};
return { query, setQuery: change, matches, index: matches.length ? Math.min(index, matches.length - 1) : 0, jump };
}
const FLOW_SLICE_MS = 8;
async function flowRunSliced(task, options) {
const opts = options || {};
const job = flowComputeLayoutSteps(task);
const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
let sliceStart = now();
for (const step of job.steps) {
if (opts.isCancelled && opts.isCancelled()) throw new Error('cancelled');
step();
if (now() - sliceStart >= FLOW_SLICE_MS) {
await new Promise((resolve) => setTimeout(resolve, 0));
sliceStart = now();
}
}
return job.result();
}
function useFlowViewTween(applyView, viewRef) {
const rafRef = React.useRef(0);
const reduceRef = React.useRef(false);
React.useEffect(() => {
try {
reduceRef.current = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
} catch {
reduceRef.current = false;
}
return () => {
if (rafRef.current) cancelAnimationFrame(rafRef.current);
rafRef.current = 0;
};
}, []);
const stop = () => {
if (!rafRef.current) return;
cancelAnimationFrame(rafRef.current);
rafRef.current = 0;
};
const tweenTo = (target, ms) => {
stop();
const from = viewRef.current;
if (!from || !target) return;
const duration = ms > 0 ? ms : 260;
if (reduceRef.current || typeof requestAnimationFrame !== 'function') {
applyView(target, true);
return;
}
const started = Date.now();
const frame = () => {
rafRef.current = 0;
const progress = Math.min(1, (Date.now() - started) / duration);
applyView(flowTweenView(from, target, progress), true);
if (progress < 1) rafRef.current = requestAnimationFrame(frame);
};
rafRef.current = requestAnimationFrame(frame);
};
return { tweenTo, stop };
}
function useFlowDiag(stats) {
const { layout, visible, model, budget, budgetKey, lod, lodPenalty, slowFrame, domElements, spatialIndex } = stats;
React.useEffect(() => {
flowRecordDiag({
nodes: layout ? layout.nodes.length : 0,
edges: layout ? layout.edges.length : 0,
visibleNodes: visible.nodes.length,
visibleEdges: visible.edges.length,
layoutMs: model.layoutMs || 0,
level: budget.level,
reasons: budget.reasons,
lod,
lodPenalty,
frameFps: slowFrame,
domElements,
effort: layout ? layout.effort : 'full',
refined: Boolean(model.refined),
indexed: Boolean(spatialIndex),
});
}, [layout, visible, model.layoutMs, budgetKey, lod, lodPenalty, slowFrame]);
}
function useFlowWindow(options) {
const { layout, stage, view, zoomLod, lodPenalty, layoutMs, granularity, moduleFiles } = options;
const windowRef = React.useRef(null);
const spatialIndex = React.useMemo(() => (layout ? flowSpatialIndex(layout) : null), [layout]);
const nodeMap = React.useMemo(() => (layout ? flowNodeMap(layout) : new Map()), [layout]);
const groups = layout && layout.groups ? layout.groups.length : 0;
const domOf = (visibleSet, lod) =>
flowDomEstimate({ nodes: visibleSet.nodes.length, edges: visibleSet.edges.length, groups, lod });
const measure = (visibleSet, lod) =>
flowBudgetCheck({
visibleNodes: visibleSet.totalNodes,
visibleEdges: visibleSet.totalEdges,
domElements: domOf(visibleSet, lod),
layoutMs: layoutMs || 0,
lineNodes: granularity === 'line' && layout ? layout.nodes.length : 0,
moduleFiles: moduleFiles || 0,
});
let windowRect = windowRef.current;
if (!windowRect || !flowRectContains(windowRect, flowViewportRect(view, stage))) windowRect = flowWorldRect(view, stage);
windowRef.current = windowRect;
const wide = React.useMemo(() => flowVisibleInRect(layout, windowRect, spatialIndex), [layout, windowRect, spatialIndex]);
const wideBudget = measure(wide, zoomLod);
const tight = flowBudgetHeavy(wideBudget);
const viewport = flowViewportRect(view, stage);
const visible = tight ? flowVisibleInRect(layout, viewport, spatialIndex) : wide;
if (tight) windowRef.current = viewport;
const dropped = flowLodForBudget(zoomLod, tight ? measure(visible, zoomLod) : wideBudget, false);
const settled = measure(visible, dropped);
const lod = flowLodStep(flowLodForBudget(dropped, settled, true), lodPenalty);
return {
windowRef,
spatialIndex,
nodeMap,
visible,
budget: settled,
lod,
domElements: domOf(visible, lod),
culled: Boolean(layout) && layout.nodes.length > FLOW_BUDGET.maxVisibleNodes,
};
}
function flowGranularityLabel(value) {
if (value === 'module') return t('模块');
if (value === 'function') return t('函数');
return t('逐行');
}
function FlowToolbar(props) {
const { layout, modelStatus, view, style, styleOpen, styleLabels, granularity, styleButtonRef } = props;
React.useEffect(() => {
if (!props.styleOpen) return;
const menu = props.styleMenuRef && props.styleMenuRef.current;
if (!menu || typeof menu.querySelector !== 'function') return;
const current = menu.querySelector('[aria-checked="true"]') || menu.querySelector('button');
if (current && typeof current.focus === 'function') current.focus();
}, [props.styleOpen]);
return h(
'div',
{ className: 'dshcv-tools dshcv-flowtools' },
props.onBackToSource
? h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'aria-pressed': 'true',
onClick: props.onBackToSource,
},
t('源代码'),
)
: null,
h(
'span',
{ className: 'dshcv-flowseg', role: 'group', 'aria-label': t('流程粒度') },
FLOW_GRANULARITIES.map((value) =>
h(
'button',
{
key: value,
type: 'button',
className: 'dshcv-flowsegbtn',
'aria-pressed': granularity === value ? 'true' : 'false',
title: t('切换粒度'),
onClick: () => props.onGranularity(value),
},
flowGranularityLabel(value),
),
),
),
h(
'span',
{ className: 'dshcv-flowstyle' },
h(
'button',
{
type: 'button',
ref: styleButtonRef,
className: 'dshcv-btn',
title: t('选择流程图样式'),
'aria-haspopup': 'menu',
'aria-expanded': styleOpen ? 'true' : 'false',
onClick: props.onToggleStyle,
},
t('样式') + '：' + styleLabels[style] + ' ▾',
),
styleOpen
? h(
'div',
{
className: 'dshcv-flowstylemenu',
role: 'menu',
ref: props.styleMenuRef,
onKeyDown: (event) => {
if (flowStyleMenuKey(event, props.styleMenuRef && props.styleMenuRef.current) === 'close' && props.onCloseStyle) props.onCloseStyle();
},
},
FLOW_STYLES.map((value) =>
h(
'button',
{
key: value,
type: 'button',
role: 'menuitemradio',
'aria-checked': style === value ? 'true' : 'false',
className: 'dshcv-flowstyleitem' + (style === value ? ' is-current' : ''),
onClick: () => props.onPickStyle(value),
},
h('span', { className: 'dshcv-flowswatch', 'data-style': value }),
styleLabels[value],
),
),
)
: null,
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
title: t('显示注释'),
'aria-pressed': props.showNotes ? 'true' : 'false',
onClick: props.onToggleNotes,
},
t('注释'),
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
title: t('图例'),
'aria-expanded': props.legendOpen ? 'true' : 'false',
onClick: props.onToggleLegend,
},
t('图例'),
),
h(
'span',
{ className: 'dshcv-flowsearch' },
h('input', {
type: 'search',
className: 'dshcv-flowsearchinput',
value: props.query || '',
placeholder: t('搜索节点或行号'),
'aria-label': t('搜索节点或行号'),
onChange: (event) => props.onQuery(event.target.value),
onKeyDown: (event) => {
if (event.key === 'Enter') {
event.preventDefault();
if (event.shiftKey) props.onPrev();
else props.onNext();
return;
}
if (event.key === 'Escape') {
event.preventDefault();
event.stopPropagation();
props.onQuery('');
}
},
}),
props.query
? h('span', { className: 'dshcv-flowsearchcount' }, props.matchCount ? t('{count} 个匹配', { count: props.matchCount }) : t('没有匹配'))
: null,
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
title: t('上一个匹配'),
'aria-label': t('上一个匹配'),
disabled: !props.matchCount,
onClick: props.onPrev,
},
'↑',
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
title: t('下一个匹配'),
'aria-label': t('下一个匹配'),
disabled: !props.matchCount,
onClick: props.onNext,
},
'↓',
),
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
title: t('小地图'),
'aria-pressed': props.minimapOn ? 'true' : 'false',
onClick: props.onToggleMinimap,
},
t('小地图'),
),
h('span', { className: 'dshcv-spacer' }),
h(
'span',
{ className: 'dshcv-flowzoomgroup' },
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
title: t('缩小（Ctrl+滚轮）'),
'aria-label': t('缩小'),
onClick: () => props.onZoom(1 / 1.22),
},
'−',
),
h('span', { className: 'dshcv-flowzoom', ref: props.zoomLabelRef }, Math.round(view.zoom * 100) + '%'),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
title: t('放大（Ctrl+滚轮）'),
'aria-label': t('放大'),
onClick: () => props.onZoom(1.22),
},
'+',
),
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
title: t('适应窗口'),
onClick: props.onFit,
},
t('适应'),
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
title: t('实际大小'),
onClick: props.onZoom100,
},
t('实际大小'),
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
title: t('回到初始视图'),
onClick: props.onResetView,
},
t('回到初始视图'),
),
layout && modelStatus === 'ready'
? h(
'span',
{ className: 'dshcv-msg' },
t('{nodes} 个节点 · {edges} 条连线', { nodes: layout.nodes.length, edges: layout.edges.length }),
)
: null,
);
}
function FlowLangPicker(props) {
const { detected, override, onPick } = props;
const langName = FLOW_LANG_NAMES[detected.lang] || '';
const extName = FLOW_LANG_NAMES[detected.extensionLang] || '';
const ext = flowExtOf(props.path);
const options = [h('option', { key: 'auto', value: '' }, t('自动识别'))];
for (const key of Object.keys(FLOW_LANG_NAMES)) {
options.push(h('option', { key, value: key }, FLOW_LANG_NAMES[key]));
}
return h(
'span',
{ className: 'dshcv-flowlang' + (detected.conflict ? ' is-conflict' : '') },
h('span', { className: 'dshcv-flowlangname' }, langName || t('未知语言')),
detected.conflict && extName && langName
? h('span', { className: 'dshcv-flowlangwarn' }, t('后缀 .{ext} 指向 {extLang}，内容更像 {lang}', { ext, extLang: extName, lang: langName }))
: null,
h(
'select',
{
className: 'dshcv-flowlangselect',
value: override || '',
'aria-label': t('流程图语言'),
title: t('手动指定语言'),
onChange: (event) => onPick(event.target.value),
},
options,
),
);
}
function FlowLegend(props) {
if (!props.open) return null;
const shapes = [
['start', t('开始') + ' / ' + t('结束')],
['terminal', t('返回 / 抛出')],
['decision', t('判断')],
['guard', t('异常')],
['io', t('输入 / 输出')],
['declare', t('声明')],
['process', t('语句')],
['jump', t('跳出') + ' / ' + t('继续')],
['connector', t('汇合点')],
['function', t('函数')],
['module', t('模块')],
];
const lines = [
['', t('顺序 / 调用')],
['is-false', t('条件为否')],
['is-loop', t('循环')],
['is-jump', t('跳转')],
['is-early', t('错误返回')],
['is-back', t('回边')],
['is-import', t('依赖')],
];
return h(
'div',
{ className: 'dshcv-flowlegend', onPointerDown: (event) => event.stopPropagation() },
h('div', { className: 'dshcv-flowlegendtitle' }, t('图例')),
h('div', { className: 'dshcv-flowlegendgroup' }, t('形状')),
shapes.map(([kind, label]) =>
h(
'div',
{ key: 's:' + kind, className: 'dshcv-flowlegendrow' },
h(
'span',
{ className: 'dshcv-flowlegenditem kind-' + kind },
flowShapeElement({ kind, w: 40, h: 18 }, 'legend:' + kind),
kind === 'terminal' ? h('span', { className: 'dshcv-flowexit is-mini' }) : null,
),
h('span', null, label),
),
),
h('div', { className: 'dshcv-flowlegendgroup' }, t('连线')),
lines.map(([cls, label]) =>
h(
'div',
{ key: 'l:' + cls, className: 'dshcv-flowlegendrow' },
h(
'svg',
{ className: 'dshcv-flowlegendsvg', width: 40, height: 12, 'aria-hidden': 'true', focusable: 'false' },
h('path', { className: 'dshcv-flowedge ' + cls, d: 'M2,6 H38' }),
),
h('span', null, label),
),
),
);
}
function flowStyleMenuKey(event, menu) {
if (!event) return '';
const key = event.key;
if (key === 'Escape') {
event.preventDefault();
event.stopPropagation();
return 'close';
}
if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return '';
const items = menu && typeof menu.querySelectorAll === 'function' ? Array.prototype.slice.call(menu.querySelectorAll('button')) : [];
if (!items.length) return '';
const active = typeof document !== 'undefined' ? document.activeElement : null;
const index = items.indexOf(active);
let next = 0;
if (key === 'Home') next = 0;
else if (key === 'End') next = items.length - 1;
else if (key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % items.length;
else next = index <= 0 ? items.length - 1 : index - 1;
event.preventDefault();
if (typeof items[next].focus === 'function') items[next].focus();
return 'move';
}
function FlowFoot(props) {
return h(
'div',
{ className: 'dshcv-flowfoot' },
h('span', null, t('拖动平移 · Ctrl+滚轮缩放')),
h(
'span',
{ className: 'dshcv-flowfootright' },
props.culled
? h('span', { className: 'dshcv-flowfootwarn' }, t('内容较多，仅渲染视口附近的 {nodes} 个节点与 {edges} 条连线', { nodes: props.visibleNodes, edges: props.visibleEdges }))
: null,
props.loading ? h('span', null, t('已读取 {lines} 行', { lines: props.lines })) : null,
h(FlowLangPicker, { path: props.path, detected: props.detected, override: props.override, onPick: props.onPickLang }),
),
);
}
function flowDegradeHints(options) {
const { lineOverBudget, layout, moduleTruncated, onShowLines } = options;
const hints = [];
if (lineOverBudget && layout) {
hints.push({
id: 'line-nodes',
text: t('逐行模式有 {nodes} 个节点，超过 {limit} 个，已折叠为函数分组', { nodes: layout.nodes.length, limit: FLOW_BUDGET.maxLineNodes }),
actionLabel: t('仍然逐行显示'),
action: onShowLines,
});
}
if (moduleTruncated) {
hints.push({
id: 'module-files',
text: t('模块文件 {total} 个，超过 {limit} 个，仅显示当前文件与直接依赖（{kept} 个）', {
total: moduleTruncated.total,
limit: FLOW_BUDGET.maxModuleFiles,
kept: moduleTruncated.kept,
}),
});
}
return hints;
}
function FlowHints(props) {
const hints = props.hints || [];
if (!hints.length) return null;
return h(
'div',
{ className: 'dshcv-flowhints' },
hints.map((hint) =>
h(
'div',
{ key: hint.id, className: 'dshcv-flowhint', onPointerDown: (event) => event.stopPropagation() },
h('span', null, hint.text),
hint.action ? h('button', { type: 'button', className: 'dshcv-btn', onClick: hint.action }, hint.actionLabel) : null,
),
),
);
}
function useFlowLabels(localeKey) {
return React.useMemo(
() => ({
top: t('顶层代码'),
start: t('开始'),
end: t('结束'),
trueLabel: t('是'),
falseLabel: t('否'),
loopLabel: t('循环'),
errorLabel: t('异常'),
breakLabel: t('跳出'),
continueLabel: t('继续'),
loopElseLabel: t('循环正常结束'),
fallthroughLabel: t('贯穿'),
earlyLabel: t('错误返回'),
recursiveLabel: t('递归'),
functionsCount: t('{count} 个函数'),
linesRange: t('第 {from}-{to} 行'),
}),
[localeKey],
);
}
function flowStyleLabels() {
return {
paper: t('纸墨'),
blueprint: t('蓝图'),
neon: t('霓虹'),
};
}
const FLOW_MINIMAP_W = 184;
const FLOW_MINIMAP_H = 124;
const FLOW_MINIMAP_BIG_W = 340;
const FLOW_MINIMAP_BIG_H = 230;
function useFlowMinimap(options) {
const { layout, stage, viewRef, applyView, enabled, stateRef } = options;
const frameRef = React.useRef(null);
const grabRef = React.useRef(null);
const [expanded, setExpanded] = React.useState(() => flowReadPreference('minimapSize', '0') === '1');
const boxW = expanded ? Math.max(FLOW_MINIMAP_W, Math.min(FLOW_MINIMAP_BIG_W, stage.w - 24)) : FLOW_MINIMAP_W;
const boxH = expanded ? Math.max(FLOW_MINIMAP_H, Math.min(FLOW_MINIMAP_BIG_H, stage.h - 24)) : FLOW_MINIMAP_H;
const geometry = React.useMemo(
() => (layout && enabled ? flowMinimapGeometry(layout, boxW, boxH) : null),
[layout, enabled, boxW, boxH],
);
if (stateRef) stateRef.current = { frame: frameRef, geometry, stage };
const jump = (worldX, worldY, phase) => {
const view = viewRef.current;
if (phase === 'grab') {
const rect = flowViewportRect(view, stage);
const inside = worldX >= rect.x && worldX <= rect.x + rect.w && worldY >= rect.y && worldY <= rect.y + rect.h;
grabRef.current = inside ? { dx: rect.x + rect.w / 2 - worldX, dy: rect.y + rect.h / 2 - worldY } : { dx: 0, dy: 0 };
}
const grab = grabRef.current || { dx: 0, dy: 0 };
applyView({ zoom: view.zoom, x: stage.w / 2 - (worldX + grab.dx) * view.zoom, y: stage.h / 2 - (worldY + grab.dy) * view.zoom }, false);
};
const toggle = () => {
const next = !expanded;
setExpanded(next);
flowWritePreference('minimapSize', next ? '1' : '0');
};
return { geometry, frameRef, jump, expanded, toggle };
}
function FlowMinimap(props) {
const { layout, geometry, frameRef, onJump } = props;
const draggingRef = React.useRef(false);
const edges = React.useMemo(() => flowOverviewEdges(layout), [layout]);
const shapes = React.useMemo(() => flowOverviewShapes(layout), [layout]);
if (!geometry) return null;
const jumpAt = (event, phase) => {
const box = event.currentTarget.getBoundingClientRect();
onJump(geometry.x + (event.clientX - box.left) / geometry.scale, geometry.y + (event.clientY - box.top) / geometry.scale, phase);
};
return h(
'div',
{
className: 'dshcv-flowminimap',
style: { width: geometry.width + 'px', height: geometry.height + 'px' },
'aria-hidden': 'true',
onPointerDown: (event) => {
event.preventDefault();
event.stopPropagation();
draggingRef.current = true;
try {
if (event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId);
} catch {
}
jumpAt(event, 'grab');
},
onPointerMove: (event) => {
if (draggingRef.current) jumpAt(event, 'move');
},
onPointerUp: (event) => {
event.stopPropagation();
draggingRef.current = false;
},
onPointerCancel: (event) => {
event.stopPropagation();
draggingRef.current = false;
},
},
h(
'svg',
{
className: 'dshcv-flowminimapmap',
width: geometry.width,
height: geometry.height,
viewBox: geometry.x + ' ' + geometry.y + ' ' + geometry.w + ' ' + geometry.h,
preserveAspectRatio: 'none',
'aria-hidden': 'true',
focusable: 'false',
},
[
...edges.map((group) =>
h('path', {
key: 'e:' + group.key,
className: 'dshcv-flowedge dshcv-flowmineedge' + (group.line ? ' ' + group.line : ''),
d: group.d,
}),
),
...shapes.map((group) =>
h('path', {
key: 'n:' + group.kind,
className: 'dshcv-flowshape dshcv-flowmininode kind-' + group.kind,
d: group.d,
}),
),
],
),
h('div', { className: 'dshcv-flowminimapframe', ref: frameRef }),
);
}
function FlowMinimapDock(props) {
const { layout, geometry, frameRef, onJump, expanded, onToggle } = props;
const label = expanded ? t('收起小地图') : t('展开小地图');
const hold = (event) => event.stopPropagation();
return h(
'div',
{ className: 'dshcv-flowminimapdock', onPointerDown: hold, onPointerUp: hold, onClick: hold },
h(FlowMinimap, { layout, geometry, frameRef, onJump }),
h(
'button',
{
type: 'button',
className: 'dshcv-toggle dshcv-flowminimapbtn',
'aria-pressed': expanded ? 'true' : 'false',
title: label,
onPointerDown: hold,
onPointerUp: hold,
onClick: (event) => {
event.stopPropagation();
onToggle();
},
},
label,
),
);
}
function flowFirstPaintTier(lod, textReady) {
const base = lod || 'full';
if (textReady !== false) return base;
return base === 'full' || base === 'compact' ? 'block' : base;
}
function FlowEdgeLayer(props) {
const { visibleEdges, stage, focusId, markerId, groupRef, defsRef, viewRef, lod, nodeMap, chainEdges } = props;
const tier = lod || 'full';
const merged = tier === 'block' ? flowMergeEdges(visibleEdges, nodeMap) : null;
React.useLayoutEffect(() => {
flowSizeArrowheads(defsRef && defsRef.current, viewRef && viewRef.current ? viewRef.current.zoom : 1);
});
return h(
'svg',
{
className: 'dshcv-flowedges' + (props.chainDim ? ' has-chain' : ''),
width: Math.max(0, stage.w),
height: Math.max(0, stage.h),
'aria-hidden': 'true',
focusable: 'false',
},
h(
'defs',
{ ref: defsRef },
[
['', 'dshcv-flowarrow'],
['-soft', 'dshcv-flowarrow is-soft'],
['-accent', 'dshcv-flowarrow is-accent'],
['-hot', 'dshcv-flowarrow is-hot'],
].map(([suffix, className]) =>
h(
'marker',
{
key: suffix || 'default',
id: markerId + suffix,
viewBox: '0 0 10 10',
refX: '10',
refY: '5',
markerWidth: '8',
markerHeight: '8',
orient: 'auto-start-reverse',
markerUnits: 'userSpaceOnUse',
},
h('path', { className, d: 'M0,0 L10,5 L0,10 Z' }),
),
),
),
h(
'g',
{ ref: groupRef },
merged
? merged.map((group) =>
h('path', { key: group.key, className: 'dshcv-flowedge' + (group.line ? ' ' + group.line : ''), d: group.d }),
)
: tier === 'density'
? null
: visibleEdges.map((edge) => {
const look = flowEdgeLook(edge);
const hot = focusId && (edge.from === focusId || edge.to === focusId);
const markerSuffix = hot ? '-hot' : look.marker;
return h(
'g',
{
key: edge.id,
className:
'dshcv-flowedgegroup' +
(hot ? ' is-hot' : '') +
(chainEdges && chainEdges.has(edge.id) ? ' is-chain' : '') +
(look.group ? ' ' + look.group : ''),
},
h('path', {
className: 'dshcv-flowedge' + (look.line ? ' ' + look.line : ''),
d: edge.d,
markerEnd: 'url(#' + markerId + markerSuffix + ')',
}),
tier === 'full' && edge.label
? h('text', { className: 'dshcv-flowedgelabel', x: edge.labelX, y: edge.labelY, textAnchor: 'middle' }, edge.label)
: null,
);
}),
),
);
}
const FlowNodeView = React.memo(function FlowNodeView(props) {
const { node, currentPath, marks, markHot, pinned, hovered } = props;
const safe = node.interactive !== false && !node.synthetic;
const nodeMarks = (marks || []).filter((mark) => flowMarkHitsNode(node, mark, currentPath));
const handleEnter = safe ? () => props.onEnter(node.id) : undefined;
const handleLeave = safe ? () => props.onLeave(node.id) : undefined;
const handleKey = safe
? (event) => {
if (event.key === 'Enter' || event.key === ' ') {
event.preventDefault();
event.stopPropagation();
props.onPin(node.id, true);
}
}
: undefined;
const handleFocus = safe && props.onFocus ? () => props.onFocus(node.id) : undefined;
const style = {
left: node.x + 'px',
top: node.y + 'px',
width: node.w + 'px',
height: node.h + 'px',
};
const tier = props.lod || 'full';
const children = [];
if (props.showLabel !== false) {
const chip = flowLabelChip(node.label, props.lang);
if (chip) {
children.push(h('span', { key: 'chip', className: 'dshcv-flowchip tone-' + chip.tone }, chip.word));
children.push(h('span', { key: 'label', className: 'dshcv-flowlabel', title: node.text || node.label }, chip.rest.trim()));
} else {
children.push(h('span', { key: 'label', className: 'dshcv-flowlabel', title: node.text || node.label }, node.label));
}
}
if (tier === 'full') {
if (node.line) children.push(h('span', { key: 'line', className: 'dshcv-flowlinenum' }, 'L' + node.line));
if (node.subtitle) children.push(h('span', { key: 'subtitle', className: 'dshcv-flowsub' }, node.subtitle));
if (node.note) children.push(h('span', { key: 'note', className: 'dshcv-flownote', title: node.note }, t('注')));
if (node.note && props.showNotes) {
children.push(h('span', { key: 'notecap', className: 'dshcv-flownotecap', title: node.note }, String(node.note).split('\n')[0]));
}
if (node.entry) children.push(h('span', { key: 'entry', className: 'dshcv-flowentry' }, t('入口')));
if (node.kind === 'terminal' && !node.synthetic) children.push(h('span', { key: 'exit', className: 'dshcv-flowexit' }, t('出口')));
if (nodeMarks.length) {
const shown = nodeMarks.slice(0, 3).map((mark) => h('span', { key: mark.id, className: 'dshcv-flowbadge', title: mark.note || '' }, String(mark.n)));
if (nodeMarks.length > 3) shown.push(h('span', { key: 'more', className: 'dshcv-flowbadge' }, '+' + (nodeMarks.length - 3)));
children.push(h('span', { key: 'badges', className: 'dshcv-flowbadges' }, shown));
}
}
return h(
'div',
{
className:
'dshcv-flownode' +
' kind-' +
node.kind +
(node.active ? ' is-active' : '') +
(node.synthetic ? ' is-synthetic' : '') +
(node.isolated ? ' is-isolated' : '') +
(pinned ? ' is-pinned' : '') +
(hovered ? ' is-hovered' : '') +
(markHot ? ' is-mark-hot' : '') +
(nodeMarks.length ? ' is-annotated' : '') +
(props.chained ? ' is-chain' : ''),
'data-flow-node': node.id,
'data-kind': node.kind,
role: safe ? 'button' : undefined,
tabIndex: safe ? (props.tabIndex === undefined ? 0 : props.tabIndex) : undefined,
'aria-label': safe ? t('流程图节点：{label}', { label: node.label }) : undefined,
style,
onPointerEnter: handleEnter,
onPointerLeave: handleLeave,
onKeyDown: handleKey,
onFocus: handleFocus,
},
children,
);
});
const FlowGroupFrame = React.memo(function FlowGroupFrame(props) {
const { group, rails, onToggle } = props;
const collapsed = Boolean(group.collapsed);
const actionLabel = collapsed ? t('展开分组 {name}', { name: group.title }) : t('折叠分组 {name}', { name: group.title });
return h(
'div',
{
className: 'dshcv-flowgroup' + (collapsed ? ' is-collapsed' : ''),
'data-group-state': collapsed ? 'collapsed' : 'expanded',
style: { left: group.x + 'px', top: group.y + 'px', width: group.w + 'px', height: group.h + 'px' },
},
(rails || []).map((rail) =>
h('div', {
key: 'rail' + rail.depth,
className: 'dshcv-flowrail',
style: { left: rail.x - group.x + 'px', top: rail.y - group.y + 'px', height: rail.h + 'px' },
}),
),
h(
'button',
{
type: 'button',
className: 'dshcv-flowgrouptitle',
title: actionLabel,
'aria-label': actionLabel,
'aria-expanded': collapsed ? 'false' : 'true',
onClick: (event) => {
event.stopPropagation();
event.preventDefault();
if (typeof onToggle === 'function') onToggle(group.id);
},
},
h('span', { className: 'dshcv-flowgroupchev', 'aria-hidden': 'true' }, collapsed ? '\u25b8' : '\u25be'),
h('span', { className: 'dshcv-flowgroupdot', 'aria-hidden': 'true' }),
h('span', { className: 'dshcv-flowgrouptitletext', title: group.title }, group.title),
collapsed ? h('span', { className: 'dshcv-flowgroupcount' }, t('{count} 个节点', { count: group.count })) : null,
),
);
});
function FlowDocCard(props) {
const { node, placement, pinned, leaving, currentPath, sourceLines, lang, granularity } = props;
if (!node || !placement) return null;
return h(
FlowCard,
Object.assign(
{
key: node.id,
node,
pinned,
leaving,
currentPath,
sourceLines,
lang,
granularity,
onClose: props.onClose,
onHoverEnter: props.onHoverEnter,
onHoverLeave: props.onHoverLeave,
onNoteFocus: props.onNoteFocus,
onOpenSource: props.onOpenSource,
},
placement,
),
);
}
function flowCardLinkElement(link, stage, linkKey) {
if (!link || !stage) return null;
return h(
'svg',
{
key: linkKey || 'cardlink',
className: 'dshcv-flowcardlink',
width: Math.max(0, stage.w),
height: Math.max(0, stage.h),
'aria-hidden': 'true',
focusable: 'false',
},
h('path', { d: 'M' + link.x1 + ' ' + link.y1 + ' L' + link.x2 + ' ' + link.y2 }),
);
}
function flowCardElement(props) {
return h(FlowDocCard, Object.assign({ key: 'card' }, props));
}
const FlowClassFrame = React.memo(function FlowClassFrame(props) {
const { node, onToggle } = props;
const info = node.classInfo || {};
const collapsed = Boolean(info.collapsed);
const label = node.label || node.name || 'Class';
const count = info.memberCount || 0;
const actionLabel = collapsed ? t('展开类 {name}', { name: label }) : t('折叠类 {name}', { name: label });
return h(
'div',
{
className: 'dshcv-flowclass' + (collapsed ? ' is-collapsed' : ' is-expanded'),
'data-flow-node': node.id,
'data-kind': 'class',
'data-class-state': collapsed ? 'collapsed' : 'expanded',
style: {
left: node.x + 'px',
top: node.y + 'px',
width: node.w + 'px',
height: node.h + 'px',
},
},
h(
'button',
{
type: 'button',
className: 'dshcv-flowclasshead',
'aria-expanded': collapsed ? 'false' : 'true',
'aria-label': actionLabel,
title: actionLabel,
onClick: (event) => {
event.stopPropagation();
event.preventDefault();
if (typeof onToggle === 'function') onToggle(node.id);
},
},
h('span', { className: 'dshcv-flowclasschev', 'aria-hidden': 'true' }, collapsed ? '▸' : '▾'),
h('span', { className: 'dshcv-flowclassbadge', 'aria-hidden': 'true' }, 'C'),
h('span', { className: 'dshcv-flowclasstitle', title: label }, label),
h('span', { className: 'dshcv-flowclasscount' }, t('{count} 个函数', { count })),
),
);
});
function FlowOverlay(props) {
const { model, textState, granularity, moduleState, progress } = props;
if (model.status === 'error' || textState.status === 'error') {
const message = model.error || textState.error || '';
return h(
'div',
{ className: 'dshcv-flowstate is-error' },
h('div', null, t('无法生成流程图：{error}', { error: message })),
h('button', { type: 'button', className: 'dshcv-btn', onClick: props.onRetry }, t('重试')),
);
}
if (!model.layout || model.status !== 'ready') {
let message = '';
message = t('正在读取代码…');
if (granularity === 'module' && moduleState.status === 'loading') {
message = t('正在读取模块文件… {loaded}/{total}', { loaded: moduleState.loaded, total: moduleState.total });
} else if (textState.status === 'ready') {
message = t('正在生成流程图…');
} else if (progress.lines) {
message = t('正在读取代码… {lines} 行', { lines: progress.lines });
}
return h(
'div',
{ className: 'dshcv-flowstate' },
h('span', { className: 'dshcv-flowspinner', 'aria-hidden': 'true' }),
h('span', null, message),
);
}
if (!model.layout.nodes.length) {
return h('div', { className: 'dshcv-flowstate' }, h('span', null, t('这一级没有可显示的代码行。')));
}
return null;
}
function flowWorldChildren(layout, visible, options) {
const { currentPath, marks, hoverMark, pinnedId, hoverId, showNotes, handlers, lod, focusId, onFocus, chainNodes, groupOnly, lang } = options;
const tier = flowFirstPaintTier(lod, options.textReady);
const showLabel = options.textReady !== false;
let rovingId = '';
if (focusId && visible.nodes.some((node) => node.id === focusId)) rovingId = focusId;
if (!rovingId) {
const first = visible.nodes.find((node) => node.interactive !== false && !node.synthetic && !node.classInfo);
rovingId = first ? first.id : '';
}
const backChildren = [];
const worldChildren = [];
const shapeChildren = [];
for (const group of (layout && layout.groups) || []) {
const rails = tier === 'full' && layout && layout.depthRails ? flowDepthRails(group, visible.nodes) : null;
backChildren.push(h(FlowGroupFrame, { key: 'group:' + group.id, group, rails, onToggle: handlers.onToggleGroup }));
}
for (const node of visible.nodes) {
if (node.kind === 'group') continue;
if (node.kind === 'class' && node.classInfo) {
if (tier === 'density') continue;
backChildren.push(h(FlowClassFrame, { key: node.id, node, onToggle: handlers.onToggleClass }));
continue;
}
if (groupOnly) continue;
const markHot = Boolean(hoverMark && flowMarkHitsNode(node, hoverMark, currentPath));
const hovered = hoverId === node.id;
const pinned = pinnedId === node.id;
if (tier !== 'density') {
shapeChildren.push(...flowShapePaths(node, { hovered, pinned, markHot, focused: focusId === node.id, chained: Boolean(chainNodes && chainNodes.has(node.id)) }));
}
worldChildren.push(
h(FlowNodeView, {
key: node.id,
node,
lod: tier,
showLabel: tier === 'density' ? false : showLabel,
lang,
showNotes,
currentPath,
marks,
markHot,
pinned,
hovered,
onEnter: handlers.onEnter,
onLeave: handlers.onLeave,
onPin: handlers.onPin,
onFocus,
chained: Boolean(chainNodes && chainNodes.has(node.id)),
tabIndex: node.id === rovingId ? 0 : -1,
}),
);
}
if (tier === 'density') shapeChildren.push(...flowOverviewChildren(layout));
return { backChildren, worldChildren, shapeChildren };
}
function FlowShapeLayer(props) {
const { shapes, stage, groupRef, chainDim } = props;
return h(
'svg',
{
className: 'dshcv-flowshapes' + (chainDim ? ' has-chain' : ''),
width: Math.max(0, stage.w),
height: Math.max(0, stage.h),
'aria-hidden': 'true',
focusable: 'false',
},
h('g', { ref: groupRef }, shapes),
);
}
function CodeFlowDoc(props) {
const { doc, sessionId } = props;
const flowLocaleKey = t('流程图');
useVersion();
useHoverVersion();
const [reloadKey, setReloadKey] = React.useState(0);
const [granularity, setGranularity] = React.useState(() => flowReadPreference('granularity', 'function'));
const [style, setStyle] = React.useState(() => flowReadPreference('style', 'paper'));
const [styleOpen, setStyleOpen] = React.useState(false);
const [legendOpen, setLegendOpen] = React.useState(() => flowReadPreference('legend', '0') === '1');
const [showNotes, setShowNotes] = React.useState(() => flowReadPreference('notes', '0') === '1');
const [minimapOn, setMinimapOn] = React.useState(() => flowReadPreference('minimap', '1') === '1');
const [lineOverride, setLineOverride] = React.useState(false);
const [lodPenalty, setLodPenalty] = React.useState(0);
const [slowFrame, setSlowFrame] = React.useState(0);
const idleRef = React.useRef(0);
const clampRef = React.useRef(null);
const [pinnedId, setPinnedId] = React.useState(null);
const [langOverride, setLangOverride] = React.useState(() => flowReadLangOverride(doc.path));
const [collapsedClasses, setCollapsedClasses] = React.useState(() => {
try {
const raw = JSON.parse(localStorage.getItem('dsh.canvas.flow.collapsed.' + doc.path) || '{}');
return raw && typeof raw === 'object' ? raw : {};
} catch {
return {};
}
});
const [collapsedGroups, setCollapsedGroups] = React.useState(() => flowReadCollapsedMap('dsh.canvas.flow.groups.' + doc.path));
const pinnedRef = React.useRef(pinnedId);
pinnedRef.current = pinnedId;
const stageRef = React.useRef(null);
const worldRef = React.useRef(null);
const worldBackRef = React.useRef(null);
const gridRef = React.useRef(null);
const gridCoarseRef = React.useRef(null);
const edgeGroupRef = React.useRef(null);
const defsRef = React.useRef(null);
const shapeGroupRef = React.useRef(null);
const zoomLabelRef = React.useRef(null);
const minimapStateRef = React.useRef(null);
const domRefs = React.useMemo(
() => ({ world: worldRef, worldBack: worldBackRef, grid: gridRef, gridCoarse: gridCoarseRef, edgeGroup: edgeGroupRef, defs: defsRef, shapeGroup: shapeGroupRef, zoomLabel: zoomLabelRef, minimap: minimapStateRef }),
[],
);
const lodRef = React.useRef('full');
const commitRef = React.useRef(null);
const fitKeyRef = React.useRef(null);
const styleButtonRef = React.useRef(null);
const styleMenuRef = React.useRef(null);
const keyPinRef = React.useRef(false);
const markerRef = React.useRef('');
if (!markerRef.current) markerRef.current = 'dshcv-flowarrow-' + Math.random().toString(36).slice(2);
const labels = useFlowLabels(flowLocaleKey);
const styleLabels = flowStyleLabels();
const { textState, progress } = useFlowSource(sessionId, doc.path, reloadKey);
const moduleState = useFlowModuleFiles({ sessionId, docPath: doc.path, reloadKey, granularity, textState });
const detected = React.useMemo(
() => flowDetectLang(textState.lines, doc.path, langOverride),
[textState.lines, textState.revision, doc.path, langOverride],
);
const lang = detected.lang || props.lang || 'js';
const collapsedKey = JSON.stringify(collapsedClasses);
const groupsKey = JSON.stringify(collapsedGroups);
const model = useFlowModel({
granularity,
textState,
moduleState,
docPath: doc.path,
lang,
labels,
flowLocaleKey,
collapsedClasses,
collapsedKey,
collapsedGroups,
groupsKey,
idleRef,
});
const stage = useFlowStageSize(stageRef);
const onSlowFrame = (fps) => {
setLodPenalty((value) => flowFramePenalty(value));
setSlowFrame(fps);
};
const resetFrameGuard = () => {
setLodPenalty(0);
setSlowFrame(0);
};
const frameWatch = useFlowFrameWatch(onSlowFrame, resetFrameGuard);
const { view, viewRef, applyView } = useFlowViewport(stageRef, domRefs, commitRef, {
clampRef,
onWrite: () => {
idleRef.current = Date.now();
frameWatch();
},
});
const tween = useFlowViewTween(applyView, viewRef);
const hoverApi = useFlowHover(pinnedRef);
const { hover, clearEnterTimer, hideHoverNow, maybeOpenHover, leaveHoverNode, holdHoverOpen } = hoverApi;
useFlowWheel(stageRef, viewRef, applyView);
const layout = model.layout;
const textReady = useFlowFirstPaint(layout);
const clampBounds = React.useMemo(
() => ({ rect: flowContentRect(layout), stage, minZoom: flowMinZoom(layout, stage), maxZoom: FLOW_MAX_ZOOM }),
[layout, stage.w, stage.h],
);
clampRef.current = (next) => flowClampView(next, clampBounds);
const hoverIdRef = React.useRef('');
hoverIdRef.current = hover.id;
const zoomLod = flowLodTier(view.zoom, lodRef.current);
lodRef.current = zoomLod;
useFlowDocEffects({ path: doc.path, stageRef, styleOpen, setStyleOpen, keyPinRef, pinnedId, setCollapsedClasses, setCollapsedGroups, setLangOverride });
const minimap = useFlowMinimap({ layout, stage, viewRef, applyView, enabled: minimapOn, stateRef: minimapStateRef });
React.useLayoutEffect(() => {
flowApplyViewDom(domRefs, viewRef.current);
}, [domRefs, model.layout, stage.w, stage.h, view, minimapOn, minimap.expanded]);
const actions = useFlowNodeActions({
layout,
docPath: doc.path,
pinnedRef,
setPinnedId,
setCollapsedClasses,
setCollapsedGroups,
hover: hoverApi,
keyPinRef,
});
const zoomBy = (factor) => applyView(flowZoomAtPoint(viewRef.current, viewRef.current.zoom * factor, stage.w / 2, stage.h / 2), true);
const fitView = () => {
if (layout) tween.tweenTo(flowFitView(layout, stage), 260);
};
const closeStyle = () => {
setStyleOpen(false);
if (styleButtonRef.current && typeof styleButtonRef.current.focus === 'function') styleButtonRef.current.focus();
};
const focus = useFlowNodeFocus({ stageRef, layout, stage, viewRef, applyView });
const search = useFlowSearch(layout, focus.focusNode);
const rememberAnchor = useFlowAnchor({ layout, stage, viewRef, applyView });
const zoomTo100 = () => applyView(flowZoomAtPoint(viewRef.current, 1, stage.w / 2, stage.h / 2), true);
const resetView = () => {
if (layout) tween.tweenTo(flowInitialView(layout, stage, model.granularity), 260);
};
const stageKeys = useFlowStageKeys({
focusId: focus.focusId,
focusNode: focus.focusNode,
moveFocus: focus.moveFocus,
pinnedRef,
clearPin: actions.clearPin,
hoverId: hover.id,
hideHoverNow,
styleOpen,
closeStyle,
zoomBy,
fit: fitView,
});
const drag = useFlowStageDrag({
viewRef,
applyView,
onPress: () => {
clearEnterTimer();
tween.stop();
},
onDragStart: hideHoverNow,
onTapNode: actions.pinNode,
onTapBlank: actions.clearPin,
});
React.useEffect(() => {
if (!layout || !layout.nodes.length || !stage.w || !stage.h) return;
const fitKey = layout.fitKey || layout;
if (fitKeyRef.current === fitKey) return;
fitKeyRef.current = fitKey;
pinnedRef.current = null;
setPinnedId(null);
setLineOverride(false);
setLodPenalty(0);
setSlowFrame(0);
hideHoverNow();
tween.tweenTo(flowInitialView(layout, stage, model.granularity), 260);
}, [model.layout, stage.w, stage.h]);
useFlowFocusLines({ lines: props.focusLines, layout, focusNode: focus.focusNode, stop: tween.stop });
const hoverMark = hoveredMarkFor(doc.path);
useFlowFollowMark({ mark: hoverMark, layout, path: doc.path, stageRef, viewRef, applyView });
const flowWindow = useFlowWindow({
layout,
stage,
view,
zoomLod,
lodPenalty,
layoutMs: model.layoutMs,
granularity: model.granularity,
moduleFiles: moduleState.truncated ? moduleState.truncated.total : moduleState.total || 0,
});
const windowRef = flowWindow.windowRef;
const spatialIndex = flowWindow.spatialIndex;
const nodeMap = flowWindow.nodeMap;
const visible = flowWindow.visible;
const culled = flowWindow.culled;
const domElements = flowWindow.domElements;
const budget = flowWindow.budget;
const budgetKey = budget.level + ':' + budget.reasons.join(',');
const lod = flowWindow.lod;
const lineOverBudget = budget.reasons.indexOf('line-nodes') >= 0 && !lineOverride;
const densityOn = lod === 'density';
commitRef.current = (next) => {
if (pinnedRef.current || hoverIdRef.current) return true;
if (flowLodTier(next.zoom, lodRef.current) !== lodRef.current) return true;
if (!windowRef.current) return true;
return !flowRectContains(windowRef.current, flowViewportRect(next, stage));
};
useFlowDiag({ layout, visible, model, budget, budgetKey, lod, lodPenalty, slowFrame, domElements, spatialIndex });
const hints = flowDegradeHints({
lineOverBudget,
layout,
moduleTruncated: moduleState.truncated,
onShowLines: () => setLineOverride(true),
});
const hoverNode = hover.id && layout ? layout.nodes.find((node) => node.id === hover.id) : null;
const pinnedNode = pinnedId && layout ? layout.nodes.find((node) => node.id === pinnedId) : null;
const cardElements = [];
const addCard = (node, pinned, leaving) => {
if (!node) return;
const placement = flowCardPlacement(node, stage, view);
const link = flowCardLinkElement(flowCardLink(placement, node, view), stage, 'cardlink:' + node.id);
if (link) cardElements.push(link);
cardElements.push(
flowCardElement({
key: 'card:' + node.id,
node,
placement,
pinned,
leaving,
currentPath: doc.path,
sourceLines: textState.lines,
lang,
granularity: model.granularity,
onClose: () => {
pinnedRef.current = null;
setPinnedId(null);
},
onHoverEnter: () => holdHoverOpen(node.id),
onHoverLeave: () => leaveHoverNode(node.id),
onNoteFocus: () => {
if (pinnedRef.current !== node.id) actions.pinNode(node.id);
},
onOpenSource: props.onOpenSource,
}),
);
};
addCard(pinnedNode, true, false);
if (hoverNode && hoverNode !== pinnedNode) addCard(hoverNode, false, false);
const adjacency = React.useMemo(() => (layout ? flowAdjacency(layout) : null), [layout]);
const chainFocusId = hover.id || pinnedId;
const chain = React.useMemo(
() => (adjacency && chainFocusId ? flowChainFrom(adjacency, chainFocusId, FLOW_CHAIN_LIMIT) : null),
[adjacency, chainFocusId],
);
const { backChildren, worldChildren, shapeChildren } = flowWorldChildren(layout, visible, {
currentPath: doc.path,
marks: store.marks,
hoverMark,
pinnedId,
hoverId: hover.id,
showNotes,
handlers: actions.handlers,
focusId: focus.focusId,
onFocus: focus.setFocusId,
chainNodes: chain ? chain.nodes : null,
lod,
textReady,
groupOnly: lineOverBudget,
lang,
});
const stageChildren = [
h('div', { key: 'grid', className: 'dshcv-flowgrid', ref: gridRef }),
h('div', { key: 'grid-coarse', className: 'dshcv-flowgrid is-coarse', ref: gridCoarseRef }),
h('div', { key: 'world-back', className: 'dshcv-flowworld is-back', ref: worldBackRef }, backChildren),
];
if (layout) {
stageChildren.push(
h(FlowEdgeLayer, {
key: 'edges',
visibleEdges: lineOverBudget ? [] : visible.edges,
stage,
focusId: chainFocusId,
markerId: markerRef.current,
groupRef: edgeGroupRef,
defsRef,
viewRef,
lod: flowFirstPaintTier(lod, textReady),
nodeMap,
chainEdges: chain ? chain.edges : null,
chainDim: Boolean(chain) && Boolean(pinnedId),
}),
);
stageChildren.push(h(FlowShapeLayer, { key: 'shapes', shapes: shapeChildren, stage, groupRef: shapeGroupRef, chainDim: Boolean(chain) && Boolean(pinnedId) }));
}
stageChildren.push(h('div', { key: 'world', className: 'dshcv-flowworld' + (chain && pinnedId ? ' has-chain' : ''), ref: worldRef }, worldChildren));
stageChildren.push(h(FlowLegend, { key: 'legend', open: legendOpen }));
if (minimap.geometry) stageChildren.push(h(FlowMinimapDock, { key: 'minimap', layout, geometry: minimap.geometry, frameRef: minimap.frameRef, onJump: minimap.jump, expanded: minimap.expanded, onToggle: minimap.toggle }));
if (densityOn) stageChildren.push(h('div', { key: 'lodhint', className: 'dshcv-flowlodhint' }, t('放大查看细节')));
stageChildren.push(h(FlowHints, { key: 'hints', hints }));
for (const element of cardElements) stageChildren.push(element);
const overlay = h(FlowOverlay, {
key: 'state',
model,
textState,
granularity,
moduleState,
progress,
onRetry: () => setReloadKey((value) => value + 1),
});
const toolbar = h(FlowToolbar, {
layout,
modelStatus: model.status,
view,
style,
styleOpen,
styleLabels,
granularity,
styleButtonRef,
styleMenuRef,
zoomLabelRef,
legendOpen,
showNotes,
query: search.query,
matchCount: search.matches.length,
onQuery: search.setQuery,
onPrev: () => search.jump(-1),
onNext: () => search.jump(1),
minimapOn,
onToggleMinimap: () => { setMinimapOn(!minimapOn); flowWritePreference('minimap', minimapOn ? '0' : '1'); },
onToggleLegend: () => { setLegendOpen(!legendOpen); flowWritePreference('legend', legendOpen ? '0' : '1'); },
onToggleNotes: () => { setShowNotes(!showNotes); flowWritePreference('notes', showNotes ? '0' : '1'); },
onBackToSource: props.onBackToSource,
onGranularity: (value) => { rememberAnchor(pinnedNode || hoverNode); setGranularity(value); flowWritePreference('granularity', value); },
onCloseStyle: closeStyle,
onToggleStyle: () => setStyleOpen((value) => !value),
onPickStyle: (value) => { setStyle(value); flowWritePreference('style', value); setStyleOpen(false); },
onZoom: zoomBy,
onZoom100: zoomTo100,
onFit: fitView,
onResetView: resetView,
});
return h(
'div',
{ className: 'dshcv-flow', 'data-style': style, 'data-granularity': granularity, 'data-lod': lod },
toolbar,
h(
'div',
Object.assign(
{
ref: stageRef,
className: 'dshcv-flowstage' + (drag.dragRef.current && drag.dragRef.current.moved ? ' is-dragging' : ''),
onKeyDown: stageKeys,
},
drag.handlers,
),
stageChildren,
overlay,
),
h(FlowFoot, {
culled,
visibleNodes: visible.nodes.length,
visibleEdges: visible.edges.length,
loading: Boolean(progress.lines && textState.status === 'loading'),
lines: progress.lines,
path: doc.path,
detected,
override: langOverride,
onPickLang: (value) => { flowWriteLangOverride(doc.path, value); setLangOverride(value); },
}),
);
}
function PdfDoc(props) {
const [fallback, setFallback] = React.useState('');
if (fallback) {
return h(
'div',
{ className: 'dshcv-docwrap', style: { minHeight: 0 } },
h('div', { className: 'dshcv-msg', style: { padding: '4px 2px 8px' } }, t('已回退到系统阅读器：{reason}', { reason: fallback })),
h(EmbeddedPdfDoc, props),
);
}
return h(PdfCanvasDoc, Object.assign({}, props, { onFail: (error) => setFallback(error || t('pdf.js 不可用')) }));
}
const MAX_CANVAS_PIXELS = 4096 * 1024;
function EmbeddedPdfDoc(props) {
const { doc, sessionId } = props;
const [state, setState] = React.useState({ status: 'idle', url: '', size: 0, error: '', pages: 0, aspect: 0 });
const [page, setPage] = React.useState(1);
const [markMode, setMarkMode] = React.useState(false);
const [drag, setDrag] = React.useState(null);
const pdfRef = React.useRef(null);
const pageRef = React.useRef(null);
const layerRef = React.useRef(null);
const pressRef = React.useRef(null);
const hovered = useHoverMark(doc.path);
const hoverRegion =
hovered &&
hovered.kind === 'region' &&
hovered.norm &&
Array.isArray(hovered.rect) &&
hovered.page === page
? hovered.rect
: null;
const hoverPage =
hovered && hovered.kind === 'region' && hovered.norm && hovered.page !== page ? hovered.page : 0;
const ratioOf = (event) => {
const page = pageRef.current;
if (!page) return null;
const rect = page.getBoundingClientRect();
if (!rect.width || !rect.height) return null;
return {
x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
};
};
const onLayerDown = (event) => {
if (event.button !== 0) return;
const at = ratioOf(event);
if (!at) return;
event.preventDefault();
pressRef.current = at;
setDrag({ from: at, to: at });
try {
event.currentTarget.setPointerCapture(event.pointerId);
} catch (error) {
}
};
const onLayerMove = (event) => {
if (!pressRef.current) return;
const at = ratioOf(event);
if (!at) return;
setDrag({ from: pressRef.current, to: at });
};
const onLayerUp = (event) => {
const from = pressRef.current;
pressRef.current = null;
const box = drag;
setDrag(null);
if (!from || !box) return;
const at = ratioOf(event) || box.to;
const x = Math.min(from.x, at.x);
const y = Math.min(from.y, at.y);
const w = Math.abs(at.x - from.x);
const h = Math.abs(at.y - from.y);
if (w * h < 0.0008) return;
addMark({
kind: 'region',
path: doc.path,
page,
norm: true,
rect: [
Math.round(x * 10000) / 10000,
Math.round(y * 10000) / 10000,
Math.round(w * 10000) / 10000,
Math.round(h * 10000) / 10000,
],
quote: t('第 {page} 页区域', { page }),
});
};
React.useEffect(() => {
if (!sessionId) return undefined;
const controller = new AbortController();
let cancelled = false;
let objectUrl = '';
readBytesFile(sessionId, doc.path, controller.signal)
.then((bytes) => {
if (cancelled || !bytes) return;
objectUrl = createObjectUrl(new Blob([bytes], { type: 'application/pdf' }));
const raw = new TextDecoder('latin1').decode(bytes.slice(0, Math.min(bytes.length, 8 * 1024 * 1024)));
const found = (raw.match(/\/Type\s*\/Page[^s]/g) || []).length;
const mediaBox = /\/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/.exec(raw);
const mediaAspect = mediaBox
? (() => {
const width = Number(mediaBox[3]) - Number(mediaBox[1]);
const height = Number(mediaBox[4]) - Number(mediaBox[2]);
return width > 0 && height > 0 ? width / height : 0;
})()
: 0;
setState({ status: 'ready', url: objectUrl, size: bytes.length, error: '', pages: found, aspect: mediaAspect });
})
.catch((error) => {
if (!cancelled) setState({ status: 'failed', url: '', size: 0, error: errText(error) });
});
return () => {
cancelled = true;
controller.abort();
if (objectUrl) revokeObjectUrl(objectUrl);
};
}, [doc.path, sessionId]);
if (state.status === 'failed') return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法读取 PDF')), h('div', null, state.error));
if (state.status !== 'ready') return h('div', { className: 'dshcv-empty' }, h('div', null, t('读取中…')));
if (navigator.pdfViewerEnabled === false) {
return h(
'div',
{ className: 'dshcv-empty' },
h('div', null, t('当前运行时不支持内置 PDF 预览')),
h('div', null, t('文件已读取（{kb} KB），可用系统阅读器打开：', { kb: Math.round(state.size / 1024) })),
h('code', null, doc.path),
);
}
return h(
'div',
{ style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
h(
'div',
{ className: 'dshcv-tools' },
h(
'span',
{ className: 'dshcv-msg' },
t('{kb} KB · {pages}', { kb: Math.round(state.size / 1024), pages: state.pages ? t('共 {pages} 页', { pages: state.pages }) : t('页数未知（压缩流）') }),
),
h('input', {
type: 'number',
min: 1,
max: state.pages || 9999,
value: page,
title: t('页码'),
style: { width: '58px' },
className: 'dshcv-searchinput',
onChange: (event) => setPage(Math.max(1, Math.min(Number(event.target.value) || 1, state.pages || 9999))),
}),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': 'primary',
onClick: () =>
addMark({ kind: 'spot', path: doc.path, label: t('第 {page} 页', { page }), quote: '', page }),
},
t('标记此页'),
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
onClick: () => addMark({ kind: 'spot', path: doc.path, label: t('整份 PDF'), quote: '' }),
},
t('标记整份文档'),
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': markMode ? 'primary' : 'quiet',
'aria-pressed': markMode,
title: markMode ? t('退出框选，恢复滚动') : t('在页面上拖出一块区域并标注'),
onClick: () => {
setMarkMode((on) => !on);
setDrag(null);
pressRef.current = null;
},
},
markMode ? t('退出框选') : t('框选标注'),
),
),
h(
'div',
{
style: { position: 'relative', flex: '1 1 auto', minHeight: 0, display: 'flex', overflow: 'hidden' },
},
h(
FitStage,
{ enabled: props.fit, designWidth: 900 },
h(
'div',
{
ref: pageRef,
className: 'dshcv-pdfpage',
style: state.aspect
? { top: 0, left: 0, width: "100%", aspectRatio: String(state.aspect) }
: { inset: 0 },
},
h('iframe', {
ref: pdfRef,
title: 'canvas pdf preview',
src: state.url,
style: { position: 'absolute', inset: 0, width: '100%', height: '100%', border: '0', background: '#fff' },
}),
hoverRegion
? h('div', {
className: 'dshcv-pdfregion',
style: {
left: hoverRegion[0] * 100 + '%',
top: hoverRegion[1] * 100 + '%',
width: hoverRegion[2] * 100 + '%',
height: hoverRegion[3] * 100 + '%',
},
})
: null,
drag
? h('div', {
className: 'dshcv-pdfmarquee',
style: {
left: Math.min(drag.from.x, drag.to.x) * 100 + '%',
top: Math.min(drag.from.y, drag.to.y) * 100 + '%',
width: Math.abs(drag.to.x - drag.from.x) * 100 + '%',
height: Math.abs(drag.to.y - drag.from.y) * 100 + '%',
},
})
: null,
h('div', {
ref: layerRef,
className: markMode ? 'dshcv-pdflayer dshcv-pdflayer-on' : 'dshcv-pdflayer',
style: { pointerEvents: markMode ? 'auto' : 'none' },
onPointerDown: onLayerDown,
onPointerMove: onLayerMove,
onPointerUp: onLayerUp,
onPointerCancel: onLayerUp,
}),
),
),
markMode
? h(
'div',
{ className: 'dshcv-msg', style: { position: 'absolute', left: 10, bottom: 8, padding: '2px 8px', background: 'rgba(0,0,0,.55)', color: '#fff', borderRadius: 6 } },
t('拖出一块区域即可标注；框选期间滚轮不可用，再点一次按钮退出') +
(hoverPage ? t('（当前页 {page}，该标注在第 {hover} 页）', { page, hover: hoverPage }) : ''),
)
: null,
),
);
}
const unpackBits = (data, offset, expected) => {
const out = new Uint8Array(expected);
let written = 0;
let cursor = offset;
while (written < expected && cursor < data.length) {
const header = data[cursor];
cursor += 1;
if (header < 128) {
const count = header + 1;
for (let index = 0; index < count && written < expected; index += 1) out[written++] = data[cursor + index];
cursor += count;
} else if (header > 128) {
const count = 257 - header;
const value = data[cursor];
cursor += 1;
for (let index = 0; index < count && written < expected; index += 1) out[written++] = value;
}
}
return out;
};
const parsePsd = async (bytes, options) => {
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
if (bytes.length < 26 || view.getUint32(0, false) !== 0x38425053) throw new Error(t('不是有效的 PSD 文件'));
const channels = view.getUint16(12, false);
const height = view.getUint32(14, false);
const width = view.getUint32(18, false);
const depth = view.getUint16(22, false);
const mode = view.getUint16(24, false);
if (depth !== 8) throw new Error(t('仅支持 8 位/通道的 PSD（当前 {depth} 位）', { depth }));
if (![1, 3].includes(mode)) throw new Error(t('仅支持 RGB / 灰度 PSD（当前色彩模式 {mode}）', { mode }));
if (width * height > 40e6) {
throw new Error(t('PSD 尺寸 {width}×{height} 过大（超过 4000 万像素），请先缩小后再导出', { width, height }));
}
let offset = 26;
offset += 4 + view.getUint32(offset, false);
offset += 4 + view.getUint32(offset, false);
offset += 4 + view.getUint32(offset, false);
const compression = view.getUint16(offset, false);
offset += 2;
const plane = width * height;
const planes = [];
if (compression === 0) {
for (let channel = 0; channel < channels; channel += 1) {
planes.push(bytes.subarray(offset + channel * plane, offset + channel * plane + plane));
}
} else if (compression === 1) {
const rows = height * channels;
const counts = [];
for (let row = 0; row < rows; row += 1) counts.push(view.getUint16(offset + row * 2, false));
let cursor = offset + rows * 2;
for (let channel = 0; channel < channels; channel += 1) {
const data = new Uint8Array(plane);
for (let row = 0; row < height; row += 1) {
const count = counts[channel * height + row];
data.set(unpackBits(bytes, cursor, width), row * width);
cursor += count;
if (row % 512 === 511) {
checkAbort(options);
reportProgress(options, (channel * height + row) / (channels * height));
await yieldFrame();
}
}
planes.push(data);
}
} else {
throw new Error(t('不支持的 PSD 压缩方式：{mode}', { mode: compression }));
}
const rgba = new Uint8ClampedArray(plane * 4);
for (let index = 0; index < plane; index += 1) {
const red = planes[0] ? planes[0][index] : 0;
const green = mode === 3 && planes[1] ? planes[1][index] : red;
const blue = mode === 3 && planes[2] ? planes[2][index] : red;
const alpha = planes[3] ? planes[3][index] : 255;
rgba[index * 4] = red;
rgba[index * 4 + 1] = green;
rgba[index * 4 + 2] = blue;
rgba[index * 4 + 3] = mode === 3 ? alpha : red;
}
return { width, height, rgba, channels };
};
const sketchOutline = async (zip) => {
const pages = zip.entries.map((entry) => entry.name).filter((name) => /^(pages|artboards)\/.*\.json$/.test(name));
const found = [];
for (const name of pages.slice(0, 20)) {
try {
const json = JSON.parse(await zip.text(name));
const walk = (node, depth) => {
if (!node || typeof node !== 'object' || depth > 6) return;
const label = node.name || (node.attributedString && node.attributedString.string) || '';
if (label && String(label).trim()) found.push({ path: name, label: String(label).trim().slice(0, 120) });
for (const key of ['layers', 'children']) {
if (Array.isArray(node[key])) for (const child of node[key]) walk(child, depth + 1);
}
};
walk(json, 0);
} catch {
}
}
return found;
};
const xdOutline = async (zip) => {
const entry = zip.entries.find((candidate) => /graphicContent\.agc$/.test(candidate.name));
if (!entry) return [];
const json = JSON.parse(new TextDecoder('utf-8', { fatal: false }).decode(await zip.read(entry)));
const found = [];
const walk = (node, depth) => {
if (!node || typeof node !== 'object' || depth > 8) return;
if (node.name || node.label) found.push({ path: 'artboards', label: String(node.name || node.label).slice(0, 120) });
if (node.text && node.text.rawText) found.push({ path: 'text', label: String(node.text.rawText).slice(0, 120) });
for (const key of ['children', 'artboards', 'resources']) {
if (Array.isArray(node[key])) for (const child of node[key]) walk(child, depth + 1);
}
};
walk(json, 0);
return found;
};
function DesignDoc(props) {
const { doc, sessionId } = props;
const [state, setState] = React.useState({ status: 'idle', error: '', mode: '', bitmap: null, outline: [], info: '' });
const canvasRef = React.useRef(null);
const hoverSpot = useHoverMark(doc.path);
const hoverPixel = hoverSpot && hoverSpot.kind === 'spot' && Array.isArray(hoverSpot.pixel) ? hoverSpot.pixel : null;
const psdCanvas = canvasRef.current;
const pixelFactor = state.bitmap && psdCanvas && psdCanvas.clientWidth ? state.bitmap.width / psdCanvas.clientWidth : 1;
React.useEffect(() => {
if (!sessionId) return undefined;
const controller = new AbortController();
let cancelled = false;
let aiUrl = '';
setState({ status: 'loading', error: '', mode: '', bitmap: null, outline: [], info: '' });
const match = /\.([a-z0-9]+)$/i.exec(doc.path);
const extension = match ? match[1].toLowerCase() : '';
readBytesFile(sessionId, doc.path, controller.signal)
.then(async (bytes) => {
if (cancelled || !bytes) return;
if (extension === 'psd') {
const bitmap = await parsePsd(bytes, { signal: controller.signal });
if (cancelled) return;
setState({
status: 'ready',
error: '',
mode: 'bitmap',
bitmap,
outline: [],
info: t('{width} × {height} · 合成图 · {channels} 通道', { width: bitmap.width, height: bitmap.height, channels: bitmap.channels }),
});
return;
}
if (extension === 'ai') {
const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 5));
if (head !== '%PDF-') {
throw new Error(t('该 .ai 不含 PDF 兼容数据（可能是纯 EPS），请另存为 PDF 后再预览'));
}
const url = createObjectUrl(new Blob([bytes], { type: 'application/pdf' }));
if (cancelled) {
revokeObjectUrl(url);
return;
}
aiUrl = url;
setState({ status: 'ready', error: '', mode: 'pdf', bitmap: null, outline: [], info: url });
return;
}
if (extension === 'sketch' || extension === 'xd') {
const zip = await openZip(bytes);
if (cancelled) return;
const outline = extension === 'sketch' ? await sketchOutline(zip) : await xdOutline(zip);
if (cancelled) return;
setState({ status: 'ready', error: '', mode: 'outline', bitmap: null, outline, info: t('{count} 个图层/文本', { count: outline.length }) });
return;
}
throw new Error(t('该设计格式是私有封装，暂不支持解析，请导出为 PNG / PDF / .psd'));
})
.catch((error) => {
if (!cancelled) setState({ status: 'failed', error: errText(error), mode: '', bitmap: null, outline: [], info: '' });
});
return () => {
cancelled = true;
controller.abort();
if (aiUrl) {
revokeObjectUrl(aiUrl);
aiUrl = '';
}
};
}, [doc.path, sessionId]);
React.useEffect(() => {
if (state.mode !== 'bitmap' || !state.bitmap) return undefined;
const canvas = canvasRef.current;
if (!canvas) return undefined;
const { width, height, rgba } = state.bitmap;
canvas.width = width;
canvas.height = height;
const context = canvas.getContext('2d');
if (!context) return undefined;
const image = new ImageData(rgba, width, height);
context.putImageData(image, 0, 0);
return undefined;
}, [state.mode, state.bitmap]);
if (state.status === 'failed') return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法预览该设计文件')), h('div', null, state.error));
if (state.status !== 'ready') return h('div', { className: 'dshcv-empty' }, h('div', null, t('解析设计文件…')));
const header = h('div', { className: 'dshcv-tools' }, h('span', { className: 'dshcv-msg' }, state.info));
if (state.mode === 'bitmap') {
return h(
'div',
{ style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
header,
h(
'div',
{ className: 'dshcv-canvaswrap' },
h(
'div',
{ style: { position: 'relative', display: 'inline-block' } },
h('canvas', {
ref: canvasRef,
className: 'dshcv-bitmap',
style: { cursor: 'crosshair' },
onClick: (event) => {
const bitmap = state.bitmap;
if (!bitmap) return;
const rect = event.currentTarget.getBoundingClientRect();
const x = Math.round(((event.clientX - rect.left) / Math.max(1, rect.width)) * bitmap.width);
const y = Math.round(((event.clientY - rect.top) / Math.max(1, rect.height)) * bitmap.height);
if (x < 0 || y < 0 || x >= bitmap.width || y >= bitmap.height) return;
const at = (y * bitmap.width + x) * 4;
const red = bitmap.rgba[at];
const green = bitmap.rgba[at + 1];
const blue = bitmap.rgba[at + 2];
addMark({
kind: 'spot',
path: doc.path,
label: t('像素 ({x}, {y})', { x, y }),
quote: 'rgb(' + red + ', ' + green + ', ' + blue + ')',
pixel: [x, y],
});
},
}),
hoverPixel
? h('div', {
style: {
position: 'absolute',
left: hoverPixel[0] / pixelFactor + 'px',
top: hoverPixel[1] / pixelFactor + 'px',
width: '16px',
height: '16px',
marginLeft: '-8px',
marginTop: '-8px',
border: '2px solid var(--dsw-alias-brand-primary)',
borderRadius: '50%',
boxShadow: '0 0 0 9999px rgba(0,0,0,.3)',
pointerEvents: 'none',
},
})
: null,
),
),
);
}
if (state.mode === 'pdf') {
return h(PdfDoc, { doc, sessionId });
}
return h(
'div',
{ className: 'dshcv-docwrap' },
header,
state.outline.length
? h(
'ul',
{ className: 'dshcv-outline' },
state.outline.slice(0, 400).map((item, index) =>
h(
'li',
{
key: index,
className:
hoverSpot && hoverSpot.kind === 'spot'
? hoverSpot.outlineIndex === index
? 'dshcv-spot'
: 'dshcv-dim'
: undefined,
style: { cursor: 'pointer' },
title: t('点击标注这一项'),
onClick: () =>
addMark({ kind: 'spot', path: doc.path, label: item.label, quote: item.path, outlineIndex: index }),
},
h('span', { className: 'dshcv-tcaption' }, item.path),
' ',
item.label,
),
),
)
: h('div', { className: 'dshcv-msg' }, t('没有解析到图层或文本')),
);
}
const PLY_SCALAR = {
char: (view, at) => view.getInt8(at), int8: (view, at) => view.getInt8(at),
uchar: (view, at) => view.getUint8(at), uint8: (view, at) => view.getUint8(at),
short: (view, at) => view.getInt16(at, true), int16: (view, at) => view.getInt16(at, true),
ushort: (view, at) => view.getUint16(at, true), uint16: (view, at) => view.getUint16(at, true),
int: (view, at) => view.getInt32(at, true), int32: (view, at) => view.getInt32(at, true),
uint: (view, at) => view.getUint32(at, true), uint32: (view, at) => view.getUint32(at, true),
float: (view, at) => view.getFloat32(at, true), float32: (view, at) => view.getFloat32(at, true),
double: (view, at) => view.getFloat64(at, true), float64: (view, at) => view.getFloat64(at, true),
};
const PLY_BYTES = { char: 1, int8: 1, uchar: 1, uint8: 1, short: 2, int16: 2, ushort: 2, uint16: 2, int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
const parsePly = async (bytes, options) => {
const decoder = new TextDecoder('utf-8', { fatal: false });
const stamp = new TextEncoder().encode('end_header');
let headerStop = -1;
for (let index = 0; index + stamp.length <= bytes.length; index += 1) {
let match = true;
for (let offset = 0; offset < stamp.length; offset += 1) {
if (bytes[index + offset] !== stamp[offset]) {
match = false;
break;
}
}
if (match) {
headerStop = index;
break;
}
}
if (headerStop < 0) throw new Error(t('PLY 头部缺失（找不到 end_header）'));
const head = decoder.decode(bytes.subarray(0, headerStop));
const headerLines = head.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
const formatLine = headerLines.find((line) => /^format\b/i.test(line)) || '';
if (!formatLine) throw new Error(t('PLY 缺少 format 行'));
const format = formatLine;
const binary = /binary_little_endian/i.test(format);
if (/binary_big_endian/i.test(format)) throw new Error(t('暂不支持大端 PLY'));
if (!binary && !/ascii/i.test(format)) throw new Error(t('未知的 PLY 编码：{format}', { format }));
const elements = [];
let current = null;
for (const line of headerLines.slice(1)) {
const parts = line.split(/\s+/);
if (parts[0] === 'element') {
current = { name: parts[1], count: Number(parts[2]) || 0, properties: [] };
elements.push(current);
} else if (parts[0] === 'property' && current) {
if (parts[1] === 'list') current.properties.push({ list: true, countType: parts[2], itemType: parts[3], name: parts[4] });
else current.properties.push({ list: false, type: parts[1], name: parts[2] });
}
}
let dataStart = headerStop;
while (dataStart < bytes.length && bytes[dataStart] !== 0x0a) dataStart += 1;
dataStart += 1;
const positions = [];
const colors = [];
const indices = [];
if (binary) {
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
let cursor = dataStart;
const total = elements.reduce((sum, element) => sum + element.count, 0) || 1;
let processed = 0;
const readScalar = (type) => {
const key = String(type || '').toLowerCase();
const reader = PLY_SCALAR[key];
if (!reader) throw new Error(t('未知的 PLY 属性类型：{type}', { type }));
const value = reader(view, cursor);
cursor += PLY_BYTES[key];
return value;
};
for (const element of elements) {
for (let index = 0; index < element.count; index += 1) {
const record = {};
for (const property of element.properties) {
if (property.list) {
const count = readScalar(property.countType);
const items = [];
for (let item = 0; item < count; item += 1) items.push(readScalar(property.itemType));
record[property.name] = items;
} else {
record[property.name] = readScalar(property.type);
}
}
if (element.name === 'vertex') {
positions.push(record.x || 0, record.y || 0, record.z || 0);
if (record.red !== undefined) colors.push((record.red || 0) / 255, (record.green || 0) / 255, (record.blue || 0) / 255);
} else if (element.name === 'face') {
const face = record.vertex_indices || record.vertex_index || [];
for (let item = 1; item + 1 < face.length; item += 1) indices.push(face[0], face[item], face[item + 1]);
}
processed += 1;
if (processed % 20000 === 0) {
checkAbort(options);
reportProgress(options, processed / total);
await yieldFrame();
}
}
}
} else {
const rows = decoder.decode(bytes.subarray(dataStart)).split(/\r?\n/);
let cursor = 0;
const total = elements.reduce((sum, element) => sum + element.count, 0) || 1;
let processed = 0;
for (const element of elements) {
for (let index = 0; index < element.count; index += 1) {
const tokens = (rows[cursor] || '').trim().split(/\s+/).map(Number);
cursor += 1;
if (element.name === 'vertex') {
positions.push(tokens[0] || 0, tokens[1] || 0, tokens[2] || 0);
let offset = 3;
for (const property of element.properties) {
if (property.list) continue;
if (property.name === 'red') colors.push(((tokens[offset] || 0) / 255), ((tokens[offset + 1] || 0) / 255), ((tokens[offset + 2] || 0) / 255));
offset += 1;
}
} else if (element.name === 'face') {
const count = tokens[0] || 0;
for (let item = 1; item + 2 <= count; item += 1) indices.push(tokens[item] || 0, tokens[item + 1] || 0, tokens[item + 2] || 0);
}
processed += 1;
if (processed % 20000 === 0) {
checkAbort(options);
reportProgress(options, processed / total);
await yieldFrame();
}
}
}
}
if (indices.length) {
const soup = new Float32Array((indices.length / 3) * 9);
for (let index = 0; index < indices.length; index += 1) {
const base = indices[index] * 3;
soup[index * 3] = positions[base] || 0;
soup[index * 3 + 1] = positions[base + 1] || 0;
soup[index * 3 + 2] = positions[base + 2] || 0;
}
return { positions: soup, colors: colors.length ? new Float32Array(colors) : null, points: false };
}
return { positions: new Float32Array(positions), colors: colors.length ? new Float32Array(colors) : null, points: true };
};
const parseOff = (bytes) => {
const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
const lines = text.split(/\r?\n/);
let cursor = 0;
while (cursor < lines.length && !/^\s*(?:[NC]*OFF)\b/i.test(lines[cursor])) cursor += 1;
if (cursor >= lines.length) throw new Error(t('OFF 头部缺失'));
const flavour = ((lines[cursor].match(/([NC]*)OFF/i) || ['', ''])[1] || '').toUpperCase();
cursor += 1;
const nextNumbers = () => {
while (cursor < lines.length && !lines[cursor].trim()) cursor += 1;
const values = (lines[cursor] || '').trim().split(/\s+/).map(Number);
cursor += 1;
return values;
};
const counts = nextNumbers();
const vertexCount = counts[0] || 0;
const faceCount = counts[1] || 0;
const positions = [];
const colors = [];
for (let index = 0; index < vertexCount; index += 1) {
const values = nextNumbers();
positions.push(values[0] || 0, values[1] || 0, values[2] || 0);
if (flavour.includes('C')) {
let offset = 3;
if (flavour.includes('N')) offset += 3;
const red = values[offset] || 0;
const green = values[offset + 1] || 0;
const blue = values[offset + 2] || 0;
const alpha = values[offset + 3] === undefined ? 1 : values[offset + 3] / 255 || 1;
colors.push(Math.min(1, red / 255 / alpha), Math.min(1, green / 255 / alpha), Math.min(1, blue / 255 / alpha));
}
}
const soup = [];
for (let face = 0; face < faceCount; face += 1) {
const values = nextNumbers();
const count = values[0] || 0;
for (let item = 1; item + 2 <= count; item += 1) {
for (const corner of [values[1], values[item + 1], values[item + 2]]) {
soup.push(positions[corner * 3] || 0, positions[corner * 3 + 1] || 0, positions[corner * 3 + 2] || 0);
}
}
}
return { positions: new Float32Array(soup), colors: colors.length ? new Float32Array(colors) : null, points: false };
};
const parse3mf = async (bytes) => {
const zip = await openZip(bytes);
const modelEntry = zip.entries.find((entry) => /3D\/.*\.model$/i.test(entry.name)) || zip.entries.find((entry) => /\.model$/i.test(entry.name));
if (!modelEntry) throw new Error(t('3MF 里没有找到 .model 文件'));
const xml = parseXml(new TextDecoder('utf-8', { fatal: false }).decode(await zip.read(modelEntry)));
const vertices = Array.from(xml.getElementsByTagName('vertex')).map((node) => [
Number(node.getAttribute('x')) || 0,
Number(node.getAttribute('y')) || 0,
Number(node.getAttribute('z')) || 0,
]);
const out = [];
for (const triangle of Array.from(xml.getElementsByTagName('triangle'))) {
for (const attribute of ['v1', 'v2', 'v3']) {
const index = Number(triangle.getAttribute(attribute)) || 0;
const vertex = vertices[index] || [0, 0, 0];
out.push(vertex[0], vertex[1], vertex[2]);
}
}
return { positions: new Float32Array(out), colors: null };
};
const readCollada = (xml) => {
const buckets = new Map();
for (const node of Array.from(xml.getElementsByTagName('*'))) {
const name = node.localName || String(node.tagName || '').split(':').pop();
if (!buckets.has(name)) buckets.set(name, []);
buckets.get(name).push(node);
}
const pick = (name) => buckets.get(name) || [];
const directChildren = (node, name) =>
Array.from(node.children || []).filter((child) => (child.localName || String(child.tagName || '').split(':').pop()) === name);
const sources = new Map();
for (const source of pick('source')) {
const id = source.getAttribute('id');
if (!id) continue;
const array = directChildren(source, 'float_array')[0] || directChildren(source, 'double_array')[0] || pick('float_array').find((node) => source.contains(node));
if (!array) continue;
const values = (array.textContent || '')
.trim()
.split(/\s+/)
.filter(Boolean)
.map((value) => Number(value) || 0);
sources.set(id, values);
const arrayId = array.getAttribute('id');
if (arrayId && !sources.has(arrayId)) sources.set(arrayId, values);
}
const vertices = new Map();
for (const block of pick('vertices')) {
const id = block.getAttribute('id');
if (!id) continue;
const position = Array.from(block.getElementsByTagName('input')).find(
(input) => String(input.getAttribute('semantic') || '').toUpperCase() === 'POSITION',
);
if (position) vertices.set(id, String(position.getAttribute('source') || '').replace(/^#/, ''));
}
const primitives = [];
const readInputs = (node) =>
directChildren(node, 'input').map((input) => ({
semantic: String(input.getAttribute('semantic') || '').toUpperCase(),
source: String(input.getAttribute('source') || '').replace(/^#/, ''),
offset: Number(input.getAttribute('offset')) || 0,
}));
const readNumbers = (node) =>
(node && node.textContent ? node.textContent : '')
.trim()
.split(/\s+/)
.filter(Boolean)
.map((value) => Number(value) || 0);
for (const kind of ['triangles', 'polylist', 'polygons', 'tristrips', 'trifans']) {
for (const node of pick(kind)) {
const inputs = readInputs(node);
const vcountNode = directChildren(node, 'vcount')[0];
const polygons = kind === 'polygons' ? Array.from(node.getElementsByTagName('p')) : null;
if (polygons) {
primitives.push({
kind,
inputs,
polygons: polygons.map((entry) => readNumbers(entry)),
});
continue;
}
const p = directChildren(node, 'p')[0] || node.getElementsByTagName('p')[0];
if (!p) continue;
primitives.push({
kind,
inputs,
p: readNumbers(p),
vcount: vcountNode ? readNumbers(vcountNode) : [],
});
}
}
return { sources, vertices, primitives };
};
const triangulateCollada = (model) => {
const out = [];
const lookup = (ref) => {
if (model.sources.has(ref)) return model.sources.get(ref);
const viaVertices = model.vertices.get(ref);
if (viaVertices !== undefined) return model.sources.get(viaVertices) || null;
return null;
};
for (const primitive of model.primitives) {
const vertex = primitive.inputs.find((input) => input.semantic === 'VERTEX');
if (!vertex) continue;
const values = lookup(vertex.source);
if (!values) continue;
const step = Math.max(1, ...primitive.inputs.map((input) => input.offset + 1));
const cornersOf = (raw, offset) => {
const corners = [];
for (const corner of [0, 1, 2]) {
const vertexIndex = raw[offset + corner * step + vertex.offset];
corners.push([
values[vertexIndex * 3] || 0,
values[vertexIndex * 3 + 1] || 0,
values[vertexIndex * 3 + 2] || 0,
]);
}
return corners;
};
const emit = (corners) => {
for (const corner of corners) out.push(corner[0], corner[1], corner[2]);
};
if (primitive.polygons) {
for (const polygon of primitive.polygons) {
const points = [];
for (let index = 0; index + step <= polygon.length; index += step) {
const vertexIndex = polygon[index + vertex.offset];
points.push([
values[vertexIndex * 3] || 0,
values[vertexIndex * 3 + 1] || 0,
values[vertexIndex * 3 + 2] || 0,
]);
}
for (let index = 1; index + 1 < points.length; index += 1) {
emit([points[0], points[index], points[index + 1]]);
}
}
continue;
}
const raw = primitive.p || [];
if (primitive.kind === 'triangles') {
for (let index = 0; index + step * 3 <= raw.length; index += step * 3) emit(cornersOf(raw, index));
} else if (primitive.kind === 'polylist') {
let cursor = 0;
for (const count of primitive.vcount) {
const points = [];
for (let corner = 0; corner < count; corner += 1) {
const base = cursor + corner * step;
const vertexIndex = raw[base + vertex.offset];
points.push([
values[vertexIndex * 3] || 0,
values[vertexIndex * 3 + 1] || 0,
values[vertexIndex * 3 + 2] || 0,
]);
}
for (let index = 1; index + 1 < points.length; index += 1) {
emit([points[0], points[index], points[index + 1]]);
}
cursor += count * step;
}
} else {
const points = [];
for (let index = 0; index + step <= raw.length; index += step) {
const vertexIndex = raw[index + vertex.offset];
points.push([
values[vertexIndex * 3] || 0,
values[vertexIndex * 3 + 1] || 0,
values[vertexIndex * 3 + 2] || 0,
]);
}
for (let index = 0; index + 2 < points.length; index += 1) {
emit(
primitive.kind === 'tristrips' && index % 2 === 1
? [points[index + 1], points[index], points[index + 2]]
: [points[index], points[index + 1], points[index + 2]],
);
}
}
}
return { positions: new Float32Array(out), colors: null };
};
const parseCollada = (bytes) => {
const xml = parseXml(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
return triangulateCollada(readCollada(xml));
};
const loadMesh = async (bytes, extension, options) => {
if (extension === 'stl') return { positions: await parseStl(bytes, options), colors: null };
if (extension === 'obj') return { positions: parseObj(new TextDecoder('utf-8', { fatal: false }).decode(bytes)), colors: null };
if (extension === 'ply') return await parsePly(bytes, options);
if (['off', 'noff', 'coff', 'cnoff'].includes(extension)) return parseOff(bytes);
if (extension === '3mf') return parse3mf(bytes);
if (extension === 'dae') return parseCollada(bytes);
return { positions: parseGltf(bytes), colors: null };
};
const parseStl = async (bytes, options) => {
if (bytes.length >= 84) {
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const declared = view.getUint32(80, true);
if (declared > 0 && 84 + declared * 50 === bytes.length) {
const positions = new Float32Array(declared * 9);
let at = 84 + 12;
const chunk = 50000;
for (let index = 0; index < declared; index += 1) {
for (let corner = 0; corner < 9; corner += 1) positions[index * 9 + corner] = view.getFloat32(at + corner * 4, true);
at += 50;
if (index % chunk === chunk - 1) {
checkAbort(options);
reportProgress(options, index / declared);
await yieldFrame();
}
}
return positions;
}
}
const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
const found = [];
const pattern = /vertex\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)/g;
let match;
let seen = 0;
while ((match = pattern.exec(text))) {
found.push(Number(match[1]), Number(match[2]), Number(match[3]));
seen += 1;
if (seen % 100000 === 0) {
checkAbort(options);
reportProgress(options, match.index / Math.max(1, text.length));
await yieldFrame();
}
}
return new Float32Array(found);
};
const parseObj = (text) => {
const vertices = [];
const triangles = [];
for (const rawLine of String(text || '').split('\n')) {
const line = rawLine.trim();
if (!line) continue;
if (line.startsWith('v ')) {
const parts = line.split(/\s+/);
vertices.push(Number(parts[1]) || 0, Number(parts[2]) || 0, Number(parts[3]) || 0);
} else if (line.startsWith('f ')) {
const indices = line
.split(/\s+/)
.slice(1)
.map((token) => parseInt(token.split('/')[0], 10))
.filter((index) => Number.isFinite(index) && index !== 0);
for (let index = 1; index + 1 < indices.length; index += 1) {
for (const corner of [indices[0], indices[index], indices[index + 1]]) {
const base = (corner < 0 ? vertices.length / 3 + corner : corner - 1) * 3;
triangles.push(vertices[base] || 0, vertices[base + 1] || 0, vertices[base + 2] || 0);
}
}
}
}
return new Float32Array(triangles);
};
const quatToMatrix = (x, y, z, w) => {
const m = new Float64Array(16);
const xx = x * x;
const yy = y * y;
const zz = z * z;
m[0] = 1 - 2 * (yy + zz);
m[1] = 2 * (x * y + z * w);
m[2] = 2 * (x * z - y * w);
m[4] = 2 * (x * y - z * w);
m[5] = 1 - 2 * (xx + zz);
m[6] = 2 * (y * z + x * w);
m[8] = 2 * (x * z + y * w);
m[9] = 2 * (y * z - x * w);
m[10] = 1 - 2 * (xx + yy);
m[15] = 1;
return m;
};
const multiplyMatrix = (left, right) => {
const out = new Float64Array(16);
for (let row = 0; row < 4; row += 1) {
for (let column = 0; column < 4; column += 1) {
let sum = 0;
for (let index = 0; index < 4; index += 1) sum += left[index * 4 + row] * right[column * 4 + index];
out[column * 4 + row] = sum;
}
}
return out;
};
const nodeMatrix = (node) => {
if (Array.isArray(node.matrix) && node.matrix.length === 16) return Float64Array.from(node.matrix);
let matrix = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
if (node.rotation) matrix = quatToMatrix(node.rotation[0], node.rotation[1], node.rotation[2], node.rotation[3]);
if (node.scale) {
const scale = new Float64Array([node.scale[0], 0, 0, 0, 0, node.scale[1], 0, 0, 0, 0, node.scale[2], 0, 0, 0, 0, 1]);
matrix = multiplyMatrix(matrix, scale);
}
if (node.translation) {
const translate = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, node.translation[0], node.translation[1], node.translation[2], 1]);
matrix = multiplyMatrix(translate, matrix);
}
return matrix;
};
const parseGltf = (bytes) => {
let json = null;
let binary = null;
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
if (bytes.length > 12 && view.getUint32(0, true) === 0x46546c67) {
const length = view.getUint32(8, true);
let offset = 12;
while (offset < Math.min(length, bytes.length)) {
const chunkLength = view.getUint32(offset, true);
const chunkType = view.getUint32(offset + 4, true);
const start = offset + 8;
if (chunkType === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(bytes.subarray(start, start + chunkLength)));
if (chunkType === 0x004e4942) binary = bytes.subarray(start, start + chunkLength);
offset = start + chunkLength;
}
} else {
json = JSON.parse(new TextDecoder().decode(bytes));
const uri = json.buffers && json.buffers[0] && json.buffers[0].uri;
if (uri && uri.startsWith('data:')) {
const base64 = uri.slice(uri.indexOf(',') + 1);
const raw = atob(base64);
binary = new Uint8Array(raw.length);
for (let index = 0; index < raw.length; index += 1) binary[index] = raw.charCodeAt(index);
}
}
if (!json || !binary) throw new Error(t('需要 .glb（或内嵌 data URI 的 .gltf）；外部 .bin 无法读取'));
const readAccessor = (accessorIndex) => {
const accessor = json.accessors[accessorIndex];
const bufferView = json.bufferViews[accessor.bufferView];
const components = accessor.type === 'VEC3' ? 3 : accessor.type === 'VEC2' ? 2 : 1;
const offset = (bufferView.byteOffset || 0) + (accessor.byteOffset || 0);
const stride = bufferView.byteStride || components * 4;
const count = accessor.count;
const out = new Float32Array(count * components);
const data = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
for (let index = 0; index < count; index += 1) {
for (let part = 0; part < components; part += 1) {
out[index * components + part] = data.getFloat32(offset + index * stride + part * 4, true);
}
}
return out;
};
const triangles = [];
const visit = (nodeIndex, parent) => {
const node = json.nodes[nodeIndex];
if (!node) return;
const matrix = multiplyMatrix(parent, nodeMatrix(node));
if (typeof node.mesh === 'number') {
const mesh = json.meshes[node.mesh];
for (const primitive of mesh.primitives || []) {
if (primitive.mode !== undefined && primitive.mode !== 4) continue;
const attributes = primitive.attributes || {};
if (attributes.POSITION === undefined) continue;
const points = readAccessor(attributes.POSITION);
const indices = primitive.indices !== undefined ? readAccessor(primitive.indices) : null;
const order = indices || points.map((_, index) => index);
const stride = 3;
for (let index = 0; index < order.length; index += 1) {
const source = order[index] * stride;
const x = points[source] || 0;
const y = points[source + 1] || 0;
const z = points[source + 2] || 0;
triangles.push(
matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
);
}
}
}
for (const child of node.children || []) visit(child, matrix);
};
const identity = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const scene = json.scenes && json.scenes[json.scene || 0];
for (const nodeIndex of (scene && scene.nodes) || []) visit(nodeIndex, identity);
return new Float32Array(triangles);
};
const withNormals = (positions) => {
const count = Math.floor(positions.length / 9);
const out = new Float32Array(count * 18);
for (let index = 0; index < count; index += 1) {
const at = index * 9;
const ax = positions[at];
const ay = positions[at + 1];
const az = positions[at + 2];
const bx = positions[at + 3];
const by = positions[at + 4];
const bz = positions[at + 5];
const cx = positions[at + 6];
const cy = positions[at + 7];
const cz = positions[at + 8];
const ux = bx - ax;
const uy = by - ay;
const uz = bz - az;
const vx = cx - ax;
const vy = cy - ay;
const vz = cz - az;
let nx = uy * vz - uz * vy;
let ny = uz * vx - ux * vz;
let nz = ux * vy - uy * vx;
const length = Math.hypot(nx, ny, nz) || 1;
nx /= length;
ny /= length;
nz /= length;
for (let corner = 0; corner < 3; corner += 1) {
const from = at + corner * 3;
const to = index * 18 + corner * 6;
out[to] = positions[from];
out[to + 1] = positions[from + 1];
out[to + 2] = positions[from + 2];
out[to + 3] = nx;
out[to + 4] = ny;
out[to + 5] = nz;
}
}
return out;
};
const perspective = (fieldOfView, aspect, near, far) => {
const f = 1 / Math.tan(fieldOfView / 2);
return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
};
const lookAt = (eye, target, up) => {
const z = [eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]];
const zl = Math.hypot(z[0], z[1], z[2]) || 1;
z[0] /= zl;
z[1] /= zl;
z[2] /= zl;
const x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
const xl = Math.hypot(x[0], x[1], x[2]) || 1;
x[0] /= xl;
x[1] /= xl;
x[2] /= xl;
const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
return new Float32Array([
x[0], y[0], z[0], 0,
x[1], y[1], z[1], 0,
x[2], y[2], z[2], 0,
-(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]),
-(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]),
-(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]),
1,
]);
};
const describeMeasure = (mode, points) => {
const round = (value) => (Math.abs(value) >= 100 ? value.toFixed(2) : Math.abs(value) >= 10 ? value.toFixed(3) : value.toFixed(4));
if (mode === 'distance' && points.length === 2) {
const [a, b] = points;
return t('距离 {value}', { value: round(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])) });
}
if (mode === 'angle' && points.length === 3) {
const [a, b, c] = points;
const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
const lu = Math.hypot(u[0], u[1], u[2]);
const lv = Math.hypot(v[0], v[1], v[2]);
if (!lu || !lv) return '';
const cosine = Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (lu * lv)));
return t('夹角 {value}°', { value: (Math.acos(cosine) * 180 / Math.PI).toFixed(1) });
}
return '';
};
const frameDistance = (radius) => radius / Math.tan(Math.PI / 8) + radius;
function ModelDoc(props) {
const { doc, sessionId } = props;
useVersion();
const [state, setState] = React.useState({ status: 'idle', error: '', info: '', stats: null });
const [options, setOptions] = React.useState({ faces: true, edges: true, hiddenLine: true, fog: true, axes: true, normals: false });
const [notice, setNotice] = React.useState('');
const [progress, setProgress] = React.useState(0);
const [diag, setDiag] = React.useState({ triangles: 0, lineVertices: 0, error: 0 });
const [measure, setMeasure] = React.useState({ mode: '', points: [], result: '' });
const measurePointsRef = React.useRef([]);
measurePointsRef.current = measure.points;
const diagRef = React.useRef({ triangles: 0, lineVertices: 0, error: 0 });
const publishDiag = (patch) => {
const next = Object.assign({}, diagRef.current, patch);
const previous = diagRef.current;
if (next.triangles === previous.triangles && next.lineVertices === previous.lineVertices && next.error === previous.error) return;
diagRef.current = next;
setDiag(next);
};
const canvasRef = React.useRef(null);
const rootRef = React.useRef(null);
const meshRef = React.useRef(null);
const viewRef = React.useRef({ yaw: 0.72, pitch: 0.42, distance: 3, pan: [0, 0, 0], center: [0, 0, 0], radius: 1 });
const drawRef = React.useRef(() => {});
const repaintRef = React.useRef(() => {});
const pickRef = React.useRef(() => null);
const dragMovedRef = React.useRef(false);
React.useEffect(() => {
if (!sessionId) return undefined;
const controller = new AbortController();
let cancelled = false;
setState({ status: 'loading', error: '', info: '', stats: null });
setProgress(0);
const match = /\.([a-z0-9]+)$/i.exec(doc.path);
const extension = match ? match[1].toLowerCase() : '';
const commit = (built, rawPositions, fromCache) => {
const positions = built.positions;
meshRef.current = positions;
const bounds = built.bounds;
viewRef.current.center = [
(bounds.minX + bounds.maxX) / 2,
(bounds.minY + bounds.maxY) / 2,
(bounds.minZ + bounds.maxZ) / 2,
];
viewRef.current.radius = bounds.radius;
viewRef.current.distance = frameDistance(bounds.radius);
const relocate = relocateSpotMarks(doc.path, positions, bounds.radius, {
signal: controller.signal,
yieldTo: (run) => setTimeout(run, 0),
});
if (relocate && typeof relocate.catch === 'function') relocate.catch(() => {});
setState({
status: 'ready',
error: '',
info:
t('{count} 个三角形', { count: built.triangles.toLocaleString() }) +
(built.reduced
? t('（已抽稀，原 {raw}{truncated}）', { raw: Math.floor(rawPositions.length / 9).toLocaleString(), truncated: built.truncated ? t('，已达上限截断') : '' })
: '') +
(fromCache ? t('（缓存）') : '') +
(built.stats.watertightSkipped ? t(' · 封闭性分析中') : ''),
stats: {
triangles: built.triangles,
vertices: positions.length / 3,
size: bounds.size,
area: built.stats.area,
volume: built.stats.volume,
watertight: built.stats.watertight,
watertightSkipped: built.stats.watertightSkipped,
},
});
};
const run = async () => {
count('modelTasks', 1);
try {
const info = await readFileInfo(sessionId, doc.path, controller.signal);
const key = meshCacheKey(sessionId, doc.path, info);
const cached = meshCacheGet(key);
let rawPositions = null;
let mesh = null;
if (cached) {
rawPositions = cached.positions;
} else {
const budget = modelBudgetCheck(info, doc.path);
if (!budget.ok) {
recordModelBudget({ path: doc.path, refused: budget.reason, size: budget.size, limit: budget.limit, estimatedTriangles: budget.estimatedTriangles });
throw new Error(budget.message);
}
let bytes = await readBytesFile(sessionId, doc.path, controller.signal);
if (cancelled || !bytes) return;
mesh = await loadMesh(bytes, extension, {
signal: controller.signal,
onProgress: (fraction) => {
if (!cancelled) setProgress(fraction);
},
});
bytes = null;
if (cancelled || controller.signal.aborted) return;
rawPositions = mesh.positions;
}
if (!rawPositions || rawPositions.length < 9) {
throw new Error(
mesh && mesh.points ? t('这是点云数据，三维面片查看器暂不显示') : t('没有解析到三角形，可能格式不受支持或模型为空'),
);
}
const built = await buildModelPreview(rawPositions, {
signal: controller.signal,
onStage: (stage) => {
if (!cancelled) setProgress(stage === 'decimate' ? 0.5 : 0.8);
},
});
if (!built || built.cancelled || cancelled || controller.signal.aborted) return;
meshCacheSet(key, { positions: built.positions, colors: mesh ? mesh.colors : null });
commit(built, rawPositions, Boolean(cached));
recordModelBudget({
path: doc.path,
refused: '',
size: info && info.size ? info.size : 0,
estimatedTriangles: estimateTriangles(info && info.size),
triangles: built.triangles,
rawTriangles: Math.floor(rawPositions.length / 9),
decimated: built.reduced,
truncated: built.truncated,
watertight: built.stats.watertightSkipped ? 'analyzing' : built.stats.watertight,
fromCache: Boolean(cached),
});
if (built.stats.watertightSkipped && built.stats.watertightReason === 'triangles') {
const positionsForCheck = built.positions;
count('analysisTasks', 1);
analyzeWatertightInBackground(positionsForCheck, { signal: controller.signal })
.then((closed) => {
if (cancelled || controller.signal.aborted) return;
if (!closed || closed.skipped || typeof closed.watertight !== 'boolean') return;
setState((previous) =>
previous.status === 'ready' && previous.stats
? Object.assign({}, previous, {
stats: Object.assign({}, previous.stats, {
watertight: closed.watertight,
watertightSkipped: false,
}),
})
: previous,
);
})
.catch(() => {})
.finally(() => count('analysisTasks', -1));
}
} finally {
count('modelTasks', -1);
}
};
run().catch((error) => {
if (cancelled || controller.signal.aborted) return;
setState({ status: 'failed', error: errText(error), info: '', stats: null });
});
return () => {
cancelled = true;
controller.abort();
setProgress(0);
};
}, [doc.path, sessionId]);
React.useEffect(() => {
if (state.status !== 'ready') return undefined;
const canvas = canvasRef.current;
const positions = meshRef.current;
if (!canvas || !positions) return undefined;
const gl = canvas.getContext('webgl', { antialias: true, alpha: true });
if (gl) count('webglContexts', 1);
if (!gl) {
setState((previous) => Object.assign({}, previous, { status: 'failed', error: t('当前环境不支持 WebGL') }));
return undefined;
}
try {
const maxAttributes = gl.getParameter(gl.MAX_VERTEX_ATTRIBS) || 8;
for (let index = 0; index < maxAttributes; index += 1) gl.disableVertexAttribArray(index);
} catch {
}
const createdShaders = [];
const createdPrograms = [];
const compile = (type, source) => {
const shader = gl.createShader(type);
createdShaders.push(shader);
gl.shaderSource(shader, source);
gl.compileShader(shader);
if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || t('着色器编译失败'));
return shader;
};
const link = (vertexSource, fragmentSource) => {
const program = gl.createProgram();
createdPrograms.push(program);
gl.attachShader(program, compile(gl.VERTEX_SHADER, vertexSource));
gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragmentSource));
gl.linkProgram(program);
if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || t('程序链接失败'));
return program;
};
const solid = link(
'attribute vec3 aPosition;attribute vec3 aNormal;uniform mat4 uMvp;uniform mat4 uView;uniform mat4 uModel;' +
'varying vec3 vNormal;varying vec3 vEye;varying float vDepth;' +
'void main(){vec4 world=uModel*vec4(aPosition,1.0);vec4 eye=uView*world;vNormal=normalize(mat3(uModel)*aNormal);' +
'vEye=normalize(-eye.xyz);vDepth=length(eye.xyz);gl_Position=uMvp*vec4(aPosition,1.0);}',
'precision mediump float;varying vec3 vNormal;varying vec3 vEye;varying float vDepth;' +
'uniform vec3 uColor;uniform float uFog;uniform float uFar;uniform float uNormalView;uniform float uDim;' +
'void main(){vec3 n=normalize(vNormal);if(!gl_FrontFacing)n=-n;' +
'if(uNormalView>0.5){gl_FragColor=vec4(n*0.5+0.5,1.0);return;}' +
'vec3 key=normalize(vec3(0.45,0.72,0.55));vec3 fill=normalize(vec3(-0.55,-0.25,-0.6));' +
'float keyDiff=max(dot(n,key),0.0);float fillDiff=max(dot(n,fill),0.0)*0.35;' +
'vec3 halfKey=normalize(key+vEye);float spec=pow(max(dot(n,halfKey),0.0),48.0)*0.35;' +
'vec3 base=uColor*(0.18+0.82*keyDiff+fillDiff)+vec3(spec);' +
'float fog=uFog>0.5?clamp((vDepth-uFar*0.55)/(uFar*0.75),0.0,0.85):0.0;' +
'vec3 shaded=mix(base,vec3(0.09,0.11,0.14),fog);' +
'gl_FragColor=vec4(shaded,1.0);' +
'gl_FragColor.a=mix(1.0,0.16,uDim);' +
'gl_FragColor.rgb*=mix(1.0,0.55,uDim);}',
);
const lines = link(
'attribute vec3 aPosition;uniform mat4 uMvp;void main(){gl_Position=uMvp*vec4(aPosition,1.0);}',
'precision mediump float;uniform vec3 uColor;void main(){gl_FragColor=vec4(uColor,1.0);}',
);
const data = withNormals(positions);
const solidBuffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, solidBuffer);
gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
const solidCount = data.length / 6;
const triangleCount = solidCount / 3;
const wantsLines = options.edges && (!options.faces || triangleCount <= 400000);
let lineBuffer = null;
let lineVertexCount = 0;
if (wantsLines) {
lineBuffer = gl.createBuffer();
lineVertexCount = solidCount * 2;
const lines = new Float32Array(solidCount * 2 * 3);
let write = 0;
for (let triangle = 0; triangle < triangleCount; triangle += 1) {
const base = triangle * 3;
for (const [from, to] of [[0, 1], [1, 2], [2, 0]]) {
for (const corner of [from, to]) {
const at = (base + corner) * 6;
lines[write] = data[at];
lines[write + 1] = data[at + 1];
lines[write + 2] = data[at + 2];
write += 3;
}
}
}
gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
gl.bufferData(gl.ARRAY_BUFFER, lines, gl.STATIC_DRAW);
}
publishDiag({ triangles: triangleCount, lineVertices: lineVertexCount, error: 0 });
const axisBuffer = gl.createBuffer();
const uniforms = {
solid: {
mvp: gl.getUniformLocation(solid, 'uMvp'),
view: gl.getUniformLocation(solid, 'uView'),
model: gl.getUniformLocation(solid, 'uModel'),
color: gl.getUniformLocation(solid, 'uColor'),
fog: gl.getUniformLocation(solid, 'uFog'),
far: gl.getUniformLocation(solid, 'uFar'),
normals: gl.getUniformLocation(solid, 'uNormalView'),
dim: gl.getUniformLocation(solid, 'uDim'),
},
lines: { mvp: gl.getUniformLocation(lines, 'uMvp'), color: gl.getUniformLocation(lines, 'uColor') },
};
const attributes = {
solid: { position: gl.getAttribLocation(solid, 'aPosition'), normal: gl.getAttribLocation(solid, 'aNormal') },
lines: { position: gl.getAttribLocation(lines, 'aPosition') },
};
const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const render = () => {
const dpr = window.devicePixelRatio || 1;
const width = canvas.clientWidth || 1;
const height = canvas.clientHeight || 1;
const budget = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, width * height));
const ratio = Math.max(0.5, Math.min(2, dpr, budget));
if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
canvas.width = Math.round(width * ratio);
canvas.height = Math.round(height * ratio);
count('canvasPixels', canvas.width * canvas.height - (counters.canvasPixels || 0));
}
gl.viewport(0, 0, canvas.width, canvas.height);
gl.clearColor(0, 0, 0, 0);
gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
gl.enable(gl.DEPTH_TEST);
gl.disable(gl.CULL_FACE);
const view = viewRef.current;
const center = view.center;
const distance = view.distance;
const pan = view.pan || [0, 0, 0];
const target = [center[0] + pan[0], center[1] + pan[1], center[2] + pan[2]];
const eye = [
target[0] + distance * Math.cos(view.pitch) * Math.sin(view.yaw),
target[1] + distance * Math.sin(view.pitch),
target[2] + distance * Math.cos(view.pitch) * Math.cos(view.yaw),
];
const projection = perspective(Math.PI / 4, width / height, distance / 500, distance * 40);
const camera = lookAt(eye, target, [0, 1, 0]);
const mvp = multiplyMatrix(new Float32Array(projection), camera);
const spotMark = hoveredMarkFor(doc.path);
const spotTriangle = spotMark && spotMark.kind === 'spot' && typeof spotMark.triangle === 'number' ? spotMark.triangle : -1;
const dimming = spotTriangle >= 0;
if (options.faces) {
gl.useProgram(solid);
gl.bindBuffer(gl.ARRAY_BUFFER, solidBuffer);
gl.enableVertexAttribArray(attributes.solid.position);
gl.vertexAttribPointer(attributes.solid.position, 3, gl.FLOAT, false, 24, 0);
gl.enableVertexAttribArray(attributes.solid.normal);
gl.vertexAttribPointer(attributes.solid.normal, 3, gl.FLOAT, false, 24, 12);
gl.uniformMatrix4fv(uniforms.solid.mvp, false, mvp);
gl.uniformMatrix4fv(uniforms.solid.view, false, camera);
gl.uniformMatrix4fv(uniforms.solid.model, false, identity);
gl.uniform3f(uniforms.solid.color, 0.62, 0.72, 0.9);
gl.uniform1f(uniforms.solid.fog, options.fog ? 1 : 0);
gl.uniform1f(uniforms.solid.far, distance);
gl.uniform1f(uniforms.solid.normals, options.normals ? 1 : 0);
gl.uniform1f(uniforms.solid.dim, dimming ? 1 : 0);
if (dimming) {
gl.enable(gl.BLEND);
gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
gl.depthMask(false);
}
gl.drawArrays(gl.TRIANGLES, 0, solidCount);
if (dimming) {
gl.depthMask(true);
gl.disable(gl.BLEND);
}
if (attributes.solid.normal >= 0) gl.disableVertexAttribArray(attributes.solid.normal);
}
if (options.edges && lineBuffer) {
const seeThrough = !options.faces && !options.hiddenLine;
if (seeThrough) gl.disable(gl.DEPTH_TEST);
gl.depthFunc(gl.LEQUAL);
gl.useProgram(lines);
gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
gl.enableVertexAttribArray(attributes.lines.position);
gl.vertexAttribPointer(attributes.lines.position, 3, gl.FLOAT, false, 12, 0);
gl.uniformMatrix4fv(uniforms.lines.mvp, false, mvp);
const edgeFade = dimming ? 0.35 : 1;
gl.uniform3f(
uniforms.lines.color,
(options.faces ? 0.28 : 0.72) * edgeFade,
(options.faces ? 0.34 : 0.82) * edgeFade,
1.0 * edgeFade,
);
gl.drawArrays(gl.LINES, 0, lineVertexCount);
if (seeThrough) gl.enable(gl.DEPTH_TEST);
gl.depthFunc(gl.LESS);
}
if (options.axes) {
gl.useProgram(lines);
const origin = new Float32Array([target[0], target[1], target[2]]);
const size = view.radius * 1.35;
const axes = new Float32Array([
origin[0], origin[1], origin[2], origin[0] + size, origin[1], origin[2],
origin[0], origin[1], origin[2], origin[0], origin[1] + size, origin[2],
origin[0], origin[1], origin[2], origin[0], origin[1], origin[2] + size,
]);
const axisBufferLocal = axisBuffer;
gl.bindBuffer(gl.ARRAY_BUFFER, axisBufferLocal);
gl.bufferData(gl.ARRAY_BUFFER, axes, gl.STREAM_DRAW);
gl.enableVertexAttribArray(attributes.lines.position);
gl.vertexAttribPointer(attributes.lines.position, 3, gl.FLOAT, false, 12, 0);
gl.uniform3f(uniforms.lines.color, 0.9, 0.42, 0.42);
gl.drawArrays(gl.LINES, 0, 2);
gl.uniform3f(uniforms.lines.color, 0.42, 0.85, 0.5);
gl.drawArrays(gl.LINES, 2, 2);
gl.uniform3f(uniforms.lines.color, 0.42, 0.62, 0.95);
gl.drawArrays(gl.LINES, 4, 2);
}
const measurePoints = measurePointsRef.current;
if (measurePoints.length) {
const marks = [];
for (let index = 0; index + 1 < measurePoints.length; index += 1) {
marks.push(...measurePoints[index], ...measurePoints[index + 1]);
}
const arm = view.radius * 0.035;
for (const point of measurePoints) {
marks.push(point[0] - arm, point[1], point[2], point[0] + arm, point[1], point[2]);
marks.push(point[0], point[1] - arm, point[2], point[0], point[1] + arm, point[2]);
marks.push(point[0], point[1], point[2] - arm, point[0], point[1], point[2] + arm);
}
gl.useProgram(lines);
gl.bindBuffer(gl.ARRAY_BUFFER, axisBuffer);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(marks), gl.STREAM_DRAW);
gl.enableVertexAttribArray(attributes.lines.position);
gl.vertexAttribPointer(attributes.lines.position, 3, gl.FLOAT, false, 12, 0);
gl.depthFunc(gl.LEQUAL);
gl.uniform3f(uniforms.lines.color, 0.98, 0.62, 0.16);
gl.drawArrays(gl.LINES, 0, marks.length / 3);
gl.depthFunc(gl.LESS);
}
if (spotTriangle >= 0) {
const start = spotTriangle * 9;
if (start >= 0 && start + 8 < positions.length) {
const outline = new Float32Array([
positions[start], positions[start + 1], positions[start + 2],
positions[start + 3], positions[start + 4], positions[start + 5],
positions[start + 6], positions[start + 7], positions[start + 8],
]);
if (options.faces) {
gl.useProgram(solid);
gl.bindBuffer(gl.ARRAY_BUFFER, axisBuffer);
gl.bufferData(gl.ARRAY_BUFFER, outline, gl.STREAM_DRAW);
gl.enableVertexAttribArray(attributes.solid.position);
gl.vertexAttribPointer(attributes.solid.position, 3, gl.FLOAT, false, 12, 0);
if (attributes.solid.normal >= 0) gl.disableVertexAttribArray(attributes.solid.normal);
gl.uniformMatrix4fv(uniforms.solid.mvp, false, mvp);
gl.uniformMatrix4fv(uniforms.solid.view, false, camera);
gl.uniformMatrix4fv(uniforms.solid.model, false, identity);
gl.uniform3f(uniforms.solid.color, 1.0, 0.78, 0.24);
gl.uniform1f(uniforms.solid.fog, 0);
gl.uniform1f(uniforms.solid.far, distance);
gl.uniform1f(uniforms.solid.normals, 0);
gl.uniform1f(uniforms.solid.dim, 0);
gl.enable(gl.BLEND);
gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
gl.depthMask(false);
gl.drawArrays(gl.TRIANGLES, 0, 3);
gl.depthMask(true);
gl.disable(gl.BLEND);
}
gl.useProgram(lines);
gl.bindBuffer(gl.ARRAY_BUFFER, axisBuffer);
gl.bufferData(gl.ARRAY_BUFFER, outline, gl.STREAM_DRAW);
gl.enableVertexAttribArray(attributes.lines.position);
gl.vertexAttribPointer(attributes.lines.position, 3, gl.FLOAT, false, 12, 0);
gl.depthFunc(gl.LEQUAL);
gl.uniform3f(uniforms.lines.color, 1.0, 0.78, 0.24);
gl.drawArrays(gl.LINE_LOOP, 0, 3);
gl.depthFunc(gl.LESS);
}
}
publishDiag({ error: gl.getError() });
};
drawRef.current = render;
const repaint = () => {
if (drawRef.current) drawRef.current();
};
repaintRef.current = repaint;
pickRef.current = (clientX, clientY) => {
const soup = meshRef.current;
if (!soup) return null;
const rect = canvas.getBoundingClientRect();
const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
const ndcY = 1 - ((clientY - rect.top) / Math.max(1, rect.height)) * 2;
const view = viewRef.current;
const basis = cameraBasis(view);
const tanHalf = Math.tan(Math.PI / 8);
const aspect = rect.width / Math.max(1, rect.height);
const dir = [
basis.forward[0] + basis.right[0] * ndcX * tanHalf * aspect + basis.up[0] * ndcY * tanHalf,
basis.forward[1] + basis.right[1] * ndcX * tanHalf * aspect + basis.up[1] * ndcY * tanHalf,
basis.forward[2] + basis.right[2] * ndcX * tanHalf * aspect + basis.up[2] * ndcY * tanHalf,
];
const length = Math.hypot(dir[0], dir[1], dir[2]) || 1;
dir[0] /= length;
dir[1] /= length;
dir[2] /= length;
const pan = view.pan || [0, 0, 0];
const target = [view.center[0] + pan[0], view.center[1] + pan[1], view.center[2] + pan[2]];
const origin = [
target[0] + view.distance * Math.cos(view.pitch) * Math.sin(view.yaw),
target[1] + view.distance * Math.sin(view.pitch),
target[2] + view.distance * Math.cos(view.pitch) * Math.cos(view.yaw),
];
let best = Infinity;
let bestTriangle = -1;
let bestPoint = null;
for (let at = 0; at + 8 < soup.length; at += 9) {
const ax = soup[at], ay = soup[at + 1], az = soup[at + 2];
const bx = soup[at + 3], by = soup[at + 4], bz = soup[at + 5];
const cx = soup[at + 6], cy = soup[at + 7], cz = soup[at + 8];
const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
const px = dir[1] * e2z - dir[2] * e2y;
const py = dir[2] * e2x - dir[0] * e2z;
const pz = dir[0] * e2y - dir[1] * e2x;
const det = e1x * px + e1y * py + e1z * pz;
if (Math.abs(det) < 1e-9) continue;
const inv = 1 / det;
const tx = origin[0] - ax, ty = origin[1] - ay, tz = origin[2] - az;
const u = (tx * px + ty * py + tz * pz) * inv;
if (u < 0 || u > 1) continue;
const qx = ty * e1z - tz * e1y;
const qy = tz * e1x - tx * e1z;
const qz = tx * e1y - ty * e1x;
const v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * inv;
if (v < 0 || u + v > 1) continue;
const distance = (e2x * qx + e2y * qy + e2z * qz) * inv;
if (distance > 1e-6 && distance < best) {
best = distance;
bestTriangle = at / 9;
bestPoint = [origin[0] + dir[0] * distance, origin[1] + dir[1] * distance, origin[2] + dir[2] * distance];
}
}
if (bestTriangle < 0) return null;
return { triangle: bestTriangle, point: bestPoint };
};
const cameraBasis = (view) => {
const dir = [
Math.cos(view.pitch) * Math.sin(view.yaw),
Math.sin(view.pitch),
Math.cos(view.pitch) * Math.cos(view.yaw),
];
const forward = [-dir[0], -dir[1], -dir[2]];
const rightRaw = [-forward[2], 0, forward[0]];
const rightLength = Math.hypot(rightRaw[0], rightRaw[1], rightRaw[2]) || 1;
const right = [rightRaw[0] / rightLength, rightRaw[1] / rightLength, rightRaw[2] / rightLength];
const up = [
right[1] * forward[2] - right[2] * forward[1],
right[2] * forward[0] - right[0] * forward[2],
right[0] * forward[1] - right[1] * forward[0],
];
return { right, up, forward };
};
const panBy = (view, rightAmount, upAmount) => {
const basis = cameraBasis(view);
if (!view.pan) view.pan = [0, 0, 0];
for (let axis = 0; axis < 3; axis += 1) {
view.pan[axis] += basis.right[axis] * rightAmount + basis.up[axis] * upAmount;
}
};
let dragging = 0;
let lastX = 0;
let lastY = 0;
const onDown = (event) => {
dragging = event.button === 0 && !event.shiftKey ? 1 : 2;
lastX = event.clientX;
lastY = event.clientY;
dragMovedRef.current = false;
canvas.setPointerCapture(event.pointerId);
};
const onMove = (event) => {
if (!dragging) return;
const view = viewRef.current;
const deltaX = event.clientX - lastX;
const deltaY = event.clientY - lastY;
lastX = event.clientX;
lastY = event.clientY;
if (Math.abs(deltaX) + Math.abs(deltaY) > 2) dragMovedRef.current = true;
if (dragging === 2) {
const scale = view.distance * 0.0016;
panBy(view, -deltaX * scale, deltaY * scale);
} else {
view.yaw -= deltaX * 0.01;
view.pitch = Math.max(-1.5, Math.min(1.5, view.pitch + deltaY * 0.01));
}
render();
};
const onUp = () => {
dragging = 0;
};
const onWheel = (event) => {
event.preventDefault();
const view = viewRef.current;
const rect = canvas.getBoundingClientRect();
const nx = (event.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
const ny = (event.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
const factor = 1 + Math.sign(event.deltaY) * 0.12;
const shift = view.distance * (factor - 1) * 0.55;
panBy(view, nx * shift, -ny * shift);
view.distance = Math.max(view.radius * 0.05, Math.min(view.radius * 400, view.distance * factor));
render();
};
const onDoubleClick = (event) => {
const view = viewRef.current;
const rect = canvas.getBoundingClientRect();
const nx = (event.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
const ny = (event.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
panBy(view, nx * view.distance, -ny * view.distance);
view.distance = Math.max(view.radius * 0.1, view.distance * 0.72);
render();
};
const onContext = (event) => event.preventDefault();
canvas.addEventListener('pointerdown', onDown);
canvas.addEventListener('pointermove', onMove);
canvas.addEventListener('pointerup', onUp);
canvas.addEventListener('pointercancel', onUp);
canvas.addEventListener('wheel', onWheel, { passive: false });
canvas.addEventListener('dblclick', onDoubleClick);
canvas.addEventListener('contextmenu', onContext);
const observer = typeof ResizeObserver === 'function' ? makeObserver(ResizeObserver, () => render()) : null;
if (observer) observer.observe(canvas);
render();
return () => {
canvas.removeEventListener('pointerdown', onDown);
canvas.removeEventListener('pointermove', onMove);
canvas.removeEventListener('pointerup', onUp);
canvas.removeEventListener('pointercancel', onUp);
canvas.removeEventListener('wheel', onWheel);
canvas.removeEventListener('dblclick', onDoubleClick);
canvas.removeEventListener('contextmenu', onContext);
if (observer) observer.disconnect();
if (attributes.solid.normal >= 0) gl.disableVertexAttribArray(attributes.solid.normal);
if (attributes.solid.position >= 0) gl.disableVertexAttribArray(attributes.solid.position);
if (attributes.lines.position >= 0) gl.disableVertexAttribArray(attributes.lines.position);
gl.deleteBuffer(solidBuffer);
if (lineBuffer) gl.deleteBuffer(lineBuffer);
gl.deleteBuffer(axisBuffer);
for (const program of createdPrograms) {
try {
gl.deleteProgram(program);
} catch {
}
}
for (const shader of createdShaders) {
try {
gl.deleteShader(shader);
} catch {
}
}
};
}, [state.status, options, doc.path]);
React.useEffect(() => {
const PRESETS = {
'1': [0, 0],
'2': [Math.PI, 0],
'3': [Math.PI / 2, 0],
'4': [-Math.PI / 2, 0],
'5': [0, 1.5],
'6': [0, -1.5],
'7': [0.72, 0.42],
};
const onKey = (event) => {
if (!ownsKeyboard(event, rootRef.current)) return;
const view = viewRef.current;
if (Object.prototype.hasOwnProperty.call(PRESETS, event.key)) {
event.preventDefault();
view.yaw = PRESETS[event.key][0];
view.pitch = PRESETS[event.key][1];
view.pan = [0, 0, 0];
view.distance = frameDistance(view.radius);
drawRef.current();
return;
}
if (event.key !== 'f' && event.key !== 'F') return;
event.preventDefault();
view.pan = [0, 0, 0];
if (event.shiftKey) {
view.yaw = 0.72;
view.pitch = 0.42;
}
view.distance = frameDistance(view.radius);
drawRef.current();
};
window.addEventListener('keydown', onKey, true);
return () => window.removeEventListener('keydown', onKey, true);
}, []);
const hoverToken = useHoverMark(doc.path);
React.useEffect(() => {
repaintRef.current();
}, [hoverToken && hoverToken.id]);
if (state.status === 'failed') return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法预览该模型')), h('div', null, state.error));
const stats = state.stats;
const toggle = (key) => setOptions((previous) => Object.assign({}, previous, { [key]: !previous[key] }));
return h(
'div',
{ ref: rootRef, style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
h(
'div',
{ className: 'dshcv-tools' },
h('span', { className: 'dshcv-msg' }, state.status === 'ready' ? state.info : t('解析模型…')),
state.status === 'loading' && progress > 0 ? h('span', { className: 'dshcv-msg' }, Math.round(progress * 100) + '%') : null,
stats
? h(
'span',
{ className: 'dshcv-msg', title: t('包围盒尺寸 / 表面积 / 体积 / 封闭性') },
t('尺寸 {size} · 面积 {area} · 体积 {volume}{closed} · 顶点 {vertices}', {
size: stats.size.map((value) => value.toFixed(2)).join(' × '),
area: stats.area.toFixed(2),
volume: stats.volume.toFixed(2),
closed: stats.watertight === null ? (stats.watertightSkipped ? t(' · 封闭性未分析') : '') : stats.watertight ? t(' · 封闭') : t(' · 有破面'),
vertices: stats.vertices.toLocaleString(),
}),
)
: null,
viewerButton(
{
className: 'dshcv-btn dshcv-more',
title: t('显示全部工具'),
onClick: (event) => {
const row = event.currentTarget.parentElement;
if (row) row.classList.toggle('dshcv-expanded');
},
},
'⋯',
),
h(
'button',
{
type: 'button',
className: 'dshcv-toggle',
'aria-pressed': options.faces ? 'true' : 'false',
title: t('显示实体面（关掉后只看线框）'),
onClick: () => toggle('faces'),
},
t('面'),
),
h(
'button',
{
type: 'button',
className: 'dshcv-toggle',
'aria-pressed': options.edges ? 'true' : 'false',
title: t('显示三角边'),
onClick: () => toggle('edges'),
},
t('边'),
),
h(
'button',
{
type: 'button',
className: 'dshcv-toggle',
'aria-pressed': options.hiddenLine ? 'true' : 'false',
disabled: options.faces,
title: options.faces ? t('仅在线框模式下可用：隐藏被面挡住的边') : t('隐藏被挡住的边（关闭则透视显示整个线架）'),
onClick: () => toggle('hiddenLine'),
},
t('消隐'),
),
h(
'div',
{ className: 'dshcv-seg', role: 'group', 'aria-label': t('测量模式') },
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'aria-pressed': measure.mode === 'distance' ? 'true' : 'false',
title: t('点两处测量距离'),
onClick: () => setMeasure({ mode: measure.mode === 'distance' ? '' : 'distance', points: [], result: '' }),
},
t('测距'),
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'aria-pressed': measure.mode === 'angle' ? 'true' : 'false',
title: t('点三处测量夹角（中间点为顶点）'),
onClick: () => setMeasure({ mode: measure.mode === 'angle' ? '' : 'angle', points: [], result: '' }),
},
t('测角'),
),
),
measure.result
? h(
'span',
{ className: 'dshcv-msg', title: t('数值来自点击位置的世界坐标') },
measure.result,
)
: null,
measure.points.length
? viewerButton(
{
onClick: () =>
addMark({
kind: 'spot',
path: doc.path,
label: measure.result || t('测量'),
quote: measure.points.map((point) => point.map((value) => value.toFixed(3)).join(', ')).join('  →  '),
}),
},
t('标注测量'),
)
: null,
measure.points.length
? viewerButton( { 'data-kind': 'quiet', onClick: () => setMeasure({ mode: measure.mode, points: [], result: '' }) }, '清除测量')
: null,
h('button', { type: 'button', className: 'dshcv-toggle dshcv-opt', 'aria-pressed': options.normals ? 'true' : 'false', title: t('按法线方向着色'), onClick: () => toggle('normals') }, t('法线')),
h('button', { type: 'button', className: 'dshcv-toggle dshcv-opt', 'aria-pressed': options.fog ? 'true' : 'false', title: t('远近雾化'), onClick: () => toggle('fog') }, t('雾')),
h('button', { type: 'button', className: 'dshcv-toggle dshcv-opt', 'aria-pressed': options.axes ? 'true' : 'false', title: t('显示世界坐标轴'), onClick: () => toggle('axes') }, t('坐标轴')),
diag.error
? h(
'span',
{
className: 'dshcv-msg',
style: { color: 'var(--dsw-alias-warning,#c28b00)' },
title: t('WebGL 调用出错，画面可能不完整；按 ? 打开帮助可查看渲染计数'),
},
'GL ' + diag.error,
)
: debugRender()
? h(
'span',
{ className: 'dshcv-msg', title: t('三角形数 · 线顶点数（调试）') },
'△ ' + diag.triangles.toLocaleString() + ' · ‖ ' + diag.lineVertices.toLocaleString(),
)
: null,
options.edges && options.faces && diag.lineVertices === 0 && diag.triangles > 0
? h('span', { className: 'dshcv-msg', title: t('面数超过 40 万时不生成描边，切到线框仍会显示全部边') }, t('描边已省略'))
: null,
notice ? h('span', { className: 'dshcv-msg' }, notice) : null,
),
h('div', { className: 'dshcv-3dwrap' }, h('canvas', {
ref: canvasRef,
className: 'dshcv-canvas3d',
onClick: (event) => {
if (dragMovedRef.current) return;
const hit = pickRef.current(event.clientX, event.clientY);
if (!hit) return;
if (measure.mode) {
const cap = measure.mode === 'angle' ? 3 : 2;
const points = measure.points.concat([hit.point]).slice(-cap);
setMeasure({ mode: measure.mode, points, result: describeMeasure(measure.mode, points) });
repaintRef.current();
return;
}
const soup = meshRef.current;
const base = hit.triangle * 9;
const details = { triangle: hit.triangle };
if (soup && base >= 0 && base + 8 < soup.length) {
const corner = (offset) => [soup[base + offset * 3], soup[base + offset * 3 + 1], soup[base + offset * 3 + 2]];
const corners = [corner(0), corner(1), corner(2)];
const edgeA = [corners[1][0] - corners[0][0], corners[1][1] - corners[0][1], corners[1][2] - corners[0][2]];
const edgeB = [corners[2][0] - corners[0][0], corners[2][1] - corners[0][1], corners[2][2] - corners[0][2]];
const cross = [
edgeA[1] * edgeB[2] - edgeA[2] * edgeB[1],
edgeA[2] * edgeB[0] - edgeA[0] * edgeB[2],
edgeA[0] * edgeB[1] - edgeA[1] * edgeB[0],
];
const length = Math.hypot(cross[0], cross[1], cross[2]);
const centroid = [
(corners[0][0] + corners[1][0] + corners[2][0]) / 3,
(corners[0][1] + corners[1][1] + corners[2][1]) / 3,
(corners[0][2] + corners[1][2] + corners[2][2]) / 3,
];
const middle = viewRef.current.center;
const span = Math.max(1e-6, viewRef.current.radius || 1);
const side = (value, axis) => {
const delta = value - middle[axis];
return delta < -span * 0.18 ? -1 : delta > span * 0.18 ? 1 : 0;
};
const axisWord = (() => {
const x = [t('左'), t('中'), t('右')][side(centroid[0], 0) + 1];
const y = [t('下'), t('中'), t('上')][side(centroid[1], 1) + 1];
const z = [t('后'), t('中'), t('前')][side(centroid[2], 2) + 1];
return x + '·' + y + '·' + z;
})();
Object.assign(details, {
vertices: corners.map((point) => point.map((value) => Math.round(value * 1000) / 1000)),
normal: length > 0 ? cross.map((value) => Math.round((value / length) * 1000) / 1000) : [0, 0, 1],
area: Math.round((length / 2) * 10000) / 10000,
centroid: centroid.map((value) => Math.round(value * 1000) / 1000),
place: axisWord,
triangles: Math.round(soup.length / 9),
});
}
addMark({
kind: 'spot',
path: doc.path,
label: t('三角面 #{triangle}{faces}', { triangle: hit.triangle, faces: details.triangles ? t('（共 {count} 面）', { count: details.triangles.toLocaleString() }) : '' }),
quote: hit.point.map((value) => value.toFixed(3)).join(', '),
...details,
});
},
})),
h('div', { className: 'dshcv-tools' }, h('span', { className: 'dshcv-msg' }, t('左键旋转 · 右键/Shift 拖动平移 · 滚轮缩放 · 双击居中 · 1-5 前/后/右/左/顶 · 6 底 · 7 等轴测 · F 复位'))),
);
}
const MAX_PREVIEW_TRIANGLES = 800000;
const MAX_PREVIEW_BYTES = 192 * 1024 * 1024;
const WATERTIGHT_BUDGET = { maxTriangles: 120000, maxVertices: 200000, maxEdges: 400000 };
const MESH_LIMITS = {
bytes: MAX_PREVIEW_BYTES,
triangles: MAX_PREVIEW_TRIANGLES,
watertightForegroundTriangles: WATERTIGHT_BUDGET.maxTriangles,
watertightVertices: WATERTIGHT_BUDGET.maxVertices,
watertightEdges: WATERTIGHT_BUDGET.maxEdges,
sliceBudgetMs: 8,
sliceHardCapMs: 16,
};
const estimateTriangles = (bytes) => {
const size = Number(bytes) || 0;
if (!size) return 0;
return Math.max(0, Math.floor(size / 36));
};
const formatBytes = (value) => {
const size = Number(value) || 0;
if (size >= 1024 * 1024 * 1024) return (size / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
if (size >= 1024 * 1024) return Math.round(size / (1024 * 1024)) + ' MB';
if (size >= 1024) return Math.round(size / 1024) + ' KB';
return size + ' B';
};
const modelBudgetCheck = (info, path) => {
const size = Number(info && info.size) || 0;
const limit = MESH_LIMITS.bytes;
if (size > limit) {
return {
ok: false,
reason: 'bytes',
size,
limit,
estimatedTriangles: estimateTriangles(size),
message: t('模型 {size}，超过预览上限 {limit}（约 {triangles} 个三角形）。请先简化或分块导出后再打开。', {
size: formatBytes(size),
limit: formatBytes(limit),
triangles: estimateTriangles(size).toLocaleString(),
}),
};
}
return {
ok: true,
reason: '',
size,
limit,
estimatedTriangles: estimateTriangles(size),
message: '',
};
};
let lastModelBudget = null;
const recordModelBudget = (entry) => {
lastModelBudget = Object.assign({ at: Date.now() }, entry);
return lastModelBudget;
};
const modelBudgetReport = () => ({
limits: MESH_LIMITS,
last: lastModelBudget,
});
const makeFloatChunks = (chunkFloats) => {
const size = Math.max(3, chunkFloats || 12288);
const chunks = [];
let length = 0;
return {
push3(x, y, z) {
const tail = chunks[chunks.length - 1];
if (!tail || tail.used + 3 > tail.data.length) {
chunks.push({ data: new Float32Array(size), used: 0 });
}
const current = chunks[chunks.length - 1];
current.data[current.used] = x;
current.data[current.used + 1] = y;
current.data[current.used + 2] = z;
current.used += 3;
length += 3;
},
get length() {
return length;
},
bytes() {
return chunks.length * size * 4;
},
copyInto(target) {
let offset = 0;
for (const chunk of chunks) {
target.set(chunk.data.subarray(0, chunk.used), offset);
offset += chunk.used;
}
return offset;
},
release() {
chunks.length = 0;
length = 0;
},
};
};
const meshBoundsSliced = (positions, options) => {
const vertexCount = Math.floor(positions.length / 3);
let minX = Infinity;
let minY = Infinity;
let minZ = Infinity;
let maxX = -Infinity;
let maxY = -Infinity;
let maxZ = -Infinity;
return runSliced(
vertexCount,
(from, to) => {
for (let index = from; index < to; index += 1) {
const base = index * 3;
const x = positions[base];
const y = positions[base + 1];
const z = positions[base + 2];
if (x < minX) minX = x;
if (x > maxX) maxX = x;
if (y < minY) minY = y;
if (y > maxY) maxY = y;
if (z < minZ) minZ = z;
if (z > maxZ) maxZ = z;
}
},
Object.assign({ chunk: 24000 }, options),
).then((run) => {
if (run.cancelled) return null;
return {
minX,
minY,
minZ,
maxX,
maxY,
maxZ,
size: [maxX - minX, maxY - minY, maxZ - minZ],
radius: Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-6) / 2,
run,
};
});
};
const decimateMeshSliced = (positions, target, bounds, options) => {
const triangles = Math.floor(positions.length / 9);
if (triangles <= target) return Promise.resolve({ positions, reduced: false, triangles, truncated: false });
const span = Math.max(bounds.size[0], bounds.size[1], bounds.size[2], 1e-6);
const resolution = Math.max(8, Math.min(512, Math.round(Math.sqrt(target / 2))));
const cell = span / resolution;
const cellOf = (x, y, z) =>
Math.floor((x - bounds.minX) / cell) +
',' +
Math.floor((y - bounds.minY) / cell) +
',' +
Math.floor((z - bounds.minZ) / cell);
const reps = new Map();
const repCoords = makeFloatChunks();
const repIndex = (x, y, z) => {
const key = cellOf(x, y, z);
const seen = reps.get(key);
if (seen !== undefined) return seen;
const index = repCoords.length / 3;
reps.set(key, index);
repCoords.push3(x, y, z);
return index;
};
let survivors = 0;
return runSliced(
triangles,
(from, to) => {
for (let triangle = from; triangle < to; triangle += 1) {
const base = triangle * 9;
const a = repIndex(positions[base], positions[base + 1], positions[base + 2]);
const b = repIndex(positions[base + 3], positions[base + 4], positions[base + 5]);
const c = repIndex(positions[base + 6], positions[base + 7], positions[base + 8]);
if (a === b || b === c || a === c) continue;
if (survivors < target) survivors += 1;
}
},
Object.assign({ chunk: 2048 }, options),
).then((first) => {
if (first.cancelled) {
reps.clear();
repCoords.release();
return { cancelled: true };
}
if (!survivors) {
reps.clear();
repCoords.release();
return { positions, reduced: false, triangles, truncated: false };
}
const out = new Float32Array(survivors * 9);
let written = 0;
const flat = new Float32Array(repCoords.length);
repCoords.copyInto(flat);
repCoords.release();
return runSliced(
triangles,
(from, to) => {
for (let triangle = from; triangle < to && written < survivors; triangle += 1) {
const base = triangle * 9;
const a = reps.get(cellOf(positions[base], positions[base + 1], positions[base + 2]));
const b = reps.get(cellOf(positions[base + 3], positions[base + 4], positions[base + 5]));
const c = reps.get(cellOf(positions[base + 6], positions[base + 7], positions[base + 8]));
if (a === b || b === c || a === c) continue;
const offset = written * 9;
out[offset] = flat[a * 3];
out[offset + 1] = flat[a * 3 + 1];
out[offset + 2] = flat[a * 3 + 2];
out[offset + 3] = flat[b * 3];
out[offset + 4] = flat[b * 3 + 1];
out[offset + 5] = flat[b * 3 + 2];
out[offset + 6] = flat[c * 3];
out[offset + 7] = flat[c * 3 + 1];
out[offset + 8] = flat[c * 3 + 2];
written += 1;
}
},
Object.assign({ chunk: 2048 }, options),
).then((second) => {
reps.clear();
if (second.cancelled) return { cancelled: true };
const kept = Math.min(written, target);
const result = kept === out.length / 9 ? out : out.subarray(0, kept * 9);
return { positions: result, reduced: true, triangles: kept, truncated: triangles > kept };
});
});
};
const meshStatsSliced = (positions, options) => {
const triangles = Math.floor(positions.length / 9);
let area = 0;
let volume = 0;
return runSliced(
triangles,
(from, to) => {
for (let triangle = from; triangle < to; triangle += 1) {
const index = triangle * 9;
const ax = positions[index];
const ay = positions[index + 1];
const az = positions[index + 2];
const bx = positions[index + 3];
const by = positions[index + 4];
const bz = positions[index + 5];
const cx = positions[index + 6];
const cy = positions[index + 7];
const cz = positions[index + 8];
const ux = bx - ax;
const uy = by - ay;
const uz = bz - az;
const vx = cx - ax;
const vy = cy - ay;
const vz = cz - az;
area += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
}
},
Object.assign({ chunk: 4096 }, options),
).then((run) => (run.cancelled ? null : { area, volume: Math.abs(volume), run }));
};
const watertightSliced = (positions, options) => {
const opts = options || {};
const budgets = opts.budgets || WATERTIGHT_BUDGET;
const deadline = Number(opts.deadline) || 0;
const triangles = Math.floor(positions.length / 9);
if (triangles > budgets.maxTriangles) {
return Promise.resolve({ watertight: null, skipped: true, reason: 'triangles' });
}
const edges = new Map();
const vertexIds = new Map();
const keyOf = (x, y, z) => x.toFixed(4) + ',' + y.toFixed(4) + ',' + z.toFixed(4);
const vertexId = (x, y, z) => {
const key = keyOf(x, y, z);
const seen = vertexIds.get(key);
if (seen !== undefined) return seen;
if (vertexIds.size >= budgets.maxVertices) return -1;
const id = vertexIds.size;
vertexIds.set(key, id);
return id;
};
let overflow = false;
let timedOut = false;
return runSliced(
triangles,
(from, to) => {
for (let triangle = from; triangle < to && !overflow; triangle += 1) {
if (deadline && Date.now() > deadline) {
timedOut = true;
break;
}
const base = triangle * 9;
const ids = [
vertexId(positions[base], positions[base + 1], positions[base + 2]),
vertexId(positions[base + 3], positions[base + 4], positions[base + 5]),
vertexId(positions[base + 6], positions[base + 7], positions[base + 8]),
];
if (ids.some((id) => id < 0)) {
overflow = true;
break;
}
for (const [left, right] of [[0, 1], [1, 2], [2, 0]]) {
let a = ids[left];
let b = ids[right];
if (a > b) {
const swap = a;
a = b;
b = swap;
}
const key = a * 2097152 + b;
edges.set(key, (edges.get(key) || 0) + 1);
if (edges.size > budgets.maxEdges) {
overflow = true;
break;
}
}
}
},
Object.assign({ chunk: 2048, shouldStop: () => timedOut }, options),
).then((run) => {
if (run.cancelled) return { watertight: null, skipped: true, reason: 'cancelled' };
if (timedOut) return { watertight: null, skipped: true, reason: 'time' };
if (overflow) return { watertight: null, skipped: true, reason: 'edges' };
for (const total of edges.values()) {
if (total !== 2) return { watertight: false, skipped: false };
}
return { watertight: true, skipped: false };
});
};
const WATER_TIGHT_BACKGROUND = {
maxTriangles: 900000,
maxVertices: 1200000,
maxEdges: 3000000,
timeBudgetMs: 4000,
sliceBudgetMs: 12,
};
const analyzeWatertightInBackground = (positions, options) => {
const opts = options || {};
return watertightSliced(positions, {
signal: opts.signal,
budgets: WATER_TIGHT_BACKGROUND,
budgetMs: WATER_TIGHT_BACKGROUND.sliceBudgetMs,
deadline: Date.now() + WATER_TIGHT_BACKGROUND.timeBudgetMs,
yieldTo: opts.yieldTo,
});
};
const buildModelPreview = async (positions, options) => {
const opts = options || {};
const bounds = await meshBoundsSliced(positions, opts);
if (!bounds) return { cancelled: true };
if (opts.onStage) opts.onStage('decimate');
const reduced = await decimateMeshSliced(positions, MAX_PREVIEW_TRIANGLES, bounds, opts);
if (!reduced || reduced.cancelled) return { cancelled: true };
const finalPositions = reduced.positions;
const finalBounds = reduced.reduced ? await meshBoundsSliced(finalPositions, opts) : bounds;
if (!finalBounds) return { cancelled: true };
if (opts.onStage) opts.onStage('stats');
const stats = await meshStatsSliced(finalPositions, opts);
if (!stats) return { cancelled: true };
if (opts.onStage) opts.onStage('watertight');
const closed = await watertightSliced(finalPositions, opts);
if (opts.signal && opts.signal.aborted) return { cancelled: true };
return {
cancelled: false,
positions: finalPositions,
reduced: reduced.reduced,
truncated: reduced.truncated,
triangles: finalPositions.length / 9,
bounds: finalBounds,
stats: {
area: stats.area,
volume: stats.volume,
watertight: closed.watertight,
watertightSkipped: closed.skipped,
watertightReason: closed.reason || '',
},
};
};
const parseDxf = (text) => {
const lines = String(text || '').split(/\r\n|\r|\n/);
const pairs = [];
for (let index = 0; index + 1 < lines.length; index += 2) {
pairs.push([lines[index].trim(), lines[index + 1]]);
}
const entities = [];
let inEntities = false;
let current = null;
for (const [code, rawValue] of pairs) {
const value = String(rawValue || '').trim();
if (code === '0') {
if (current && current.type) entities.push(current);
current = value === 'ENTITIES' ? null : { type: value, values: [] };
inEntities = value === 'ENTITIES';
if (value === 'ENDSEC') {
inEntities = false;
current = null;
}
continue;
}
if (current && value !== '') {
if (code === '8') current.layer = rawValue;
current.values.push([code, rawValue]);
}
}
if (current && current.type) entities.push(current);
return entities.filter((entity) => ['LINE', 'LWPOLYLINE', 'POLYLINE', 'CIRCLE', 'ARC', 'TEXT', 'MTEXT', 'POINT', 'SOLID'].includes(entity.type));
};
const dxfToShapes = (entities) => {
const shapes = [];
const layerOf = (entity) => (entity.layer && String(entity.layer).trim()) || '0';
const numbers = (entity) => entity.values.filter(([code]) => code === '10' || code === '20' || code === '11' || code === '21' || code === '40' || code === '50' || code === '51' || code === '42');
const first = (entity, code) => {
const hit = entity.values.find(([candidate]) => candidate === code);
return hit ? Number(hit[1]) : 0;
};
for (const entity of entities) {
const before = shapes.length;
if (entity.type === 'LINE') {
shapes.push({ kind: 'line', a: [first(entity, '10'), first(entity, '20')], b: [first(entity, '11'), first(entity, '21')] });
} else if (entity.type === 'CIRCLE' || entity.type === 'ARC') {
const center = [first(entity, '10'), first(entity, '20')];
const radius = first(entity, '40');
if (entity.type === 'CIRCLE') {
shapes.push({ kind: 'circle', center, radius });
} else {
shapes.push({ kind: 'arc', center, radius, start: first(entity, '50'), end: first(entity, '51') });
}
} else if (entity.type === 'LWPOLYLINE') {
const points = [];
let pendingX = null;
for (const [code, raw] of entity.values) {
if (code === '10') pendingX = Number(raw);
else if (code === '20' && pendingX !== null) {
points.push([pendingX, Number(raw)]);
pendingX = null;
}
}
if (points.length) shapes.push({ kind: 'polyline', points, closed: (first(entity, '70') & 1) === 1 });
} else if (entity.type === 'TEXT' || entity.type === 'MTEXT') {
const label = entity.values
.filter(([code]) => code === '1' || code === '3')
.map(([, raw]) => raw)
.join(' ')
.trim();
if (label) shapes.push({ kind: 'text', at: [first(entity, '10'), first(entity, '20')], label, height: first(entity, '40') || 2.5 });
} else if (entity.type === 'POINT') {
shapes.push({ kind: 'point', at: [first(entity, '10'), first(entity, '20')] });
}
for (let index = before; index < shapes.length; index += 1) shapes[index].layer = layerOf(entity);
void numbers;
}
return shapes;
};
function CadDoc(props) {
const { doc, sessionId } = props;
const [state, setState] = React.useState({ status: 'idle', error: '', shapes: [], info: '' });
const [zoom, setZoom] = React.useState({ scale: 1, panX: 0, panY: 0 });
const [hidden, setHidden] = React.useState(() => new Set());
const wrapRef = React.useRef(null);
const dragRef = React.useRef(null);
const hoverShape = useHoverMark(doc.path);
React.useEffect(() => {
if (!sessionId) return undefined;
const controller = new AbortController();
let cancelled = false;
readTextPages(sessionId, doc.path, controller.signal, 40)
.then((page) => {
if (cancelled) return;
const entities = parseDxf(page.text);
const shapes = dxfToShapes(entities);
setState({ status: 'ready', error: '', shapes, info: t('{entities} 个实体 · {shapes} 个可绘制元素', { entities: entities.length, shapes: shapes.length }) });
})
.catch((error) => {
if (!cancelled) setState({ status: 'failed', error: errText(error), shapes: [], info: '' });
});
return () => {
cancelled = true;
controller.abort();
};
}, [doc.path, sessionId]);
const extents = React.useMemo(() => {
let minX = Infinity;
let minY = Infinity;
let maxX = -Infinity;
let maxY = -Infinity;
const visit = (x, y) => {
if (!Number.isFinite(x) || !Number.isFinite(y)) return;
if (x < minX) minX = x;
if (x > maxX) maxX = x;
if (y < minY) minY = y;
if (y > maxY) maxY = y;
};
for (const shape of state.shapes) {
if (shape.points) for (const [x, y] of shape.points) visit(x, y);
if (shape.a) visit(shape.a[0], shape.a[1]);
if (shape.b) visit(shape.b[0], shape.b[1]);
if (shape.center) {
visit(shape.center[0] - shape.radius, shape.center[1] - shape.radius);
visit(shape.center[0] + shape.radius, shape.center[1] + shape.radius);
}
if (shape.at) visit(shape.at[0], shape.at[1]);
}
if (!Number.isFinite(minX)) return { x: -1, y: -1, width: 2, height: 2 };
const pad = Math.max((maxX - minX) * 0.05, (maxY - minY) * 0.05, 1);
return { x: minX - pad, y: -maxY - pad, width: Math.max(maxX - minX + pad * 2, 1e-3), height: Math.max(maxY - minY + pad * 2, 1e-3) };
}, [state.shapes]);
const layers = React.useMemo(() => {
const found = [];
for (const shape of state.shapes) {
const layer = shape.layer || '0';
if (!found.includes(layer)) found.push(layer);
}
return found;
}, [state.shapes]);
const fit = () => setZoom({ scale: 1, panX: 0, panY: 0 });
const renderShape = (shape, index) => {
if (shape.kind === 'line') {
return h('line', { key: index, x1: shape.a[0], y1: -shape.a[1], x2: shape.b[0], y2: -shape.b[1] });
}
if (shape.kind === 'polyline') {
const points = shape.points.map(([x, y]) => x + ',' + -y).join(' ');
return shape.closed ? h('polygon', { key: index, points }) : h('polyline', { key: index, points });
}
if (shape.kind === 'circle') {
return h('circle', { key: index, cx: shape.center[0], cy: -shape.center[1], r: shape.radius });
}
if (shape.kind === 'arc') {
const sweep = (((shape.end - shape.start) % 360) + 360) % 360 || 360;
const startRad = (shape.start * Math.PI) / 180;
const endRad = ((shape.start + sweep) * Math.PI) / 180;
const x1 = shape.center[0] + shape.radius * Math.cos(startRad);
const y1 = -(shape.center[1] + shape.radius * Math.sin(startRad));
const x2 = shape.center[0] + shape.radius * Math.cos(endRad);
const y2 = -(shape.center[1] + shape.radius * Math.sin(endRad));
return h('path', {
key: index,
d: 'M ' + x1 + ' ' + y1 + ' A ' + shape.radius + ' ' + shape.radius + ' 0 ' + (sweep > 180 ? 1 : 0) + ' 0 ' + x2 + ' ' + y2,
});
}
if (shape.kind === 'text') {
return h('text', { key: index, x: shape.at[0], y: -shape.at[1], fontSize: Math.max(shape.height, 1) }, shape.label);
}
return h('circle', { key: index, cx: shape.at[0], cy: -shape.at[1], r: 0.6 });
};
const toUnits = (pixels, along, box) => (pixels * (along === 'x' ? extents.width : extents.height)) / Math.max(1, box.width || box.height);
const onPointerDown = (event) => {
dragRef.current = { x: event.clientX, y: event.clientY };
if (event.currentTarget && event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId);
};
const onPointerMove = (event) => {
const drag = dragRef.current;
const box = wrapRef.current ? wrapRef.current.getBoundingClientRect() : null;
if (!drag || !box) return;
const dx = event.clientX - drag.x;
const dy = event.clientY - drag.y;
dragRef.current = { x: event.clientX, y: event.clientY };
setZoom((value) => Object.assign({}, value, {
panX: value.panX - toUnits(dx, 'x', box) / value.scale,
panY: value.panY - toUnits(dy, 'y', box) / value.scale,
}));
};
const onPointerUp = () => {
dragRef.current = null;
};
const onWheel = (event) => {
if (!wrapRef.current) return;
event.preventDefault();
const box = wrapRef.current.getBoundingClientRect();
const nx = (event.clientX - box.left) / Math.max(1, box.width) - 0.5;
const ny = (event.clientY - box.top) / Math.max(1, box.height) - 0.5;
setZoom((value) => {
const factor = Math.sign(event.deltaY) > 0 ? 1 / 1.18 : 1.18;
const scale = Math.max(0.15, Math.min(60, value.scale * factor));
const ratio = (value.scale / scale) - 1;
return {
scale,
panX: value.panX + nx * extents.width * ratio,
panY: value.panY + ny * extents.height * ratio,
};
});
};
if (state.status === 'failed') return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法读取该图纸')), h('div', null, state.error));
if (state.status !== 'ready') return h('div', { className: 'dshcv-empty' }, h('div', null, t('解析图纸…')));
const viewBox = [
extents.x + zoom.panX,
extents.y + zoom.panY,
extents.width / zoom.scale,
extents.height / zoom.scale,
];
const visible = state.shapes.filter((shape) => !hidden.has(shape.layer || '0'));
return h(
'div',
{ style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
h(
'div',
{ className: 'dshcv-tools' },
h('span', { className: 'dshcv-msg' }, state.info),
h('button', { type: 'button', className: 'dshcv-btn', onClick: fit }, t('适应窗口')),
h('button', { type: 'button', className: 'dshcv-btn', onClick: () => setZoom((value) => Object.assign({}, value, { scale: value.scale * 1.4 })) }, t('放大')),
h('button', { type: 'button', className: 'dshcv-btn', onClick: () => setZoom((value) => Object.assign({}, value, { scale: Math.max(0.15, value.scale / 1.4) })) }, t('缩小')),
layers.length > 1
? h(
'span',
{ className: 'dshcv-layers' },
layers.slice(0, 12).map((layer) =>
h(
'button',
{
key: layer,
type: 'button',
className: 'dshcv-chip',
'data-on': hidden.has(layer) ? '0' : '1',
title: hidden.has(layer) ? t('显示该图层') : t('隐藏该图层'),
onClick: () =>
setHidden((value) => {
const next = new Set(value);
if (next.has(layer)) next.delete(layer);
else next.add(layer);
return next;
}),
},
layer,
),
),
)
: null,
),
h(
'div',
{
ref: wrapRef,
className: 'dshcv-cadwrap',
onPointerDown,
onPointerMove,
onPointerUp,
onPointerCancel: onPointerUp,
onWheel,
onDoubleClick: fit,
},
h(
'svg',
{ viewBox: viewBox.join(' '), preserveAspectRatio: 'xMidYMid meet' },
visible.map((shape, index) =>
h(
'g',
{
key: index,
'data-shape': index,
className:
hoverShape && hoverShape.kind === 'spot'
? hoverShape.shapeIndex === index
? 'dshcv-cadhit'
: 'dshcv-dim'
: undefined,
style: { cursor: 'pointer' },
onClick: () =>
addMark({
kind: 'spot',
path: doc.path,
label: (shape.layer || '0') + ' · ' + String(shape.kind).toUpperCase(),
quote: shape.label || '',
shapeIndex: index,
}),
},
renderShape(shape, index),
),
),
),
),
h('div', { className: 'dshcv-tools' }, h('span', { className: 'dshcv-msg' }, t('拖动平移 · 滚轮朝光标缩放 · 双击适应窗口'))),
);
}
function UnsupportedDoc(props) {
const { doc } = props;
const match = /\.([a-z0-9]+)$/i.exec(doc.path);
const extension = match ? match[1].toUpperCase() : t('该');
return h(
'div',
{ className: 'dshcv-empty' },
h('div', null, t('{extension} 需要专业内核，暂不支持预览', { extension })),
h('div', null, t('可导出为 .glb / .obj / .stl（三维）或 .dxf（二维图纸）后在面板中查看：')),
h('code', null, doc.path),
);
}
const attachImageZoom = (node, deps) => {
let frame = 0;
let factor = 1;
let anchor = null;
const apply = () => {
frame = 0;
const step = factor;
factor = 1;
if (step === 1 || !anchor) return;
const rect = node.getBoundingClientRect();
const offsetX = anchor.x - rect.left;
const offsetY = anchor.y - rect.top;
const current = deps.getZoom();
const next = Math.min(4, Math.max(0.25, Math.round(current * step * 100) / 100));
if (next === current) return;
const contentX = (node.scrollLeft + offsetX) / current;
const contentY = (node.scrollTop + offsetY) / current;
deps.setPendingScroll({
left: Math.max(0, contentX * next - offsetX),
top: Math.max(0, contentY * next - offsetY),
});
deps.setZoom(next);
};
const onWheel = (event) => {
if (!event.ctrlKey && !event.metaKey) return;
if (typeof event.preventDefault === 'function') event.preventDefault();
anchor = { x: event.clientX, y: event.clientY };
factor *= event.deltaY < 0 ? 1.1 : 1 / 1.1;
if (!frame) frame = deps.requestFrame(apply);
};
node.addEventListener('wheel', onWheel, { passive: false });
return () => {
if (frame) deps.cancelFrame(frame);
frame = 0;
deps.setPendingScroll(null);
node.removeEventListener('wheel', onWheel);
};
};
function ImageDoc(props) {
const { doc, sessionId } = props;
const [state, setState] = React.useState({ status: 'idle', url: '', error: '' });
const [zoom, setZoom] = React.useState(1);
const zoomRef = React.useRef(1);
const scrollRef = React.useRef(null);
const pendingScroll = React.useRef(null);
zoomRef.current = zoom;
const [selecting, setSelecting] = React.useState(false);
const [marquee, setMarquee] = React.useState(null);
const [frozenFrame, setFrozenFrame] = React.useState(null);
const animatedImage = /\.(gif|apng|webp)$/i.test(String(doc.path || ''));
const marqueeRef = React.useRef(null);
const [layers, setLayers] = React.useState([]);
const imageRef = React.useRef(null);
const [sample, setSample] = React.useState(null);
const [notice, setNotice] = React.useState('');
const [ruler, setRuler] = React.useState({ on: false, points: [] });
const rulerDistance = React.useMemo(() => {
if (ruler.points.length !== 2) return 0;
const [a, b] = ruler.points;
return Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) * 10) / 10;
}, [ruler.points]);
const sampleCanvasRef = React.useRef(null);
const hoverMark = useHoverMark(doc.path);
const hoverRegion = hoverMark && hoverMark.kind === 'region' && Array.isArray(hoverMark.rect) ? hoverMark : null;
const imageNode = imageRef.current;
const displayFactor = imageNode && imageNode.naturalWidth && imageNode.clientWidth ? imageNode.naturalWidth / imageNode.clientWidth : 1;
const ensureSampleCanvas = () => {
if (sampleCanvasRef.current) return sampleCanvasRef.current;
const image = imageRef.current;
if (!image || !image.naturalWidth) return null;
const canvas = document.createElement('canvas');
canvas.width = image.naturalWidth;
canvas.height = image.naturalHeight;
const context = canvas.getContext('2d');
if (!context) return null;
context.drawImage(image, 0, 0);
sampleCanvasRef.current = canvas;
return canvas;
};
const onSample = (event) => {
if (!event.shiftKey) return;
const canvas = ensureSampleCanvas();
const image = imageRef.current;
if (!canvas || !image) return;
const rect = image.getBoundingClientRect();
const x = Math.round(((event.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width);
const y = Math.round(((event.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height);
if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
const context = canvas.getContext('2d');
const pixel = context.getImageData(x, y, 1, 1).data;
setSample({ x, y, r: pixel[0], g: pixel[1], b: pixel[2], a: pixel[3] });
};
const wheelCleanup = React.useRef(null);
const attachScroll = React.useCallback((node) => {
if (wheelCleanup.current) {
wheelCleanup.current();
wheelCleanup.current = null;
}
scrollRef.current = node || null;
if (!node) return;
wheelCleanup.current = attachImageZoom(node, {
getZoom: () => zoomRef.current,
setZoom: (value) => setZoom(value),
setPendingScroll: (value) => {
pendingScroll.current = value;
},
requestFrame: (fn) => requestAnimationFrame(fn),
cancelFrame: (id) => cancelAnimationFrame(id),
});
}, []);
React.useLayoutEffect(() => {
const pending = pendingScroll.current;
if (!pending) return;
pendingScroll.current = null;
const node = scrollRef.current;
if (!node) return;
node.scrollLeft = pending.left;
node.scrollTop = pending.top;
});
React.useEffect(() => {
if (!sessionId) {
setState({ status: 'idle', url: '', error: t('等待会话…') });
return undefined;
}
const controller = new AbortController();
let cancelled = false;
let objectUrl = '';
setState({ status: 'loading', url: '', error: '' });
const load = async () => {
const bytes = await readBytesFile(sessionId, doc.path, controller.signal);
if (cancelled || !bytes) return;
const oversized = imageTooLarge(bytes, doc.path);
if (oversized) {
setState({
status: 'failed',
url: '',
error: t('图片分辨率为 {pixels} 百万像素，超过预览上限（{limit} 百万像素）。可用图片编辑器缩小后查看。', {
pixels: Math.round(oversized / 1e6),
limit: Math.round(MAX_IMAGE_PIXELS / 1e6),
}),
});
devlog('image-too-large', ['pixels=' + oversized]);
return;
}
objectUrl = createObjectUrl(new Blob([bytes], { type: mimeOf(doc.path) }));
setState({ status: 'ready', url: objectUrl, error: '' });
devlog('image-ready', ['path=' + doc.path, 'bytes=' + (bytes.byteLength || bytes.length || 0)]);
if (/\.svg$/i.test(doc.path)) {
const page = await readTextPages(sessionId, doc.path, controller.signal);
let text = page.text;
if (!text) {
const svgBytes = await readBytesFile(sessionId, doc.path, controller.signal);
if (svgBytes) text = new TextDecoder('utf-8', { fatal: false }).decode(svgBytes);
}
if (cancelled) return;
const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
const found = [];
const nodes = parsed.querySelectorAll('[id], g, path, rect, circle, text, image');
for (const node of Array.from(nodes)) {
if (found.length >= 40) break;
const id = node.getAttribute && node.getAttribute('id');
const tag = node.tagName ? node.tagName.toLowerCase() : 'node';
if (!id && tag !== 'g') continue;
found.push({ key: (id || tag) + '-' + found.length, id, tag });
}
setLayers(found);
devlog('svg-layers', ['count=' + found.length]);
}
};
load().catch((error) => {
if (cancelled) return;
setState({ status: 'failed', url: '', error: errText(error) });
devlog('image-failed', [errText(error)]);
});
return () => {
cancelled = true;
controller.abort();
if (objectUrl) revokeObjectUrl(objectUrl);
};
}, [doc.path, sessionId]);
const naturalRect = () => {
const image = imageRef.current;
if (!image) return null;
const rect = image.getBoundingClientRect();
const factor = image.naturalWidth ? image.naturalWidth / rect.width : 1;
return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, factor };
};
const hexOf = (pixel) =>
'#' +
[pixel.r, pixel.g, pixel.b]
.map((value) => Number(value || 0).toString(16).padStart(2, '0'))
.join('')
.toUpperCase();
const cropBlob = async () => {
const image = imageRef.current;
const rect = marqueeRef.current;
const box = naturalRect();
if (!image || !rect || !box) return null;
const width = Math.max(1, Math.round(rect.width * box.factor));
const height = Math.max(1, Math.round(rect.height * box.factor));
const canvas = document.createElement('canvas');
canvas.width = width;
canvas.height = height;
const context = canvas.getContext('2d');
if (!context) return null;
context.drawImage(
image,
Math.round(rect.left * box.factor),
Math.round(rect.top * box.factor),
width,
height,
0,
0,
width,
height,
);
const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
return blob ? { blob, width, height } : null;
};
const copyCrop = async () => {
const cropped = await cropBlob();
if (!cropped) {
setNotice(t('先框选一块区域'));
return;
}
try {
await navigator.clipboard.write([new ClipboardItem({ 'image/png': cropped.blob })]);
flash(t('已复制 {width} × {height} 的图像', { width: cropped.width, height: cropped.height }));
} catch {
setNotice(t('复制失败：当前环境不允许写剪贴板'));
}
};
const saveCrop = async () => {
const cropped = await cropBlob();
if (!cropped) {
setNotice(t('先框选一块区域'));
return;
}
const base64 = await new Promise((resolve) => {
const reader = new FileReader();
reader.onload = () => {
const result = String(reader.result || '');
resolve(result.slice(result.indexOf(',') + 1));
};
reader.onerror = () => resolve('');
reader.readAsDataURL(cropped.blob);
});
if (!base64) {
setNotice(t('无法编码图像'));
return;
}
setNotice(t('正在保存…'));
try {
const response = await fetch(saveUrl(), {
method: 'POST',
mode: 'cors',
headers: { 'content-type': 'application/json' },
body: JSON.stringify({
sessionId: store.sessionId,
path: doc.path.replace(/(\.[^.\/]+)?$/, '.crop.png'),
content: base64,
encoding: 'base64',
}),
});
const payload = await response.json().catch(() => ({}));
if (!response.ok) throw new Error(payload && payload.error ? payload.error : 'HTTP ' + response.status);
flash(t('已保存 {width} × {height} 的裁剪', { width: cropped.width, height: cropped.height }));
setNotice('');
} catch (error) {
setNotice(t('保存失败：{error}', { error: errText(error) }));
}
};
const onImageClick = (event) => {
if (!ruler.on) return;
const box = naturalRect();
if (!box) return;
const x = Math.round((event.clientX - box.left) * box.factor);
const y = Math.round((event.clientY - box.top) * box.factor);
setRuler({ on: true, points: ruler.points.concat([[x, y]]).slice(-2) });
};
const freezeFrame = () => {
const image = imageRef.current;
if (!image || !image.naturalWidth) return;
const canvas = document.createElement('canvas');
canvas.width = image.naturalWidth;
canvas.height = image.naturalHeight;
const context = canvas.getContext('2d');
if (!context) return;
try {
context.drawImage(image, 0, 0);
setFrozenFrame(canvas.toDataURL('image/png'));
} catch (error) {
flash(t('无法冻结动图：{error}', { error: errText(error) }));
}
};
const startSelect = (event) => {
if (!selecting) return;
const box = naturalRect();
if (!box) return;
event.preventDefault();
const startX = event.clientX - box.left;
const startY = event.clientY - box.top;
const move = (moveEvent) => {
const currentX = Math.min(box.width, Math.max(0, moveEvent.clientX - box.left));
const currentY = Math.min(box.height, Math.max(0, moveEvent.clientY - box.top));
const next = { left: Math.min(startX, currentX), top: Math.min(startY, currentY), width: Math.abs(currentX - startX), height: Math.abs(currentY - startY) };
marqueeRef.current = next;
setMarquee(next);
};
const up = () => {
window.removeEventListener('pointermove', move);
window.removeEventListener('pointerup', up);
const current = marqueeRef.current;
marqueeRef.current = null;
setMarquee(null);
if (current && current.width > 4 && current.height > 4) {
addMark({
kind: 'region',
path: doc.path,
rect: [
Math.round(current.left * box.factor),
Math.round(current.top * box.factor),
Math.round(current.width * box.factor),
Math.round(current.height * box.factor),
],
});
}
};
window.addEventListener('pointermove', move);
window.addEventListener('pointerup', up);
};
if (state.status === 'failed') {
return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法读取图片')), h('div', null, state.error));
}
if (state.status !== 'ready') {
return h('div', { className: 'dshcv-empty' }, h('div', null, state.status === 'loading' ? t('读取中…') : state.error || '……'));
}
return h(
'div',
{ style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
h(
'div',
{ style: { display: 'flex', gap: 8, alignItems: 'center', padding: '6px 12px', borderBottom: '1px solid var(--dsw-alias-border-l1)' } },
h('button', { type: 'button', className: 'dshcv-toggle', 'aria-pressed': selecting ? 'true' : 'false', onClick: () => setSelecting(!selecting) }, selecting ? t('框选中…') : t('框选区域')),
h('button', { type: 'button', className: 'dshcv-btn', onClick: () => setZoom(Math.max(0.25, zoom - 0.25)) }, '−'),
h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, Math.round(zoom * 100) + '%'),
h('button', { type: 'button', className: 'dshcv-btn', onClick: () => setZoom(Math.min(4, zoom + 0.25)) }, '+'),
h('button', { type: 'button', className: 'dshcv-btn', onClick: () => setZoom(1) }, '1:1'),
h('button', { type: 'button', className: 'dshcv-btn', onClick: () => setZoom(0.25) }, t('适应')),
h(
'button',
{
type: 'button',
className: 'dshcv-toggle',
'aria-pressed': ruler.on ? 'true' : 'false',
title: t('点两处量像素距离'),
onClick: () => setRuler({ on: !ruler.on, points: [] }),
},
t('标尺'),
),
ruler.points.length === 2
? h('span', { className: 'dshcv-msg' }, 'Δ ' + rulerDistance + ' px')
: null,
sample
? h(
'button',
{
type: 'button',
className: 'dshcv-btn dshcv-opt',
'data-kind': 'quiet',
title: t('复制这个颜色的 HEX'),
onClick: () => {
copyText(hexOf(sample), t('已复制 {value}', { value: hexOf(sample) }));
},
},
hexOf(sample),
)
: h('span', { className: 'dshcv-msg' }, t('Shift 悬停取样')),
sample
? h('span', { className: 'dshcv-msg dshcv-opt2' }, sample.x + ',' + sample.y + ' · a' + (sample.a / 255).toFixed(2))
: null,
animatedImage && state.status === "ready"
? h(
'button',
{
type: 'button',
className: 'dshcv-btn',
title: frozenFrame ? t('继续播放动图') : t('暂停动图（停在当前帧）'),
'aria-pressed': Boolean(frozenFrame),
onClick: () => (frozenFrame ? setFrozenFrame(null) : freezeFrame()),
},
frozenFrame ? t('播放') : t('暂停'),
)
: null,
marquee
? h(
'button',
{
type: 'button',
className: 'dshcv-btn',
title: t('把框选区域复制为 PNG'),
onClick: () => copyCrop(),
},
t('复制区域'),
)
: null,
marquee
? h(
'button',
{
type: 'button',
className: 'dshcv-btn',
title: t('把框选区域保存为 <文件名>.crop.png'),
onClick: () => saveCrop(),
},
t('保存区域'),
)
: null,
notice ? h('span', { className: 'dshcv-msg' }, notice) : null,
layers.length ? h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, t('{count} 个 SVG 图层', { count: layers.length })) : null,
),
h(
'div',
{ className: 'dshcv-scroll', style: { position: 'relative' }, ref: attachScroll },
h(
'div',
{
style: { position: 'relative', display: 'inline-block', transform: 'scale(' + zoom + ')', transformOrigin: 'top left', cursor: selecting ? 'crosshair' : 'default' },
onPointerDown: startSelect,
},
h('img', {
ref: imageRef,
src: frozenFrame || state.url,
alt: doc.path,
style: { display: 'block', maxWidth: '100%', userSelect: 'none' },
draggable: false,
onMouseMove: onSample,
onClick: onImageClick,
}),
ruler.points.length === 2
? h(
'svg',
{
style: {
position: 'absolute',
left: 0,
top: 0,
width: '100%',
height: '100%',
pointerEvents: 'none',
},
},
h('line', {
key: 'line',
x1: ruler.points[0][0] / displayFactor,
y1: ruler.points[0][1] / displayFactor,
x2: ruler.points[1][0] / displayFactor,
y2: ruler.points[1][1] / displayFactor,
stroke: 'var(--dsw-alias-brand-primary)',
strokeWidth: 2,
strokeDasharray: '6 4',
}),
ruler.points.map((point, index) =>
h('circle', {
key: 'p' + index,
cx: point[0] / displayFactor,
cy: point[1] / displayFactor,
r: 4,
fill: 'var(--dsw-alias-brand-primary)',
}),
),
)
: null,
marquee
? h('div', {
style: {
position: 'absolute',
left: marquee.left + 'px',
top: marquee.top + 'px',
width: marquee.width + 'px',
height: marquee.height + 'px',
border: '2px solid var(--dsw-alias-brand-primary)',
background: 'rgba(47,111,235,.12)',
pointerEvents: 'none',
},
})
: null,
hoverRegion
? h('div', {
style: {
position: 'absolute',
left: hoverRegion.rect[0] / displayFactor + 'px',
top: hoverRegion.rect[1] / displayFactor + 'px',
width: hoverRegion.rect[2] / displayFactor + 'px',
height: hoverRegion.rect[3] / displayFactor + 'px',
border: '2px solid var(--dsw-alias-brand-primary)',
boxShadow: '0 0 0 9999px rgba(0,0,0,.3)',
pointerEvents: 'none',
},
})
: null,
),
),
layers.length
? h(
'div',
{ style: { maxHeight: 140, overflow: 'auto', borderTop: '1px solid var(--dsw-alias-border-l1)', padding: '6px 12px' } },
layers.map((layer) =>
h(
'button',
{
key: layer.key,
type: 'button',
className: 'dshcv-chip',
style: { marginRight: 6, marginBottom: 6 },
title: layer.id ? '#' + layer.id : layer.tag,
onClick: () =>
addMark({
kind: 'layer',
path: doc.path,
selector: layer.id ? '#' + layer.id : layer.tag,
quote: layer.tag,
}),
},
layer.id ? '#' + layer.id : '<' + layer.tag + '>',
),
),
)
: null,
);
}
let ctxRef;
const selectPanel = (panelId) => {
const layout = ctxRef && ctxRef.get('layout');
if (!layout) return false;
try {
layout.selectPanel(panelId);
return true;
} catch (error) {
devlog('select-failed', [errText(error)]);
return false;
}
};
const panelReveal = { at: 0 };
class PanelBoundary extends React.Component {
constructor(props) {
super(props);
this.state = { error: null };
}
static getDerivedStateFromError(error) {
return { error };
}
render() {
const error = this.state.error;
if (!error) return this.props.children;
return h(
'div',
{ className: 'dshcv-empty', style: { alignItems: 'flex-start', gap: '10px' } },
h('div', { style: { fontSize: '13px' } }, t('画布渲染出错，已隔离，界面其余部分不受影响')),
h(
'div',
{ style: { font: '11px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace', maxWidth: '70ch', opacity: 0.85, overflowWrap: 'anywhere' } },
String((error && error.message) || error),
),
h(
'div',
{ style: { display: 'flex', gap: '8px', marginTop: '4px' } },
h('button', { type: 'button', className: 'dshcv-btn', 'data-kind': 'primary', onClick: () => this.setState({ error: null }) }, '重试'),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
onClick: () => {
mutate({ docs: [], activeId: undefined });
this.setState({ error: null });
},
},
t('关闭所有标签'),
),
),
);
}
}
const guardPanel = (Component) => (props) => h(PanelBoundary, null, h(Component, props));
const viewerFor = (doc) =>
doc.view === 'html'
? h(HtmlDoc, { key: doc.id + '-html', doc, sessionId: store.sessionId, fit: splitState().on })
: doc.view === 'image'
? /\.svg$/i.test(doc.path)
? h(SvgDoc, { key: doc.id + '-svg', doc, sessionId: store.sessionId })
: h(ImageDoc, { key: doc.id + '-image', doc, sessionId: store.sessionId })
: doc.view === 'video'
? h(VideoDoc, {
key: doc.id + '-video',
doc,
sessionId: store.sessionId,
focused: !splitState().on || (store.splitFocus === 'b' ? doc.id === splitState().secondId : doc.id === store.activeId),
})
: doc.view === 'pdf'
? h(PdfDoc, { key: doc.id + '-pdf', doc, sessionId: store.sessionId, fit: splitState().on })
: doc.view === 'model'
? h(ModelDoc, { key: doc.id + '-model', doc, sessionId: store.sessionId })
: doc.view === 'cad'
? h(CadDoc, { key: doc.id + '-cad', doc, sessionId: store.sessionId })
: doc.view === 'unsupported'
? h(UnsupportedDoc, { key: doc.id + '-unsupported', doc })
: doc.view === 'design'
? h(DesignDoc, { key: doc.id + '-design', doc, sessionId: store.sessionId })
: doc.view === 'office'
? h(OfficeDoc, { key: doc.id + '-office', doc, sessionId: store.sessionId })
: doc.view === 'sheet'
? h(SheetDoc, { key: doc.id + '-sheet', doc, sessionId: store.sessionId })
: h(TextDoc, { key: doc.id + '-text', doc, sessionId: store.sessionId })
;
function FitStage(props) {
const ref = React.useRef(null);
const [box, setBox] = React.useState({ width: 0, height: 0 });
const designWidth = Number(props.designWidth) || 1280;
const enabled = props.enabled !== false;
React.useEffect(() => {
const node = ref.current;
if (!node || typeof ResizeObserver === 'undefined') return undefined;
const measure = () => {
const width = node.clientWidth || 0;
const height = node.clientHeight || 0;
setBox((current) =>
Math.abs(current.width - width) < 1 && Math.abs(current.height - height) < 1 ? current : { width, height },
);
};
measure();
const observer = makeObserver(ResizeObserver, measure);
observer.observe(node);
return () => observer.disconnect();
}, []);
const scale = enabled && box.width ? Math.min(1, box.width / designWidth) : 0;
const scaled = scale > 0 && scale < 0.999;
return h(
'div',
{
ref,
className: 'dshcv-fit',
'data-scaled': scaled ? '1' : '0',
style: { flex: '1 1 auto', minHeight: 0, position: 'relative', overflow: 'hidden' },
},
h(
'div',
{
style: scaled
? {
position: 'absolute',
top: 0,
left: 0,
width: designWidth + 'px',
height: Math.max(1, Math.round(box.height / scale)) + 'px',
transform: 'scale(' + scale + ')',
transformOrigin: 'top left',
display: 'flex',
flexDirection: 'column',
}
: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' },
},
props.children,
),
);
}
function SplitDivider(props) {
const dragging = React.useRef(false);
const applyFrom = (clientX, clientY, rect, dir) => {
const raw = dir === 'column' ? (clientY - rect.top) / rect.height : (clientX - rect.left) / rect.width;
const clamped = Math.min(0.8, Math.max(0.2, raw));
setSplit({ ratio: Math.round(clamped * 100) / 100 });
};
const snap = (ratio) => {
const steps = [0.3, 0.4, 0.5, 0.6, 0.7];
for (const step of steps) {
if (Math.abs(ratio - step) < 0.028) return step;
}
return ratio;
};
const onPointerDown = (event) => {
event.preventDefault();
const container = event.currentTarget.parentElement;
if (!container) return;
const rect = container.getBoundingClientRect();
const dir = props.dir === 'column' ? 'column' : 'row';
dragging.current = true;
const move = (moveEvent) => {
if (!dragging.current) return;
applyFrom(moveEvent.clientX, moveEvent.clientY, rect, dir);
};
const up = (upEvent) => {
dragging.current = false;
window.removeEventListener('pointermove', move);
window.removeEventListener('pointerup', up);
const raw = dir === 'column' ? (upEvent.clientY - rect.top) / rect.height : (upEvent.clientX - rect.left) / rect.width;
setSplit({ ratio: snap(Math.min(0.8, Math.max(0.2, Math.round(raw * 100) / 100))) });
};
window.addEventListener('pointermove', move);
window.addEventListener('pointerup', up);
};
return h('div', {
className: 'dshcv-divider',
role: 'separator',
tabIndex: 0,
'aria-orientation': props.dir === 'column' ? 'horizontal' : 'vertical',
'aria-label': t('调整两侧比例'),
title: t('拖动调整比例 · 双击复位'),
onPointerDown,
onDoubleClick: () => setSplit({ ratio: 0.5 }),
onKeyDown: (event) => {
const state = splitState();
if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
event.preventDefault();
const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 0.04 : -0.04;
setSplit({ ratio: Math.min(0.8, Math.max(0.2, Math.round((state.ratio + step) * 100) / 100)) });
},
});
}
const MP4_COMMON_RATES = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];
const snapFrameRate = (value) => {
if (!Number.isFinite(value) || value < 5 || value > 240) return null;
let best = null;
let bestGap = Infinity;
for (const rate of MP4_COMMON_RATES) {
const gap = Math.abs(value - rate);
if (gap < bestGap && gap <= rate * 0.005) {
best = rate;
bestGap = gap;
}
}
if (best !== null) return best;
return Math.round(value * 1000) / 1000;
};
const readBoxes = (view, start, end) => {
const boxes = [];
let offset = start;
while (offset + 8 <= end) {
let size = view.getUint32(offset);
const type = String.fromCharCode(
view.getUint8(offset + 4),
view.getUint8(offset + 5),
view.getUint8(offset + 6),
view.getUint8(offset + 7),
);
let header = 8;
if (size === 1) {
if (offset + 16 > end) break;
const hi = view.getUint32(offset + 8);
const lo = view.getUint32(offset + 12);
size = hi * 4294967296 + lo;
header = 16;
} else if (size === 0) {
size = end - offset;
}
if (size < header || offset + size > end) break;
boxes.push({ type, start: offset + header, end: offset + size });
offset += size;
}
return boxes;
};
const findBox = (view, boxes, type) => boxes.find((box) => box.type === type) || null;
const probeMp4FrameRate = (bytes) => {
try {
if (!bytes || bytes.byteLength < 16) return null;
const view = new DataView(bytes.buffer ? bytes.buffer : bytes, bytes.byteOffset || 0, bytes.byteLength);
const top = readBoxes(view, 0, view.byteLength);
const moov = findBox(view, top, 'moov');
if (!moov) return null;
const moovBoxes = readBoxes(view, moov.start, moov.end);
for (const trak of moovBoxes.filter((box) => box.type === 'trak')) {
const trakBoxes = readBoxes(view, trak.start, trak.end);
const mdia = findBox(view, trakBoxes, 'mdia');
if (!mdia) continue;
const mdiaBoxes = readBoxes(view, mdia.start, mdia.end);
const hdlr = findBox(view, mdiaBoxes, 'hdlr');
const mdhd = findBox(view, mdiaBoxes, 'mdhd');
if (!hdlr || !mdhd) continue;
const handler = String.fromCharCode(
view.getUint8(hdlr.start + 8),
view.getUint8(hdlr.start + 9),
view.getUint8(hdlr.start + 10),
view.getUint8(hdlr.start + 11),
);
if (handler !== 'vide') continue;
const version = view.getUint8(mdhd.start);
let timescale;
let duration;
if (version === 1) {
timescale = view.getUint32(mdhd.start + 20);
const hi = view.getUint32(mdhd.start + 24);
const lo = view.getUint32(mdhd.start + 28);
duration = hi * 4294967296 + lo;
} else {
timescale = view.getUint32(mdhd.start + 12);
duration = view.getUint32(mdhd.start + 16);
}
if (!timescale || !duration) continue;
const minf = findBox(view, mdiaBoxes, 'minf');
if (!minf) continue;
const stbl = findBox(view, readBoxes(view, minf.start, minf.end), 'stbl');
if (!stbl) continue;
const stts = findBox(view, readBoxes(view, stbl.start, stbl.end), 'stts');
if (!stts) continue;
const entries = view.getUint32(stts.start + 4);
let samples = 0;
for (let index = 0; index < entries; index += 1) {
const at = stts.start + 8 + index * 8;
if (at + 8 > view.byteLength) break;
samples += view.getUint32(at);
}
if (!samples) continue;
const fps = snapFrameRate(samples / (duration / timescale));
if (fps) return fps;
}
} catch (error) {
return null;
}
return null;
};
const VIDEO_NATIVE = ['mp4', 'm4v', 'webm', 'ogv', 'ogg', 'mov'];
const FRAME_PROBE_BYTES = 8 * 1024 * 1024;
const videoExtOf = (path) => (/.([a-z0-9]+)$/i.exec(String(path || '')) || [, ''])[1].toLowerCase();
const quantizeTime = (time, fps) => {
const rate = Number(fps) > 0 ? Number(fps) : 30;
return Math.round((Number(time) || 0) * rate) / rate;
};
const clipAction = (inPoint, outPoint, fps) => {
const rate = Number(fps) > 0 ? Number(fps) : 30;
const hasIn = inPoint !== null && inPoint !== undefined;
const hasOut = outPoint !== null && outPoint !== undefined;
if (hasIn && hasOut && Math.round((outPoint - inPoint) * rate) >= 1) {
return { kind: 'range', label: t('标记区间'), start: inPoint, end: outPoint };
}
if (hasIn) return { kind: 'point', label: t('标记入点'), start: inPoint, end: inPoint };
if (hasOut) return { kind: 'point', label: t('标记出点'), start: outPoint, end: outPoint };
return { kind: 'now', label: t('标记此刻') };
};
const zoomWindow = (start, span, duration, anchor, factor, minSpan) => {
const total = Number(duration) || 0;
if (!total) return { start: 0, span: Infinity };
const currentSpan = Math.min(total, Number.isFinite(span) ? Math.max(minSpan, span) : total);
const currentStart = Math.max(0, Math.min(total - currentSpan, Number(start) || 0));
const nextSpan = Math.min(total, Math.max(minSpan, currentSpan * factor));
if (nextSpan >= total - 1e-6) return { start: 0, span: Infinity };
const ratio = currentSpan > 0 ? (anchor - currentStart) / currentSpan : 0.5;
const nextStart = Math.max(0, Math.min(total - nextSpan, anchor - ratio * nextSpan));
return { start: nextStart, span: nextSpan };
};
function VideoDoc(props) {
const { doc, sessionId } = props;
const native = VIDEO_NATIVE.includes(videoExtOf(doc.path));
const focused = props.focused !== false;
const [state, setState] = React.useState({ status: native ? 'loading' : 'unsupported', url: '', error: '' });
const [info, setInfo] = React.useState({ duration: 0, current: 0, playing: false, rate: 1, fps: 30 });
const [view, setView] = React.useState({ start: 0, span: Infinity });
const [drag, setDrag] = React.useState(null);
const [boxing, setBoxing] = React.useState(false);
const [marquee, setMarquee] = React.useState(null);
const [hover, setHover] = React.useState(null);
const [inPoint, setInPoint] = React.useState(null);
const [outPoint, setOutPoint] = React.useState(null);
const [menuAt, setMenuAt] = React.useState(null);
const [timeDraft, setTimeDraft] = React.useState('');
const videoRef = React.useRef(null);
const stageRef = React.useRef(null);
const rootRef = React.useRef(null);
const trackRef = React.useRef(null);
const hoverBase = React.useRef(0);
const preview = React.useRef({ active: false, origin: 0 });
const committedAt = React.useRef(0);
const previewFrame = React.useRef(0);
const pressRef = React.useRef(null);
const hovered = useHoverMark(doc.path);
const hoverRegion =
hovered && hovered.kind === 'video' && Array.isArray(hovered.rect) && hovered.rect.length === 4 ? hovered : null;
React.useEffect(() => {
if (!native) return undefined;
let cancelled = false;
setState({ status: 'loading', url: '', error: '', note: '', retry: 0 });
if (!sessionId) {
setState({ status: 'failed', url: '', error: '', note: '', retry: 0 });
return undefined;
}
readFileInfo(sessionId, doc.path, undefined)
.catch(() => null)
.then((info) => {
if (cancelled) return undefined;
const stamp = info ? '&v=' + encodeURIComponent(String(Math.floor(info.mtimeMs || 0)) + '-' + String(info.size || 0)) : '';
const source = mediaUrl() + '?' + new URLSearchParams({ sessionId, path: doc.path }).toString() + stamp;
setState({ status: 'ready', url: source, error: '', note: '', retry: 0 });
if (!info || info.size > FRAME_PROBE_BYTES) return undefined;
return readBytesFile(sessionId, doc.path, undefined).then((bytes) => {
if (cancelled || !bytes) return;
const detected = probeMp4FrameRate(bytes);
if (detected) setInfo((current) => Object.assign({}, current, { fps: detected }));
});
})
.catch(() => {
});
return () => {
cancelled = true;
};
}, [doc.path, native, sessionId]);
React.useEffect(() => {
if (!state.url) return undefined;
return () => {
const node = videoRef.current;
if (!node) return;
try {
node.pause();
} catch (error) {
}
try {
node.removeAttribute('src');
node.srcObject = null;
node.load();
} catch (error) {
}
};
}, [state.url]);
const seek = store.seek;
const lastSeekStamp = React.useRef(seek && seek.stamp ? seek.stamp : 0);
React.useEffect(() => {
if (!seek || !sameFile(seek.path, doc.path)) return;
if (seek.stamp && seek.stamp <= lastSeekStamp.current) return;
lastSeekStamp.current = seek.stamp || 0;
const node = videoRef.current;
if (!node) return;
if (Math.abs(node.currentTime - seek.time) < 0.05) return;
node.currentTime = Math.max(0, Number(seek.time) || 0);
committedAt.current = Date.now();
setInfo((current) => Object.assign({}, current, { current: node.currentTime }));
}, [seek && seek.stamp, doc.path]);
React.useEffect(() => {
if (focused) return;
const node = videoRef.current;
if (node && !node.paused) node.pause();
}, [focused]);
const video = () => videoRef.current;
const fps = info.fps || 30;
const frame = 1 / fps;
const quantize = (time) => quantizeTime(time, fps);
const duration = info.duration || 0;
const fullSpan = duration || 1;
const minSpan = Math.max(frame * 2, Math.min(1, fullSpan));
const span = Math.min(fullSpan, Number.isFinite(view.span) ? Math.max(minSpan, view.span) : fullSpan);
const zoomed = span < fullSpan - 1e-6;
const viewStart = Math.max(0, Math.min(fullSpan - span, view.start));
const viewEnd = viewStart + span;
const timeToPercent = (time) => ((Math.max(viewStart, Math.min(viewEnd, time)) - viewStart) / span) * 100;
const timeFromClientX = (clientX) => {
const track = trackRef.current;
if (!track) return 0;
const rect = track.getBoundingClientRect();
const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
return viewStart + ratio * span;
};
const zoomAt = (anchorTime, factor) => {
setView(zoomWindow(view.start, span, duration, anchorTime, factor, minSpan));
};
const previewAt = (time) => {
const node = video();
if (!node) return;
if (Date.now() - committedAt.current < 200) return;
if (!preview.current.active) {
preview.current.active = true;
preview.current.origin = info.current;
}
if (previewFrame.current) cancelAnimationFrame(previewFrame.current);
previewFrame.current = requestAnimationFrame(() => {
previewFrame.current = 0;
const target = Math.min(node.duration || 0, Math.max(0, time || 0));
if (Math.abs(node.currentTime - target) < 0.01) return;
node.currentTime = target;
});
};
const cancelPreview = () => {
if (previewFrame.current) {
cancelAnimationFrame(previewFrame.current);
previewFrame.current = 0;
}
};
const endPreview = (restore) => {
cancelPreview();
if (!preview.current.active) return;
preview.current.active = false;
const node = video();
if (restore && node && Math.abs(node.currentTime - preview.current.origin) > 0.01) {
node.currentTime = Math.max(0, preview.current.origin);
}
};
const applySeek = (node, time) => {
const requested = Math.max(0, Number(time) || 0);
const total = Number(node.duration);
const target = Number.isFinite(total) && total > 0 ? Math.min(total, requested) : requested;
if (!node.readyState) {
const once = () => {
node.currentTime = target;
};
node.addEventListener('loadedmetadata', once, { once: true });
return target;
}
node.currentTime = target;
return target;
};
const verifySeek = (node, target, attempt) => {
if (!node) return;
if (Math.abs(node.currentTime - target) <= 0.3) return;
if (attempt >= 3) {
const seekable = node.seekable && node.seekable.length ? node.seekable.end(0) : 0;
devlog('seek-failed', [
'target=' + formatTime(target),
'current=' + formatTime(node.currentTime),
'ready=' + String(node.readyState),
'seekable=' + formatTime(seekable),
]);
flashLong(t('这次没能跳到那个位置，再点一次试试'));
return;
}
node.currentTime = target;
window.setTimeout(() => verifySeek(node, target, attempt + 1), 300 * (attempt + 1));
};
const nudgeFrame = (node) => {
if (!node || typeof node.requestVideoFrameCallback !== 'function') return;
let presented = false;
try {
node.requestVideoFrameCallback(() => {
presented = true;
});
} catch (error) {
return;
}
window.setTimeout(() => {
if (presented) return;
const current = video();
if (!current || current !== node) return;
const wasPaused = current.paused;
if (!wasPaused) return;
const started = current.play();
const stop = () => {
current.pause();
};
if (started && typeof started.then === 'function') started.then(stop).catch(() => {});
else stop();
}, 220);
};
const seekTo = (time) => {
const node = video();
if (!node) return;
endPreview(false);
const target = applySeek(node, time);
committedAt.current = Date.now();
setInfo((current) => Object.assign({}, current, { current: target }));
window.setTimeout(() => verifySeek(node, target, 0), 250);
nudgeFrame(node);
hoverBase.current = target;
};
React.useEffect(() => {
if (!hovered || hovered.kind !== 'video' || !hovered.focus) return;
const at = Number(hovered.start);
if (!Number.isFinite(at)) return;
seekTo(at);
}, [hovered && hovered.id, state.status]);
const play = () => {
const node = video();
if (!node) return;
if (node.paused) node.play().catch(() => {});
else node.pause();
};
const step = (frames) => {
const node = video();
if (!node) return;
node.pause();
seekTo(Math.min(node.duration || 0, Math.max(0, node.currentTime + frames * frame)));
};
const cycleRate = () => {
const node = video();
if (!node) return;
const rates = [1, 1.5, 2, 0.5];
const next = rates[(rates.indexOf(info.rate) + 1) % rates.length];
node.playbackRate = next;
setInfo((current) => Object.assign({}, current, { rate: next }));
};
const addClip = (start, end, rect) => {
const from = Math.round(Math.min(start, end) * 10) / 10;
const to = Math.round(Math.max(start, end) * 10) / 10;
const created = { kind: 'video', path: doc.path, start: from, end: to };
if (Array.isArray(rect)) created.rect = rect;
addMark(created);
flash(t('已标注 {from}–{to}', { from: formatTime(from), to: formatTime(to) }));
};
const hasIn = inPoint !== null;
const hasOut = outPoint !== null;
const hasRange = clipAction(inPoint, outPoint, fps).kind === 'range';
const putIn = (time) => {
const next = quantize(time);
setInPoint(next);
if (hasOut && next >= outPoint) setOutPoint(null);
};
const putOut = (time) => {
const next = quantize(time);
setOutPoint(next);
if (hasIn && next <= inPoint) setInPoint(null);
};
const action = clipAction(inPoint, outPoint, fps);
const markButton = () => {
if (action.kind === 'now') {
addClip(info.current, info.current);
return;
}
addClip(action.start, action.end);
};
const markLabel = action.label;
const onTrackDown = (event) => {
if (event.button !== 0) return;
if (!duration) {
flash(t('视频时长还没读取出来，稍等一下再点'));
return;
}
const element = video();
if (element && element.readyState >= 1 && element.seekable && element.seekable.length === 0) {
flash(t('视频还在准备，稍等一下再点'));
}
event.preventDefault();
setMenuAt(null);
cancelPreview();
const time = timeFromClientX(event.clientX);
seekTo(time);
pressRef.current = { clientX: event.clientX, time };
setDrag({ from: time, to: time, moved: false });
if (event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId);
};
const onTrackMove = (event) => {
if (menuAt) return;
const time = timeFromClientX(event.clientX);
if (drag) {
const moved = drag.moved || Math.abs(event.clientX - (pressRef.current ? pressRef.current.clientX : event.clientX)) > 4;
setDrag({ from: drag.from, to: time, moved });
if (moved && !info.playing) previewAt(time);
return;
}
if (info.playing) return;
if (hover === null) hoverBase.current = info.current;
setHover(time);
previewAt(time);
};
const onTrackUp = (event) => {
if (event.button !== 0) return;
if (!drag) return;
const time = timeFromClientX(event.clientX);
const start = Math.min(drag.from, time);
const end = Math.max(drag.from, time);
const moved = drag.moved || Math.abs(event.clientX - (pressRef.current ? pressRef.current.clientX : event.clientX)) > 4;
setDrag(null);
pressRef.current = null;
endPreview(false);
if (!moved) {
seekTo(time);
setHover(null);
return;
}
addClip(start, end);
seekTo(time);
setHover(null);
};
const onTrackLeave = () => {
if (drag) return;
if (hover === null) return;
setHover(null);
endPreview(true);
};
const wheelRef = React.useRef(null);
wheelRef.current = (event) => {
if (!duration) return;
if (event.altKey) {
event.preventDefault();
const anchorTime = timeFromClientX(event.clientX);
zoomAt(anchorTime, event.deltaY < 0 ? 1 / 1.4 : 1.4);
return;
}
if (event.shiftKey) {
if (!Number.isFinite(span) || span >= fullSpan - 1e-6) return;
event.preventDefault();
const step = (event.deltaY !== 0 ? Math.sign(event.deltaY) : 0) * span * 0.12;
if (!step) return;
setView({ start: Math.max(0, Math.min(fullSpan - span, viewStart + step)), span });
}
};
React.useEffect(() => {
const node = trackRef.current;
if (!node) return undefined;
const handler = (event) => {
if (wheelRef.current) wheelRef.current(event);
};
node.addEventListener('wheel', handler, { passive: false });
return () => node.removeEventListener('wheel', handler);
}, [state.status]);
const onTrackMenu = (event) => {
if (!duration) return;
event.preventDefault();
const root = rootRef.current;
const rect = root ? root.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
const localX = event.clientX - rect.left;
const localY = event.clientY - rect.top;
const width = 220;
const height = 148;
const left = Math.max(8, Math.min(rect.width - width - 8, localX - 24));
const top = localY + height + 12 > rect.height ? Math.max(8, localY - height) : localY + 6;
setMenuAt({ x: left, y: top });
};
const onStageDown = (event) => {
if (event.button !== 0) return;
if (!boxing) return;
const node = video();
if (!node) return;
node.pause();
const rect = node.getBoundingClientRect();
const point = {
x: (event.clientX - rect.left) / Math.max(1, rect.width),
y: (event.clientY - rect.top) / Math.max(1, rect.height),
};
setMarquee({ x0: point.x, y0: point.y, x1: point.x, y1: point.y });
if (event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId);
};
const onStageMove = (event) => {
if (!marquee) return;
const node = video();
if (!node) return;
const rect = node.getBoundingClientRect();
const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / Math.max(1, rect.height)));
setMarquee({ x0: marquee.x0, y0: marquee.y0, x1: x, y1: y });
};
const onStageUp = () => {
if (!marquee) return;
const x = Math.min(marquee.x0, marquee.x1);
const y = Math.min(marquee.y0, marquee.y1);
const w = Math.abs(marquee.x1 - marquee.x0);
const h = Math.abs(marquee.y1 - marquee.y0);
setMarquee(null);
if (w < 0.02 || h < 0.02) return;
addClip(
info.current,
info.current,
[Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000, Math.round(w * 1000) / 1000, Math.round(h * 1000) / 1000],
);
setBoxing(false);
};
React.useEffect(() => {
if (!menuAt) return undefined;
const onDown = (event) => {
const target = event.target;
if (target && typeof target.closest === 'function' && target.closest('.dshcv-videomenu')) return;
setMenuAt(null);
};
window.addEventListener('pointerdown', onDown, true);
return () => window.removeEventListener('pointerdown', onDown, true);
}, [menuAt]);
React.useEffect(() => {
const onKey = (event) => {
if (!ownsKeyboard(event, rootRef.current)) return;
if (event.key === ' ') {
event.preventDefault();
play();
return;
}
if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
event.preventDefault();
step(event.key === 'ArrowRight' ? 1 : -1);
return;
}
if (event.key === 'i' || event.key === 'I') {
event.preventDefault();
putIn(info.current);
return;
}
if (event.key === 'o' || event.key === 'O') {
event.preventDefault();
putOut(info.current);
return;
}
if (event.key === 'Escape' && menuAt) setMenuAt(null);
};
window.addEventListener('keydown', onKey, true);
return () => window.removeEventListener('keydown', onKey, true);
}, [info.current, info.duration, info.playing, menuAt, inPoint, outPoint, span, viewStart]);
const externalButton = h(
'button',
{
type: 'button',
className: 'dshcv-btn',
style: { marginTop: '10px' },
onClick: () => {
setState((current) => Object.assign({}, current, { note: t('正在打开系统播放器…') }));
openExternally(sessionId, doc.path).then((ok) => {
setState((current) => Object.assign({}, current, { note: ok ? t('已交给系统播放器') : t('没能调起播放器，可以手动从文件夹打开') }));
});
},
},
t('用系统播放器打开'),
);
const quiet = (message) => (message ? h('div', { style: { marginTop: '6px', fontSize: '12px', opacity: '.75' } }, message) : null);
if (state.status === 'unsupported') {
return h(
'div',
{ className: 'dshcv-empty' },
h('div', null, t('这个视频浏览器放不了')),
h('div', null, t('.{ext} 这类格式需要先转成 mp4，或用系统播放器打开。', { ext: videoExtOf(doc.path) })),
quiet(state.note),
externalButton,
);
}
if (state.status === 'failed') {
return h(
'div',
{ className: 'dshcv-empty' },
h('div', null, t('这个视频没能打开')),
h('div', null, t('可能是缺少这种编码的解码器；换成 mp4（H.264）通常就能放，也可以用系统播放器打开。')),
quiet(state.note),
externalButton,
);
}
if (state.status !== 'ready') {
return h('div', { className: 'dshcv-empty' }, h('div', null, t('加载中…')));
}
const ratio = duration ? Math.min(1, info.current / duration) : 0;
const headPercent = timeToPercent(info.current);
const bandFrom = drag && drag.moved ? timeToPercent(Math.min(drag.from, drag.to)) : 0;
const bandTo = drag && drag.moved ? timeToPercent(Math.max(drag.from, drag.to)) : 0;
const ticks = [];
if (zoomed) {
const frameTicks = span <= 1.5;
const stepSize = frameTicks ? frame : Math.max(0.5, Math.round(span / 10 / 0.5) * 0.5);
const first = Math.ceil(viewStart / stepSize) * stepSize;
for (let time = first; time <= viewEnd + 1e-6; time += stepSize) {
ticks.push({ time, major: !frameTicks ? Math.abs(time - Math.round(time)) < 1e-6 : Math.abs(time - Math.round(time)) < 1e-6 });
}
}
return h(
'div',
{ ref: rootRef, className: 'dshcv-video' },
h(
'div',
{
ref: stageRef,
className: 'dshcv-videostage',
'data-boxing': boxing ? '1' : '0',
onPointerDown: onStageDown,
onPointerMove: onStageMove,
onPointerUp: onStageUp,
},
h('video', {
ref: videoRef,
src: state.retry ? state.url + '&r=' + state.retry : state.url,
playsInline: true,
preload: 'metadata',
onError: (event) => {
const mediaError = event.currentTarget && event.currentTarget.error;
const code = mediaError && mediaError.code;
if (code === 1) return;
if ((state.retry || 0) < 1) {
devlog('video-retry', ['code=' + String(code || 0), doc.path]);
setState((current) => Object.assign({}, current, { retry: (current.retry || 0) + 1 }));
return;
}
devlog('video-error', ['code=' + String(code || 0), doc.path]);
setState({ status: 'failed', url: '', error: '', note: '', retry: 0 });
},
onLoadedMetadata: (event) => {
const node = event.currentTarget;
setInfo((current) => Object.assign({}, current, { duration: Number(node.duration) || 0 }));
if (typeof node.requestVideoFrameCallback !== 'function') return;
let first = null;
let count = 0;
const sample = (now, meta) => {
if (!first) first = { media: Number(meta.mediaTime) || 0, frames: Number(meta.presentedFrames) || 0 };
count += 1;
const elapsed = (Number(meta.mediaTime) || 0) - first.media;
const presented = (Number(meta.presentedFrames) || 0) - first.frames;
if (elapsed >= 0.8 && presented > 4) {
const measured = snapFrameRate(presented / elapsed);
if (measured) setInfo((current) => Object.assign({}, current, { fps: measured }));
return;
}
if (count < 240) node.requestVideoFrameCallback(sample);
};
node.requestVideoFrameCallback(sample);
},
onTimeUpdate: (event) => {
if (preview.current.active) return;
const node = event.currentTarget;
setInfo((current) => Object.assign({}, current, { current: node.currentTime }));
},
onPlay: () => setInfo((current) => Object.assign({}, current, { playing: true })),
onPause: () => setInfo((current) => Object.assign({}, current, { playing: false })),
onClick: play,
}),
hoverRegion && !marquee
? h('div', {
className: 'dshcv-regionbox',
title: t('标注区域 {time}', { time: formatTime(hoverRegion.start) }),
style: {
left: hoverRegion.rect[0] * 100 + '%',
top: hoverRegion.rect[1] * 100 + '%',
width: hoverRegion.rect[2] * 100 + '%',
height: hoverRegion.rect[3] * 100 + '%',
},
})
: null,
marquee
? h('div', {
className: 'dshcv-marquee',
style: {
left: Math.min(marquee.x0, marquee.x1) * 100 + '%',
top: Math.min(marquee.y0, marquee.y1) * 100 + '%',
width: Math.abs(marquee.x1 - marquee.x0) * 100 + '%',
height: Math.abs(marquee.y1 - marquee.y0) * 100 + '%',
},
})
: null,
),
h(
'div',
{ className: 'dshcv-videobar' },
viewerButton( { 'data-kind': 'primary', onClick: play }, info.playing ? '暂停' : '播放'),
viewerButton( { 'data-kind': 'quiet', title: t('后退一帧（←）'), onClick: () => step(-1) }, '−1f'),
viewerButton( { 'data-kind': 'quiet', title: t('前进一帧（→）'), onClick: () => step(1) }, '+1f'),
viewerButton( { 'data-kind': 'quiet', title: t('播放速度'), onClick: cycleRate }, info.rate + '×'),
h('input', {
type: 'text',
className: 'dshcv-timeinput',
inputMode: 'decimal',
spellCheck: false,
value: timeDraft,
title: t('输入时间后回车跳转：12.4 / 01:23.4 / 01:02:03.5'),
placeholder: formatTime(info.current),
'aria-label': t('跳转到指定时间'),
onFocus: () => setTimeDraft(formatTime(info.current)),
onChange: (event) => setTimeDraft(event.target.value),
onBlur: () => setTimeDraft(''),
onKeyDown: (event) => {
if (event.key === 'Escape') {
setTimeDraft('');
event.currentTarget.blur();
return;
}
if (event.key !== 'Enter') return;
event.preventDefault();
const target = parseTime(timeDraft);
if (!Number.isFinite(target)) {
flash(t('时间格式不对：试试 12.4、01:23.4 或 01:02:03.5'));
return;
}
if (duration && target > duration + 0.05) {
flash(t('超出片长：最长 {time}', { time: formatTime(duration) }));
return;
}
seekTo(target);
setTimeDraft('');
event.currentTarget.blur();
},
}),
h('span', { className: 'dshcv-videotime' }, '/ ' + formatTime(duration)),
(() => {
const typed = parseTime(timeDraft);
if (!Number.isFinite(typed)) return null;
if (Math.abs(typed - info.current) <= frame / 2) return null;
if (duration && typed > duration + 0.05) return null;
return h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': 'primary',
title: t('跳转到 {time}', { time: formatTime(typed) }),
'aria-label': t('跳转到 {time}', { time: formatTime(typed) }),
onPointerDown: (event) => {
event.preventDefault();
seekTo(typed);
setTimeDraft('');
},
},
t('跳转'),
);
})(),
h('span', { style: { flex: '1 1 auto' } }),
h(
'button',
{
type: 'button',
className: 'dshcv-toggle dshcv-opt',
'aria-pressed': boxing ? 'true' : 'false',
title: t('在暂停画面上框选一块区域'),
onClick: () => {
const node = video();
if (node) node.pause();
setBoxing((value) => !value);
},
},
t('框选画面'),
),
viewerButton(
{
'data-kind': hasRange ? 'primary' : 'default',
title: hasRange ? t('用入点与出点生成区间标注') : hasIn ? t('在入点处打点') : hasOut ? t('在出点处打点') : t('在当前位置打点'),
onClick: markButton,
},
markLabel,
),
),
h(
'div',
{
ref: trackRef,
className: 'dshcv-track',
'data-zoomed': zoomed ? '1' : '0',
'data-frame': zoomed && span <= 1.5 ? '1' : '0',
onPointerDown: onTrackDown,
onPointerMove: onTrackMove,
onPointerUp: onTrackUp,
onPointerLeave: onTrackLeave,
onContextMenu: onTrackMenu,
},
h('div', { className: 'dshcv-trackfill', style: { width: headPercent + '%' } }),
inPoint !== null ? h('div', { className: 'dshcv-inmark', style: { left: timeToPercent(inPoint) + '%' }, title: t('入点 {time}', { time: formatTime(inPoint) }) }) : null,
outPoint !== null ? h('div', { className: 'dshcv-outmark', style: { left: timeToPercent(outPoint) + '%' }, title: t('出点 {time}', { time: formatTime(outPoint) }) }) : null,
hasRange
? h('div', {
className: 'dshcv-inoutband',
style: { left: timeToPercent(inPoint) + '%', width: timeToPercent(outPoint) - timeToPercent(inPoint) + '%' },
})
: null,
ticks.map((tick) =>
h('div', {
key: 'tick' + tick.time.toFixed(3),
className: 'dshcv-tick' + (tick.major ? ' dshcv-tickmajor' : ''),
style: { left: timeToPercent(tick.time) + '%' },
}),
),
h('div', { className: 'dshcv-trackhead', style: { left: headPercent + '%' } }),
hover !== null && !drag
? h('div', { className: 'dshcv-hoverhead', style: { left: timeToPercent(hover) + '%' } })
: null,
hovered && hovered.kind === 'video'
? h('div', {
className: 'dshcv-markband',
style: {
left: timeToPercent(hovered.start) + '%',
width: Math.max(timeToPercent(hovered.end) - timeToPercent(hovered.start), 0) + '%',
},
})
: null,
hovered && hovered.kind === 'video'
? h('div', { className: 'dshcv-markhead', style: { left: timeToPercent(hovered.start) + '%' } })
: null,
hovered && hovered.kind === 'video' && hovered.end > hovered.start
? h('div', { className: 'dshcv-markhead', style: { left: timeToPercent(hovered.end) + '%' } })
: null,
hover !== null || drag
? h(
'div',
{
className: 'dshcv-tracktip',
style: { left: timeToPercent(drag ? drag.to : hover || 0) + '%' },
},
drag && drag.moved
? formatTime(Math.min(drag.from, drag.to)) +
'–' +
formatTime(Math.max(drag.from, drag.to)) +
' · ' +
Math.abs(drag.to - drag.from).toFixed(1) +
's'
: formatTime(drag ? drag.to : hover || 0),
)
: null,
drag && bandTo > bandFrom
? h('div', {
className: 'dshcv-trackband',
style: { left: bandFrom + '%', width: bandTo - bandFrom + '%' },
})
: null,
),
h(
'div',
{ className: 'dshcv-videohint' },
zoomed
? t('窗口 {from}–{to}（{scale}）· Alt+滚轮 继续缩放或收回', { from: formatTime(viewStart), to: formatTime(viewEnd), scale: span <= 1.5 ? t('帧级') : span.toFixed(1) + 's' })
: t('拖动选段 → 标注区间；单击跳转；右键插入入/出点；Alt+滚轮 放大时间轴'),
),
menuAt
? h(
'div',
{
className: 'dshcv-videomenu',
style: { left: menuAt.x + 'px', top: menuAt.y + 'px' },
},
viewerMenuItem(
() => {
putIn(info.current);
setMenuAt(null);
},
[t('插入入点（{time}）', { time: formatTime(info.current) })],
),
viewerMenuItem(
() => {
putOut(info.current);
setMenuAt(null);
},
[t('插入出点（{time}）', { time: formatTime(info.current) })],
),
h('div', { className: 'dshcv-menurule' }),
viewerMenuItem(
() => {
setInPoint(null);
setOutPoint(null);
setMenuAt(null);
},
[t('清除入出点')],
{ disabled: !hasIn && !hasOut },
),
)
: null,
);
}
const EmbeddedConversationView = (viewProps) => viewProps.renderSlot('conversation.session', { view: 'chat' });
const NoopWidthControls = () => null;
function CanvasPanel(props) {      useVersion();
const ratioKey = 'dsh.canvas.ratio.' + (store.sessionId || 'none');
const [ratio, setRatio] = React.useState(() => {
try {
const saved = parseFloat(localStorage.getItem(ratioKey) || localStorage.getItem('dsh.canvas.ratio') || '');
return saved > 0.2 && saved < 0.8 ? saved : 0.52;
} catch {
return 0.52;
}
});
const [helpOpen, setHelpOpen] = React.useState(false);
const [helpTab, setHelpTab] = React.useState('keys');
const panelRef = React.useRef(null);
const scrolledTabRef = React.useRef('');
const importInputRef = React.useRef(null);
const paneRef = React.useRef(null);
const [railHeight, setRailHeight] = React.useState(() => {
try {
const saved = parseFloat(localStorage.getItem('dsh.canvas.rail') || '');
return saved > 60 ? saved : 0;
} catch {
return 0;
}
});
const railHeightRef = React.useRef(railHeight);
railHeightRef.current = railHeight;
const startRailDrag = (event) => {
event.preventDefault();
const pane = paneRef.current;
if (!pane) return;
const rect = pane.getBoundingClientRect();
const move = (moveEvent) => {
const next = Math.round(Math.min(rect.height * 0.8, Math.max(80, rect.bottom - moveEvent.clientY)));
setRailHeight(next);
};
const up = () => {
window.removeEventListener('pointermove', move);
window.removeEventListener('pointerup', up);
try {
localStorage.setItem('dsh.canvas.rail', String(railHeightRef.current));
} catch {
}
};
window.addEventListener('pointermove', move);
window.addEventListener('pointerup', up);
};
const [toast, setToast] = React.useState('');
const doneCount = store.marks.filter((mark) => mark.done).length;
const [pickerOpen, setPickerOpen] = React.useState(false);
const [closing, setClosing] = React.useState(false);
const reducedMotion = () =>
Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const animateOnMount = React.useMemo(() => {
const reduced = reducedMotion();
const recent = Date.now() - panelReveal.at < 2000;
const play = !reduced && !recent;
if (play) panelReveal.at = Date.now();
return play;
}, []);
const [revealed, setRevealed] = React.useState(() => !animateOnMount);
const [animating, setAnimating] = React.useState(animateOnMount);
React.useEffect(() => {
if (reducedMotion() || revealed) return undefined;
const frame = requestAnimationFrame(() => setRevealed(true));
const timer = setTimeout(() => setAnimating(false), 260);
return () => {
cancelAnimationFrame(frame);
clearTimeout(timer);
};
}, []);
const closePanel = React.useRef(() => {});
closePanel.current = () => {
if (closing) return;
panelReveal.at = 0;
if (reducedMotion()) {
selectPanel(null);
return;
}
setAnimating(true);
setClosing(true);
setRevealed(false);
setTimeout(() => selectPanel(null), 210);
};
const bodyRef = React.useRef(null);
const convRef = React.useRef(null);
const [convBox, setConvBox] = React.useState(null);
const active = store.docs.find((doc) => doc.id === store.activeId) || store.docs[0];
const [paneBox, setPaneBox] = React.useState({ width: 0, height: 0 });
const [menuOpen, setMenuOpen] = React.useState(false);
const sawDocsRef = React.useRef(store.docs.length > 0);
React.useEffect(() => {
const hadDocs = sawDocsRef.current;
sawDocsRef.current = store.docs.length > 0;
if (hadDocs && !store.docs.length && pickerRemember()) {
setMenuOpen(false);
setHelpOpen(false);
setPickerOpen(true);
}
}, [store.docs.length]);
React.useEffect(() => {
if (!store.focusTick) return;
setPickerOpen(false);
setMenuOpen(false);
setHelpOpen(false);
}, [store.focusTick]);
React.useEffect(() => {
const node = panelRef.current;
if (!node) return undefined;
const dismiss = () => {
if (store.focusMark) clearFocusMark();
};
const onKey = (event) => {
if (event.key === 'Escape') dismiss();
};
node.addEventListener('pointerdown', dismiss, true);
node.addEventListener('wheel', dismiss, { capture: true, passive: true });
node.addEventListener('keydown', dismiss, true);
window.addEventListener('keydown', onKey, true);
return () => {
node.removeEventListener('pointerdown', dismiss, true);
node.removeEventListener('wheel', dismiss, true);
node.removeEventListener('keydown', dismiss, true);
window.removeEventListener('keydown', onKey, true);
};
}, []);
React.useEffect(() => {
const node = paneRef.current;
if (!node || typeof ResizeObserver === 'undefined') return undefined;
const measure = () => {
const width = node.clientWidth || 0;
const height = node.clientHeight || 0;
setPaneBox((current) =>
Math.abs(current.width - width) < 2 && Math.abs(current.height - height) < 2
? current
: { width, height },
);
};
measure();
const observer = makeObserver(ResizeObserver, measure);
observer.observe(node);
return () => observer.disconnect();
}, []);
React.useEffect(() => {
if (!menuOpen) return undefined;
const onDown = (event) => {
const target = event.target;
if (target && typeof target.closest === 'function' && target.closest('.dshcv-headmenu, .dshcv-more')) return;
setMenuOpen(false);
};
window.addEventListener('pointerdown', onDown, true);
return () => window.removeEventListener('pointerdown', onDown, true);
}, [menuOpen]);
const splitWanted = splitState().on && Boolean(secondDoc());
const splitReady =
splitWanted &&
(paneBox.width === 0 || paneBox.width >= 600) &&
(paneBox.height === 0 || paneBox.height >= 500);
const splitDir = paneBox.width > 0 && paneBox.width < 860 ? 'column' : splitState().dir;
const focusedPath =
store.splitFocus === 'b'
? (secondDoc() || {}).path || ''
: (store.docs.find((doc) => doc.id === store.activeId) || {}).path || '';
const otherPaneMarks = splitReady
? store.marks.filter((mark) => !mark.done && focusedPath && !sameFile(mark.path, focusedPath)).length
: 0;
React.useEffect(() => {
devlog('panel-mount', ['docs=' + store.docs.length, 'hasFactory=' + (typeof props.renderFactorySlot === 'function')]);
}, []);
React.useEffect(() => {
const element = convRef.current;
if (!element || typeof ResizeObserver !== 'function') return undefined;
const measure = () => {
const height = element.clientHeight;
const width = element.clientWidth;
if (height > 0 && width > 0) setConvBox({ height, width });
};
measure();
const observer = makeObserver(ResizeObserver, measure);
observer.observe(element);
return () => observer.disconnect();
}, []);
React.useEffect(() => {
const onKey = (event) => {
if (!ownsKeyboard(event, panelRef.current)) return;
const ctrl = event.ctrlKey || event.metaKey;
if (ctrl && event.key === 'Tab') {
event.preventDefault();
cycleDoc(event.shiftKey ? -1 : 1);
return;
}
if (event.altKey && event.key === '\\') {
event.preventDefault();
toggleSplit();
return;
}
if (event.altKey && (event.key === '1' || event.key === '2')) {
const state = splitState();
if (!state.on) return;
event.preventDefault();
if (event.key === '2') {
if (state.secondId) mutate({ splitFocus: 'b' });
} else {
mutate({ splitFocus: 'a' });
}
return;
}
if (event.key === 'Escape' && menuOpen) {
event.preventDefault();
setMenuOpen(false);
return;
}
if (event.key === 'Escape' && splitState().on) {
event.preventDefault();
mutate({ split: Object.assign({}, splitState(), { on: false, secondId: null }), splitFocus: 'a' });
return;
}
if (event.altKey && (event.key === 'w' || event.key === 'W')) {
event.preventDefault();
if (store.activeId) closeDoc(store.activeId);
return;
}
if (ctrl && event.key === 'Enter') {
event.preventDefault();
if (!store.marks.length) return;
const result = sendMarks();
setToast(result === 'ok' ? t('已填入输入框') : result === 'copied' ? t('已复制到剪贴板') : t('发送失败'));
setTimeout(() => setToast(''), 2200);
if (autoClearAfterSend()) clearMarks();
return;
}
if (event.key === '?' || (event.shiftKey && event.key === '/')) {
event.preventDefault();
setHelpOpen((value) => !value);
return;
}
if (event.key === 'Escape' && helpOpen) setHelpOpen(false);
};
window.addEventListener('keydown', onKey, true);
return () => window.removeEventListener('keydown', onKey, true);
}, [helpOpen]);
const startDrag = (event) => {
event.preventDefault();
const host = bodyRef.current;
if (!host) return;
const rect = host.getBoundingClientRect();
const SPLIT = 9;
const MIN_CONVERSATION = 320;
const maxRatio = Math.max(0.25, Math.min(0.8, (rect.width - MIN_CONVERSATION - SPLIT) / rect.width));
const move = (moveEvent) => {
const raw = (moveEvent.clientX - rect.left) / rect.width;
const next = Math.min(maxRatio, Math.max(0.2, raw));
setRatio(next);
};
const up = () => {
window.removeEventListener('pointermove', move);
window.removeEventListener('pointerup', up);
setRatio((current) => {
try {
localStorage.setItem(ratioKey, String(current));
} catch {
}
return current;
});
};
window.addEventListener('pointermove', move);
window.addEventListener('pointerup', up);
};
const send = () => {
const result = sendMarks();
setToast(result === 'ok' ? t('已填入输入框') : result === 'copied' ? t('已复制到剪贴板') : t('没有可发送的标注'));
setTimeout(() => setToast(''), 2200);
};
let conversation = null;
if (props.renderFactorySlot) {
try {
conversation = props.renderFactorySlot(
'conversation.content',
{
variant: 'embedded',
phase: 'active',
hero: false,
...(typeof props.openWorkspace === 'function' ? { onWorkspaceSelected: props.openWorkspace } : {}),
},
{ slots: { views: EmbeddedConversationView, widthControls: NoopWidthControls } },
);
} catch (error) {
devlog('conversation-failed', [String((error && error.message) || error)]);
conversation = null;
}
}
if (!conversation) conversation = h('div', { className: 'dshcv-empty' }, h('div', null, t('此窗口不支持嵌入对话')));
return h(
'div',
{ className: 'dshcv-root', ref: panelRef },
h(Styles, { panel: true }),
h(
'div',
{ className: 'dshcv-head' },
h('span', { className: 'dshcv-title' }, t('画布')),
h('span', { className: 'dshcv-path' }, active ? active.path : t('未打开交付物')),
h('span', { className: 'dshcv-spacer' }),
viewerButton(
{
className: 'dshcv-btn dshcv-more',
title: t('更多操作'),
'aria-haspopup': 'menu',
'aria-expanded': menuOpen ? 'true' : 'false',
'data-active': menuOpen ? '1' : '0',
onClick: () => setMenuOpen((value) => !value),
},
'⋯',
),
menuOpen
? h(
'div',
{ className: 'dshcv-headmenu', role: 'menu' },
viewerMenuItem(
() => {
setMenuOpen(false);
setPickerOpen(true);
},
[t('打开工作区文件'), h('span', { className: 'dshcv-menukey' }, '')],
{ role: 'menuitem' },
),
store.marks.length
? viewerMenuItem(
() => {
setMenuOpen(false);
send();
},
[t('发送标注 ({count})', { count: pendingMarks().length })],
{ role: 'menuitem' },
)
: null,
store.marks.length
? viewerMenuItem(
() => {
setMenuOpen(false);
exportMarks();
},
[t('导出标注 JSON')],
{ role: 'menuitem' },
)
: null,
viewerMenuItem(
() => {
setMenuOpen(false);
if (importInputRef.current) importInputRef.current.click();
},
[t('导入标注 JSON')],
{ role: 'menuitem' },
),
store.marks.length
? viewerMenuItem(
() => {
setMenuOpen(false);
setFollowHover(!followHover.on);
},
[t('{state}悬停跟随', { state: followHover.on ? t('关闭') : t('开启') })],
{ role: 'menuitem' },
)
: null,
store.marks.length
? viewerMenuItem(
() => {
setMenuOpen(false);
clearMarks();
},
[t('清空标注')],
{ role: 'menuitem' },
)
: null,
h('div', { className: 'dshcv-menurule' }),
viewerMenuItem(
() => {
setMenuOpen(false);
setHelpOpen(true);
},
[t('帮助与键位')],
{ role: 'menuitem' },
),
viewerMenuItem(
() => {
setMenuOpen(false);
closePanel.current();
},
[t('回到对话')],
{ role: 'menuitem' },
),
)
: null,
viewerButton( { onClick: () => setPickerOpen(!pickerOpen) }, t('打开')),
store.marks.length
? h(
'button',
{
type: 'button',
className: 'dshcv-toggle dshcv-opt',
'aria-pressed': followHover.on ? 'true' : 'false',
title: t('悬停标注时自动滚动到对应内容'),
onClick: () => setFollowHover(!followHover.on),
},
t('跟随'),
)
: null,
store.marks.length
? viewerButton(
{
'data-kind': 'primary',
onClick: send,
title:
doneCount
? t('已处理 {count} 条不参与发送', { count: doneCount })
: otherPaneMarks > 0
? t('把两个窗格的标注一起发送（其中 {count} 条来自另一窗格）', { count: otherPaneMarks })
: t('把全部标注发送到对话框'),
},
t('发送标注 ({count})', { count: pendingMarks().length }),
otherPaneMarks > 0
? h(
'span',
{
className: 'dshcv-opt',
style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '11px' },
title: t('并排时另一个窗格里的标注会一起发送'),
},
t('另有 {count} 条在另一侧', { count: otherPaneMarks }),
)
: null,
)
: null,
store.marks.length
? viewerButton( { 'data-kind': 'quiet', onClick: clearMarks }, '清空')
: null,
store.marks.length
? viewerButton(
{ className: 'dshcv-btn dshcv-opt', 'data-kind': 'quiet', title: t('导出标注为 JSON'), onClick: () => exportMarks() },
t('导出'),
)
: null,
viewerButton(
{
className: 'dshcv-btn dshcv-opt',
'data-kind': 'quiet',
title: t('导入标注 JSON（相同位置复用原编号）'),
onClick: () => {
if (importInputRef.current) importInputRef.current.click();
},
},
t('导入'),
),
h('input', {
ref: importInputRef,
type: 'file',
accept: 'application/json,.json',
style: { display: 'none' },
onChange: async (event) => {
const picked = event.target.files && event.target.files[0];
event.target.value = '';
if (!picked) return;
try {
const result = await importMarks(picked);
setToast(result.ok ? t('已导入 {added} 条{updated}', { added: result.added, updated: result.updated ? t('，更新 {count} 条', { count: result.updated }) : '' }) : result.reason);
} catch (error) {
setToast('导入失败：' + errText(error));
}
},
}),
store.marks.length
? h(
'button',
{
type: 'button',
className: 'dshcv-toggle dshcv-opt',
'aria-pressed': sendPrefs.autoClear ? 'true' : 'false',
title: t('发送标注后自动清空列表（Ctrl+Enter 也能发送）'),
onClick: toggleAutoClear,
},
t('发后清空'),
)
: null,
viewerButton( { onClick: () => closePanel.current() }, t('回到对话')),
),
h(
'div',
{ className: 'dshcv-body', ref: bodyRef },
h(
'div',
{
className:
'dshcv-pane' +
(animateOnMount ? ' dshcv-reveal' : '') +
(closing ? ' dshcv-closing' : '') +
(animating ? ' dshcv-animating' : ''),
ref: paneRef,
style: {
flex: '0 0 ' + (revealed ? Math.round(ratio * 1000) / 10 : 0) + '%',
minWidth: 0,
},
},
store.storageIssue
? h(
'div',
{ className: 'dshcv-notice', key: 'storage-issue', role: 'status' },
h('span', null, store.storageIssue),
viewerButton(
{
'data-kind': 'quiet',
onClick: () => mutate({ storageIssue: '' }),
},
t('知道了'),
),
)
: null,
store.docs.length
? h(
'div',
{ className: 'dshcv-docs' },
h('span', { className: 'dshcv-doccount', title: t('已打开 {count} 个交付物', { count: store.docs.length }), 'aria-hidden': 'true' }, String(store.docs.length)),
h(
'div',
{ className: 'dshcv-doctabs', role: 'tablist', 'aria-label': t('已打开的交付物') },
store.docs.map((doc) =>
h(
'div',
{
key: doc.id,
className: 'dshcv-dtab',
'data-active': doc.id === (active && active.id) ? '1' : '0',
'data-second': splitState().on && doc.id === splitState().secondId ? '1' : '0',
},
h(
'button',
{
type: 'button',
className: 'dshcv-dtab-label',
role: 'tab',
'aria-selected': doc.id === (active && active.id) ? 'true' : 'false',
title: doc.path,
onClick: () => focusDoc(doc),
ref: (node) => {
if (!node || typeof node.scrollIntoView !== 'function') return;
if (doc.id !== (active && active.id)) return;
if (scrolledTabRef.current === doc.id) return;
scrolledTabRef.current = doc.id;
try {
node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
} catch {
node.scrollIntoView(false);
}
},
},
basename(doc.path),
),
splitState().on && doc.id === splitState().secondId
? h('span', { className: 'dshcv-dtab-badge', title: t('在第二窗格') }, '2')
: null,
viewerButton(
{
className: 'dshcv-dtab-x',
title: t('关闭该交付物'),
'aria-label': t('关闭 {name}', { name: basename(doc.path) }),
onClick: () => closeDoc(doc.id),
},
'×',
),
),
),
),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': splitState().on ? 'primary' : 'default',
'aria-pressed': splitState().on ? 'true' : 'false',
title: t('并排对比（Alt+\\\\\\\\）'),
style: { marginLeft: 'auto' },
onClick: toggleSplit,
},
'⧉',
),
splitReady
? viewerButton(
{
'data-kind': 'quiet',
title: splitDir === 'column' ? t('改为左右并排') : t('改为上下并排'),
onClick: () => setSplit({ dir: splitDir === 'column' ? 'row' : 'column' }),
},
splitDir === 'column' ? '↕' : '↔',
)
: null,
)
: null,
pickerOpen
? h(FilePicker, {
sessionId: store.sessionId,
onOpen: (path) => openDoc({ path }),
onClose: () => setPickerOpen(false),
})
: active
? h(
'div',
{
className: 'dshcv-slots',
'data-dir': splitDir,
'data-split': splitReady ? '1' : '0',
},
h(
'div',
{
key: 'a',
className: 'dshcv-slot',
'data-active': splitReady && store.splitFocus === 'b' ? '0' : '1',
onMouseDown: () => {
if (splitReady && store.splitFocus !== 'a') mutate({ splitFocus: 'a' });
},
style:
splitReady
? { flex: '0 0 ' + Math.round(splitState().ratio * 1000) / 10 + '%' }
: { flex: '1 1 0' },
},
viewerFor(active),
),
splitReady
? h(SplitDivider, { key: 'divider', dir: splitState().dir })
: null,
splitReady
? h(
'div',
{
key: 'b',
className: 'dshcv-slot',
'data-active': store.splitFocus === 'b' ? '1' : '0',
onMouseDown: () => {
if (store.splitFocus !== 'b') mutate({ splitFocus: 'b' });
},
style: { flex: '1 1 0' },
},
viewerFor(secondDoc()),
)
: null,
)
: h(
'div',
{ className: 'dshcv-guide' },
h(
'div',
{ className: 'dshcv-guidehead' },
h('div', { className: 'dshcv-guidetitle' }, t('画布 · 还没有打开交付物')),
h(
'div',
{ className: 'dshcv-guidesub' },
t('在这里预览文件并逐处标注；每条标注自动编号，可一次性写回对话。'),
),
),
h(
'div',
{ className: 'dshcv-guideactions' },
viewerButton(
{ 'data-kind': 'primary', onClick: () => setPickerOpen(true)  },
t('打开工作区文件'),
),
h(
'span',
{ className: 'dshcv-guidehint' },
store.sessionId
? t('或让模型调用 canvas 工具，打开的文件会自动出现在这里')
: t('等待会话连接后即可打开文件…'),
),
),
h(
'ol',
{ className: 'dshcv-steps' },
h('li', null, h('b', null, t('打开')), t('　点左上「打开工作区文件」，或由模型工具打开；同一文件只保留一个标签。')),
h(
'li',
null,
h('b', null, t('选取')),
t('　文本划选行、HTML 点选元素、图片框选区域、表格点选单元格、三维点选三角面、DXF 点选图元、PSD 点取样像素。'),
),
h(
'li',
null,
h('b', null, t('发送')),
t('　在下方标注里写意见 → 点「发送标注」，按编号写入输入框；「清空」从 1 重新编号。'),
),
),
h(
'div',
{ className: 'dshcv-guidefoot' },
h('span', { className: 'dshcv-guidesec' }, t('支持')),
h(
'span',
{ className: 'dshcv-tags' },
['md', 'txt', 'html', 'svg', 'png/jpg', 'pdf', 'docx', 'xlsx', 'pptx', 'csv', 'stl/obj/ply', '3mf/glb', 'dxf', 'psd', 'sketch'].map((tag) =>
h('span', { key: tag, className: 'dshcv-tag' }, tag),
),
),
),
h(
'div',
{ className: 'dshcv-guidefoot' },
h('span', { className: 'dshcv-guidesec' }, t('快捷键')),
h(
'span',
{ className: 'dshcv-tags' },
[t('Alt+S 暂停/继续'), t('Alt+A/D 逐帧'), t('Ctrl+F 搜索'), t('? 全部键位')].map((tag) =>
h('span', { key: tag, className: 'dshcv-tag' }, tag),
),
),
),
),
store.marks.length
? h('div', {
className: 'dshcv-hsplit',
title: t('拖动调整标注区高度（双击复位）'),
onPointerDown: startRailDrag,
onDoubleClick: () => {
setRailHeight(0);
try {
localStorage.removeItem('dsh.canvas.rail');
} catch {
}
},
})
: null,
h(MarksRail, {
style: railHeight ? { flex: '0 0 ' + railHeight + 'px', maxHeight: 'none' } : undefined,
}),
),
h('div', { className: 'dshcv-split', onPointerDown: startDrag, title: t('拖动调整宽度') }),
h(
'div',
{ className: 'dshcv-conv', ref: convRef },
h(
React.Suspense,
{ fallback: h('div', { className: 'dshcv-empty' }, t('对话加载中…')) },
h(
'div',
{
className: 'dshcv-convfill',
style: convBox ? { width: convBox.width + 'px', height: convBox.height + 'px' } : undefined,
},
conversation,
),
),
),
),
store.flash ? h('div', { className: 'dshcv-toast' }, store.flash) : null,
toast ? h('div', { className: 'dshcv-toast dshcv-toast-2' }, toast) : null,
helpOpen
? h(
React.Fragment,
{ key: 'help-layer' },
h('div', {
className: 'dshcv-helpbackdrop',
key: 'help-backdrop',
onClick: () => setHelpOpen(false),
}),
h(
'div',
{
className: 'dshcv-help',
key: 'help',
role: 'dialog',
'aria-label': helpTab === 'settings' ? t('帮助：设置') : t('帮助：快捷键'),
'aria-modal': 'true',
},
h(
'div',
{ className: 'dshcv-helphead' },
h('span', null, helpTab === 'settings' ? t('帮助 · 设置') : t('帮助 · 快捷键')),
viewerButton(
{
'data-kind': 'quiet',
title: t('关闭帮助（Esc 或 ?）'),
'aria-label': t('关闭帮助'),
onClick: () => setHelpOpen(false),
},
t('关闭'),
),
),
h(
'div',
{ className: 'dshcv-tabs', role: 'tablist', 'aria-label': t('帮助内容') },
h(
'button',
{
type: 'button',
className: 'dshcv-tab',
role: 'tab',
id: 'dshcv-help-tab-keys',
'aria-selected': helpTab === 'keys' ? 'true' : 'false',
'aria-controls': 'dshcv-help-panel-keys',
tabIndex: helpTab === 'keys' ? 0 : -1,
onClick: () => setHelpTab('keys'),
onKeyDown: (event) => moveHelpTab(event, helpTab, setHelpTab),
},
t('快捷键'),
),
h(
'button',
{
type: 'button',
className: 'dshcv-tab',
role: 'tab',
id: 'dshcv-help-tab-settings',
'aria-selected': helpTab === 'settings' ? 'true' : 'false',
'aria-controls': 'dshcv-help-panel-settings',
tabIndex: helpTab === 'settings' ? 0 : -1,
onClick: () => setHelpTab('settings'),
onKeyDown: (event) => moveHelpTab(event, helpTab, setHelpTab),
},
t('设置'),
),
),
h(
'div',
{
className: 'dshcv-helppanel',
role: 'tabpanel',
id: 'dshcv-help-panel-keys',
'aria-labelledby': 'dshcv-help-tab-keys',
hidden: helpTab !== 'keys',
},
[
['Alt+S', t('暂停 / 继续（单手，悬停面板即可）')],
['Alt+A / Alt+D', t('后退 / 前进一帧（Shift 为 100ms）')],
['← →', t('逐帧步进（备用，Shift 为 100ms）')],
['F', t('复位取景（Shift+F 也复位视角）')],
['1-7', t('前 / 后 / 右 / 左 / 顶 / 底 / 等轴测')],
['Ctrl+Tab', t('切换标签（加 Shift 反向）')],
['Alt+W', t('关闭当前标签')],
['Alt+\\', t('并排对比（再按一次收起）')],
['Alt+1 / Alt+2', t('在并排的两个窗格里切换焦点')],
['Esc', t('并排时先退出并排')],
['?', t('显示 / 隐藏本帮助')],
].map(([key, label]) => h('div', { key }, h('kbd', null, key), label)),
),
h(
'div',
{
className: 'dshcv-helppanel',
role: 'tabpanel',
id: 'dshcv-help-panel-settings',
'aria-labelledby': 'dshcv-help-tab-settings',
hidden: helpTab !== 'settings',
},
settingRow(
t('打开方式'),
t('新产物自动打开'),
autoOpenNew(),
() => setAutoOpenNew(!autoOpenNew()),
t('模型产出新文件时切到画布并选中它；关闭后提示词也会改为不主动打开。同一开关也出现在插件配置里{memory}', {
memory: openPrefs.persisted === 'memory' ? t('（当前配置不可写，仅本次运行有效）') : '',
}),
),
settingRow(t('打开方式'), t('记住路径'), pickerRemember(), togglePickerRemember, t('文件选择器下次回到上次目录')),
settingRow(t('标注'), t('发送后清空'), autoClearAfterSend(), toggleAutoClear, t('发送标注后清空列表')),
settingRow(t('标注'), t('悬停高亮'), followHoverOn(), () => setFollowHover(!followHoverOn()), t('悬停标注行时高亮画布中的位置')),
settingRow(t('预览'), t('注入标注脚本'), injectScriptAllowed(), toggleInjectScript, t('HTML 预览内是否运行点选脚本')),
settingRow(t('诊断'), t('渲染调试计数'), debugRender(), toggleDebugRender, t('显示三角形 / 绘制计数')),
h(
'div',
{ style: { marginTop: '10px', display: 'flex', gap: '8px' } },
viewerButton(
{ onClick: () => copyDiagnostics(setFlash) },
t('复制诊断信息'),
),
viewerButton(
{ 'data-kind': 'quiet', onClick: () => setHelpTab('keys') },
t('看快捷键'),
),
),
),
),
)
: null,
);
}
const moveHelpTab = (event, current, select) => {
const order = ['keys', 'settings'];
const at = order.indexOf(current);
let next = null;
if (event.key === 'ArrowRight') next = order[(at + 1) % order.length];
else if (event.key === 'ArrowLeft') next = order[(at - 1 + order.length) % order.length];
else if (event.key === 'Home') next = order[0];
else if (event.key === 'End') next = order[order.length - 1];
if (!next || next === current) return;
event.preventDefault();
select(next);
const node =
typeof document !== 'undefined' && document.getElementById
? document.getElementById('dshcv-help-tab-' + next)
: null;
if (node && typeof node.focus === 'function') node.focus();
};
const settingRow = (group, label, value, onToggle, hint) =>
h(
'div',
{ className: 'dshcv-settingrow', title: hint },
h('kbd', null, group),
h(
'button',
{
type: 'button',
className: 'dshcv-toggle',
'aria-pressed': value ? 'true' : 'false',
title: hint,
onClick: onToggle,
},
label,
),
h('span', { className: 'dshcv-settinghint' }, value ? t('开') : t('关')),
);
const copyDiagnostics = (flash) => {
let text = '';
try {
text = JSON.stringify(resourceReport(), null, 2);
} catch (error) {
text = 'resourceReport failed: ' + (error && error.message ? error.message : String(error));
}
const files = [];
if (files.length >= 0) {
}
try {
if (navigator.clipboard && navigator.clipboard.writeText) {
navigator.clipboard.writeText(text).then(
() => flash(t('诊断信息已复制')),
() => fallbackCopy(text, flash),
);
return;
}
} catch {
}
fallbackCopy(text, flash);
};
const fallbackCopy = (text, flash) => {
try {
const area = document.createElement('textarea');
area.value = text;
area.setAttribute('readonly', 'readonly');
area.style.position = 'fixed';
area.style.opacity = '0';
document.body.appendChild(area);
area.select();
document.execCommand('copy');
document.body.removeChild(area);
flash(t('诊断信息已复制'));
} catch {
flash(t('复制失败，可在控制台执行 __dshCanvasReport()'));
}
};
const GuardedPanel = guardPanel(CanvasPanel);
const GuardedBridge = guardPanel(Bridge);
const GuardedToolCard = guardPanel(CanvasToolCard);
return {
inject: ['slots', 'remote', 'remote:workspaceFiles', 'locale', 'uiConversation'],
apply(ctx) {
ctxRef = ctx;
try {
installLocale(ctx);
} catch (error) {
console.error("[canvas] locale setup failed:", error && error.message ? error.message : String(error));
}
devlog('apply', [
'layout=' + typeof ctx.get('layout'),
'files=' + typeof ctx.get('remote:workspaceFiles'),
]);
ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_KEY }, GuardedPanel));
try {
if (ctx.uiConversation && ctx.uiConversation.userText && typeof ctx.uiConversation.userText.register === 'function') {
ctx.effect(
() => ctx.uiConversation.userText.register(canvasAnnotationQuoteRule),
'canvas: clickable annotation quotes',
);
ctx.slots.inject('conversation.user.text.node', () =>
ctx.slots.register(
{ name: 'conversation.user.text.node', key: CANVAS_QUOTE_NODE, priority: 100 },
CanvasAnnotationQuote,
),
);
}
} catch (error) {
devlog('sent-quote-register-failed', [errText(error)]);
}
ctx.slots.inject('conversation.composer.dock', () =>
ctx.slots.register({ name: 'conversation.composer.dock', id: 'canvas-bridge', order: -100 }, GuardedBridge),
);
ctx.slots.inject('tool.call.toolview', () =>
ctx.slots.register({ name: 'tool.call.toolview', key: 'canvas' }, GuardedToolCard),
);
ctx.slots.inject('conversation.session.header.utilities', () =>
ctx.slots.register(
{ name: 'conversation.session.header.utilities', id: 'canvas-panel-open', order: 60 },
function OpenCanvasButton() {
return h(
React.Fragment,
null,
h(Styles),
h(
'button',
{
type: 'button',
className: 'dshcv-btn',
'data-kind': 'quiet',
title: t('画布面板 / Canvas panel'),
'aria-label': t('画布面板'),
onClick: () => selectPanel(PANEL_KEY),
},
h(
'svg',
{
width: 14,
height: 14,
viewBox: '0 0 16 16',
fill: 'none',
'aria-hidden': true,
style: { flex: '0 0 auto' },
},
h('rect', { x: 2.25, y: 2.75, width: 11.5, height: 10.5, rx: 2.25, stroke: 'currentColor', strokeWidth: 1.4 }),
h('path', { d: 'M6.6 3.2v9.6', stroke: 'currentColor', strokeWidth: 1.4 }),
),
t('画布'),
),
);
},
),
);
},
};
},
});
