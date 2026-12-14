/** Device-local browsing, separate from every hub and task's session. */
export const LAUNCH_BROWSER_PARTITION = 'persist:launch-browser'

/** Match explicit web destinations. Keep the original URL for Chromium. */
export function isBrowserLaunchUrl(value: string): boolean {
  return (
    /^https?:\/\/[^/\\?#\s]/i.test(value) &&
    !/[\u0000-\u0020\u007f]/.test(value) &&
    URL.canParse(value)
  )
}
