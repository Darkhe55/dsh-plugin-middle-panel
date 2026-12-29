// Sibling files of the active document for the module granularity: the directory listing, the
// code files in it and their contents. Over the module budget only the siblings the active file
// imports directly are read, and the totals travel with the state so the view can say what was
// left out instead of silently showing less.

const flowIdleModuleState = () => ({ status: 'idle', key: '', files: [], revision: 0, error: '', loaded: 0, total: 0, truncated: null });

function useFlowModuleFiles(options) {
  const { sessionId, docPath, reloadKey, granularity, textState } = options;
  const [moduleState, setModuleState] = React.useState(flowIdleModuleState);
  const moduleLoadKeyRef = React.useRef('');

  // A new document invalidates the previous sibling set even if the user stays in function mode.
  React.useEffect(() => {
    setModuleState(flowIdleModuleState());
    moduleLoadKeyRef.current = '';
  }, [sessionId, docPath, reloadKey]);

  React.useEffect(() => {
    if (!sessionId) return undefined;
    const key = sessionId + '|' + docPath + '|' + reloadKey;
    if (granularity !== 'module' || textState.status !== 'ready') return undefined;
    if (moduleState.status === 'ready' && moduleState.key === key) return undefined;
    if (moduleLoadKeyRef.current === key) return undefined;
    moduleLoadKeyRef.current = key;
    const controller = new AbortController();
    let cancelled = false;
    setModuleState({ status: 'loading', key, files: [], revision: 0, error: '', loaded: 0, total: 0, truncated: null });
    (async () => {
      try {
        const filesApi = workspaceFiles();
        if (!filesApi) throw new Error('workspaceFiles.list unavailable');
        const root = await workspaceRoot(sessionId, controller.signal);
        const dir = flowDirOf(docPath);
        const listing = unwrap(await filesApi.list(sessionId, workspaceLocation(root, dir || '.'))) || {};
        if (cancelled) return;
        const entries = (listing.entries || [])
          .map((entry) => ({
            name: String(entry.name || entry.path || ''),
            dir: entry.type === 'directory' || entry.kind === 'directory' || entry.isDirectory === true,
          }))
          .filter((entry) => entry.name && !entry.name.startsWith('.') && !entry.dir && flowLangOf(entry.name));
        const active = normalizePath(docPath);
        const activeText = textState.lines.join('\n');
        const paths = entries.map((entry) => (dir ? dir + '/' + entry.name : entry.name));
        // Over the budget: the active file plus the siblings it imports directly, nothing else.
        const activeLang = flowDetectLang(textState.lines, docPath, flowReadLangOverride(docPath)).lang || 'js';
        const subset = flowModuleSubset(paths, flowImportSpecifiers(textState.lines, activeLang), active, FLOW_BUDGET.maxModuleFiles - 1);
        const kept = new Set(subset.paths);
        const chosen = entries.filter((entry, index) => kept.has(paths[index]));
        const truncated = subset.truncated ? { total: subset.total + 1, kept: subset.kept + 1 } : null;
        const files = [{ path: active, text: activeText }];
        const total = chosen.length + 1;
        let loaded = 1;
        setModuleState({ status: 'loading', key, files, revision: 0, error: '', loaded, total, truncated });
        for (const entry of chosen) {
          const path = dir ? dir + '/' + entry.name : entry.name;
          if (sameFile(path, active)) continue;
          if (cancelled) return;
          let text = '';
          try {
            const result = await flowReadWhole(sessionId, path, controller.signal);
            text = result.lines.join('\n');
          } catch {
            /* one unreadable sibling must not hide the active module */
          }
          loaded += 1;
          if (cancelled) return;
          files.push({ path, text });
          setModuleState({ status: 'loading', key, files: files.slice(), revision: 0, error: '', loaded, total, truncated });
        }
        if (cancelled) return;
        setModuleState({ status: 'ready', key, files, revision: Date.now(), error: '', loaded, total, truncated });
      } catch (error) {
        if (cancelled) return;
        setModuleState({
          status: 'ready',
          key,
          files: [{ path: normalizePath(docPath), text: textState.lines.join('\n') }],
          revision: Date.now(),
          error: '',
          loaded: 1,
          total: 1,
          truncated: null,
        });
      } finally {
        if (moduleLoadKeyRef.current === key) moduleLoadKeyRef.current = '';
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
      if (moduleLoadKeyRef.current === key) moduleLoadKeyRef.current = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [granularity, sessionId, docPath, reloadKey, textState.status, textState.revision]);

  return moduleState;
}
