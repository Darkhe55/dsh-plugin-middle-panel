/**
 * Locale support for the canvas panel.
 *
 * DSH ships eight built-in locales (zh, en, ja, es, fr, de, ru, pt) and exposes a locale service
 * that plugins register dictionaries with. The panel uses the Chinese string itself as the
 * message id: `zh` needs no dictionary at all (a missing key renders the key), and every other
 * language maps the same id to its translation. Missing translations fall through the locale
 * service's chain to `en`, so a partially translated language still reads correctly.
 *
 * `t` reads the bound translator at call time, so a component re-render after a locale change
 * picks the new language up without a reload; the subscription in `installLocale` drives that
 * re-render through the panel's own `notify`.
 */

// The set DSH ships. Kept here so a test can assert the panel follows the host's list.
const CANVAS_LOCALES = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'];
const CANVAS_LOCALE_NS = 'canvas-panel';

// Filled in per language; only languages with entries are registered.
const CANVAS_DICTS = { en: {}, ja: {}, es: {}, fr: {}, de: {}, ru: {}, pt: {} };

var canvasTranslate = null;

function substitute(template, params) {
  if (!params) return template;
  return String(template).replace(/\{(\w+)\}/g, (match, name) => (params[name] === undefined ? match : String(params[name])));
}

// Translate one message id. `params` fills `{name}` placeholders, which keep word order free per
// language instead of forcing concatenation.
function t(msgid, params) {
  const source = String(msgid);
  if (!canvasTranslate) return substitute(source, params);
  let translated;
  try {
    translated = canvasTranslate(source);
  } catch (error) {
    translated = source;
  }
  return substitute(translated === undefined ? source : translated, params);
}

const installLocale = (ctx) => {
  const locale = ctx && ctx.locale;
  if (!locale || typeof locale.register !== 'function' || typeof locale.bind !== 'function') return false;
  // Chinese is the message id itself, but the service resolves the fallback chain (zh → en)
  // before it falls back to the key — so an identity dictionary keeps the Chinese copy.
  const chinese = {};
  for (const key of Object.keys(CANVAS_DICTS.en)) chinese[key] = key;
  const dictionaries = Object.assign({}, CANVAS_DICTS, { zh: chinese });
  for (const [language, dictionary] of Object.entries(dictionaries)) {
    const entries = Object.entries(dictionary);
    if (!entries.length) continue;
    try {
      locale.register(CANVAS_LOCALE_NS, language, dictionary);
    } catch (error) {
      console.error('[canvas] locale register failed:', language, error && error.message ? error.message : String(error));
    }
  }
  canvasTranslate = locale.bind(CANVAS_LOCALE_NS);
  // A language switch re-renders the panel through its own version counter.
  if (typeof locale.subscribe === 'function' && typeof ctx.effect === 'function') {
    ctx.effect(() => locale.subscribe(() => notify()), 'canvas: locale switch');
  }
  return true;
};
