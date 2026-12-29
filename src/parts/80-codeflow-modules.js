// Import extraction, specifier resolution and cross-file module graph. Pure analysis.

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
    // Skip comment-only lines before matching. C preprocessor directives start with '#' but
    // carry real includes, so they stay in the scan.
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

// When a directory holds more files than the module budget allows, keep only the siblings the
// active file imports directly. The totals travel with the answer so the view can say what was
// left out instead of silently showing less.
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
    // Sibling files get the same content-first detection and per-file override as the active one.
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
  // A pair of files may be linked by an import and by a call at the same time; the two edges
  // keep their own line style and are spread apart by the router.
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
  // Cross-file call edges: a call that resolves to exactly one other module is a dependency.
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
