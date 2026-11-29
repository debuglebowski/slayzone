import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { createUpdateChecker, expoUpdates } from './app-updates'

/** Checks for an over-the-air update whenever the app comes to the foreground (throttled). */
export function useUpdateOnForeground(): void {
  const [checker] = useState(() => createUpdateChecker(expoUpdates))
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checker.onActive()
    })
    return () => sub.remove()
  }, [checker])
}
