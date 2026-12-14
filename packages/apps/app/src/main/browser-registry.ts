import type { RelayedTabOpts } from '@slayzone/task-browser/shared'
import { untrustedOpRefusal, type PanelNetworkPolicy } from './browser-panel-policy'
import {
  browserAccessibleContentsFromId,
  isBrowserAccessibleContents
} from './human-sign-in-context'

/**
 * This client's (taskId, tabId) → live tab registry.
 *
 * The renderer's browser panel registers each tab it shows (with the tab's
 * webContents id) through the client-local browser host (`tabs.*`). `slay browser`
 * reaches these tabs through the HUB: the hub's relay knows which client owns a
 * task's tabs and sends that client a request, which its panel answers by running
 * the operation here. Whether a panel is open at all is the hub's question
 * (`BrowserRelay.hasTab`) — this registry only maps a tab to its live web contents.
 */
interface TaskEntry {
  activeTabId: string | null
  tabs: Map<string, Registration>
}

interface Registration {
  contents: Electron.WebContents
}

const registry = new Map<string, TaskEntry>()

let policy: PanelNetworkPolicy | null = null
/** Whether a web contents lives in an ISOLATED partition's session (the local hub's,
 *  or a remote hub's agent tabs'). Never the user's own browser on any hub. */
let isUntrustedSession: (wc: Electron.WebContents) => boolean = () => false

/** The session-level policy untrusted relayed ops run under (set once at boot). */
export function setBrowserNetworkPolicy(
  next: PanelNetworkPolicy,
  untrustedSession: (wc: Electron.WebContents) => boolean
): void {
  policy = next
  isUntrustedSession = untrustedSession
}

function getOrCreateEntry(taskId: string): TaskEntry {
  let entry = registry.get(taskId)
  if (!entry) {
    entry = { activeTabId: null, tabs: new Map() }
    registry.set(taskId, entry)
  }
  return entry
}

function resolveTab(taskId: string, tabId: string | null) {
  const entry = registry.get(taskId)
  if (!entry) return null
  const targetTabId = tabId ?? entry.activeTabId
  if (!targetTabId) return null
  const registration = entry.tabs.get(targetTabId)
  if (!registration) return null
  if (!isBrowserAccessibleContents(registration.contents)) {
    unregisterBrowserTab(taskId, targetTabId)
    return null
  }
  return { tabId: targetTabId, registration }
}

export function registerBrowserTab(taskId: string, tabId: string, webContentsId: number): void {
  const contents = browserAccessibleContentsFromId(webContentsId)
  if (!contents) throw new Error('Browser tab unavailable.')
  const entry = getOrCreateEntry(taskId)
  if (entry.tabs.get(tabId)?.contents === contents) return
  const registration = { contents }
  entry.tabs.set(tabId, registration)
  contents.once('destroyed', () => {
    if (registry.get(taskId)?.tabs.get(tabId) === registration) unregisterBrowserTab(taskId, tabId)
  })
}

export function unregisterBrowserTab(taskId: string, tabId: string): void {
  const entry = registry.get(taskId)
  if (!entry) return
  entry.tabs.delete(tabId)
  if (entry.activeTabId === tabId) entry.activeTabId = null
  if (entry.tabs.size === 0 && entry.activeTabId == null) registry.delete(taskId)
}

export function setActiveBrowserTab(taskId: string, tabId: string | null): void {
  const entry = getOrCreateEntry(taskId)
  entry.activeTabId = tabId
}

export function clearBrowserRegistry(): void {
  registry.clear()
}

/**
 * Operations on a registered tab, keyed by `(taskId, tabId)` — what the hub relays
 * for `slay browser`. Each resolves the tab at call time, so a tab destroyed between
 * the request and its run fails loudly here instead of throwing from inside Electron.
 */
function unavailable(taskId: string, tabId: string | null): Error {
  return new Error(
    `Browser tab not available (task ${taskId}${tabId ? `, tab ${tabId}` : ''}) — it may have closed.`
  )
}

async function withRegisteredTab<T>(
  taskId: string,
  tabId: string | null,
  run: (contents: Electron.WebContents, assertCurrent: () => void) => Promise<T>
): Promise<T> {
  const target = resolveTab(taskId, tabId)
  if (!target) throw unavailable(taskId, tabId)
  const { registration } = target
  const assertCurrent = (): void => {
    if (
      registry.get(taskId)?.tabs.get(target.tabId) !== registration ||
      !isBrowserAccessibleContents(registration.contents)
    ) {
      throw unavailable(taskId, tabId)
    }
  }
  try {
    return await run(registration.contents, assertCurrent)
  } finally {
    // Drop results and errors if this request's tab was closed or replaced mid-operation.
    assertCurrent()
  }
}

/**
 * An untrusted caller (anyone but this device's own local agent) acts ONLY on a tab in
 * an isolated partition — never in the user's own browser, on the local hub or on a
 * remote one. Decided by the session the tab's web contents lives in, so no history,
 * popup or worker can change it.
 */
function refuseUnlessIsolated(wc: Electron.WebContents, opts: RelayedTabOpts | undefined): void {
  const refusal = untrustedOpRefusal(!!opts?.untrusted, isUntrustedSession(wc))
  if (refusal) throw new Error(refusal)
}

function refuseTooLarge(bytes: number, opts: RelayedTabOpts | undefined): void {
  const max = opts?.maxResultBytes
  if (max !== undefined && bytes > max) {
    throw new Error(
      `Browser result too large (${(bytes / 1048576).toFixed(1)} MiB; the limit is ${(max / 1048576).toFixed(0)} MiB).`
    )
  }
}

export async function browserExecJs(
  taskId: string,
  tabId: string | null,
  code: string,
  opts?: RelayedTabOpts
): Promise<unknown> {
  return withRegisteredTab(taskId, tabId, async (wc, assertCurrent) => {
    refuseUnlessIsolated(wc, opts)
    const frame = wc.mainFrame
    if (!frame) throw new Error('No main frame')
    const result = await frame.executeJavaScript(code)
    assertCurrent()
    // Size is measured here, before the value is copied to the renderer and serialized.
    if (opts?.maxResultBytes !== undefined) {
      refuseTooLarge(jsonSizeUpTo(result, opts.maxResultBytes + 1), opts)
    }
    return result
  })
}

export async function browserLoadUrl(
  taskId: string,
  tabId: string | null,
  url: string,
  opts?: RelayedTabOpts
): Promise<void> {
  return withRegisteredTab(taskId, tabId, async (wc, assertCurrent) => {
    refuseUnlessIsolated(wc, opts)
    if (opts?.untrusted) {
      if (!policy) throw new Error('The browser is not ready.')
      // Says why up front; the session policy refuses the same, and every request after.
      await policy.checkTarget(url, wc.id)
      assertCurrent()
    }
    await wc.loadURL(url)
  })
}

export async function browserGetUrl(
  taskId: string,
  tabId: string | null,
  opts?: RelayedTabOpts
): Promise<string | null> {
  const wc = resolveTab(taskId, tabId)?.registration.contents
  if (!wc) return null
  refuseUnlessIsolated(wc, opts)
  return wc.getURL()
}

/** PNG bytes of the visible page; null when the image came back empty. */
export async function browserCapturePng(
  taskId: string,
  tabId: string | null,
  opts?: RelayedTabOpts
): Promise<Uint8Array | null> {
  return withRegisteredTab(taskId, tabId, async (wc, assertCurrent) => {
    refuseUnlessIsolated(wc, opts)
    const image = await wc.capturePage()
    assertCurrent()
    if (image.isEmpty()) return null
    const png = image.toPNG()
    // The relay carries it base64-encoded: 4 bytes per 3.
    refuseTooLarge(Math.ceil(png.length / 3) * 4, opts)
    return new Uint8Array(png)
  })
}

/**
 * The JSON size of `value`, counting only up to `limit` (then returns `limit`): a huge
 * result is refused without ever building its serialization.
 */
export function jsonSizeUpTo(value: unknown, limit: number): number {
  let size = 0
  const seen = new Set<object>()
  const walk = (v: unknown): void => {
    if (size >= limit) return
    if (v === null || v === undefined) {
      size += 4
    } else if (typeof v === 'string') {
      size += v.length + 2
    } else if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') {
      size += String(v).length
    } else if (typeof v === 'object') {
      if (seen.has(v)) return
      seen.add(v)
      if (ArrayBuffer.isView(v)) {
        size += (v as ArrayBufferView).byteLength * 4
        return
      }
      size += 2
      for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
        size += k.length + 4
        walk(child)
        if (size >= limit) return
      }
    }
  }
  walk(value)
  return Math.min(size, limit)
}
