// Small effects of the flow document that only touch the chrome around the stage: restoring the
// per-file preferences, moving the focus into a keyboard-pinned card and closing the style menu
// on an outside press.

function useFlowDocEffects(options) {
  const { path, stageRef, styleOpen, setStyleOpen, keyPinRef, pinnedId, setCollapsedClasses, setLangOverride } = options;

  React.useEffect(() => {
    let next = {};
    try {
      const raw = JSON.parse(localStorage.getItem('dsh.canvas.flow.collapsed.' + path) || '{}');
      if (raw && typeof raw === 'object') next = raw;
    } catch {
      next = {};
    }
    setCollapsedClasses((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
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
