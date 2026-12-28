// Density tier of the code-flow view: a coarse heat bitmap drawn once per layout. It lives in
// world coordinates inside the transformed world layer, so panning and zooming never redraw it.

function flowDrawDensity(canvas, grid) {
  if (!canvas || !grid) return;
  canvas.width = grid.cols;
  canvas.height = grid.rows;
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  if (!ctx) return;
  ctx.clearRect(0, 0, grid.cols, grid.rows);
  const peak = Math.max(1, grid.peak);
  for (let row = 0; row < grid.rows; row += 1) {
    for (let col = 0; col < grid.cols; col += 1) {
      const count = grid.counts[row * grid.cols + col];
      if (!count) continue;
      // A square root keeps a single dense function from flattening everything else to nothing.
      const alpha = Math.min(0.92, 0.18 + 0.74 * Math.sqrt(count / peak));
      ctx.fillStyle = 'rgba(128,128,128,' + alpha.toFixed(3) + ')';
      ctx.fillRect(col, row, 1, 1);
    }
  }
}

function useFlowDensity(canvasRef, grid, active) {
  React.useEffect(() => {
    if (!active || !grid) return;
    flowDrawDensity(canvasRef.current, grid);
  }, [canvasRef, grid, active]);
}
