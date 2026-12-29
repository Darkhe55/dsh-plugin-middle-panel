
    // ---------------- shared viewer controls ----------------
    // Every viewer repeats the same button shapes. This factory writes the boilerplate once
    // (`h('button', { type: 'button', … })`) while the class name and the role stay visible at
    // the call site: the panel menu passes `role: 'menuitem'`, the timeline menu does not,
    // because it has no `role: 'menu'` container to belong to. Props passed by a caller win
    // over the defaults, and children are spread so an entry can still hold more than one node.
    const viewerButton = (props, ...children) =>
      h('button', { type: 'button', className: 'dshcv-btn', ...props }, ...children);
    const viewerMenuItem = (onClick, children, extra) =>
      h('button', { type: 'button', className: 'dshcv-menuitem', onClick, ...extra }, ...children);
