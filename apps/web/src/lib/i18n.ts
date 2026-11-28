import { useSyncExternalStore, type ReactNode } from 'react';

/**
 * Screen language. English is the source text; other languages are looked up by the English text, so anything
 * not in a dictionary simply stays in English. Arabic also turns the layout right-to-left.
 *
 * Two layers translate the screen:
 *  - `tr()` for texts components build themselves (labels, titles, buttons of the shared components);
 *  - a page translator that rewrites the fixed English texts of every screen as they appear (text, placeholders,
 *    tooltips and accessible names), so each page does not need its own translation code.
 * Values people type (names, descriptions, remarks) are left as entered. The choice is kept on this device
 * (site phones are often shared by a crew, and the language must work before sign-in and offline).
 */
export type Lang = 'en' | 'hi' | 'ta' | 'ar';
export const LANGS: Array<{ value: Lang; label: string; native: string }> = [
  { value: 'en', label: 'English', native: 'English' },
  { value: 'hi', label: 'हिन्दी (Hindi)', native: 'हिन्दी' },
  { value: 'ar', label: 'العربية (Arabic)', native: 'العربية' },
  { value: 'ta', label: 'தமிழ் (Tamil)', native: 'தமிழ்' },
];
export const isRtl = (lang: Lang) => lang === 'ar';

/** A text built from a fixed part and a value, e.g. "New site diary" or "3 late". `w` translates a part. */
export type Pattern = [RegExp, (m: RegExpExecArray, w: (s: string) => string) => string];
export interface Dictionary {
  words: Record<string, string>;
  patterns: Pattern[];
}

const LOADERS: Record<Exclude<Lang, 'en'>, () => Promise<{ default: Dictionary }>> = {
  hi: () => import('./i18n.hi'),
  ta: () => import('./i18n.ta'),
  ar: () => import('./i18n.ar'),
};

const KEY = 'tr.lang';
const listeners = new Set<() => void>();
const isLang = (v: unknown): v is Lang => LANGS.some((l) => l.value === v);

function stored(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    return isLang(v) ? v : 'en';
  } catch {
    return 'en';
  }
}

interface Loaded {
  exact: Map<string, string>;
  lower: Map<string, string>;
  patterns: Pattern[];
}
const cache = new Map<Lang, Loaded>();
let current: Lang = 'en';
let dict: Loaded | null = null;

async function load(lang: Exclude<Lang, 'en'>): Promise<Loaded> {
  const hit = cache.get(lang);
  if (hit) return hit;
  const d = (await LOADERS[lang]()).default;
  const loaded = { exact: new Map(Object.entries(d.words)), lower: new Map(Object.entries(d.words).map(([k, v]) => [k.toLowerCase(), v])), patterns: d.patterns };
  cache.set(lang, loaded);
  return loaded;
}

async function loadFont(lang: Lang) {
  if (lang === 'hi') {
    await Promise.all([
      import('@fontsource/noto-sans-devanagari/devanagari-400.css'),
      import('@fontsource/noto-sans-devanagari/devanagari-500.css'),
      import('@fontsource/noto-sans-devanagari/devanagari-600.css'),
      import('@fontsource/noto-sans-devanagari/devanagari-700.css'),
    ]).catch(() => undefined); // offline before the font was cached: the system's Devanagari font is used
    return;
  }
  if (lang !== 'ar') return;
  await Promise.all([
    import('@fontsource/ibm-plex-sans-arabic/arabic-400.css'),
    import('@fontsource/ibm-plex-sans-arabic/arabic-500.css'),
    import('@fontsource/ibm-plex-sans-arabic/arabic-600.css'),
    import('@fontsource/ibm-plex-sans-arabic/arabic-700.css'),
  ]).catch(() => undefined); // offline before the font was cached: the system's Arabic font is used
}

function applyDocument() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = current;
  document.documentElement.dir = isRtl(current) ? 'rtl' : 'ltr';
  if (dict) startPageTranslator();
  else stopPageTranslator();
}

export const getLang = (): Lang => current;

/** Loads the saved language before the first screen is drawn. */
export async function initLang(): Promise<void> {
  const lang = stored();
  if (lang !== 'en') {
    try {
      dict = await load(lang);
      current = lang;
      void loadFont(lang);
    } catch {
      current = 'en'; // the dictionary could not be loaded (offline, first visit): English
    }
  }
  applyDocument();
}

export async function setLang(lang: Lang): Promise<void> {
  if (lang === current) return;
  const next = lang === 'en' ? null : await load(lang);
  void loadFont(lang);
  current = lang;
  dict = next;
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // private mode: the choice lasts for this visit
  }
  applyDocument();
  listeners.forEach((f) => f());
}

/** Re-renders when the language changes. */
export function useLang(): Lang {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    getLang,
    getLang,
  );
}

function lookup(s: string): string | undefined {
  return dict!.exact.get(s) ?? dict!.lower.get(s.toLowerCase());
}
const word = (s: string) => lookup(s) ?? s;

function translateTrimmed(t: string): string | undefined {
  const hit = lookup(t);
  if (hit) return hit;
  // "Notes:", "Loading…", "Required *" → translate the words and keep the mark
  const p = /^(.*?[^\s:.…?!*])(\s*[:.…?!*]+)$/.exec(t);
  if (p) {
    const h = lookup(p[1]);
    if (h) return h + (current === 'ar' ? p[2].replace('?', '؟') : current === 'hi' && p[2] === '.' ? '।' : p[2]);
  }
  for (const [re, f] of dict!.patterns) {
    const m = re.exec(t);
    if (!m) continue;
    const r = f(m, word);
    if (r !== t) return r; // a pattern that leaves the text as it was lets the next ones try
  }
  // "RH · Site engineer verification · from Suresh" → each part on its own
  if (t.includes(' · ')) {
    const parts = t.split(' · ');
    const out = parts.map((x) => (x && /[A-Za-z]/.test(x) ? (translateTrimmed(x) ?? x) : x));
    if (out.some((x, i) => x !== parts[i])) return out.join(' · ');
  }
  return undefined;
}

/** Translates an English screen text into the current language (unknown texts stay in English). */
export function tr(text: string): string {
  if (!dict || !text) return text;
  const t = text.trim();
  if (!t || !/[A-Za-z]/.test(t)) return text;
  const r = translateTrimmed(t);
  if (r === undefined) return text;
  if (t === text) return r;
  const lead = text.slice(0, text.indexOf(t));
  return lead + r + text.slice(lead.length + t.length);
}

/** Translates a node only when it is plain text. */
export function trNode(node: ReactNode): ReactNode {
  return typeof node === 'string' ? tr(node) : node;
}

// ───────── Page translator ─────────
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'NOSCRIPT']);
let observer: MutationObserver | null = null;

const skipped = (el: Element | null) => !el || SKIP_TAGS.has(el.tagName) || !!el.closest('[translate="no"],[contenteditable="true"]');

function translateText(n: Node) {
  const v = n.nodeValue;
  if (!v || !/[A-Za-z]/.test(v) || skipped(n.parentElement)) return;
  const t = tr(v);
  if (t !== v) n.nodeValue = t;
}

function translateAttrs(el: Element) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v && /[A-Za-z]/.test(v)) {
      const t = tr(v);
      if (t !== v) el.setAttribute(a, t);
    }
  }
}

function translateTree(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) return translateText(root);
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  if (skipped(el)) return;
  translateAttrs(el);
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.nodeType === Node.ELEMENT_NODE && SKIP_TAGS.has((n as Element).tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) translateText(n);
    else translateAttrs(n as Element);
  }
}

function startPageTranslator() {
  if (typeof MutationObserver === 'undefined' || !document.body) return;
  translateTree(document.body);
  if (observer) return;
  observer = new MutationObserver((list) => {
    if (!dict) return;
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(translateTree);
      else if (m.type === 'characterData') translateText(m.target);
      else if (m.type === 'attributes') translateAttrs(m.target as Element);
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

function stopPageTranslator() {
  observer?.disconnect();
  observer = null;
}
