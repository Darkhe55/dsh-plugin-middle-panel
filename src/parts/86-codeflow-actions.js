// Node actions of the code-flow document: pinning, class folding and the callbacks the memoized
// nodes receive. The callbacks keep one identity for the whole document, so a node only
// re-renders when its own state changes.

function useFlowNodeActions(options) {
  const latestRef = React.useRef(null);
  latestRef.current = options;

  const pinNode = (nodeId, viaKey) => {
    const current = latestRef.current;
    const layout = current.layout;
    const node = layout ? layout.nodes.find((item) => item.id === nodeId) : null;
    const hoverApi = current.hover;
    if (hoverApi) {
      hoverApi.clearEnterTimer();
      hoverApi.clearCloseTimer();
    }
    const keyPinRef = current.keyPinRef;
    if (!node || node.interactive === false || node.synthetic) {
      if (keyPinRef) keyPinRef.current = false;
      return;
    }
    if (current.pinnedRef.current === nodeId) {
      if (keyPinRef) keyPinRef.current = false;
      current.pinnedRef.current = null;
      current.setPinnedId(null);
      return;
    }
    // A pin made from the keyboard moves the focus into the card; a click leaves it alone.
    if (keyPinRef) keyPinRef.current = Boolean(viaKey);
    current.pinnedRef.current = nodeId;
    current.setPinnedId(nodeId);
    if (hoverApi) hoverApi.hideHoverNow();
  };

  const toggleClass = (classId) => {
    const current = latestRef.current;
    current.pinnedRef.current = null;
    current.setPinnedId(null);
    if (current.hover) current.hover.hideHoverNow();
    current.setCollapsedClasses((state) => {
      const next = Object.assign({}, state);
      if (next[classId]) delete next[classId];
      else next[classId] = true;
      try {
        localStorage.setItem('dsh.canvas.flow.collapsed.' + current.docPath, JSON.stringify(next));
      } catch {
        /* storage is best effort */
      }
      return next;
    });
  };

const toggleGroup = (groupId) => {
    const current = latestRef.current;
    current.pinnedRef.current = null;
    current.setPinnedId(null);
    if (current.hover) current.hover.hideHoverNow();
    current.setCollapsedGroups((state) => {
      const next = Object.assign({}, state);
      if (next[groupId]) delete next[groupId];
      else next[groupId] = true;
      try {
        localStorage.setItem('dsh.canvas.flow.groups.' + current.docPath, JSON.stringify(next));
      } catch {
        /* storage is best effort */
      }
      return next;
    });
  };

  const clearPin = () => {
    const current = latestRef.current;
    if (!current.pinnedRef.current) return;
    current.pinnedRef.current = null;
    current.setPinnedId(null);
  };

  const handlers = React.useMemo(
    () => ({
      onEnter: (nodeId) => latestRef.current.hover.maybeOpenHover(nodeId),
      onLeave: (nodeId) => latestRef.current.hover.leaveHoverNode(nodeId),
      onPin: (nodeId, viaKey) => pinNode(nodeId, viaKey),
      onToggleClass: (classId) => toggleClass(classId),
      onToggleGroup: (groupId) => toggleGroup(groupId),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return { pinNode, toggleClass, toggleGroup, clearPin, handlers };
}
