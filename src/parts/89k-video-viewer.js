
    // ---------------- video viewer (clip marks and frame regions) ----------------
    const VIDEO_NATIVE = ['mp4', 'm4v', 'webm', 'ogv', 'ogg', 'mov'];
    // Above this the frame-rate probe is skipped: the whole file cannot be read for it.
    const FRAME_PROBE_BYTES = 8 * 1024 * 1024;
    const videoExtOf = (path) => (/.([a-z0-9]+)$/i.exec(String(path || '')) || [, ''])[1].toLowerCase();

    // A frame is the smallest unit the UI can point at, so every comparison is
    // quantised through it first (float seconds would say "same place" wrong).
    const quantizeTime = (time, fps) => {
      const rate = Number(fps) > 0 ? Number(fps) : 30;
      return Math.round((Number(time) || 0) * rate) / rate;
    };

    // What the mark button does depends only on the in/out pair.
    const clipAction = (inPoint, outPoint, fps) => {
      const rate = Number(fps) > 0 ? Number(fps) : 30;
      const hasIn = inPoint !== null && inPoint !== undefined;
      const hasOut = outPoint !== null && outPoint !== undefined;
      if (hasIn && hasOut && Math.round((outPoint - inPoint) * rate) >= 1) {
        return { kind: 'range', label: t('标记区间'), start: inPoint, end: outPoint };
      }
      if (hasIn) return { kind: 'point', label: t('标记入点'), start: inPoint, end: inPoint };
      if (hasOut) return { kind: 'point', label: t('标记出点'), start: outPoint, end: outPoint };
      return { kind: 'now', label: t('标记此刻') };
    };

    // Zoom keeps the time under the cursor pinned while the window shrinks.
    const zoomWindow = (start, span, duration, anchor, factor, minSpan) => {
      const total = Number(duration) || 0;
      if (!total) return { start: 0, span: Infinity };
      const currentSpan = Math.min(total, Number.isFinite(span) ? Math.max(minSpan, span) : total);
      const currentStart = Math.max(0, Math.min(total - currentSpan, Number(start) || 0));
      const nextSpan = Math.min(total, Math.max(minSpan, currentSpan * factor));
      if (nextSpan >= total - 1e-6) return { start: 0, span: Infinity };
      const ratio = currentSpan > 0 ? (anchor - currentStart) / currentSpan : 0.5;
      const nextStart = Math.max(0, Math.min(total - nextSpan, anchor - ratio * nextSpan));
      return { start: nextStart, span: nextSpan };
    };

    function VideoDoc(props) {
      const { doc, sessionId } = props;
      const native = VIDEO_NATIVE.includes(videoExtOf(doc.path));
      const focused = props.focused !== false;
      const [state, setState] = React.useState({ status: native ? 'loading' : 'unsupported', url: '', error: '' });
      const [info, setInfo] = React.useState({ duration: 0, current: 0, playing: false, rate: 1, fps: 30 });
      // Timeline window: span is how many seconds the track shows (Infinity = all).
      const [view, setView] = React.useState({ start: 0, span: Infinity });
      const [drag, setDrag] = React.useState(null);
      const [boxing, setBoxing] = React.useState(false);
      const [marquee, setMarquee] = React.useState(null);
      const [hover, setHover] = React.useState(null);
      const [inPoint, setInPoint] = React.useState(null);
      const [outPoint, setOutPoint] = React.useState(null);
      const [menuAt, setMenuAt] = React.useState(null);
      const [timeDraft, setTimeDraft] = React.useState('');
      const videoRef = React.useRef(null);
      const stageRef = React.useRef(null);
      const rootRef = React.useRef(null);
      const trackRef = React.useRef(null);
      const hoverBase = React.useRef(0);
      // A preview session moves the media element away from the committed time, so
      // it must remember where to put it back and keep timeupdate out of the state.
      const preview = React.useRef({ active: false, origin: 0 });
      const committedAt = React.useRef(0);
      const previewFrame = React.useRef(0);
      const pressRef = React.useRef(null);

      // Hovering a region mark in the rail shows that box on the frame.
      const hovered = useHoverMark(doc.path);
      const hoverRegion =
        hovered && hovered.kind === 'video' && Array.isArray(hovered.rect) && hovered.rect.length === 4 ? hovered : null;

      React.useEffect(() => {
        if (!native) return undefined;
        let cancelled = false;
        setState({ status: 'loading', url: '', error: '', note: '', retry: 0 });
        if (!sessionId) {
          setState({ status: 'failed', url: '', error: '', note: '', retry: 0 });
          return undefined;
        }
        // The element streams this URL with byte ranges: no Blob, no size limit, and a seek
        // works as soon as the index has been read. Memory stays flat regardless of size.
        readFileInfo(sessionId, doc.path, undefined)
          .catch(() => null)
          .then((info) => {
            if (cancelled) return undefined;
            // The stamp changes with the file, so a re-export cannot be served from the
            // window cached for the previous bytes.
            const stamp = info ? '&v=' + encodeURIComponent(String(Math.floor(info.mtimeMs || 0)) + '-' + String(info.size || 0)) : '';
            const source = mediaUrl() + '?' + new URLSearchParams({ sessionId, path: doc.path }).toString() + stamp;
            setState({ status: 'ready', url: source, error: '', note: '', retry: 0 });
            // The container knows the frame rate, but probing it needs the whole file. Only a
            // small file can be read for that; otherwise requestVideoFrameCallback measures it.
            if (!info || info.size > FRAME_PROBE_BYTES) return undefined;
            return readBytesFile(sessionId, doc.path, undefined).then((bytes) => {
              if (cancelled || !bytes) return;
              const detected = probeMp4FrameRate(bytes);
              if (detected) setInfo((current) => Object.assign({}, current, { fps: detected }));
            });
          })
          .catch(() => {
            /* the frame-rate probe is optional */
          });
        return () => {
          cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [doc.path, native, sessionId]);

      // Leaving the video releases the media pipeline as well as the URL: without this the
      // element keeps its decoder and buffered ranges alive until GC gets to it.
      React.useEffect(() => {
        if (!state.url) return undefined;
        return () => {
          const node = videoRef.current;
          if (!node) return;
          try {
            node.pause();
          } catch (error) {
            /* detached element */
          }
          try {
            node.removeAttribute('src');
            node.srcObject = null;
            // load() tears the pipeline down; without it the old source stays attached.
            node.load();
          } catch (error) {
            /* element already gone */
          }
        };
      }, [state.url]);

      const seek = store.seek;
      // Only a request newer than the one seen at mount may move the playhead, so a
      // stale store.seek cannot replay after a remount.
      const lastSeekStamp = React.useRef(seek && seek.stamp ? seek.stamp : 0);
      React.useEffect(() => {
        if (!seek || !sameFile(seek.path, doc.path)) return;
        if (seek.stamp && seek.stamp <= lastSeekStamp.current) return;
        lastSeekStamp.current = seek.stamp || 0;
        const node = videoRef.current;
        if (!node) return;
        if (Math.abs(node.currentTime - seek.time) < 0.05) return;
        node.currentTime = Math.max(0, Number(seek.time) || 0);
        committedAt.current = Date.now();
        setInfo((current) => Object.assign({}, current, { current: node.currentTime }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [seek && seek.stamp, doc.path]);

      React.useEffect(() => {
        if (focused) return;
        const node = videoRef.current;
        if (node && !node.paused) node.pause();
      }, [focused]);

      const video = () => videoRef.current;
      const fps = info.fps || 30;
      const frame = 1 / fps;
      const quantize = (time) => quantizeTime(time, fps);

      // ---- timeline window ----
      const duration = info.duration || 0;
      const fullSpan = duration || 1;
      const minSpan = Math.max(frame * 2, Math.min(1, fullSpan));
      const span = Math.min(fullSpan, Number.isFinite(view.span) ? Math.max(minSpan, view.span) : fullSpan);
      const zoomed = span < fullSpan - 1e-6;
      const viewStart = Math.max(0, Math.min(fullSpan - span, view.start));
      const viewEnd = viewStart + span;

      const timeToPercent = (time) => ((Math.max(viewStart, Math.min(viewEnd, time)) - viewStart) / span) * 100;
      const timeFromClientX = (clientX) => {
        const track = trackRef.current;
        if (!track) return 0;
        const rect = track.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
        return viewStart + ratio * span;
      };

      const zoomAt = (anchorTime, factor) => {
        setView(zoomWindow(view.start, span, duration, anchorTime, factor, minSpan));
      };

      // Previewing moves the picture, never the committed playhead: the solid
      // marker and the time readout are the truth, the dashed line is the pointer.
      const previewAt = (time) => {
        const node = video();
        if (!node) return;
        // A commit wins: a preview queued just before it must not undo it.
        if (Date.now() - committedAt.current < 200) return;
        if (!preview.current.active) {
          preview.current.active = true;
          preview.current.origin = info.current;
        }
        if (previewFrame.current) cancelAnimationFrame(previewFrame.current);
        previewFrame.current = requestAnimationFrame(() => {
          previewFrame.current = 0;
          const target = Math.min(node.duration || 0, Math.max(0, time || 0));
          if (Math.abs(node.currentTime - target) < 0.01) return;
          node.currentTime = target;
        });
      };
      const cancelPreview = () => {
        if (previewFrame.current) {
          cancelAnimationFrame(previewFrame.current);
          previewFrame.current = 0;
        }
      };
      // Leaving the track, or committing, ends the session; the picture returns to
      // the committed time while the dashed indicator disappears.
      const endPreview = (restore) => {
        cancelPreview();
        if (!preview.current.active) return;
        preview.current.active = false;
        const node = video();
        if (restore && node && Math.abs(node.currentTime - preview.current.origin) > 0.01) {
          node.currentTime = Math.max(0, preview.current.origin);
        }
      };

      // Assigning currentTime before the media is ready throws, and a NaN duration
      // would clamp every target to 0. Queue in that case and never clamp on NaN.
      const applySeek = (node, time) => {
        const requested = Math.max(0, Number(time) || 0);
        const total = Number(node.duration);
        const target = Number.isFinite(total) && total > 0 ? Math.min(total, requested) : requested;
        if (!node.readyState) {
          const once = () => {
            node.currentTime = target;
          };
          node.addEventListener('loadedmetadata', once, { once: true });
          return target;
        }
        node.currentTime = target;
        return target;
      };

      // A commit is verified, not assumed: the element can refuse a seek when it has
      // no seekable range yet, and something else can move it afterwards. Retry a
      // few times and, if it still refuses, say so with the element's own state.
      const verifySeek = (node, target, attempt) => {
        if (!node) return;
        if (Math.abs(node.currentTime - target) <= 0.3) return;
        if (attempt >= 3) {
          const seekable = node.seekable && node.seekable.length ? node.seekable.end(0) : 0;
          // The numbers belong in the debug log; the reader needs the next step.
          devlog('seek-failed', [
            'target=' + formatTime(target),
            'current=' + formatTime(node.currentTime),
            'ready=' + String(node.readyState),
            'seekable=' + formatTime(seekable),
          ]);
          flashLong(t('这次没能跳到那个位置，再点一次试试'));
          return;
        }
        node.currentTime = target;
        window.setTimeout(() => verifySeek(node, target, attempt + 1), 300 * (attempt + 1));
      };

      // A paused element can accept currentTime without presenting the new frame.
      // requestVideoFrameCallback tells us whether a frame arrived; if none did, one
      // play/pause pulse forces the decoder to produce it.
      const nudgeFrame = (node) => {
        if (!node || typeof node.requestVideoFrameCallback !== 'function') return;
        let presented = false;
        try {
          node.requestVideoFrameCallback(() => {
            presented = true;
          });
        } catch (error) {
          return;
        }
        window.setTimeout(() => {
          if (presented) return;
          const current = video();
          if (!current || current !== node) return;
          const wasPaused = current.paused;
          if (!wasPaused) return;
          const started = current.play();
          const stop = () => {
            current.pause();
          };
          if (started && typeof started.then === 'function') started.then(stop).catch(() => {});
          else stop();
        }, 220);
      };

      const seekTo = (time) => {
        const node = video();
        if (!node) return;
        endPreview(false);
        const target = applySeek(node, time);
        committedAt.current = Date.now();
        setInfo((current) => Object.assign({}, current, { current: target }));
        window.setTimeout(() => verifySeek(node, target, 0), 250);
        nudgeFrame(node);
        // A committed move is the new resting place: any later preview captures it
        // as the position to return to.
        hoverBase.current = target;
      };

      const play = () => {
        const node = video();
        if (!node) return;
        if (node.paused) node.play().catch(() => {});
        else node.pause();
      };
      const step = (frames) => {
        const node = video();
        if (!node) return;
        node.pause();
        seekTo(Math.min(node.duration || 0, Math.max(0, node.currentTime + frames * frame)));
      };
      const cycleRate = () => {
        const node = video();
        if (!node) return;
        const rates = [1, 1.5, 2, 0.5];
        const next = rates[(rates.indexOf(info.rate) + 1) % rates.length];
        node.playbackRate = next;
        setInfo((current) => Object.assign({}, current, { rate: next }));
      };

      const addClip = (start, end, rect) => {
        const from = Math.round(Math.min(start, end) * 10) / 10;
        const to = Math.round(Math.max(start, end) * 10) / 10;
        const created = { kind: 'video', path: doc.path, start: from, end: to };
        if (Array.isArray(rect)) created.rect = rect;
        addMark(created);
        flash(t('已标注 {from}–{to}', { from: formatTime(from), to: formatTime(to) }));
      };

      // ---- in / out points ----
      const hasIn = inPoint !== null;
      const hasOut = outPoint !== null;
      const hasRange = clipAction(inPoint, outPoint, fps).kind === 'range';

      const putIn = (time) => {
        const next = quantize(time);
        setInPoint(next);
        // An in-point at or after the out-point would select backwards: drop the out.
        if (hasOut && next >= outPoint) setOutPoint(null);
      };
      const putOut = (time) => {
        const next = quantize(time);
        setOutPoint(next);
        if (hasIn && next <= inPoint) setInPoint(null);
      };

      const action = clipAction(inPoint, outPoint, fps);
      const markButton = () => {
        if (action.kind === 'now') {
          addClip(info.current, info.current);
          return;
        }
        addClip(action.start, action.end);
      };
      const markLabel = action.label;

      // ---- pointer handling ----
      const onTrackDown = (event) => {
        // Left button only: a right-click opens the menu and must not nudge the
        // playhead, even if the pointer drifts while the menu is opening.
        if (event.button !== 0) return;
        if (!duration) {
          flash(t('视频时长还没读取出来，稍等一下再点'));
          return;
        }
        const element = video();
        if (element && element.readyState >= 1 && element.seekable && element.seekable.length === 0) {
          // Normal for the first moment of a streamed source: the element needs one cached
          // range before it accepts a jump to a position it has not read yet.
          flash(t('视频还在准备，稍等一下再点'));
        }
        event.preventDefault();
        setMenuAt(null);
        cancelPreview();
        const time = timeFromClientX(event.clientX);
        seekTo(time);
        pressRef.current = { clientX: event.clientX, time };
        setDrag({ from: time, to: time, moved: false });
        if (event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId);
      };

      const onTrackMove = (event) => {
        if (menuAt) return;
        const time = timeFromClientX(event.clientX);
        if (drag) {
          const moved = drag.moved || Math.abs(event.clientX - (pressRef.current ? pressRef.current.clientX : event.clientX)) > 4;
          setDrag({ from: drag.from, to: time, moved });
          if (moved && !info.playing) previewAt(time);
          return;
        }
        if (info.playing) return;
        if (hover === null) hoverBase.current = info.current;
        setHover(time);
        previewAt(time);
      };

      const onTrackUp = (event) => {
        if (event.button !== 0) return;
        if (!drag) return;
        const time = timeFromClientX(event.clientX);
        const start = Math.min(drag.from, time);
        const end = Math.max(drag.from, time);
        const moved = drag.moved || Math.abs(event.clientX - (pressRef.current ? pressRef.current.clientX : event.clientX)) > 4;
        setDrag(null);
        pressRef.current = null;
        endPreview(false);
        if (!moved) {
          // A click only moves the playhead; it must not create a clip.
          seekTo(time);
          setHover(null);
          return;
        }
        addClip(start, end);
        // Land on where the pointer was released so the selection end is visible.
        seekTo(time);
        setHover(null);
      };

      const onTrackLeave = () => {
        if (drag) return;
        if (hover === null) return;
        setHover(null);
        // Restore the picture to the committed time: the element must never stay at
        // a scrubbed position, or its timeupdate would drag the slider with it.
        endPreview(true);
      };

      // React binds wheel as a passive listener, so preventDefault there is ignored
      // and the page would scroll while the timeline zooms. Bind it ourselves.
      const wheelRef = React.useRef(null);
      wheelRef.current = (event) => {
        if (!duration) return;
        if (event.altKey) {
          event.preventDefault();
          const anchorTime = timeFromClientX(event.clientX);
          zoomAt(anchorTime, event.deltaY < 0 ? 1 / 1.4 : 1.4);
          return;
        }
        // Shift+wheel pans the zoomed window without changing its width.
        if (event.shiftKey) {
          if (!Number.isFinite(span) || span >= fullSpan - 1e-6) return;
          event.preventDefault();
          const step = (event.deltaY !== 0 ? Math.sign(event.deltaY) : 0) * span * 0.12;
          if (!step) return;
          setView({ start: Math.max(0, Math.min(fullSpan - span, viewStart + step)), span });
        }
      };
      React.useEffect(() => {
        const node = trackRef.current;
        if (!node) return undefined;
        const handler = (event) => {
          if (wheelRef.current) wheelRef.current(event);
        };
        node.addEventListener('wheel', handler, { passive: false });
        return () => node.removeEventListener('wheel', handler);
      }, [state.status]);

      const onTrackMenu = (event) => {
        if (!duration) return;
        event.preventDefault();
        // Anchored to the panel, not the viewport: an ancestor transform makes
        // position:fixed resolve against that ancestor, which put the menu offscreen.
        const root = rootRef.current;
        const rect = root ? root.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
        const localX = event.clientX - rect.left;
        const localY = event.clientY - rect.top;
        // Keep the whole menu inside the panel: flip above when there is no room
        // below, and clamp both axes by the menu's own size.
        const width = 220;
        const height = 148;
        const left = Math.max(8, Math.min(rect.width - width - 8, localX - 24));
        const top = localY + height + 12 > rect.height ? Math.max(8, localY - height) : localY + 6;
        setMenuAt({ x: left, y: top });
      };

      const onStageDown = (event) => {
        if (event.button !== 0) return;
        if (!boxing) return;
        const node = video();
        if (!node) return;
        node.pause();
        const rect = node.getBoundingClientRect();
        const point = {
          x: (event.clientX - rect.left) / Math.max(1, rect.width),
          y: (event.clientY - rect.top) / Math.max(1, rect.height),
        };
        setMarquee({ x0: point.x, y0: point.y, x1: point.x, y1: point.y });
        if (event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId);
      };
      const onStageMove = (event) => {
        if (!marquee) return;
        const node = video();
        if (!node) return;
        const rect = node.getBoundingClientRect();
        const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
        const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / Math.max(1, rect.height)));
        setMarquee({ x0: marquee.x0, y0: marquee.y0, x1: x, y1: y });
      };
      const onStageUp = () => {
        if (!marquee) return;
        const x = Math.min(marquee.x0, marquee.x1);
        const y = Math.min(marquee.y0, marquee.y1);
        const w = Math.abs(marquee.x1 - marquee.x0);
        const h = Math.abs(marquee.y1 - marquee.y0);
        setMarquee(null);
        if (w < 0.02 || h < 0.02) return;
        addClip(
          info.current,
          info.current,
          [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000, Math.round(w * 1000) / 1000, Math.round(h * 1000) / 1000],
        );
        setBoxing(false);
      };

      React.useEffect(() => {
        if (!menuAt) return undefined;
        const onDown = (event) => {
          const target = event.target;
          if (target && typeof target.closest === 'function' && target.closest('.dshcv-videomenu')) return;
          setMenuAt(null);
        };
        window.addEventListener('pointerdown', onDown, true);
        return () => window.removeEventListener('pointerdown', onDown, true);
      }, [menuAt]);

      React.useEffect(() => {
        const onKey = (event) => {
          if (!ownsKeyboard(event, rootRef.current)) return;
          if (event.key === ' ') {
            event.preventDefault();
            play();
            return;
          }
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            step(event.key === 'ArrowRight' ? 1 : -1);
            return;
          }
          if (event.key === 'i' || event.key === 'I') {
            event.preventDefault();
            putIn(info.current);
            return;
          }
          if (event.key === 'o' || event.key === 'O') {
            event.preventDefault();
            putOut(info.current);
            return;
          }
          if (event.key === 'Escape' && menuAt) setMenuAt(null);
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [info.current, info.duration, info.playing, menuAt, inPoint, outPoint, span, viewStart]);

      // The only thing a viewer can do when the browser cannot decode the file: let the
      // player the person already uses handle it. No error codes, no ffmpeg recipes.
      const externalButton = h(
        'button',
        {
          type: 'button',
          className: 'dshcv-btn',
          style: { marginTop: '10px' },
          onClick: () => {
            setState((current) => Object.assign({}, current, { note: t('正在打开系统播放器…') }));
            openExternally(sessionId, doc.path).then((ok) => {
              setState((current) => Object.assign({}, current, { note: ok ? t('已交给系统播放器') : t('没能调起播放器，可以手动从文件夹打开') }));
            });
          },
        },
        t('用系统播放器打开'),
      );
      const quiet = (message) => (message ? h('div', { style: { marginTop: '6px', fontSize: '12px', opacity: '.75' } }, message) : null);

      if (state.status === 'unsupported') {
        return h(
          'div',
          { className: 'dshcv-empty' },
          h('div', null, t('这个视频浏览器放不了')),
          h('div', null, t('.{ext} 这类格式需要先转成 mp4，或用系统播放器打开。', { ext: videoExtOf(doc.path) })),
          quiet(state.note),
          externalButton,
        );
      }
      if (state.status === 'failed') {
        return h(
          'div',
          { className: 'dshcv-empty' },
          h('div', null, t('这个视频没能打开')),
          h('div', null, t('可能是缺少这种编码的解码器；换成 mp4（H.264）通常就能放，也可以用系统播放器打开。')),
          quiet(state.note),
          externalButton,
        );
      }
      if (state.status !== 'ready') {
        return h('div', { className: 'dshcv-empty' }, h('div', null, t('加载中…')));
      }

      const ratio = duration ? Math.min(1, info.current / duration) : 0;
      const headPercent = timeToPercent(info.current);
      const bandFrom = drag && drag.moved ? timeToPercent(Math.min(drag.from, drag.to)) : 0;
      const bandTo = drag && drag.moved ? timeToPercent(Math.max(drag.from, drag.to)) : 0;

      // Tick marks: whole seconds while zoomed, single frames at the deepest zoom.
      const ticks = [];
      if (zoomed) {
        const frameTicks = span <= 1.5;
        const stepSize = frameTicks ? frame : Math.max(0.5, Math.round(span / 10 / 0.5) * 0.5);
        const first = Math.ceil(viewStart / stepSize) * stepSize;
        for (let time = first; time <= viewEnd + 1e-6; time += stepSize) {
          ticks.push({ time, major: !frameTicks ? Math.abs(time - Math.round(time)) < 1e-6 : Math.abs(time - Math.round(time)) < 1e-6 });
        }
      }

      return h(
        'div',
        { ref: rootRef, className: 'dshcv-video' },
        h(
          'div',
          {
            ref: stageRef,
            className: 'dshcv-videostage',
            'data-boxing': boxing ? '1' : '0',
            onPointerDown: onStageDown,
            onPointerMove: onStageMove,
            onPointerUp: onStageUp,
          },
          h('video', {
            ref: videoRef,
            src: state.retry ? state.url + '&r=' + state.retry : state.url,
            playsInline: true,
            // Metadata is enough to know the duration; the frames are pulled as ranges when
            // the element plays or seeks, which is what keeps a huge file instant.
            preload: 'metadata',
            onError: (event) => {
              const mediaError = event.currentTarget && event.currentTarget.error;
              const code = mediaError && mediaError.code;
              // An abort is what a source swap looks like, not a broken file.
              if (code === 1) return;
              // The first attempt can fail on a dropped range request or an entry the
              // browser cached from an older response. Retrying once with a fresh URL
              // recovers from that silently; only a second failure is worth reporting.
              if ((state.retry || 0) < 1) {
                devlog('video-retry', ['code=' + String(code || 0), doc.path]);
                setState((current) => Object.assign({}, current, { retry: (current.retry || 0) + 1 }));
                return;
              }
              devlog('video-error', ['code=' + String(code || 0), doc.path]);
              setState({ status: 'failed', url: '', error: '', note: '', retry: 0 });
            },
            onLoadedMetadata: (event) => {
              const node = event.currentTarget;
              setInfo((current) => Object.assign({}, current, { duration: Number(node.duration) || 0 }));
              // Fallback when the container has no parseable frame rate.
              if (typeof node.requestVideoFrameCallback !== 'function') return;
              let first = null;
              let count = 0;
              const sample = (now, meta) => {
                if (!first) first = { media: Number(meta.mediaTime) || 0, frames: Number(meta.presentedFrames) || 0 };
                count += 1;
                const elapsed = (Number(meta.mediaTime) || 0) - first.media;
                const presented = (Number(meta.presentedFrames) || 0) - first.frames;
                if (elapsed >= 0.8 && presented > 4) {
                  const measured = snapFrameRate(presented / elapsed);
                  if (measured) setInfo((current) => Object.assign({}, current, { fps: measured }));
                  return;
                }
                if (count < 240) node.requestVideoFrameCallback(sample);
              };
              node.requestVideoFrameCallback(sample);
            },
            onTimeUpdate: (event) => {
              // A scrubbing preview fires timeupdate too; it must not move the
              // committed playhead.
              if (preview.current.active) return;
              const node = event.currentTarget;
              setInfo((current) => Object.assign({}, current, { current: node.currentTime }));
            },
            onPlay: () => setInfo((current) => Object.assign({}, current, { playing: true })),
            onPause: () => setInfo((current) => Object.assign({}, current, { playing: false })),
            onClick: play,
          }),
          hoverRegion && !marquee
            ? h('div', {
                className: 'dshcv-regionbox',
                title: t('标注区域 {time}', { time: formatTime(hoverRegion.start) }),
                style: {
                  left: hoverRegion.rect[0] * 100 + '%',
                  top: hoverRegion.rect[1] * 100 + '%',
                  width: hoverRegion.rect[2] * 100 + '%',
                  height: hoverRegion.rect[3] * 100 + '%',
                },
              })
            : null,
          marquee
            ? h('div', {
                className: 'dshcv-marquee',
                style: {
                  left: Math.min(marquee.x0, marquee.x1) * 100 + '%',
                  top: Math.min(marquee.y0, marquee.y1) * 100 + '%',
                  width: Math.abs(marquee.x1 - marquee.x0) * 100 + '%',
                  height: Math.abs(marquee.y1 - marquee.y0) * 100 + '%',
                },
              })
            : null,
        ),
        h(
          'div',
          { className: 'dshcv-videobar' },
          h('button', { type: 'button', className: 'dshcv-btn', 'data-kind': 'primary', onClick: play }, info.playing ? '暂停' : '播放'),
          h('button', { type: 'button', className: 'dshcv-btn', 'data-kind': 'quiet', title: t('后退一帧（←）'), onClick: () => step(-1) }, '−1f'),
          h('button', { type: 'button', className: 'dshcv-btn', 'data-kind': 'quiet', title: t('前进一帧（→）'), onClick: () => step(1) }, '+1f'),
          h('button', { type: 'button', className: 'dshcv-btn', 'data-kind': 'quiet', title: t('播放速度'), onClick: cycleRate }, info.rate + '×'),
          h('input', {
            type: 'text',
            className: 'dshcv-timeinput',
            inputMode: 'decimal',
            spellCheck: false,
            value: timeDraft,
            title: t('输入时间后回车跳转：12.4 / 01:23.4 / 01:02:03.5'),
            placeholder: formatTime(info.current),
            'aria-label': t('跳转到指定时间'),
            onFocus: () => setTimeDraft(formatTime(info.current)),
            onChange: (event) => setTimeDraft(event.target.value),
            onBlur: () => setTimeDraft(''),
            onKeyDown: (event) => {
              if (event.key === 'Escape') {
                setTimeDraft('');
                event.currentTarget.blur();
                return;
              }
              if (event.key !== 'Enter') return;
              event.preventDefault();
              const target = parseTime(timeDraft);
              if (!Number.isFinite(target)) {
                flash(t('时间格式不对：试试 12.4、01:23.4 或 01:02:03.5'));
                return;
              }
              if (duration && target > duration + 0.05) {
                flash(t('超出片长：最长 {time}', { time: formatTime(duration) }));
                return;
              }
              seekTo(target);
              setTimeDraft('');
              event.currentTarget.blur();
            },
          }),
          h('span', { className: 'dshcv-videotime' }, '/ ' + formatTime(duration)),
          (() => {
            const typed = parseTime(timeDraft);
            if (!Number.isFinite(typed)) return null;
            if (Math.abs(typed - info.current) <= frame / 2) return null;
            if (duration && typed > duration + 0.05) return null;
            return h(
              'button',
              {
                type: 'button',
                className: 'dshcv-btn',
                'data-kind': 'primary',
                title: t('跳转到 {time}', { time: formatTime(typed) }),
                'aria-label': t('跳转到 {time}', { time: formatTime(typed) }),
                // pointerdown, not click: pressing the mouse first blurs the input,
                // which clears the draft and unmounts this very button before the
                // click is dispatched. preventDefault keeps focus where it is.
                onPointerDown: (event) => {
                  event.preventDefault();
                  seekTo(typed);
                  setTimeDraft('');
                },
              },
              t('跳转'),
            );
          })(),
          h('span', { style: { flex: '1 1 auto' } }),
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-toggle dshcv-opt',
              'aria-pressed': boxing ? 'true' : 'false',
              title: t('在暂停画面上框选一块区域'),
              onClick: () => {
                const node = video();
                if (node) node.pause();
                setBoxing((value) => !value);
              },
            },
            t('框选画面'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-btn',
              'data-kind': hasRange ? 'primary' : 'default',
              title: hasRange ? t('用入点与出点生成区间标注') : hasIn ? t('在入点处打点') : hasOut ? t('在出点处打点') : t('在当前位置打点'),
              onClick: markButton,
            },
            markLabel,
          ),
        ),
        h(
          'div',
          {
            ref: trackRef,
            className: 'dshcv-track',
            'data-zoomed': zoomed ? '1' : '0',
            'data-frame': zoomed && span <= 1.5 ? '1' : '0',
            onPointerDown: onTrackDown,
            onPointerMove: onTrackMove,
            onPointerUp: onTrackUp,
            onPointerLeave: onTrackLeave,
            onContextMenu: onTrackMenu,
          },
          h('div', { className: 'dshcv-trackfill', style: { width: headPercent + '%' } }),
          inPoint !== null ? h('div', { className: 'dshcv-inmark', style: { left: timeToPercent(inPoint) + '%' }, title: t('入点 {time}', { time: formatTime(inPoint) }) }) : null,
          outPoint !== null ? h('div', { className: 'dshcv-outmark', style: { left: timeToPercent(outPoint) + '%' }, title: t('出点 {time}', { time: formatTime(outPoint) }) }) : null,
          hasRange
            ? h('div', {
                className: 'dshcv-inoutband',
                style: { left: timeToPercent(inPoint) + '%', width: timeToPercent(outPoint) - timeToPercent(inPoint) + '%' },
              })
            : null,
          ticks.map((tick) =>
            h('div', {
              key: 'tick' + tick.time.toFixed(3),
              className: 'dshcv-tick' + (tick.major ? ' dshcv-tickmajor' : ''),
              style: { left: timeToPercent(tick.time) + '%' },
            }),
          ),
          h('div', { className: 'dshcv-trackhead', style: { left: headPercent + '%' } }),
          hover !== null && !drag
            ? h('div', { className: 'dshcv-hoverhead', style: { left: timeToPercent(hover) + '%' } })
            : null,
          // Hovering a clip mark in the rail lights up its moment (or range) here.
          hovered && hovered.kind === 'video'
            ? h('div', {
                className: 'dshcv-markband',
                style: {
                  left: timeToPercent(hovered.start) + '%',
                  width: Math.max(timeToPercent(hovered.end) - timeToPercent(hovered.start), 0) + '%',
                },
              })
            : null,
          hovered && hovered.kind === 'video'
            ? h('div', { className: 'dshcv-markhead', style: { left: timeToPercent(hovered.start) + '%' } })
            : null,
          hovered && hovered.kind === 'video' && hovered.end > hovered.start
            ? h('div', { className: 'dshcv-markhead', style: { left: timeToPercent(hovered.end) + '%' } })
            : null,
          hover !== null || drag
            ? h(
                'div',
                {
                  className: 'dshcv-tracktip',
                  style: { left: timeToPercent(drag ? drag.to : hover || 0) + '%' },
                },
                drag && drag.moved
                  ? formatTime(Math.min(drag.from, drag.to)) +
                      '–' +
                      formatTime(Math.max(drag.from, drag.to)) +
                      ' · ' +
                      Math.abs(drag.to - drag.from).toFixed(1) +
                      's'
                  : formatTime(drag ? drag.to : hover || 0),
              )
            : null,
          drag && bandTo > bandFrom
            ? h('div', {
                className: 'dshcv-trackband',
                style: { left: bandFrom + '%', width: bandTo - bandFrom + '%' },
              })
            : null,
        ),
        h(
          'div',
          { className: 'dshcv-videohint' },
          zoomed
            ? t('窗口 {from}–{to}（{scale}）· Alt+滚轮 继续缩放或收回', { from: formatTime(viewStart), to: formatTime(viewEnd), scale: span <= 1.5 ? t('帧级') : span.toFixed(1) + 's' })
            : t('拖动选段 → 标注区间；单击跳转；右键插入入/出点；Alt+滚轮 放大时间轴'),
        ),
        menuAt
          ? h(
              'div',
              {
                className: 'dshcv-videomenu',
                style: { left: menuAt.x + 'px', top: menuAt.y + 'px' },
              },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-menuitem',
                  onClick: () => {
                    putIn(info.current);
                    setMenuAt(null);
                  },
                },
                t('插入入点（{time}）', { time: formatTime(info.current) }),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-menuitem',
                  onClick: () => {
                    putOut(info.current);
                    setMenuAt(null);
                  },
                },
                t('插入出点（{time}）', { time: formatTime(info.current) }),
              ),
              h('div', { className: 'dshcv-menurule' }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-menuitem',
                  disabled: !hasIn && !hasOut,
                  onClick: () => {
                    setInPoint(null);
                    setOutPoint(null);
                    setMenuAt(null);
                  },
                },
                t('清除入出点'),
              ),
            )
          : null,
      );
    }

// An embedded conversation has to supply its own view: the content factory renders
// `conversation.session` through the `views` injection, and the shipped sidebar chat
// passes the same component. Hoisted to module scope so it is not a new type each render.
const EmbeddedConversationView = (viewProps) => viewProps.renderSlot('conversation.session', { view: 'chat' });
// The original always supplies the width handle; the panel has its own splitter, so a no-op
// keeps the factory assembly complete without drawing a second handle.
const NoopWidthControls = () => null;

function CanvasPanel(props) {      useVersion();
      const ratioKey = 'dsh.canvas.ratio.' + (store.sessionId || 'none');
      const [ratio, setRatio] = React.useState(() => {
        try {
          // The split is remembered per session, falling back to the old global key.
          const saved = parseFloat(localStorage.getItem(ratioKey) || localStorage.getItem('dsh.canvas.ratio') || '');
          return saved > 0.2 && saved < 0.8 ? saved : 0.52;
        } catch {
          return 0.52;
        }
      });
      const [helpOpen, setHelpOpen] = React.useState(false);
    // 帮助浮层分「快捷键 / 设置」两页；记住上次打开的页面，避免每次都要再点一次。
    const [helpTab, setHelpTab] = React.useState('keys');
      const panelRef = React.useRef(null);
      // 只在激活标签真的换了时滚一次，不然每次重渲染都会把用户的横向滚动拽回去。
      const scrolledTabRef = React.useRef('');
      const importInputRef = React.useRef(null);
      const paneRef = React.useRef(null);
      // Height of the annotation rail. 0 means "use the default max-height".
      const [railHeight, setRailHeight] = React.useState(() => {
        try {
          const saved = parseFloat(localStorage.getItem('dsh.canvas.rail') || '');
          return saved > 60 ? saved : 0;
        } catch {
          return 0;
        }
      });
      const railHeightRef = React.useRef(railHeight);
      railHeightRef.current = railHeight;

      const startRailDrag = (event) => {
        event.preventDefault();
        const pane = paneRef.current;
        if (!pane) return;
        const rect = pane.getBoundingClientRect();
        const move = (moveEvent) => {
          const next = Math.round(Math.min(rect.height * 0.8, Math.max(80, rect.bottom - moveEvent.clientY)));
          setRailHeight(next);
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          try {
            localStorage.setItem('dsh.canvas.rail', String(railHeightRef.current));
          } catch {
            /* storage is best effort */
          }
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      };
      const [toast, setToast] = React.useState('');
      // Marks ticked as handled stay visible but are left out of the next send.
      const doneCount = store.marks.filter((mark) => mark.done).length;
      const [pickerOpen, setPickerOpen] = React.useState(false);
      const [closing, setClosing] = React.useState(false);
      const reducedMotion = () =>
        Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      const animateOnMount = React.useMemo(() => {
        const reduced = reducedMotion();
        const recent = Date.now() - panelReveal.at < 2000;
        const play = !reduced && !recent;
        if (play) panelReveal.at = Date.now();
        return play;
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      const [revealed, setRevealed] = React.useState(() => !animateOnMount);
      const [animating, setAnimating] = React.useState(animateOnMount);

      React.useEffect(() => {
        if (reducedMotion() || revealed) return undefined;
        const frame = requestAnimationFrame(() => setRevealed(true));
        const timer = setTimeout(() => setAnimating(false), 260);
        return () => {
          cancelAnimationFrame(frame);
          clearTimeout(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);

  
    const closePanel = React.useRef(() => {});
      closePanel.current = () => {
        if (closing) return;
        // The next open is a real one, so let it animate again.
        panelReveal.at = 0;
        if (reducedMotion()) {
          selectPanel(null);
          return;
        }
        setAnimating(true);
        setClosing(true);
        setRevealed(false);
        setTimeout(() => selectPanel(null), 210);
      };
      const bodyRef = React.useRef(null);
      const convRef = React.useRef(null);
      const [convBox, setConvBox] = React.useState(null);

      const active = store.docs.find((doc) => doc.id === store.activeId) || store.docs[0];
    // Breakpoints need the panel's own width: two text columns under ~600px are
    // unreadable, and a stacked split only makes sense while it is tall enough.
    const [paneBox, setPaneBox] = React.useState({ width: 0, height: 0 });
    const [menuOpen, setMenuOpen] = React.useState(false);
    React.useEffect(() => {
      const node = paneRef.current;
      if (!node || typeof ResizeObserver === 'undefined') return undefined;
      const measure = () => {
        const width = node.clientWidth || 0;
        const height = node.clientHeight || 0;
        setPaneBox((current) =>
          Math.abs(current.width - width) < 2 && Math.abs(current.height - height) < 2
            ? current
            : { width, height },
        );
      };
      measure();
      const observer = makeObserver(ResizeObserver, measure);
      observer.observe(node);
      return () => observer.disconnect();
    }, []);

    // Close the header menu on an outside press; Esc is handled by the panel's
    // own key handler below.
    React.useEffect(() => {
      if (!menuOpen) return undefined;
      const onDown = (event) => {
        const target = event.target;
        if (target && typeof target.closest === 'function' && target.closest('.dshcv-headmenu, .dshcv-more')) return;
        setMenuOpen(false);
      };
      window.addEventListener('pointerdown', onDown, true);
      return () => window.removeEventListener('pointerdown', onDown, true);
    }, [menuOpen]);

    // Unknown size (first paint, tests) must not switch the view off.
    const splitWanted = splitState().on && Boolean(secondDoc());
    const splitReady =
      splitWanted &&
      (paneBox.width === 0 || paneBox.width >= 600) &&
      (paneBox.height === 0 || paneBox.height >= 500);
    // Below ~860px two columns squeeze text; stack them instead.
    const splitDir = paneBox.width > 0 && paneBox.width < 860 ? 'column' : splitState().dir;
    // Annotations belong to files, so a split can hold marks from both halves; the
    // toolbar says how many come from the pane you are not looking at.
    const focusedPath =
      store.splitFocus === 'b'
        ? (secondDoc() || {}).path || ''
        : (store.docs.find((doc) => doc.id === store.activeId) || {}).path || '';
    const otherPaneMarks = splitReady
      ? store.marks.filter((mark) => !mark.done && focusedPath && !sameFile(mark.path, focusedPath)).length
      : 0;

      React.useEffect(() => {
        devlog('panel-mount', ['docs=' + store.docs.length, 'hasFactory=' + (typeof props.renderFactorySlot === 'function')]);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);

      // The embedded Conversation sizes its transcript and pins its sticky
      // composer from its own box; a percentage inside an absolutely filled
      // pane left that box content-sized, so the composer scrolled away and the
      // last messages hid under it. Hand it the measured pixels instead.
      React.useEffect(() => {
        const element = convRef.current;
        if (!element || typeof ResizeObserver !== 'function') return undefined;
        const measure = () => {
          const height = element.clientHeight;
          const width = element.clientWidth;
          if (height > 0 && width > 0) setConvBox({ height, width });
        };
        measure();
        const observer = makeObserver(ResizeObserver, measure);
        observer.observe(element);
        return () => observer.disconnect();
      }, []);

      // DSH 0.3 docks the composer and scrolls the transcript by itself: the scroll body is a
      // native `overflow-y:auto` flex item and the seat is sticky inside it. The old workaround
      // (forcing the overlay marker, making the inner view a second scroller) is gone — it
      // nested two scrollers and left the real one unable to move.

      React.useEffect(() => {
        const onKey = (event) => {
          if (!ownsKeyboard(event, panelRef.current)) return;
          const ctrl = event.ctrlKey || event.metaKey;
          if (ctrl && event.key === 'Tab') {
            event.preventDefault();
            cycleDoc(event.shiftKey ? -1 : 1);
            return;
          }
          if (event.altKey && event.key === '\\') {
          event.preventDefault();
          toggleSplit();
          return;
        }
        if (event.altKey && (event.key === '1' || event.key === '2')) {
          const state = splitState();
          if (!state.on) return;
          event.preventDefault();
          if (event.key === '2') {
            if (state.secondId) mutate({ splitFocus: 'b' });
          } else {
            mutate({ splitFocus: 'a' });
          }
          return;
        }
        if (event.key === 'Escape' && menuOpen) {
        event.preventDefault();
        setMenuOpen(false);
        return;
      }
      if (event.key === 'Escape' && splitState().on) {
          event.preventDefault();
          mutate({ split: Object.assign({}, splitState(), { on: false, secondId: null }), splitFocus: 'a' });
          return;
        }
        if (event.altKey && (event.key === 'w' || event.key === 'W')) {
            // Alt+W rather than Ctrl+W: the shell owns the window accelerator.
            event.preventDefault();
            if (store.activeId) closeDoc(store.activeId);
            return;
          }
          if (ctrl && event.key === 'Enter') {
            // Ctrl+Enter sends from anywhere in the panel, including the note fields.
            event.preventDefault();
            if (!store.marks.length) return;
            const result = sendMarks();
            setToast(result === 'ok' ? t('已填入输入框') : result === 'copied' ? t('已复制到剪贴板') : t('发送失败'));
            setTimeout(() => setToast(''), 2200);
            if (autoClearAfterSend()) clearMarks();
            return;
          }
          if (event.key === '?' || (event.shiftKey && event.key === '/')) {
            event.preventDefault();
            setHelpOpen((value) => !value);
            return;
          }
          if (event.key === 'Escape' && helpOpen) setHelpOpen(false);
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [helpOpen]);

      const startDrag = (event) => {
        event.preventDefault();
        const host = bodyRef.current;
        if (!host) return;
        const rect = host.getBoundingClientRect();
        const SPLIT = 9;
        const MIN_CONVERSATION = 320;
        const maxRatio = Math.max(0.25, Math.min(0.8, (rect.width - MIN_CONVERSATION - SPLIT) / rect.width));
        const move = (moveEvent) => {
          const raw = (moveEvent.clientX - rect.left) / rect.width;
          // The canvas pane owns a fixed basis, so the conversation always gets
          // the remainder; clamp before the conversation can hit its floor.
          const next = Math.min(maxRatio, Math.max(0.2, raw));
          setRatio(next);
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          setRatio((current) => {
            try {
              localStorage.setItem(ratioKey, String(current));
            } catch {
              /* ignore */
            }
            return current;
          });
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      };

      const send = () => {
        const result = sendMarks();
        setToast(result === 'ok' ? t('已填入输入框') : result === 'copied' ? t('已复制到剪贴板') : t('没有可发送的标注'));
        setTimeout(() => setToast(''), 2200);
      };

      // A host-side change in the factory slot must not take the whole panel down: if the
      // occurrence throws, fall back to a readable message and keep the rest of the panel.
      let conversation = null;
      if (props.renderFactorySlot) {
        try {
          conversation = props.renderFactorySlot(
            'conversation.content',
            {
              variant: 'embedded',
              phase: 'active',
              hero: false,
              ...(typeof props.openWorkspace === 'function' ? { onWorkspaceSelected: props.openWorkspace } : {}),
            },
            { slots: { views: EmbeddedConversationView, widthControls: NoopWidthControls } },
          );
        } catch (error) {
          devlog('conversation-failed', [String((error && error.message) || error)]);
          conversation = null;
        }
      }
      if (!conversation) conversation = h('div', { className: 'dshcv-empty' }, h('div', null, t('此窗口不支持嵌入对话')));

      return h(
        'div',
        { className: 'dshcv-root', ref: panelRef },
        h(Styles, { panel: true }),
        h(
          'div',
          { className: 'dshcv-head' },
          h('span', { className: 'dshcv-title' }, t('画布')),
          h('span', { className: 'dshcv-path' }, active ? active.path : t('未打开交付物')),
          h('span', { className: 'dshcv-spacer' }),
          // Narrow panels hide the secondary buttons; this opens them as a menu
          // instead of expanding the header in place.
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-btn dshcv-more',
              title: t('更多操作'),
              'aria-haspopup': 'menu',
              'aria-expanded': menuOpen ? 'true' : 'false',
              'data-active': menuOpen ? '1' : '0',
              onClick: () => setMenuOpen((value) => !value),
            },
            '⋯',
          ),
          menuOpen
            ? h(
                'div',
                { className: 'dshcv-headmenu', role: 'menu' },
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'menuitem',
                    className: 'dshcv-menuitem',
                    onClick: () => {
                      setMenuOpen(false);
                      setPickerOpen(true);
                    },
                  },
                  t('打开工作区文件'),
                  h('span', { className: 'dshcv-menukey' }, ''),
                ),
                store.marks.length
                  ? h(
                      'button',
                      {
                        type: 'button',
                        role: 'menuitem',
                        className: 'dshcv-menuitem',
                        onClick: () => {
                          setMenuOpen(false);
                          send();
                        },
                      },
                      t('发送标注 ({count})', { count: pendingMarks().length }),
                    )
                  : null,
                store.marks.length
                  ? h(
                      'button',
                      {
                        type: 'button',
                        role: 'menuitem',
                        className: 'dshcv-menuitem',
                        onClick: () => {
                          setMenuOpen(false);
                          exportMarks();
                        },
                      },
                      t('导出标注 JSON'),
                    )
                  : null,
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'menuitem',
                    className: 'dshcv-menuitem',
                    onClick: () => {
                      setMenuOpen(false);
                      if (importInputRef.current) importInputRef.current.click();
                    },
                  },
                  t('导入标注 JSON'),
                ),
                store.marks.length
                  ? h(
                      'button',
                      {
                        type: 'button',
                        role: 'menuitem',
                        className: 'dshcv-menuitem',
                        onClick: () => {
                          setMenuOpen(false);
                          setFollowHover(!followHover.on);
                        },
                      },
                      t('{state}悬停跟随', { state: followHover.on ? t('关闭') : t('开启') }),
                    )
                  : null,
                store.marks.length
                  ? h(
                      'button',
                      {
                        type: 'button',
                        role: 'menuitem',
                        className: 'dshcv-menuitem',
                        onClick: () => {
                          setMenuOpen(false);
                          clearMarks();
                        },
                      },
                      t('清空标注'),
                    )
                  : null,
                h('div', { className: 'dshcv-menurule' }),
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'menuitem',
                    className: 'dshcv-menuitem',
                    onClick: () => {
                      setMenuOpen(false);
                      setHelpOpen(true);
                    },
                  },
                  t('帮助与键位'),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'menuitem',
                    className: 'dshcv-menuitem',
                    onClick: () => {
                      setMenuOpen(false);
                      closePanel.current();
                    },
                  },
                  t('回到对话'),
                ),
              )
            : null,
          h('button', { type: 'button', className: 'dshcv-btn', onClick: () => setPickerOpen(!pickerOpen) }, t('打开')),
          store.marks.length
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-toggle dshcv-opt',
                  'aria-pressed': followHover.on ? 'true' : 'false',
                  title: t('悬停标注时自动滚动到对应内容'),
                  onClick: () => setFollowHover(!followHover.on),
                },
                t('跟随'),
              )
            : null,
          store.marks.length
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-btn',
                  'data-kind': 'primary',
                  onClick: send,
                  title:
                    doneCount
                      ? t('已处理 {count} 条不参与发送', { count: doneCount })
                      : otherPaneMarks > 0
                        ? t('把两个窗格的标注一起发送（其中 {count} 条来自另一窗格）', { count: otherPaneMarks })
                        : t('把全部标注发送到对话框'),
                },
                t('发送标注 ({count})', { count: pendingMarks().length }),
              otherPaneMarks > 0
                ? h(
                    'span',
                    {
                      className: 'dshcv-opt',
                      style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '11px' },
                      title: t('并排时另一个窗格里的标注会一起发送'),
                    },
                    t('另有 {count} 条在另一侧', { count: otherPaneMarks }),
                  )
              : null,
              )
            : null,
          store.marks.length
            ? h('button', { type: 'button', className: 'dshcv-btn', 'data-kind': 'quiet', onClick: clearMarks }, '清空')
            : null,
          store.marks.length
            ? h(
                'button',
                { type: 'button', className: 'dshcv-btn dshcv-opt', 'data-kind': 'quiet', title: t('导出标注为 JSON'), onClick: () => exportMarks() },
                t('导出'),
              )
            : null,
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-btn dshcv-opt',
              'data-kind': 'quiet',
              title: t('导入标注 JSON（相同位置复用原编号）'),
              onClick: () => {
                if (importInputRef.current) importInputRef.current.click();
              },
            },
            t('导入'),
          ),
          h('input', {
            ref: importInputRef,
            type: 'file',
            accept: 'application/json,.json',
            style: { display: 'none' },
            onChange: async (event) => {
              const picked = event.target.files && event.target.files[0];
              event.target.value = '';
              if (!picked) return;
              try {
                const result = await importMarks(picked);
                setToast(result.ok ? t('已导入 {added} 条{updated}', { added: result.added, updated: result.updated ? t('，更新 {count} 条', { count: result.updated }) : '' }) : result.reason);
              } catch (error) {
                setToast('导入失败：' + errText(error));
              }
            },
          }),
          store.marks.length
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-toggle dshcv-opt',
                  'aria-pressed': sendPrefs.autoClear ? 'true' : 'false',
                  title: t('发送标注后自动清空列表（Ctrl+Enter 也能发送）'),
                  onClick: toggleAutoClear,
                },
                t('发后清空'),
              )
            : null,
          h('button', { type: 'button', className: 'dshcv-btn', onClick: () => closePanel.current() }, t('回到对话')),
        ),
        h(
          'div',
          { className: 'dshcv-body', ref: bodyRef },
          h(
            'div',
            {
              className:
                'dshcv-pane' +
                (animateOnMount ? ' dshcv-reveal' : '') +
                (closing ? ' dshcv-closing' : '') +
                (animating ? ' dshcv-animating' : ''),
              ref: paneRef,
              style: {
                flex: '0 0 ' + (revealed ? Math.round(ratio * 1000) / 10 : 0) + '%',
                minWidth: 0,
              },
            },
            // Storage trouble is reported in place, and dismissing it only hides the
            // message: the marks behind it stay exactly as they were.
            store.storageIssue
              ? h(
                  'div',
                  { className: 'dshcv-notice', key: 'storage-issue', role: 'status' },
                  h('span', null, store.storageIssue),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dshcv-btn',
                      'data-kind': 'quiet',
                      onClick: () => mutate({ storageIssue: '' }),
                    },
                    t('知道了'),
                  ),
                )
              : null,
            store.docs.length
              ? h(
                  'div',
                  { className: 'dshcv-docs' },
                  h('span', { className: 'dshcv-doccount', title: t('已打开 {count} 个交付物', { count: store.docs.length }), 'aria-hidden': 'true' }, String(store.docs.length)),
                  h(
                    'div',
                    { className: 'dshcv-doctabs', role: 'tablist', 'aria-label': t('已打开的交付物') },
                    store.docs.map((doc) =>
                      h(
                        'div',
                        {
                          key: doc.id,
                          className: 'dshcv-dtab',
                          'data-active': doc.id === (active && active.id) ? '1' : '0',
                          'data-second': splitState().on && doc.id === splitState().secondId ? '1' : '0',
                        },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dshcv-dtab-label',
                            role: 'tab',
                            'aria-selected': doc.id === (active && active.id) ? 'true' : 'false',
                            title: doc.path,
                            onClick: () => focusDoc(doc),
                            // 激活的标签始终滚进可视区，别让新开的文件落在溢出区里看不见。
                            ref: (node) => {
                              if (!node || typeof node.scrollIntoView !== 'function') return;
                              if (doc.id !== (active && active.id)) return;
                              if (scrolledTabRef.current === doc.id) return;
                              scrolledTabRef.current = doc.id;
                              try {
                                node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                              } catch {
                                node.scrollIntoView(false);
                              }
                            },
                          },
                          basename(doc.path),
                        ),
                        splitState().on && doc.id === splitState().secondId
                          ? h('span', { className: 'dshcv-dtab-badge', title: t('在第二窗格') }, '2')
                          : null,
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dshcv-dtab-x',
                            title: t('关闭该交付物'),
                            'aria-label': t('关闭 {name}', { name: basename(doc.path) }),
                            onClick: () => closeDoc(doc.id),
                          },
                          '×',
                        ),
                      ),
                    ),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dshcv-btn',
                      'data-kind': splitState().on ? 'primary' : 'default',
                      'aria-pressed': splitState().on ? 'true' : 'false',
                      title: t('并排对比（Alt+\\\\\\\\）'),
                      style: { marginLeft: 'auto' },
                      onClick: toggleSplit,
                    },
                    '⧉',
                  ),
                  splitReady
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'dshcv-btn',
                          'data-kind': 'quiet',
                          title: splitDir === 'column' ? t('改为左右并排') : t('改为上下并排'),
                          onClick: () => setSplit({ dir: splitDir === 'column' ? 'row' : 'column' }),
                        },
                        splitDir === 'column' ? '↕' : '↔',
                      )
                    : null,
                )
              : null,
            pickerOpen
              ? h(FilePicker, {
                  sessionId: store.sessionId,
                  onOpen: (path) => openDoc({ path }),
                  onClose: () => setPickerOpen(false),
                })
              : active
                ? h(
                    'div',
                    {
                      className: 'dshcv-slots',
                      'data-dir': splitDir,
                      'data-split': splitReady ? '1' : '0',
                    },
                    h(
                      'div',
                      {
                        key: 'a',
                        className: 'dshcv-slot',
                        'data-active': splitReady && store.splitFocus === 'b' ? '0' : '1',
                        onMouseDown: () => {
                          if (splitReady && store.splitFocus !== 'a') mutate({ splitFocus: 'a' });
                        },
                        style:
                          splitReady
                            ? { flex: '0 0 ' + Math.round(splitState().ratio * 1000) / 10 + '%' }
                            : { flex: '1 1 0' },
                      },
                      viewerFor(active),
                    ),
                    splitReady
                      ? h(SplitDivider, { key: 'divider', dir: splitState().dir })
                      : null,
                    splitReady
                      ? h(
                          'div',
                          {
                            key: 'b',
                            className: 'dshcv-slot',
                            'data-active': store.splitFocus === 'b' ? '1' : '0',
                            onMouseDown: () => {
                              if (store.splitFocus !== 'b') mutate({ splitFocus: 'b' });
                            },
                            style: { flex: '1 1 0' },
                          },
                          viewerFor(secondDoc()),
                        )
                      : null,
                  )
                : h(
                    'div',
                    { className: 'dshcv-guide' },
                    h(
                      'div',
                      { className: 'dshcv-guidehead' },
                      h('div', { className: 'dshcv-guidetitle' }, t('画布 · 还没有打开交付物')),
                      h(
                        'div',
                        { className: 'dshcv-guidesub' },
                        t('在这里预览文件并逐处标注；每条标注自动编号，可一次性写回对话。'),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'dshcv-guideactions' },
                      h(
                        'button',
                        { type: 'button', className: 'dshcv-btn', 'data-kind': 'primary', onClick: () => setPickerOpen(true)  },
                        t('打开工作区文件'),
                      ),
                      h(
                        'span',
                        { className: 'dshcv-guidehint' },
                        store.sessionId
                          ? t('或让模型调用 canvas 工具，打开的文件会自动出现在这里')
                          : t('等待会话连接后即可打开文件…'),
                      ),
                    ),
                    h(
                      'ol',
                      { className: 'dshcv-steps' },
                      h('li', null, h('b', null, t('打开')), t('　点左上「打开工作区文件」，或由模型工具打开；同一文件只保留一个标签。')),
                      h(
                        'li',
                        null,
                        h('b', null, t('选取')),
                        t('　文本划选行、HTML 点选元素、图片框选区域、表格点选单元格、三维点选三角面、DXF 点选图元、PSD 点取样像素。'),
                      ),
                      h(
                        'li',
                        null,
                        h('b', null, t('发送')),
                        t('　在下方标注里写意见 → 点「发送标注」，按编号写入输入框；「清空」从 1 重新编号。'),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'dshcv-guidefoot' },
                      h('span', { className: 'dshcv-guidesec' }, t('支持')),
                      h(
                        'span',
                        { className: 'dshcv-tags' },
                        ['md', 'txt', 'html', 'svg', 'png/jpg', 'pdf', 'docx', 'xlsx', 'pptx', 'csv', 'stl/obj/ply', '3mf/glb', 'dxf', 'psd', 'sketch'].map((tag) =>
                          h('span', { key: tag, className: 'dshcv-tag' }, tag),
                        ),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'dshcv-guidefoot' },
                      h('span', { className: 'dshcv-guidesec' }, t('快捷键')),
                      h(
                        'span',
                        { className: 'dshcv-tags' },
                        [t('Alt+S 暂停/继续'), t('Alt+A/D 逐帧'), t('Ctrl+F 搜索'), t('? 全部键位')].map((tag) =>
                          h('span', { key: tag, className: 'dshcv-tag' }, tag),
                        ),
                      ),
                    ),
                  ),
            store.marks.length
              ? h('div', {
                  className: 'dshcv-hsplit',
                  title: t('拖动调整标注区高度（双击复位）'),
                  onPointerDown: startRailDrag,
                  onDoubleClick: () => {
                    setRailHeight(0);
                    try {
                      localStorage.removeItem('dsh.canvas.rail');
                    } catch {
                      /* ignore */
                    }
                  },
                })
              : null,
            h(MarksRail, {
              style: railHeight ? { flex: '0 0 ' + railHeight + 'px', maxHeight: 'none' } : undefined,
            }),
          ),
          h('div', { className: 'dshcv-split', onPointerDown: startDrag, title: t('拖动调整宽度') }),
          h(
            'div',
            { className: 'dshcv-conv', ref: convRef },
            h(
              React.Suspense,
              { fallback: h('div', { className: 'dshcv-empty' }, t('对话加载中…')) },
              h(
                'div',
                {
                  className: 'dshcv-convfill',
                  style: convBox ? { width: convBox.width + 'px', height: convBox.height + 'px' } : undefined,
                },
                conversation,
              ),
            ),
          ),
        ),
        store.flash ? h('div', { className: 'dshcv-toast' }, store.flash) : null,
        toast ? h('div', { className: 'dshcv-toast dshcv-toast-2' }, toast) : null,
        helpOpen
          ? h(
              React.Fragment,
              { key: 'help-layer' },
              // A click outside the card dismisses it, so closing never depends on the
              // panel owning the keyboard.
              h('div', {
                className: 'dshcv-helpbackdrop',
                key: 'help-backdrop',
                onClick: () => setHelpOpen(false),
              }),
              h(
                'div',
                {
                  className: 'dshcv-help',
                  key: 'help',
                  role: 'dialog',
                  'aria-label': helpTab === 'settings' ? t('帮助：设置') : t('帮助：快捷键'),
                  'aria-modal': 'true',
                },
                h(
                  'div',
                  { className: 'dshcv-helphead' },
                  h('span', null, helpTab === 'settings' ? t('帮助 · 设置') : t('帮助 · 快捷键')),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dshcv-btn',
                      'data-kind': 'quiet',
                      title: t('关闭帮助（Esc 或 ?）'),
                      'aria-label': t('关闭帮助'),
                      onClick: () => setHelpOpen(false),
                    },
                    t('关闭'),
                  ),
                ),
                // 页签表达「内容区停在哪一页」：aria-selected + 下划线，与开关的 aria-pressed 分开。
                h(
                  'div',
                  { className: 'dshcv-tabs', role: 'tablist', 'aria-label': t('帮助内容') },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dshcv-tab',
                      role: 'tab',
                      id: 'dshcv-help-tab-keys',
                      'aria-selected': helpTab === 'keys' ? 'true' : 'false',
                      'aria-controls': 'dshcv-help-panel-keys',
                      tabIndex: helpTab === 'keys' ? 0 : -1,
                      onClick: () => setHelpTab('keys'),
                      onKeyDown: (event) => moveHelpTab(event, helpTab, setHelpTab),
                    },
                    t('快捷键'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dshcv-tab',
                      role: 'tab',
                      id: 'dshcv-help-tab-settings',
                      'aria-selected': helpTab === 'settings' ? 'true' : 'false',
                      'aria-controls': 'dshcv-help-panel-settings',
                      tabIndex: helpTab === 'settings' ? 0 : -1,
                      onClick: () => setHelpTab('settings'),
                      onKeyDown: (event) => moveHelpTab(event, helpTab, setHelpTab),
                    },
                    t('设置'),
                  ),
                ),
                h(
                  'div',
                  {
                    className: 'dshcv-helppanel',
                    role: 'tabpanel',
                    id: 'dshcv-help-panel-keys',
                    'aria-labelledby': 'dshcv-help-tab-keys',
                    hidden: helpTab !== 'keys',
                  },
                  [
                ['Alt+S', t('暂停 / 继续（单手，悬停面板即可）')],
                ['Alt+A / Alt+D', t('后退 / 前进一帧（Shift 为 100ms）')],
                ['← →', t('逐帧步进（备用，Shift 为 100ms）')],
                ['F', t('复位取景（Shift+F 也复位视角）')],
                ['1-7', t('前 / 后 / 右 / 左 / 顶 / 底 / 等轴测')],
                ['Ctrl+Tab', t('切换标签（加 Shift 反向）')],
                ['Alt+W', t('关闭当前标签')],
['Alt+\\', t('并排对比（再按一次收起）')],
['Alt+1 / Alt+2', t('在并排的两个窗格里切换焦点')],
['Esc', t('并排时先退出并排')],
                ['?', t('显示 / 隐藏本帮助')],
                  ].map(([key, label]) => h('div', { key }, h('kbd', null, key), label)),
                ),
                h(
                  'div',
                  {
                    className: 'dshcv-helppanel',
                    role: 'tabpanel',
                    id: 'dshcv-help-panel-settings',
                    'aria-labelledby': 'dshcv-help-tab-settings',
                    hidden: helpTab !== 'settings',
                  },
                  settingRow(
                    t('打开方式'),
                    t('新产物自动打开'),
                    autoOpenNew(),
                    () => setAutoOpenNew(!autoOpenNew()),
                    t('模型产出新文件时切到画布并选中它；关闭后提示词也会改为不主动打开。同一开关也出现在插件配置里{memory}', {
                      memory: openPrefs.persisted === 'memory' ? t('（当前配置不可写，仅本次运行有效）') : '',
                    }),
                  ),
                  settingRow(t('打开方式'), t('记住路径'), pickerRemember(), togglePickerRemember, t('文件选择器下次回到上次目录')),
                  settingRow(t('标注'), t('发送后清空'), autoClearAfterSend(), toggleAutoClear, t('发送标注后清空列表')),
                  settingRow(t('标注'), t('悬停高亮'), followHoverOn(), () => setFollowHover(!followHoverOn()), t('悬停标注行时高亮画布中的位置')),
                  settingRow(t('预览'), t('注入标注脚本'), injectScriptAllowed(), toggleInjectScript, t('HTML 预览内是否运行点选脚本')),
                  settingRow(t('诊断'), t('渲染调试计数'), debugRender(), toggleDebugRender, t('显示三角形 / 绘制计数')),
                  h(
                    'div',
                    { style: { marginTop: '10px', display: 'flex', gap: '8px' } },
                    h(
                      'button',
                      { type: 'button', className: 'dshcv-btn', onClick: () => copyDiagnostics(setFlash) },
                      t('复制诊断信息'),
                    ),
                    h(
                      'button',
                      { type: 'button', className: 'dshcv-btn', 'data-kind': 'quiet', onClick: () => setHelpTab('keys') },
                      t('看快捷键'),
                    ),
                  ),
                ),
              ),
            )
          : null,
      );
    }

    // 页签的键盘行为：← → 循环、Home / End 到头尾；换页后把焦点交给新的当前页，
    // 读屏才会跟着念出「设置，标签页，已选中」。
    const moveHelpTab = (event, current, select) => {
      const order = ['keys', 'settings'];
      const at = order.indexOf(current);
      let next = null;
      if (event.key === 'ArrowRight') next = order[(at + 1) % order.length];
      else if (event.key === 'ArrowLeft') next = order[(at - 1 + order.length) % order.length];
      else if (event.key === 'Home') next = order[0];
      else if (event.key === 'End') next = order[order.length - 1];
      if (!next || next === current) return;
      event.preventDefault();
      select(next);
      const node =
        typeof document !== 'undefined' && document.getElementById
          ? document.getElementById('dshcv-help-tab-' + next)
          : null;
      if (node && typeof node.focus === 'function') node.focus();
    };

    // 设置页的一行：分组标签 + 开关 + 一句说明。标签短，解释放 title 与右侧弱化文字。
    const settingRow = (group, label, value, onToggle, hint) =>
      h(
        'div',
        { className: 'dshcv-settingrow', title: hint },
        h('kbd', null, group),
        h(
          'button',
          {
            type: 'button',
            className: 'dshcv-toggle',
            'aria-pressed': value ? 'true' : 'false',
            title: hint,
            onClick: onToggle,
          },
          label,
        ),
        h('span', { className: 'dshcv-settinghint' }, value ? t('开') : t('关')),
      );

    // 「复制诊断信息」：只复制计数与预算，不含文档正文与标注内容。
    const copyDiagnostics = (flash) => {
      let text = '';
      try {
        text = JSON.stringify(resourceReport(), null, 2);
      } catch (error) {
        text = 'resourceReport failed: ' + (error && error.message ? error.message : String(error));
      }
      const files = [];
      if (files.length >= 0) {
        /* noop */
      }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(
            () => flash(t('诊断信息已复制')),
            () => fallbackCopy(text, flash),
          );
          return;
        }
      } catch {
        /* fall through to the textarea path */
      }
      fallbackCopy(text, flash);
    };

    const fallbackCopy = (text, flash) => {
      try {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', 'readonly');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
        flash(t('诊断信息已复制'));
      } catch {
        flash(t('复制失败，可在控制台执行 __dshCanvasReport()'));
      }
    };
