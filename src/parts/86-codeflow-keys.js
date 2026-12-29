// Keyboard support for the flow stage. The stage element owns the handler, so the view adds no
// global shortcut: arrows move the roving focus across the model, Escape closes the open card or
// the style menu and gives the focus back to the node, +/- zoom around the centre and 0 fits.

function flowNodeElement(stage, nodeId) {
  if (!stage || !nodeId || typeof stage.querySelectorAll !== 'function') return null;
  const list = stage.querySelectorAll('[data-flow-node]');
  for (let index = 0; index < list.length; index += 1) {
    if (list[index].getAttribute('data-flow-node') === nodeId) return list[index];
  }
  return null;
}

// Roving focus over the layout. The target may lie outside the rendered window: the viewport is
// moved first, and the element is focused as soon as a render puts it into the stage.
function useFlowNodeFocus(options) {
  const [focusId, setFocusId] = React.useState('');
  const pendingRef = React.useRef('');
  const latestRef = React.useRef(null);
  latestRef.current = options;

  const focusNode = (nodeId) => {
    if (!nodeId) return;
    const current = latestRef.current;
    pendingRef.current = nodeId;
    setFocusId(nodeId);
    const layout = current.layout;
    const node = layout ? layout.nodes.find((item) => item.id === nodeId) : null;
    const size = current.stage;
    if (!node || !size.w || !size.h) return;
    const view = current.viewRef.current;
    const cx = node.x + node.w / 2;
    const cy = node.y + node.h / 2;
    const screenX = view.x + cx * view.zoom;
    const screenY = view.y + cy * view.zoom;
    const margin = 72;
    if (screenX >= margin && screenX <= size.w - margin && screenY >= margin && screenY <= size.h - margin) return;
    current.applyView({ zoom: view.zoom, x: size.w / 2 - cx * view.zoom, y: size.h / 2 - cy * view.zoom }, true);
  };

  const moveFocus = (fromId, direction) => {
    const next = flowNearestNodeInDirection(latestRef.current.layout, fromId, direction);
    if (next) focusNode(next);
  };

  // Runs after every render: a pending focus waits for the node to appear in the window.
  React.useEffect(() => {
    const nodeId = pendingRef.current;
    if (!nodeId) return;
    const element = flowNodeElement(latestRef.current.stageRef.current, nodeId);
    if (!element || typeof element.focus !== 'function') return;
    pendingRef.current = '';
    element.focus();
  });

  return { focusId, setFocusId, focusNode, moveFocus };
}

function useFlowStageKeys(api) {
  const apiRef = React.useRef(null);
  apiRef.current = api;
  return React.useCallback((event) => {
    const current = apiRef.current;
    if (!current || !event || event.defaultPrevented) return;
    const target = event.target;
    const closest = (selector) => (target && typeof target.closest === 'function' ? target.closest(selector) : null);
    const key = event.key;
    if (key === 'Escape') {
      if (current.styleOpen) {
        event.preventDefault();
        current.closeStyle();
        return;
      }
      // The hover card is the one on top, so it closes first and the pin survives it.
      if (current.hoverId) {
        event.preventDefault();
        current.hideHoverNow();
        return;
      }
      const pinnedId = current.pinnedRef.current;
      if (pinnedId) {
        event.preventDefault();
        current.clearPin();
        current.focusNode(pinnedId);
      }
      return;
    }
    if (closest('.dshcv-flowcard, textarea, input, select')) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const nodeElement = closest('[data-flow-node]');
    const direction = key === 'ArrowLeft' ? 'left' : key === 'ArrowRight' ? 'right' : key === 'ArrowUp' ? 'up' : key === 'ArrowDown' ? 'down' : '';
    if (direction) {
      if (nodeElement && nodeElement.getAttribute('data-kind') === 'class') return;
      const fromId = nodeElement ? nodeElement.getAttribute('data-flow-node') : current.focusId;
      if (!fromId) return;
      event.preventDefault();
      current.moveFocus(fromId, direction);
      return;
    }
    if (key === '+' || key === '=') {
      event.preventDefault();
      current.zoomBy(1.22);
      return;
    }
    if (key === '-' || key === '_') {
      event.preventDefault();
      current.zoomBy(1 / 1.22);
      return;
    }
    if (key === '0') {
      event.preventDefault();
      current.fit();
    }
  }, []);
}
