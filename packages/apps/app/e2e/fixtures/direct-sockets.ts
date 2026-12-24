import type { Page } from '@playwright/test'

interface DirectSockets {
  cut: boolean
  open: Set<WebSocket>
}

/**
 * Wraps the page's `WebSocket` so a spec can cut the chats' direct link to the computer
 * (`/direct/v1`). Every other socket is the browser's own.
 *
 * Not `page.routeWebSocket`: that replaces EVERY socket of the page, the hub's too, and
 * a socket the app closes before Playwright has connected it never reports its `close`.
 * The app closes a hub socket that is slow to connect to try another one
 * (`connectHandshake.ts`), so on a busy machine it then waited forever: no hub, no boot.
 */
function wrapDirectSockets(cut: boolean): void {
  const w = window as unknown as { __directSockets?: DirectSockets }
  if (w.__directSockets) {
    w.__directSockets.cut = cut
    return
  }
  const sockets: DirectSockets = { cut, open: new Set() }
  w.__directSockets = sockets
  window.WebSocket = class extends WebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols)
      if (!String(url).includes('/direct/v1')) return
      sockets.open.add(this)
      // First listener on the socket. A cut link closes once it is open, and the app sees
      // the close only: a failed connect would count toward Chromium's connect throttle.
      this.addEventListener('open', (event) => {
        if (!sockets.cut) return
        event.stopImmediatePropagation()
        this.close()
      })
      this.addEventListener('close', () => sockets.open.delete(this))
    }
  }
}

/** The page's direct links to a computer, from here on and after a reload. */
export async function directSockets(page: Page): Promise<{
  /** How many are open or connecting. */
  count(): Promise<number>
  /** Close them all, and every later one in this document. */
  cut(): Promise<void>
  /** Leave later documents alone (the wrapper stays in this one, passing through). */
  dispose(): Promise<void>
}> {
  const script = await page.addInitScript(wrapDirectSockets, false)
  await page.evaluate(wrapDirectSockets, false)
  return {
    count: () =>
      page.evaluate(
        () => (window as unknown as { __directSockets: DirectSockets }).__directSockets.open.size
      ),
    cut: () =>
      page.evaluate(() => {
        const sockets = (window as unknown as { __directSockets: DirectSockets }).__directSockets
        sockets.cut = true
        // One still connecting closes as it opens.
        for (const ws of sockets.open) if (ws.readyState === WebSocket.OPEN) ws.close()
      }),
    dispose: async () => {
      await script.dispose()
      await page.evaluate(wrapDirectSockets, false)
    }
  }
}
