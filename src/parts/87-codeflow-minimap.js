// Minimap of the flow view: a semantic silhouette of the whole layout plus the viewport frame.
// It is screen-space, so the frame is written by flowApplyViewDom and a jump only moves the
// viewport.

const FLOW_MINIMAP_W = 184;
const FLOW_MINIMAP_H = 124;

function useFlowMinimap(options) {
  const { layout, stage, viewRef, applyView, enabled, stateRef } = options;
  const frameRef = React.useRef(null);
  const geometry = React.useMemo(
    () => (layout && enabled ? flowMinimapGeometry(layout, FLOW_MINIMAP_W, FLOW_MINIMAP_H) : null),
    [layout, enabled],
  );
  if (stateRef) stateRef.current = { frame: frameRef, geometry, stage };
  const jump = (worldX, worldY) => {
    const view = viewRef.current;
    applyView({ zoom: view.zoom, x: stage.w / 2 - worldX * view.zoom, y: stage.h / 2 - worldY * view.zoom }, false);
  };
  return { geometry, frameRef, jump };
}

function FlowMinimap(props) {
  const { layout, geometry, frameRef, onJump } = props;
  const draggingRef = React.useRef(false);
  const edges = React.useMemo(() => flowOverviewEdges(layout), [layout]);
  const shapes = React.useMemo(() => flowOverviewShapes(layout), [layout]);
  if (!geometry) return null;
  const jumpAt = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    onJump(geometry.x + (event.clientX - box.left) / geometry.scale, geometry.y + (event.clientY - box.top) / geometry.scale);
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
          /* ignore */
        }
        jumpAt(event);
      },
      onPointerMove: (event) => {
        if (draggingRef.current) jumpAt(event);
      },
      onPointerUp: () => {
        draggingRef.current = false;
      },
      onPointerCancel: () => {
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
