import { isBrowserLaunchUrl } from '../shared/launch-browser'

const APP_URL = 'slayzone://'

export function createBrowserUrlRouter({
  isMac,
  handleAppUrl,
  notify
}: {
  isMac: boolean
  handleAppUrl: (url: string) => void
  notify: () => void
}) {
  const pending: string[] = []

  const enqueue = (urls: string[]): void => {
    if (urls.length === 0) return
    pending.push(...urls)
    notify()
  }

  return {
    openUrl(url: string): void {
      if (isMac && isBrowserLaunchUrl(url)) enqueue([url])
      else handleAppUrl(url)
    },
    openArgv(argv: readonly string[]): void {
      const callback = argv.find((arg) => arg.startsWith(APP_URL))
      if (callback) handleAppUrl(callback)
      if (isMac) enqueue(argv.filter(isBrowserLaunchUrl))
    },
    // The primary renderer takes pending work after subscribing for the next arrival.
    takeUrls: (): string[] => pending.splice(0)
  }
}
