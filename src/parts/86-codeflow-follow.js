// Keeping a hovered annotation in view. The document component stays about state and layout;
// this hook owns the one-off centring move when a mark's node is off screen.

function useFlowFollowMark(options) {
  const { mark, layout, path, stageRef, viewRef, applyView } = options;
  const followRef = React.useRef('');
  React.useEffect(() => {
    if (!mark || !layout) {
      followRef.current = '';
      return;
    }
    if (!followHoverOn() || followRef.current === mark.id) return;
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
