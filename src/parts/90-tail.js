
    // ---------------- registrations ----------------
    const GuardedPanel = guardPanel(CanvasPanel);
    const GuardedBridge = guardPanel(Bridge);
    const GuardedToolCard = guardPanel(CanvasToolCard);

    return {
      inject: ['slots', 'remote', 'remote:workspaceFiles', 'locale', 'uiConversation'],
      apply(ctx) {
        ctxRef = ctx;
        // Register the panel dictionaries before anything renders, so the first paint is already
        // in the reader's language.
        try {
          installLocale(ctx);
        } catch (error) {
          console.error("[canvas] locale setup failed:", error && error.message ? error.message : String(error));
        }
        devlog('apply', [
          'layout=' + typeof ctx.get('layout'),
          'files=' + typeof ctx.get('remote:workspaceFiles'),
        ]);

        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_KEY }, GuardedPanel));

        // Make annotation quotes in user messages clickable: the user-text rule
        // recognizes the hidden locator emitted with each sent quote, and the
        // keyed slot renders it as the same blue quote text used by DSH.
        try {
          if (ctx.uiConversation && ctx.uiConversation.userText && typeof ctx.uiConversation.userText.register === 'function') {
            ctx.effect(
              () => ctx.uiConversation.userText.register(canvasAnnotationQuoteRule),
              'canvas: clickable annotation quotes',
            );
            ctx.slots.inject('conversation.user.text.node', () =>
              ctx.slots.register(
                { name: 'conversation.user.text.node', key: CANVAS_QUOTE_NODE, priority: 100 },
                CanvasAnnotationQuote,
              ),
            );
          }
        } catch (error) {
          devlog('sent-quote-register-failed', [errText(error)]);
        }

        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register({ name: 'conversation.composer.dock', id: 'canvas-bridge', order: -100 }, GuardedBridge),
        );

        ctx.slots.inject('tool.call.toolview', () =>
          ctx.slots.register({ name: 'tool.call.toolview', key: 'canvas' }, GuardedToolCard),
        );

        ctx.slots.inject('conversation.session.header.utilities', () =>
          ctx.slots.register(
            { name: 'conversation.session.header.utilities', id: 'canvas-panel-open', order: 60 },
            function OpenCanvasButton() {
              return h(
                React.Fragment,
                null,
                h(Styles),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dshcv-btn',
                    'data-kind': 'quiet',
                    title: t('画布面板 / Canvas panel'),
                    'aria-label': t('画布面板'),
                    onClick: () => selectPanel(PANEL_KEY),
                  },
                  h(
                    'svg',
                    {
                      width: 14,
                      height: 14,
                      viewBox: '0 0 16 16',
                      fill: 'none',
                      'aria-hidden': true,
                      style: { flex: '0 0 auto' },
                    },
                    h('rect', { x: 2.25, y: 2.75, width: 11.5, height: 10.5, rx: 2.25, stroke: 'currentColor', strokeWidth: 1.4 }),
                    h('path', { d: 'M6.6 3.2v9.6', stroke: 'currentColor', strokeWidth: 1.4 }),
                  ),
                  t('画布'),
                ),
              );
            },
          ),
        );
      },
    };
  },
});
