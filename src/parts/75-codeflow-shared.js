// Shared code-flow vocabulary, path helpers and node-kind predicates.
// Keep this file free of DOM, React and locale access so pure analysis tests can load it directly.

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
