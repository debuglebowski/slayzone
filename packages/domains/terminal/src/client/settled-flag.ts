import { useEffect, useState } from 'react'

/**
 * `on` once it has stayed on for `delayMs`; off at once. For a cover over
 * content already on screen: a short wait never flashes it.
 */
export function useFlagAfter(on: boolean, delayMs: number): boolean {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!on) return
    const timer = setTimeout(() => setLate(true), delayMs)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [on, delayMs])
  return on && late
}
