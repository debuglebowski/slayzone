import { useSyncExternalStore } from 'react'

/**
 * Fill, per artifact on this device: the artifact takes over its whole panel (no
 * file tree, the header out of the way until the pointer nears the top edge).
 * Independent of the view mode and the device. Stored like the device preview's
 * settings (localStorage, per artifact): it is how this window shows the file,
 * not part of the file.
 */
const prefix = 'slayzone:artifact-fill:'
const changeEvent = 'slayzone:artifact-fill-change'
const unsaved = new Map<string, boolean>()

function read(key: string): boolean {
  if (unsaved.has(key)) return unsaved.get(key) ?? false
  try {
    return window.localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null) unsaved.clear()
    else if (event.key.startsWith(prefix)) unsaved.delete(event.key)
    else return
    onChange()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(changeEvent, onChange)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(changeEvent, onChange)
  }
}

/** Off removes the key, so untouched artifacts store nothing. */
function write(key: string, fill: boolean) {
  try {
    if (fill) window.localStorage.setItem(key, '1')
    else window.localStorage.removeItem(key)
    unsaved.delete(key)
  } catch {
    unsaved.set(key, fill)
  }
  window.dispatchEvent(new Event(changeEvent))
}

export function useArtifactFill(
  artifactId: string | undefined
): [fill: boolean, setFill: (fill: boolean) => void] {
  const key = artifactId ? prefix + artifactId : null
  const fill = useSyncExternalStore(
    subscribe,
    () => (key ? read(key) : false),
    () => false
  )
  function setFill(next: boolean) {
    if (key) write(key, next)
  }
  return [fill, setFill]
}
