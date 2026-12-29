// Small effects of the flow document that only touch the chrome around the stage: restoring the
// per-file preferences, moving the focus into a keyboard-pinned card and closing the style menu
// on an outside press.

// Which groups of a file are folded, remembered under one storage key. Reading is best effort:
// a broken or missing entry simply means nothing is folded.
function flowReadCollapsedMap(key) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function useFlowDocEffects(options) {
  const { path, stageRef, styleOpen, setStyleOpen, keyPinRef, pinnedId, setCollapsedClasses, setCollapsedGroups, setLangOverride } = options;

  React.useEffect(() => {
    const next = flowReadCollapsedMap('dsh.canvas.flow.collapsed.' + path);
    setCollapsedClasses((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    const nextGroups = flowReadCollapsedMap('dsh.canvas.flow.groups.' + path);
    setCollapsedGroups((current) => (JSON.stringify(current) === JSON.stringify(nextGroups) ? current : nextGroups));
    setLangOverride(flowReadLangOverride(path));
  }, [path]);

  // A pin made with the keyboard moves the focus into the card; Escape gives it back to the node.
  React.useEffect(() => {
    if (!keyPinRef.current || !pinnedId) return;
    keyPinRef.current = false;
    const stageElement = stageRef.current;
    const card = stageElement && typeof stageElement.querySelector === 'function' ? stageElement.querySelector('.dshcv-flowcard') : null;
    if (card && typeof card.focus === 'function') card.focus();
  }, [pinnedId]);

  React.useEffect(() => {
    if (!styleOpen) return undefined;
    const onDown = (event) => {
      const target = event.target;
      if (target && typeof target.closest === 'function' && target.closest('.dshcv-flowstyle')) return;
      setStyleOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [styleOpen]);
}
