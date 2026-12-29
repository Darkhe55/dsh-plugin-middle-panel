// Packing of the laid-out components onto the canvas. Function cards go into a grid when the flow
// has groups; otherwise components fill rows. Orphan components (nothing calls them and they call
// nothing) are collected into a band of their own under the graph instead of scattering between
// the connected ones.

// Sets packX / packY on every item and returns the canvas size.
function flowPackItems(layoutItems, metrics, opts, useFrames) {
  let width = 0;
  let height = 0;
  if (useFrames && layoutItems.length) {
    const gap = metrics.groupGap;
    const maxRowWidth = opts.maxRowWidth || 1640;
    const cellWidth = Math.max(...layoutItems.map((item) => item.boxW));
    const columnsByWidth = Math.max(1, Math.floor((maxRowWidth + gap) / (cellWidth + gap)));
    // Two columns keep function cards close to their natural width; very small cards may use
    // three columns so a file of one-line helpers does not become an unnecessarily tall list.
    const maxColumns = Math.min(columnsByWidth, cellWidth <= 420 ? 3 : 2);
    const rowCount = Math.ceil(layoutItems.length / maxColumns);
    const base = Math.floor(layoutItems.length / rowCount);
    const extra = layoutItems.length % rowCount;
    const widestRow = base + (extra > 0 ? 1 : 0);
    const gridWidth = widestRow * cellWidth + (widestRow - 1) * gap;
    let cursorY = 0;
    let itemIndex = 0;
    for (let row = 0; row < rowCount; row += 1) {
      const count = base + (row < extra ? 1 : 0);
      const rowWidth = count * cellWidth + (count - 1) * gap;
      const startX = (gridWidth - rowWidth) / 2;
      let rowHeight = 0;
      for (let column = 0; column < count; column += 1) {
        const item = layoutItems[itemIndex];
        itemIndex += 1;
        item.packX = startX + column * (cellWidth + gap) + (cellWidth - item.boxW) / 2;
        item.packY = cursorY;
        rowHeight = Math.max(rowHeight, item.boxH);
      }
      cursorY += rowHeight + gap;
      height = cursorY - gap;
    }
    width = gridWidth;
  } else {
    const gap = metrics.compGap;
    const maxRowWidth = opts.maxRowWidth || 1640;
    const isOrphan = (item) => !item.result.compEdges.length && item.result.comp.length <= 1;
    const connected = layoutItems.filter((item) => !isOrphan(item));
    const orphans = layoutItems.filter(isOrphan);
    for (const item of orphans) for (const node of item.result.comp) node.isolated = true;
    let componentX = 0;
    let componentY = 0;
    let rowHeight = 0;
    const place = (item) => {
      if (componentX > 0 && componentX + item.boxW > maxRowWidth) {
        componentX = 0;
        componentY += rowHeight + gap;
        rowHeight = 0;
      }
      item.packX = componentX;
      item.packY = componentY;
      componentX += item.boxW + gap;
      rowHeight = Math.max(rowHeight, item.boxH);
      width = Math.max(width, item.packX + item.boxW);
      height = Math.max(height, item.packY + item.boxH);
    };
    for (const item of connected) place(item);
    if (orphans.length && connected.length) {
      // A wider gap marks where the band of orphans starts.
      componentX = 0;
      componentY += rowHeight + gap * 2;
      rowHeight = 0;
    }
    for (const item of orphans) place(item);
  }
  return { width, height };
}