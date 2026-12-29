// Labels of the flow model and of the style picker. They are rebuilt when the locale changes,
// which is what the key passed in stands for.

function useFlowLabels(localeKey) {
  return React.useMemo(
    () => ({
      top: t('顶层代码'),
      start: t('开始'),
      end: t('结束'),
      trueLabel: t('是'),
      falseLabel: t('否'),
      loopLabel: t('循环'),
      errorLabel: t('异常'),
      breakLabel: t('跳出'),
      continueLabel: t('继续'),
      loopElseLabel: t('循环正常结束'),
      fallthroughLabel: t('贯穿'),
      earlyLabel: t('错误返回'),
      recursiveLabel: t('递归'),
      functionsCount: t('{count} 个函数'),
      linesRange: t('第 {from}-{to} 行'),
    }),
    [localeKey],
  );
}

function flowStyleLabels() {
  return {
    paper: t('纸墨'),
    blueprint: t('蓝图'),
    neon: t('霓虹'),
  };
}
