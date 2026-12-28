// End-to-end locale behaviour with a locale service shaped like DSH's: Chinese must render the
// Chinese copy (the service walks zh → en before falling back to the key), English must render
// the English copy, and the panel must always carry its stylesheet.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8');

const noop = () => {};
class StubComponent {
  constructor(props) { this.props = props || {}; }
  setState(patch) { Object.assign(this.state || (this.state = {}), typeof patch === 'function' ? patch(this.state) : patch); }
  render() { return null; }
}
const React = {
  Component: StubComponent,
  createElement: (type, props, ...children) => { const merged = Object.assign({}, props || {}); if (children.length) merged.children = children.length === 1 ? children[0] : children; return { type, props: merged, children }; },
  Fragment: 'Fragment',
  useState: (init) => [typeof init === 'function' ? init() : init, noop],
  useEffect: noop,
  useMemo: (fn) => fn(),
  useRef: (init) => ({ current: init }),
  useCallback: (fn) => fn,
  memo: (component) => component,
  useLayoutEffect: noop,
  useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
  useDeferredValue: (value) => value,
  cloneElement: (el, patch) => ({ ...el, props: { ...el.props, ...patch } }),
  Children: { toArray: () => [] },
};

const storage = new Map();
const windowStub = {
  addEventListener: noop,
  removeEventListener: noop,
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  cancelAnimationFrame: noop,
  getSelection: () => null,
  innerWidth: 1440,
  innerHeight: 900,
  __ModuleLoader__: { load: (spec) => (registered = spec) },
};
let registered = null;
const documentStub = {
  addEventListener: noop,
  removeEventListener: noop,
  querySelector: () => null,
  querySelectorAll: () => [],
  activeElement: null,
  documentElement: { style: { setProperty: noop } },
  body: { appendChild: noop },
  createElement: () => ({ style: {}, appendChild: noop }),
};
new Function('window', 'document', 'location', 'navigator', 'localStorage', src)(
  windowStub,
  documentStub,
  { protocol: 'http:', origin: 'http://127.0.0.1:1296', href: 'http://127.0.0.1:1296/' },
  { userAgent: 'node', pdfViewerEnabled: true, languages: ['zh-CN', 'zh'] },
  windowStub.localStorage,
);
const exported = registered.factory((name) => (name === 'react' ? React : {}));

// DSH's locale service: per-namespace dictionaries, a fallback chain that always ends in en, and
// a key fallback only after the chain misses.
const dictionaries = new Map();
const listeners = new Set();
let active = 'zh';
const chainFor = (id) => (id === 'zh' ? ['zh', 'en'] : [id, 'en']);
const lookup = (ns, key, chain) => {
  for (const locale of chain) {
    const dict = dictionaries.get(ns + '|' + locale);
    if (dict && Object.prototype.hasOwnProperty.call(dict, key)) return dict[key];
  }
  return undefined;
};
const locale = {
  register(ns, localeOrDicts, dict) {
    const pairs = typeof localeOrDicts === 'string' ? [[localeOrDicts, dict]] : Object.entries(localeOrDicts);
    for (const [id, value] of pairs) {
      if (dictionaries.has(ns + '|' + id)) throw new Error('duplicate ' + id);
      dictionaries.set(ns + '|' + id, value);
    }
    for (const fn of [...listeners]) fn();
    return () => {};
  },
  bind: (ns) => (key) => {
    const found = lookup(ns, key, chainFor(active));
    return found === undefined ? key : found;
  },
  subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  getSnapshot: () => ({ active, locales: [], revision: 0 }),
  setLocale(id) { active = id; for (const fn of [...listeners]) fn(); },
};

const panels = [];
const ctx = {
  get: () => undefined,
  effect: (fn) => fn(),
  slots: { inject: (name, fn) => panels.push({ name, result: fn() }), register: (meta, component) => ({ meta, component }) },
  on: noop,
  emit: noop,
  locale,
};

let failures = 0;
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail));
  if (!ok) failures += 1;
};

try {
  exported.apply(ctx);
} catch (error) {
  console.log('FAIL apply 抛错：' + (error && error.message));
  process.exit(1);
}

// Every one of DSH's eight locales must be registered with the service.
const registeredLocales = [...dictionaries.keys()]
  .filter((key) => key.startsWith('canvas-panel|'))
  .map((key) => key.split('|')[1])
  .sort();
const expected = ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh'];
check(
  registeredLocales.length === expected.length && expected.every((id) => registeredLocales.includes(id)),
  '八种语言都注册到 locale 服务',
  registeredLocales.join(','),
);

const main = panels.find((entry) => entry.name === 'main');
const Panel = main.result.component;
storage.set('dsh.canvas.v1.test-session', JSON.stringify({ docs: [{ id: 'd1', path: 'demo/notes.md', view: 'markdown' }], activeId: 'd1', marks: [], seq: 0 }));
const props = { sessionId: 'test-session', surface: 'main', renderFactorySlot: () => null };

const collect = (element, out) => {
  if (element === null || element === undefined) return out;
  if (typeof element === 'string' || typeof element === 'number') { out.text.push(String(element)); return out; }
  if (Array.isArray(element)) { element.forEach((child) => collect(child, out)); return out; }
  if (typeof element !== 'object') return out;
  if (element.type === 'style') out.styles.push(element);
  if (typeof element.type === 'function') {
    try {
      const inner = element.type.prototype && typeof element.type.prototype.render === 'function'
        ? new element.type(element.props || {}).render()
        : element.type(element.props || {});
      collect(inner, out);
    } catch (error) {
      out.errors.push((element.type.name || 'unknown') + ': ' + (error && error.message));
    }
    return out;
  }
  for (const child of element.children || []) collect(child, out);
  return out;
};

const render = () => {
  const out = { text: [], styles: [], errors: [] };
  collect(Panel(props), out);
  return out;
};

const zh = render();
check(zh.errors.length === 0, '中文渲染没有异常', zh.errors.slice(0, 2).join(' | '));
check(zh.text.some((value) => value.includes('画布')), '中文下显示中文文案', zh.text.slice(0, 6).join(' | '));
check(!zh.text.some((value) => value === 'Canvas'), '中文下没有回落成英文');
check(zh.styles.length >= 1, '面板始终带上样式表', String(zh.styles.length));
const css = zh.styles.map((style) => (style.children || []).join('')).join('\n');
check(css.includes('dshcv-drift-a'), '样式表包含动画定义');

locale.setLocale('en');
const en = render();
check(en.errors.length === 0, '英文渲染没有异常', en.errors.slice(0, 2).join(' | '));
check(en.text.some((value) => value === 'Canvas' || value.includes('Canvas')), '英文下显示英文文案', en.text.slice(0, 6).join(' | '));
check(en.styles.length >= 1, '英文下样式表仍在');

if (failures) {
  console.log('失败 ' + failures + ' 项');
  process.exit(1);
}
