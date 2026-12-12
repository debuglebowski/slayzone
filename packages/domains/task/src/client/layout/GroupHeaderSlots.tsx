import { createContext, use, useCallback, useState, type ReactNode } from 'react'

type RegisterSlot = (id: string, node: HTMLElement) => () => void

const SlotRegistration = createContext<RegisterSlot | null>(null)
const Slots = createContext<ReadonlyMap<string, HTMLElement>>(new Map())

/** Lets a session keep producing its normal header controls while the layout owns the strip. */
export function GroupHeaderSlots({ children }: { children: ReactNode }): React.JSX.Element {
  const [slots, setSlots] = useState<ReadonlyMap<string, HTMLElement>>(() => new Map())
  const register = useCallback<RegisterSlot>((id, node) => {
    setSlots((current) => new Map(current).set(id, node))
    return () => {
      setSlots((current) => {
        if (current.get(id) !== node) return current
        const next = new Map(current)
        next.delete(id)
        return next
      })
    }
  }, [])
  return (
    <SlotRegistration value={register}>
      <Slots value={slots}>{children}</Slots>
    </SlotRegistration>
  )
}

export function useGroupHeaderSlot(id: string): HTMLElement | null {
  return use(Slots).get(id) ?? null
}

export function useGroupHeaderSlotRef(id: string): React.RefCallback<HTMLDivElement> {
  const register = use(SlotRegistration)
  return useCallback(
    (node: HTMLDivElement | null) => {
      return node ? register?.(id, node) : undefined
    },
    [id, register]
  )
}
