/** Keep the original web URL when passing a private navigation to Chromium. */
export function isPrivateBrowserUrl(value: string): boolean {
  return (
    /^https?:\/\/[^/\\?#\s]/i.test(value) &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Reject ASCII controls before Chromium parses the URL.
    !/[\u0000-\u0020\u007f]/.test(value) &&
    URL.canParse(value)
  )
}
