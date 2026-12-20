import { PulseGrid } from '@slayzone/ui'

/**
 * A chat with nothing to show yet: the one loader of a chat's opening, over its whole
 * panel. Both stages of an open show it — waiting for the chat's restoration slot
 * (`ChatRestorationBoundary`) and loading its history (`ChatTimeline`) — in the same
 * box, and the dot grid runs on a clock shared by every loader, so the hand-over from
 * one stage to the next is invisible: one loader, then the chat.
 */
export function ChatLoadingState({ className }: { className?: string }) {
  return (
    <div
      role="status"
      aria-label="Loading chat"
      className={
        className ? `absolute inset-0 bg-background ${className}` : 'absolute inset-0 bg-background'
      }
    >
      <PulseGrid />
    </div>
  )
}
