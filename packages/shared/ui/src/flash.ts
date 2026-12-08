/** How long the arrival glow takes to fade out. */
export const FLASH_MS = 1600

const prefersReducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The accent ring and glow fading off an element that just appeared: a panel that
 * opened, a task row that arrived in a section. Nothing under reduced motion.
 */
export function flashElement(el: HTMLElement): void {
  if (prefersReducedMotion() || typeof el.animate !== 'function') return
  const ring = getComputedStyle(el).getPropertyValue('--ring').trim() || 'currentColor'
  el.animate(
    [
      { boxShadow: `0 0 0 2px ${ring}, 0 0 30px color-mix(in srgb, ${ring} 60%, transparent)` },
      { boxShadow: '0 0 0 0 transparent' }
    ],
    { duration: FLASH_MS, easing: 'ease-out' }
  )
}
