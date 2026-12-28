// Pointer panning for the flow stage. Kept apart from the document component so the stage
// handlers stay small: a tap on a node pins it, a tap on empty space clears the pin, and a drag
// moves the viewport through applyView.

function useFlowStageDrag(options) {
  const { viewRef, applyView } = options;
  const dragRef = React.useRef(null);
  const apiRef = React.useRef(null);
  apiRef.current = options;

  const handlers = React.useMemo(
    () => ({
      onPointerDown: (event) => {
        if (event.button !== undefined && event.button !== 0) return;
        const target = event.target;
        if (target && typeof target.closest === 'function' && target.closest('.dshcv-flowcard, .dshcv-flowstate, button, textarea, input, select, a')) return;
        const nodeElement = target && typeof target.closest === 'function' ? target.closest('[data-flow-node]') : null;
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
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 4) {
          drag.moved = true;
          if (apiRef.current.onDragStart) apiRef.current.onDragStart();
          if (typeof document !== 'undefined' && document.body) document.body.style.userSelect = 'none';
        }
        if (!drag.moved) return;
        applyView({ zoom: viewRef.current.zoom, x: drag.x + dx, y: drag.y + dy }, false);
      },
      onPointerUp: (event) => {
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
