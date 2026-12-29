// The shared shape layer: every node shape in one world-coordinate SVG, above the edges and below
// the text layer. The group carries the viewport transform, written by flowApplyViewDom, so a
// pan or a zoom repaints it without a React render.

function FlowShapeLayer(props) {
  const { shapes, stage, groupRef, chainDim } = props;
  return h(
    'svg',
    {
      className: 'dshcv-flowshapes' + (chainDim ? ' has-chain' : ''),
      width: Math.max(0, stage.w),
      height: Math.max(0, stage.h),
      'aria-hidden': 'true',
      focusable: 'false',
    },
    h('g', { ref: groupRef }, shapes),
  );
}