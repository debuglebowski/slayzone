import { useSyncExternalStore } from 'react'

const noop = (): void => undefined

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined') return noop
  window.addEventListener('focus', onChange)
  window.addEventListener('blur', onChange)
  return () => {
    window.removeEventListener('focus', onChange)
    window.removeEventListener('blur', onChange)
  }
}

const isFocused = (): boolean => typeof document === 'undefined' || document.hasFocus()

/**
 * Whether this window has focus (the user is in it, not in another app). True where
 * there is no window to ask. React-query's own focus signal is page visibility only,
 * so a window left open behind another app counts as focused there; this does not.
 */
export function useWindowFocused(): boolean {
  return useSyncExternalStore(subscribe, isFocused, () => true)
}
