import { useSyncExternalStore, type ReactNode } from 'react';
import { TA } from './i18n.ta';

/**
 * Screen language. English is the source text; Tamil is looked up by the English text, so anything not in the
 * dictionary simply stays in English. The choice is kept on this device (site phones are often shared by a crew,
 * and the language must work before sign-in and offline).
 */
export type Lang = 'en' | 'ta';
export const LANGS: Array<{ value: Lang; label: string }> = [
  { value: 'en', label: 'English' },
  { value: 'ta', label: 'தமிழ் (Tamil)' },
];

const KEY = 'tr.lang';
const listeners = new Set<() => void>();

function initial(): Lang {
  try {
    return localStorage.getItem(KEY) === 'ta' ? 'ta' : 'en';
  } catch {
    return 'en';
  }
}

let current: Lang = initial();
if (typeof document !== 'undefined') document.documentElement.lang = current;

export const getLang = (): Lang => current;

export function setLang(lang: Lang) {
  if (lang === current) return;
  current = lang;
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // private mode: the choice lasts for this visit
  }
  document.documentElement.lang = lang;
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

/** Patterns for texts built from a fixed part and a name, e.g. "New site diary". */
const PATTERNS: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [/^New (.+)$/, (m) => `புதிய ${word(m[1])}`],
  [/^Save (.+) draft$/, (m) => `${word(m[1])} வரைவைச் சேமி`],
  [/^Save (.+)$/, (m) => `${word(m[1])} சேமி`],
  [/^Add (.+) line$/, (m) => `${word(m[1])} வரி சேர்`],
  [/^(.+) line (\d+)$/, (m) => `${word(m[1])} வரி ${m[2]}`],
  [/^Today's (.+)$/, (m) => `இன்றைய ${word(m[1])}`],
  [/^Same as (.+)$/, (m) => `${m[1]} போல நிரப்பு`],
  [/^(\d+) late$/, (m) => `${m[1]} தாமதம்`],
  [/^and (\d+) more$/, (m) => `மேலும் ${m[1]}`],
  [/^(\d+) things? to do$/, (m) => `${m[1]} வேலைகள் செய்ய வேண்டும்`],
];

/** Dictionary lookup that also tries the capitalised form ("site diary" → "Site diary"). */
function word(s: string): string {
  return TA[s] ?? TA[s.charAt(0).toUpperCase() + s.slice(1)] ?? s;
}

/** Translates an English screen text into the current language (unknown texts stay in English). */
export function tr(text: string): string {
  if (current === 'en' || !text) return text;
  const exact = TA[text] ?? TA[text.trim()];
  if (exact) return exact;
  for (const [re, f] of PATTERNS) {
    const m = re.exec(text);
    if (m) return f(m);
  }
  return text;
}

/** Translates a node only when it is plain text. */
export function trNode(node: ReactNode): ReactNode {
  return typeof node === 'string' ? tr(node) : node;
}
