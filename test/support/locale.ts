/**
 * An offline stand-in for the rc.5 locale registry, shaped after
 * `@deepseek-ai/dsh-client-locale`: `register` keeps a namespace's complete
 * `{zh, en}` dictionaries, `bind` returns one stable translate function per
 * namespace that reads the active language at call time, and `setLanguage`
 * mimics a Settings language switch without a reload. The fallback to the key
 * matches the real lookup, so a test can lock the documented behavior.
 */

/** The two baseline languages the plugin ships. */
export type FakeLanguage = 'zh' | 'en'

/** A registered namespace's complete dictionaries. */
export interface FakeDictionaries {
  readonly zh: Readonly<Record<string, string>>
  readonly en: Readonly<Record<string, string>>
}

/** The fake registry and the controls a test uses to drive it. */
export interface FakeLocaleRegistry {
  /** The `ctx.locale` face the plugin receives. */
  readonly api: DshClient.Locale
  /** The language the next translate call resolves against. */
  language(): FakeLanguage
  /** Switch the active language, as Settings does without a reload. */
  setLanguage(language: FakeLanguage): void
  /** Read one registered namespace's dictionaries, for assertions. */
  registered(namespace: string): FakeDictionaries | undefined
}

/** Interpolate the named `{placeholder}` parameters the plugin passes. */
function interpolate(template: string, params: Record<string, string | number> | undefined): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, name: string) => (name in params ? String(params[name]) : match))
}

/**
 * Build one fake locale registry.
 * @param initial - the active language before any switch; English by default.
 * @returns the registry plus the switch and inspection helpers.
 */
export function createFakeLocaleRegistry(initial: FakeLanguage = 'en'): FakeLocaleRegistry {
  let language: FakeLanguage = initial
  const dictionaries = new Map<string, FakeDictionaries>()
  const bound = new Map<string, DshClient.Translate>()

  const translate = (namespace: string, key: string, params?: Record<string, string | number>): string => {
    const dictionary = dictionaries.get(namespace)
    const template = dictionary?.[language][key] ?? key
    return interpolate(template, params)
  }

  return {
    api: {
      register(namespace, registered) {
        dictionaries.set(namespace, registered)
        return () => {
          if (dictionaries.get(namespace) === registered) dictionaries.delete(namespace)
        }
      },
      bind(namespace) {
        // Stable identity per namespace, exactly as the real registry caches it.
        let t = bound.get(namespace)
        if (t === undefined) {
          t = (key, params) => translate(namespace, key, params)
          bound.set(namespace, t)
        }
        return t
      },
    },
    language: () => language,
    setLanguage(next) {
      language = next
    },
    registered: (namespace) => dictionaries.get(namespace),
  }
}
