import { useEffect, useRef } from 'react'
import {
  shortcutDefinitions,
  registry,
  resolveShortcutKeys,
  type ShortcutScope
} from '@slayzone/shortcuts'
import { useShortcutStore } from './useShortcutStore'

interface DynamicOpts {
  id: string
  keys: string
  scope: ShortcutScope
}

interface Options {
  enabled?: boolean
  /** Only handle events originating in this element, e.g. one of several mounted panels. */
  targetRef?: React.RefObject<HTMLElement | null>
  ignoreRepeat?: boolean
}

/**
 * Register a shortcut handler with the centralized dispatcher.
 *
 * Static mode — looks up keys from definitions + user customization:
 *   useShortcutAction('editor-save', () => save())
 *
 * Dynamic mode — explicit keys + scope (e.g. web panel shortcuts):
 *   useShortcutAction({ id: 'web:figma', keys: 'mod+y', scope: 'task' }, () => toggle())
 */
export function useShortcutAction(
  idOrOpts: string | DynamicOpts,
  handler: () => boolean | void,
  options?: Options
): void {
  const handlerRef = useRef(handler)
  useEffect(() => {
    handlerRef.current = handler
  })

  const enabled = options?.enabled ?? true
  const targetRef = options?.targetRef
  const ignoreRepeat = options?.ignoreRepeat

  // For static mode, resolve keys reactively from the store
  const isStatic = typeof idOrOpts === 'string'
  const id = isStatic ? idOrOpts : idOrOpts.id
  const staticKeys = useShortcutStore((s) =>
    isStatic ? resolveShortcutKeys(s.overrides, id) : null
  )

  let keys: string
  let scope: ShortcutScope
  if (isStatic) {
    keys = staticKeys ?? ''
    scope = shortcutDefinitions.find((d) => d.id === id)?.scope ?? 'global'
  } else {
    keys = idOrOpts.keys
    scope = idOrOpts.scope
  }

  useEffect(() => {
    if (!keys) return

    const unsub = registry.register({
      id,
      scope,
      keys,
      handler: () => handlerRef.current(),
      accepts:
        targetRef || ignoreRepeat
          ? (event) => {
              if (ignoreRepeat && event.repeat) return false
              return (
                !targetRef ||
                (event.target instanceof Node && !!targetRef.current?.contains(event.target))
              )
            }
          : undefined,
      enabled
    })
    return unsub
  }, [id, keys, scope, enabled, targetRef, ignoreRepeat])
}
