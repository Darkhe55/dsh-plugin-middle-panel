
    // ---------------- html viewer with element picking ----------------
    // Injected into the preview document: element picking, the 0.5s dwell
    // spotlight, and animation freeze/scrub control (CSS, WAAPI and SMIL).
    const PICKER_SCRIPT = [
      '(function(){',
      'var box=null,dwellEl=null,dwellTimer=null,spotEl=null,paused=false;',
      // Freeze JS frame loops too: queue requestAnimationFrame callbacks while
      // frozen and release them on resume, so rAF-driven motion stops with the
      // rest of the timeline (a loop that captured the original function and
      // never reads window.requestAnimationFrame again stays out of reach).
      'var origRaf=window.requestAnimationFrame,origCaf=window.cancelAnimationFrame,rafQueue=[],rafSeq=0;',
      'window.requestAnimationFrame=function(cb){if(!paused)return origRaf.call(window,cb);rafSeq+=1;rafQueue.push({id:rafSeq,cb:cb});return rafSeq;};',
      'window.cancelAnimationFrame=function(id){for(var i=0;i<rafQueue.length;i++){if(rafQueue[i].id===id){rafQueue.splice(i,1);return;}}return origCaf?origCaf.call(window,id):undefined;};',
      'function releaseRaf(){var queue=rafQueue;rafQueue=[];for(var i=0;i<queue.length;i++){try{origRaf.call(window,queue[i].cb);}catch(e){}}}',
      'function runOneRaf(){var next=rafQueue.shift();if(!next)return false;try{next.cb(performance.now());}catch(e){}return true;}',
      'function overlay(){if(box)return box;box=document.createElement("div");',
      'box.style.cssText="position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #2f6feb;background:rgba(47,111,235,.12);border-radius:2px;display:none";',
      'document.documentElement.appendChild(box);return box;}',
      'function hideBox(){if(box)box.style.display="none";}',
      'function sel(el){if(el.id)return "#"+el.id;var parts=[];var node=el;var depth=0;',
      'while(node&&node.nodeType===1&&depth<5){var p=node.tagName.toLowerCase();',
      'var cls=(node.getAttribute("class")||"").trim().split(/\\s+/).filter(Boolean).slice(0,2);',
      'if(cls.length)p+="."+cls.join(".");',
      'var parent=node.parentElement;',
      'if(parent){var same=[];var kids=parent.children;for(var i=0;i<kids.length;i++){if(kids[i].tagName===node.tagName)same.push(kids[i]);}if(same.length>1)p+=":nth-of-type("+(same.indexOf(node)+1)+")";}',
      'parts.unshift(p);node=node.parentElement;depth++;}return parts.join(" > ");}',
      // dwell spotlight
      'function clearSpot(){var marks=document.querySelectorAll("[data-dshcv-focus],[data-dshcv-path]");for(var i=0;i<marks.length;i++){marks[i].removeAttribute("data-dshcv-focus");marks[i].removeAttribute("data-dshcv-path");}spotEl=null;document.documentElement.removeAttribute("data-dshcv-spotlight");}',
      'function markSpot(el){clearSpot();var node=el,first=true,guard=0;',
      'while(node&&node.nodeType===1&&node!==document.documentElement&&guard<64){node.setAttribute(first?"data-dshcv-focus":"data-dshcv-path","");first=false;node=node.parentElement;guard++;}',
      'document.documentElement.setAttribute("data-dshcv-spotlight","");spotEl=el;}',
      // animation control
      'function anims(){try{return document.getAnimations?document.getAnimations():[];}catch(e){return [];}}',
      'function svgRoots(){return document.querySelectorAll("svg");}',
// Nothing animates here, so picking needs no pause: the page is already still.
// A document is still when nothing animates. getCurrentTime() is the SVG document
// timeline and keeps counting in a static file, so it cannot be used as a signal:
// look for actual SMIL elements plus CSS/WAAPI animations instead.
'function smilCount(){try{return document.querySelectorAll("animate,animateMotion,animateTransform,animateColor,set").length;}catch(e){return 0;}}',
'function frozen(){if(paused)return true;try{if(anims().length)return false;}catch(e){}if(smilCount())return false;return true;}',
      'function pauseAll(){var list=anims();for(var i=0;i<list.length;i++){try{list[i].pause();}catch(e){}}',
      'var roots=svgRoots();for(var j=0;j<roots.length;j++){try{roots[j].pauseAnimations&&roots[j].pauseAnimations();}catch(e){}}paused=true;report();}',
      'function resumeAll(){var list=anims();for(var i=0;i<list.length;i++){try{list[i].play();}catch(e){}}',
      'var roots=svgRoots();for(var j=0;j<roots.length;j++){try{roots[j].unpauseAnimations&&roots[j].unpauseAnimations();}catch(e){}}paused=false;releaseRaf();hideBox();report();}',
      'function seek(ms){var at=Math.max(0,Number(ms)||0);var list=anims();',
      'for(var i=0;i<list.length;i++){try{var a=list[i],end=1e9;var t=a.effect&&a.effect.getComputedTiming?a.effect.getComputedTiming():null;if(t&&t.endTime)end=t.endTime;a.currentTime=Math.min(at,end);}catch(e){}}',
      'var roots=svgRoots();for(var j=0;j<roots.length;j++){try{roots[j].setCurrentTime&&roots[j].setCurrentTime(at/1000);}catch(e){}}report();}',
      'function stepFrame(dir){var delta=(dir||1)*16;var list=anims();',
      'for(var i=0;i<list.length;i++){try{var a=list[i],d=Number(a.currentTime)||0;a.pause();a.currentTime=Math.max(0,d+delta);}catch(e){}}',
      'var roots=svgRoots();for(var j=0;j<roots.length;j++){try{var root=roots[j];root.pauseAnimations&&root.pauseAnimations();',
      'var now=root.getCurrentTime?root.getCurrentTime():0;root.setCurrentTime&&root.setCurrentTime(Math.max(0,now+delta/1000));}catch(e){}}',
      'if((dir||1)>0)runOneRaf();paused=true;report();}',
      'function report(){var list=anims(),duration=0,current=0;',
      'for(var i=0;i<list.length;i++){try{var a=list[i];var t=a.effect&&a.effect.getComputedTiming?a.effect.getComputedTiming():null;',
      'var end=t&&t.endTime?t.endTime:0;if(isFinite(end)&&end>duration)duration=end;var c=Number(a.currentTime)||0;if(isFinite(c)&&c>current)current=c;}catch(e){}}',
      'parent.postMessage({source:"dshcv-anim",state:{paused:paused,duration:Math.round(duration),current:Math.round(current),count:list.length,raf:rafQueue.length}},"*");}',
      // pointer behaviour: every attention-drawing affordance (hover outline and
      // dwell spotlight) belongs to the frozen frame, so a playing preview is
      // left exactly as the document ships it.
      'document.addEventListener("mousemove",function(e){var el=e.target;if(!el||el.nodeType!==1)return;',
      'if(!frozen()){hideBox();dwellEl=el;if(spotEl||document.documentElement.hasAttribute("data-dshcv-spotlight"))clearSpot();return;}',
      'var b=overlay();var r=el.getBoundingClientRect();b.style.display="block";b.style.left=r.left+"px";b.style.top=r.top+"px";b.style.width=r.width+"px";b.style.height=r.height+"px";',
      'if(el!==dwellEl){dwellEl=el;clearSpot();clearTimeout(dwellTimer);dwellTimer=setTimeout(function(){if(dwellEl===el)markSpot(el);},500);}},true);',
      'document.addEventListener("mouseleave",function(){dwellEl=null;clearTimeout(dwellTimer);clearSpot();hideBox();},true);',
      // Playing: clicks belong to the document (its handlers, its animations).
      // Paused: they pick the element and create a numbered mark instead.
      'document.addEventListener("click",function(e){var el=e.target;if(!el||el.nodeType!==1)return;if(!frozen())return;e.preventDefault();e.stopPropagation();',
      'var r=el.getBoundingClientRect();var text=(el.innerText||el.textContent||"").trim().slice(0,240);',
      'parent.postMessage({source:"dshcv-picker",selector:sel(el),tag:el.tagName.toLowerCase(),text:text,rect:[Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)]},"*");},true);',
      'document.addEventListener("keydown",function(e){var t=e.target;if(t&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName||"")))return;var step=e.shiftKey?100:16;',
      // Alt + A/S/D: one left hand, no browser or IME collisions (Space toggles
      // IMEs, scrolls the page and is claimed by most embedded players).
      'if(e.altKey&&(e.key==="s"||e.key==="S")){e.preventDefault();paused?resumeAll():pauseAll();}',
      'else if(e.altKey&&(e.key==="a"||e.key==="A")){e.preventDefault();pauseAll();var t2=anims();var c=0;for(var i=0;i<t2.length;i++){try{c=Math.max(c,Number(t2[i].currentTime)||0);}catch(x){}}seek(c-step);}',
      'else if(e.altKey&&(e.key==="d"||e.key==="D")){e.preventDefault();pauseAll();var u=anims();var d=0;for(var i=0;i<u.length;i++){try{d=Math.max(d,Number(u[i].currentTime)||0);}catch(x){}}seek(d+step);}',
      'else if(e.key==="ArrowLeft"){e.preventDefault();pauseAll();var t3=anims();var c3=0;for(var i=0;i<t3.length;i++){try{c3=Math.max(c3,Number(t3[i].currentTime)||0);}catch(x){}}seek(c3-step);}',
      'else if(e.key==="ArrowRight"){e.preventDefault();pauseAll();var u3=anims();var d3=0;for(var i=0;i<u3.length;i++){try{d3=Math.max(d3,Number(u3[i].currentTime)||0);}catch(x){}}seek(d3+step);}',
      'else if(e.key==="p"||e.key==="P"){paused?resumeAll():pauseAll();}},true);',
      'window.addEventListener("message",function(e){if(e.source!==window.parent)return;var d=e.data;if(!d||d.source!=="dshcv-cmd")return;',
      'if(d.cmd==="pause")pauseAll();else if(d.cmd==="resume")resumeAll();else if(d.cmd==="seek")seek(d.time);',
      'else if(d.cmd==="step")stepFrame(d.dir||1);',
      'else if(d.cmd==="state")report();else if(d.cmd==="spot"){var spotTarget=null;if(d.selector){try{spotTarget=document.querySelector(d.selector);}catch(spotError){}}if(spotTarget){markSpot(spotTarget);}else{clearSpot();}}},false);',
      'setTimeout(report,300);',
      '})();',
    ].join('\n');

    const SPOTLIGHT_CSS = [
      'html[data-dshcv-spotlight] *{opacity:.45 !important;transition:opacity .18s cubic-bezier(.33,0,.2,1) !important}',
      'html[data-dshcv-spotlight] [data-dshcv-path]{opacity:1 !important}',
      'html[data-dshcv-spotlight] [data-dshcv-focus],html[data-dshcv-spotlight] [data-dshcv-focus] *{opacity:1 !important}',
      '@media (prefers-reduced-motion: reduce){html[data-dshcv-spotlight] *{transition:none !important}}',
    ].join('\n');

    const injectPicker = (html) => {
      const style = '<style data-dshcv-spotlight>' + SPOTLIGHT_CSS + '</style>';
      const tag = '<scr' + 'ipt>' + PICKER_SCRIPT + '</scr' + 'ipt>';
      let next = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, style + '</head>') : style + html;
      if (/<\/body>/i.test(next)) return next.replace(/<\/body>/i, tag + '</body>');
      return next + tag;
    };

    // Shared animation transport bar: pause, capture the next interaction,
    // scrub the timeline, and step single frames. Every control clamps to the
    // same span, so stepping cannot leave the timeline.
    function AnimBar(props) {
      const { anim, onPause, onResume, onSeek, onStep } = props;
      const finite = Number.isFinite(anim.duration) && anim.duration > 0 ? anim.duration : 0;
      // Looping animations report no finite end, so the span grows with the
      // elapsed time instead of collapsing to a meaningless value.
      const span = Math.max(finite, Math.min(30000, Math.max(1000, anim.current || 0)));
      const current = Math.min(Math.max(0, anim.current || 0), span);
      const clamp = (value) => Math.min(span, Math.max(0, Math.round(value)));
      const step = (delta) => {
        if (onStep) {
          onStep(delta > 0 ? 1 : -1);
          return;
        }
        onSeek(clamp(current + delta));
      };
      const canBack = current > 0;
      const canForward = Boolean(onStep) || current < span;
      return h(
        'div',
        { className: 'dshcv-tools' },
        h(
          'button',
          { type: 'button', className: 'dshcv-btn', title: t('暂停 / 继续（Alt+S）'), onClick: anim.paused ? onResume : onPause },
          anim.paused ? t('继续') : t('暂停'),
        ),
        anim.paused
          ? h('input', {
              type: 'range',
              className: 'dshcv-range',
              min: 0,
              max: span,
              step: 16,
              value: current,
              onChange: (event) => onSeek(clamp(Number(event.target.value))),
            })
          : null,
        h(
          'span',
          { className: 'dshcv-msg', title: anim.paused ? t('定格中：悬停任意元素 0.5 秒，其余元素淡化') : t('Alt+S 暂停 / 继续') },
          anim.paused
            ? t('{current} ms / {span} ms{raf}', { current: Math.round(current), span: Math.round(span), raf: anim.raf ? t(' · JS 帧 {raf}', { raf: anim.raf }) : '' })
            : anim.count || anim.raf
              ? t('{count} 个动画{raf}', { count: anim.count || 0, raf: anim.raf ? t(' · JS 帧 {raf}', { raf: anim.raf }) : '' })
              : t('无动画'),
        ),
        injectScriptAllowed()
          ? null
          : h('span', { className: 'dshcv-msg', title: t('按 ? 打开帮助可重新开启') }, t('标注脚本已禁用')),
        anim.paused
          ? h(
              'button',
              {
                type: 'button',
                className: 'dshcv-btn',
                'data-icon': '1',
                title: t('后退一帧（JS 帧无法回退）'),
                disabled: !canBack,
                onClick: () => step(-16),
              },
              '−',
            )
          : null,
        anim.paused
          ? h(
              'button',
              {
                type: 'button',
                className: 'dshcv-btn',
                'data-icon': '1',
                title: onStep ? t('前进一帧（含一个 JS 帧）') : t('前进一帧'),
                disabled: !canForward,
                onClick: () => step(16),
              },
              '+',
            )
          : null,
      );
    }

    function HtmlDoc(props) {
      const { doc, sessionId } = props;
      const [state, setState] = React.useState({ status: 'idle', url: '', error: '' });
      const [anim, setAnim] = React.useState({ paused: false, duration: 0, current: 0, count: 0 });
      const frameRef = React.useRef(null);
      const rootRef = React.useRef(null);
      const pausedRef = React.useRef(false);

      const post = (cmd, extra) => {
        const frame = frameRef.current;
        if (!frame || !frame.contentWindow) return;
        frame.contentWindow.postMessage(Object.assign({ source: 'dshcv-cmd', cmd }, extra || {}), '*');
      };

      // Rail hover spotlights the same element inside the preview document.
      const hovered = useHoverMark(doc.path);
      const hoverSelector = hovered && hovered.kind === 'element' ? hovered.selector || '' : '';
      React.useEffect(() => {
        if (state.status !== 'ready') return;
        post('spot', { selector: hoverSelector });
      }, [hoverSelector, state.status]);

      // Space pauses and resumes; both stay inert while the user types outside
      // the panel.
      React.useEffect(() => {
        const onKey = (event) => {
          if (!ownsKeyboard(event, rootRef.current)) return;
          if (document.activeElement === frameRef.current) return;
          if (event.altKey && (event.key === 's' || event.key === 'S')) {
            event.preventDefault();
            const next = !pausedRef.current;
            pausedRef.current = next;
            setAnim((previous) => Object.assign({}, previous, { paused: next }));
            post(next ? 'pause' : 'resume');
            return;
          }
          // Frame stepping must also work while the preview iframe does not own
          // the keyboard, so the panel forwards it like pause does.
          if (event.altKey && (event.key === 'a' || event.key === 'A' || event.key === 'd' || event.key === 'D')) {
            event.preventDefault();
            const forward = event.key === 'd' || event.key === 'D';
            pausedRef.current = true;
            setAnim((previous) => Object.assign({}, previous, { paused: true }));
            post('step', { dir: forward ? 1 : -1 });
          }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);

      React.useEffect(() => {
        if (!sessionId) {
          setState({ status: 'idle', url: '', error: t('等待会话…') });
          return undefined;
        }
        const controller = new AbortController();
        let cancelled = false;
        let objectUrl = '';
        setState({ status: 'loading', url: '', error: '' });
        readTextPages(sessionId, doc.path, controller.signal)
          .then(async (page) => {
            let html = page.text;
            if (!html) {
              const bytes = await readBytesFile(sessionId, doc.path, controller.signal);
              if (bytes) html = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
            }
            if (cancelled) return;
            objectUrl = createObjectUrl(
  new Blob([injectScriptAllowed() ? injectPicker(html) : html], { type: 'text/html' }),
);
            setState({ status: 'ready', url: objectUrl, error: '' });
          })
          .catch((error) => {
            if (cancelled) return;
            setState({ status: 'failed', url: '', error: errText(error) });
          });
        return () => {
          cancelled = true;
          controller.abort();
          if (objectUrl) revokeObjectUrl(objectUrl);
        };
      }, [doc.path, sessionId]);

      React.useEffect(() => {
        const onMessage = (event) => {
          const frame = frameRef.current;
          if (!frame || event.source !== frame.contentWindow) return;
          const data = event.data;
          if (!data) return;
          if (data.source === 'dshcv-anim' && data.state) {
            pausedRef.current = Boolean(data.state.paused);
            setAnim(data.state);
          }
          if (data.source !== 'dshcv-picker') return;
          addMark({
            kind: 'element',
            path: doc.path,
            selector: String(data.selector || ''),
            quote: String(data.text || ''),
            rect: Array.isArray(data.rect) ? data.rect : undefined,
          });
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
      }, [doc.path]);

      // Closing or switching away stops the preview: pause its animation loop first, then
      // detach the document so no scripts keep running behind the panel.
      React.useEffect(() => {
        if (state.status !== 'ready' || !state.url) return undefined;
        return () => {
          const frame = frameRef.current;
          if (!frame) return;
          try {
            post('pause');
          } catch (error) {
            /* frame already gone */
          }
          try {
            frame.src = 'about:blank';
          } catch (error) {
            /* already detached */
          }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [state.status, state.url]);

      if (state.status === 'failed') {
        return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法预览该 HTML')), h('div', null, state.error));
      }
      if (state.status !== 'ready') {
        return h('div', { className: 'dshcv-empty' }, h('div', null, state.status === 'loading' ? t('渲染中…') : state.error || '……'));
      }
      return h(
        'div',
        { ref: rootRef, style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
        // A document that ships nothing animated needs no playback UI: the frame is
        // already still, so picking works directly.
        anim.count > 0
          ? h(AnimBar, {
            anim,
            onPause: () => post('pause'),
            onResume: () => post('resume'),
            onSeek: (time) => post('seek', { time }),
            onStep: (dir) => post('step', { dir }),
          })
          : null,
        h(
          FitStage,
          { enabled: props.fit, designWidth: 1280 },
          h('iframe', {
            ref: frameRef,
            src: state.url,
            title: 'canvas html preview',
            sandbox: 'allow-scripts',
            onLoad: () => post('state'),
            style: { flex: '1 1 auto', width: '100%', height: '100%', border: '0', background: '#fff' },
          }),
        ),
      );
    }
