// Keeping a hovered annotation in view. The document component stays about state and layout;
// this hook owns the one-off centring move when a mark's node is off screen.

// Opening the flow on what the source view was showing: the node that covers the handed-over
// lines becomes the focus and the viewport moves to it. A range is used once, so a later
// granularity switch keeps its own anchor.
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, layout]);
}

// First paint of a large layout: frames and shapes go out first and the text arrives on the next
// frame, so the view is interactive before hundreds of labels are laid out. A small layout paints
// in one go, and the density tier stays what it is.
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mark && mark.id, layout]);
}
