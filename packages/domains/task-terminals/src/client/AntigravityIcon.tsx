import { useId } from 'react'

/** Distinctive Antigravity delta/orbital vector logo (separate from Gemini star). */
export function AntigravityIcon({ className }: { className?: string }) {
  const gradId = useId()
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="20" x2="20" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6366f1" />
          <stop offset="55%" stopColor="#8b5cf6" />
          <stop offset="100%" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <ellipse
        cx="12"
        cy="13"
        rx="9.5"
        ry="4"
        transform="rotate(-18 12 13)"
        stroke={`url(#${gradId})`}
        strokeWidth="1.6"
        opacity="0.7"
      />
      <path
        d="M12 3.2 18.6 18.4c.22.5-.28 1-.76.76L12 16.2l-5.84 2.96c-.48.24-.98-.26-.76-.76L12 3.2Z"
        fill={`url(#${gradId})`}
      />
      <circle cx="12" cy="11.2" r="1.4" fill="white" fillOpacity="0.95" />
    </svg>
  )
}
