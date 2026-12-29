// Minimap of the flow view: a semantic silhouette of the whole layout plus the viewport frame.
// It is screen-space, so the frame is written by flowApplyViewDom and a jump only moves the
// viewport.

const FLOW_MINIMAP_W = 184;
const FLOW_MINIMAP_H = 124;
const FLOW_MINIMAP_BIG_W = 340;
const FLOW_MINIMAP_BIG_H = 230;

function useFlowMinimap(options) {
  const { layout, stage, viewRef, applyView, enabled, stateRef } = options;
  const frameRef = React.useRef(null);
  const grabRef = React.useRef(null);
  // A small map is unreadable on a dense graph, so the reader can enlarge it; the choice is kept.
  const [expanded, setExpanded] = React.useState(() => flowReadPreference('minimapSize', '0') === '1');
  // The enlarged box never grows past the stage, so a narrow panel still gets a usable map.
  const boxW = expanded ? Math.max(FLOW_MINIMAP_W, Math.min(FLOW_MINIMAP_BIG_W, stage.w - 24)) : FLOW_MINIMAP_W;
  const boxH = expanded ? Math.max(FLOW_MINIMAP_H, Math.min(FLOW_MINIMAP_BIG_H, stage.h - 24)) : FLOW_MINIMAP_H;
  const geometry = React.useMemo(
    () => (layout && enabled ? flowMinimapGeometry(layout, boxW, boxH) : null),
    [layout, enabled, boxW, boxH],
  );
  if (stateRef) stateRef.current = { frame: frameRef, geometry, stage };
// A press inside the viewport frame grabs it where it was pressed, so the frame follows the
  // pointer like a window; a press outside it centres the viewport there first and drags from
  // there. Jumping the centre on every press is what made the map feel like a teleport.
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
          /* ignore */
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

// The toggle lives beside the map, not inside it: a press inside the map moves the viewport, so
// a button there could never be reached without moving the view. The dock also swallows the
// press itself: nothing behind it may react to a click that landed on the map or its button.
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
