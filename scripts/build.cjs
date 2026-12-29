// Build step: assembles src/parts/*.js into the shipped client.js, and the pure flow parts into
// the analysis worker under vendor/flow-worker.
//
// The body lives in src/parts and is concatenated in filename order; the transform is
// deliberately conservative — it only removes full-line comments, block comments that
// occupy whole lines, and leading indentation. Those are the three safe categories here:
// the file has no multi-line template literals, so no string content depends on leading
// whitespace.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const shell = path.join(root, 'src', 'client.js');
const partsDir = path.join(root, 'src', 'parts');
const target = path.join(root, 'client.js');
const workerTarget = path.join(root, 'vendor', 'flow-worker', 'flow-worker.js');
const MARK = '//@@PARTS@@';

// Parts the analysis worker may load: pure analysis and layout only, with no DOM, React or
// locale access. Everything else (view, hooks, data access) stays on the main thread.
const WORKER_PARTS = [
  '75-codeflow-shared.js',
  '77-codeflow-detect.js',
  '77-codeflow-language.js',
  '77-codeflow-profile.js',
  '78-codeflow-syntax.js',
  '79-codeflow-classes.js',
  '79-codeflow-functions.js',
  '80-codeflow-modules.js',
  '81-codeflow-lines.js',
  '81-codeflow-groups.js',
  '81-codeflow-blocks.js',
  '81-codeflow-keywords.js',
  '81-codeflow-edges.js',
  '82-codeflow-topology.js',
  '82-codeflow-routing.js',
  '82-codeflow-layout.js',
  '82-codeflow-pack.js',
  '82-codeflow-hierarchy.js',
  '84-codeflow-compose.js',
  '85-codeflow-index.js',
];

const readPart = (name) =>
  fs
    .readFileSync(path.join(partsDir, name), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/\n$/, '');

function strip(raw) {
  const lines = raw.split('\n');
  const out = [];
  let inBlock = false;

  for (const line of lines) {
    const trimmed = line.trim();

    if (inBlock) {
      if (trimmed.includes('*/')) inBlock = false;
      continue;
    }
    if (trimmed.startsWith('/*')) {
      if (!trimmed.includes('*/')) inBlock = true;
      continue;
    }
    if (!trimmed) continue;
    if (trimmed.startsWith('//')) continue;

    out.push(line.replace(/^[ \t]+/, ''));
  }

  return out.join('\n') + '\n';
}

// The worker file: the pure parts plus the message loop. Per-file language overrides travel with
// the task, because a worker has no localStorage to read them from.
function flowWorkerSource() {
  const missing = WORKER_PARTS.filter((name) => !fs.existsSync(path.join(partsDir, name)));
  if (missing.length) throw new Error('build: missing worker parts: ' + missing.join(', '));
  const glue = [
    'var flowLangOverrides = {};',
    'function flowReadLangOverride(path) {',
    "  var raw = flowLangOverrides[flowSlashPath(path)] || '';",
    '  return raw && FLOW_LANG_FAMILY[raw] ? raw : "";',
    '}',
    'self.onmessage = function (event) {',
    '  var data = event.data || {};',
    '  var task = data.task || {};',
    '  flowLangOverrides = task.langOverrides || {};',
    '  var started = Date.now();',
    '  try {',
    '    var layout = flowComputeLayout(task);',
    '    self.postMessage({ id: data.id, ok: true, layout: JSON.stringify(layout), ms: Date.now() - started });',
    '  } catch (error) {',
    '    self.postMessage({ id: data.id, ok: false, error: String((error && error.message) || error) });',
    '  }',
    '};',
  ].join('\n');
  return strip(WORKER_PARTS.map(readPart).join('\n') + '\n' + glue);
}

function main() {
  const parts = fs
    .readdirSync(partsDir)
    .filter((name) => name.endsWith('.js'))
    .sort();

  if (!parts.length) {
    console.error('build: src/parts is empty');
    process.exit(1);
  }

  const body = parts.map(readPart).join('\n');
  const shellText = fs.readFileSync(shell, 'utf8').replace(/\r\n/g, '\n');
  if (!shellText.includes(MARK)) {
    console.error('build: src/client.js is missing the ' + MARK + ' marker');
    process.exit(1);
  }
  const raw = shellText.replace(MARK, () => body);
  const built = strip(raw);
  fs.writeFileSync(target, built);

  const worker = flowWorkerSource();
  fs.mkdirSync(path.dirname(workerTarget), { recursive: true });
  fs.writeFileSync(workerTarget, worker);

  console.log('build: ' + parts.length + ' parts, ' + Buffer.byteLength(raw) + ' → ' + Buffer.byteLength(built) + ' bytes');
  console.log('build: worker ' + WORKER_PARTS.length + ' parts, ' + Buffer.byteLength(worker) + ' bytes');
}

if (require.main === module) main();

module.exports = { flowWorkerSource, WORKER_PARTS };
