// Search over the flow layout: the query, its matches and the jump between them. The document
// component only wires the result into the toolbar and the focus hook.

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
