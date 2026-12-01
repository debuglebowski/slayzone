import { useId, type SVGProps } from 'react'
import { cn } from './utils'

/**
 * Where a task's work runs (sidebar): a solid laptop on this computer, a solid cloud
 * on another, a struck-through outline cloud on another that is offline. All on
 * Lucide's 24px grid so they sit next to Lucide icons.
 *
 * The cloud is the Heroicons shape (MIT, tailwindlabs/heroicons): rounder than
 * Lucide's `Cloud`, which reads lopsided at 14px.
 */
const CLOUD_PATH =
  'M2.25 15a4.5 4.5 0 0 0 4.5 4.5H18a3.75 3.75 0 0 0 1.332-7.257 3 3 0 0 0-3.758-3.848 5.25 5.25 0 0 0-10.233 2.33A4.502 4.502 0 0 0 2.25 15Z'

type IconProps = SVGProps<SVGSVGElement>

function IconSvg({ className, children, ...props }: IconProps): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('size-4', className)}
      {...props}
    >
      {children}
    </svg>
  )
}

/** Solid laptop: the task runs on this computer. */
export function LaptopSolidIcon(props: IconProps): React.JSX.Element {
  return (
    <IconSvg {...props}>
      <rect x="3.5" y="4" width="17" height="11.5" rx="2" fill="currentColor" stroke="none" />
      <path d="M1.5 19.5h21" strokeWidth={2.5} />
    </IconSvg>
  )
}

/** Solid cloud: the task runs on another computer. */
export function CloudSolidIcon(props: IconProps): React.JSX.Element {
  return (
    <IconSvg {...props}>
      <path d={CLOUD_PATH} fill="currentColor" strokeWidth={1} />
    </IconSvg>
  )
}

/**
 * Outline cloud struck through: the task's computer is offline. A mask cuts a gap
 * around the slash, so it reads on any surface.
 */
export function CloudOffIcon(props: IconProps): React.JSX.Element {
  const maskId = useId()
  return (
    <IconSvg {...props}>
      <mask id={maskId}>
        <rect width="24" height="24" fill="white" stroke="none" />
        <path d="M3 3l18 18" stroke="black" strokeWidth={5} />
      </mask>
      <path d={CLOUD_PATH} mask={`url(#${maskId})`} />
      <path d="M3 3l18 18" />
    </IconSvg>
  )
}
