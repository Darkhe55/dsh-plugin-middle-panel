// Granularity switches keep the reader's place: the node in view is remembered before the switch
// and looked up again in the new layout, by name first and by the line it covers second.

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);
  return (node) => {
    anchorRef.current = node ? { name: String(node.label || node.name || ''), line: node.startLine || node.line || 0 } : null;
  };
}
