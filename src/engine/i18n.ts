import pt from '../i18n/pt-BR.json'
import type { Locale } from './save'

export type Dictionary = Record<string, string>
const DICTIONARIES: Record<Locale, Dictionary> = { 'pt-BR': pt }

/** Costa Verde ships in Brazilian Portuguese only; the locale is pinned and never auto-switched. */
export function detectLocale(): Locale {
  return 'pt-BR'
}

export function resolveLocale(): Locale {
  return 'pt-BR'
}

export class I18n {
  locale: Locale = 'pt-BR'
  private listeners = new Set<(locale: Locale) => void>()

  constructor() {
    document.documentElement.lang = 'pt-BR'
  }

  /** Look up `key`, replacing `{name}` placeholders. Missing keys render the key so gaps are visible. */
  t(key: string, vars: Record<string, string | number> = {}): string {
    const text = DICTIONARIES[this.locale][key] ?? key
    return text.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`))
  }

  onChange(fn: (locale: Locale) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
}

export const DICTIONARY_KEYS = { 'pt-BR': Object.keys(pt) }
