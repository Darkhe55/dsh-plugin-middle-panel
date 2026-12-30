// Pointer interaction for the flow stage: one pointer pans, a tap on a node pins it, a tap on
// empty space clears the pin, and two pointers pinch to zoom. Kept apart from the document
// component so the stage handlers stay small.

function useFlowStageDrag(options) {
  const { viewRef, applyView } = options;
  const dragRef = React.useRef(null);
  const pinchRef = React.useRef(null);
  const pointersRef = React.useRef(null);
  if (!pointersRef.current) pointersRef.current = new Map();
  const apiRef = React.useRef(null);
  apiRef.current = options;

  const stagePoint = (event, point) => {
    const element = event.currentTarget;
    const rect = element && typeof element.getBoundingClientRect === 'function' ? element.getBoundingClientRect() : { left: 0, top: 0 };
    return { x: point.x - rect.left, y: point.y - rect.top };
  };

  const pinchPoints = (event) => {
    const list = Array.from(pointersRef.current.values());
    if (list.length < 2) return null;
    const a = stagePoint(event, list[0]);
    const b = stagePoint(event, list[1]);
    return { distance: flowPinchDistance(a, b), center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };

  const handlers = React.useMemo(
    () => ({
      onPointerDown: (event) => {
        if (event.button !== undefined && event.button !== 0) return;
        const pointers = pointersRef.current;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const target = event.target;
        const closest = (selector) => (target && typeof target.closest === 'function' ? target.closest(selector) : null);
        if (pointers.size >= 2) {
          const points = pinchPoints(event);
          if (points) {
            pinchRef.current = { view: viewRef.current, distance: Math.max(1, points.distance), center: points.center };
            dragRef.current = null;
            if (typeof document !== 'undefined' && document.body) document.body.style.userSelect = '';
            try {
              if (event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              /* ignore */
            }
            if (apiRef.current.onDragStart) apiRef.current.onDragStart();
          }
          return;
        }
        if (closest('.dshcv-flowcard, .dshcv-flowstate, button, textarea, input, select, a')) return;
        const nodeElement = closest('[data-flow-node]');
        dragRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          x: viewRef.current.x,
          y: viewRef.current.y,
          moved: false,
          nodeId: nodeElement ? nodeElement.getAttribute('data-flow-node') : '',
        };
        try {
          if (event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          /* ignore */
        }
        event.preventDefault();
        if (apiRef.current.onPress) apiRef.current.onPress();
      },
      onPointerMove: (event) => {
        const pointers = pointersRef.current;
        if (pointers.has(event.pointerId)) pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const pinch = pinchRef.current;
        if (pinch) {
          const points = pinchPoints(event);
          if (!points) return;
          applyView(flowPinchView(pinch.view, pinch.distance, pinch.center, points.distance, points.center), false);
          return;
        }
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        if (!drag.moved) {
          if (Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) <= 4) return;
          drag.moved = true;
          // The drag starts here, so the view baseline is taken now: anything that moved the
          // view while the button was down (a wheel, a tween, a follow) must not be undone by
          // the first drag frame. The pointer baseline stays at the press, so no travel is lost.
          drag.x = viewRef.current.x;
          drag.y = viewRef.current.y;
          if (apiRef.current.onDragStart) apiRef.current.onDragStart();
          if (typeof document !== 'undefined' && document.body) document.body.style.userSelect = 'none';
        }
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        applyView({ zoom: viewRef.current.zoom, x: drag.x + dx, y: drag.y + dy }, false);
      },
      onPointerUp: (event) => {
        const pointers = pointersRef.current;
        pointers.delete(event.pointerId);
        if (pinchRef.current) {
          if (pointers.size < 2) pinchRef.current = null;
          return;
        }
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        dragRef.current = null;
        if (typeof document !== 'undefined' && document.body) document.body.style.userSelect = '';
        try {
          if (event.currentTarget.releasePointerCapture) event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {
          /* ignore */
        }
        if (drag.moved) return;
        if (drag.nodeId) {
          if (apiRef.current.onTapNode) apiRef.current.onTapNode(drag.nodeId);
          return;
        }
        if (apiRef.current.onTapBlank) apiRef.current.onTapBlank();
      },
      onPointerCancel: (event) => {
        const pointers = pointersRef.current;
        pointers.delete(event.pointerId);
        if (pinchRef.current) {
          if (pointers.size < 2) pinchRef.current = null;
          return;
        }
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        dragRef.current = null;
        if (typeof document !== 'undefined' && document.body) document.body.style.userSelect = '';
        try {
          if (event.currentTarget.releasePointerCapture) event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {
          /* ignore */
        }
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return { handlers, dragRef };
}
