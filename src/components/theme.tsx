'use client'

import { createContext, useCallback, useContext, useEffect, useState } from 'react'

export type ThemePref = 'light' | 'dark' | 'system'
const ThemeContext = createContext<{ theme: ThemePref; resolved: 'light' | 'dark'; setTheme: (t: ThemePref) => void }>({
  theme: 'system',
  resolved: 'light',
  setTheme: () => undefined,
})
export const useTheme = () => useContext(ThemeContext)

function systemDark() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
}

/**
 * Theme preference lives in a cookie so the server renders the right class on
 * <html> (no flash). "system" follows the OS and reacts to changes live.
 */
export function ThemeProvider({ initial, children }: { initial: ThemePref; children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemePref>(initial)
  const [resolved, setResolved] = useState<'light' | 'dark'>(initial === 'dark' ? 'dark' : 'light')

  useEffect(() => {
    const apply = () => {
      const r = theme === 'system' ? (systemDark() ? 'dark' : 'light') : theme
      document.documentElement.classList.toggle('dark', r === 'dark')
      setResolved(r)
    }
    apply()
    if (theme !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])

  const setTheme = useCallback((t: ThemePref) => {
    document.cookie = `productlore_theme=${t}; path=/; max-age=31536000; samesite=lax`
    setThemeState(t)
  }, [])

  return <ThemeContext.Provider value={{ theme, resolved, setTheme }}>{children}</ThemeContext.Provider>
}
