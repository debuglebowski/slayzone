/**
 * The Tasks panel's Map display (docs/plans/spaces-and-views.md): where each task's dot
 * goes. Grouped by orchestrator it is a radial tree — You in the middle, each task
 * linked to whoever controls it — and questions travel along the links toward
 * whoever holds them. Any other grouping: one zone per group. DOM-free; the SVG is
 * drawn from these numbers.
 */

export type MapNodeState = 'waiting' | 'running' | 'done' | 'idle' | 'blocked'

/** A dot's colour: a question first, then a working agent, then the task's own state. */
export function mapNodeState(s: {
  openAsks: number
  running: boolean
  done: boolean
  blocked: boolean
}): MapNodeState {
  if (s.openAsks > 0) return 'waiting'
  if (s.running) return 'running'
  if (s.done) return 'done'
  return s.blocked ? 'blocked' : 'idle'
}

/** A label cut to `max` characters with an ellipsis. */
export function mapLabel(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text
}

export const YOU = 'you'

export interface MapPoint {
  x: number
  y: number
}

export interface RadialNode extends MapPoint {
  id: string
  /** 1 = linked to You, 2 = controlled by a depth-1 orchestrator, … */
  depth: number
  /** Whom the node links to: its controller on the map, else You. */
  parent: string
}

export interface MapBox {
  x: number
  y: number
  width: number
  height: number
}

export interface RadialLayout {
  you: MapPoint
  nodes: RadialNode[]
  box: MapBox
}

const MARGIN = 70
const MIN_WIDTH = 1000
const MIN_HEIGHT = 700
/** Horizontal stretch: panels are wider than tall. */
const STRETCH = 1.38
/** Room one dot and its label need along a ring. */
const SPACING = 56

/**
 * The radial tree. `ids` are the tasks shown; an orchestrator outside them that controls
 * any of them is placed too, so every link reaches up to You. `controllerOf` says who
 * controls whom; `isOrchestrator` sorts orchestrators first among siblings.
 */
export function layoutRadial(
  ids: readonly string[],
  controllerOf: ReadonlyMap<string, string>,
  isOrchestrator: (id: string) => boolean
): RadialLayout {
  // Every shown task and its controllers up the chain (loops, refused by the hub, cut).
  const onMap = new Set<string>()
  for (const id of ids) {
    let at: string | undefined = id
    const seen = new Set<string>()
    while (at && !seen.has(at)) {
      seen.add(at)
      onMap.add(at)
      at = controllerOf.get(at)
    }
  }
  const order = new Map(ids.map((id, i) => [id, i]))
  const parentOf = (id: string): string => {
    const up = controllerOf.get(id)
    return up && onMap.has(up) && up !== id ? up : YOU
  }
  const kids = new Map<string, string[]>()
  for (const id of onMap) {
    const p = parentOf(id)
    const list = kids.get(p)
    if (list) list.push(id)
    else kids.set(p, [id])
  }
  for (const list of kids.values())
    list.sort(
      (a, b) =>
        Number(isOrchestrator(b)) - Number(isOrchestrator(a)) ||
        (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER) ||
        a.localeCompare(b)
    )
  const leaves = new Map<string, number>()
  const countLeaves = (id: string, trail: Set<string>): number => {
    const known = leaves.get(id)
    if (known !== undefined) return known
    trail.add(id)
    const ks = (kids.get(id) ?? []).filter((k) => !trail.has(k))
    const n = ks.length ? ks.reduce((s, k) => s + countLeaves(k, trail), 0) : 1
    leaves.set(id, n)
    return n
  }
  const total = countLeaves(YOU, new Set())
  // Ring radii: the first fits every leaf around it; deeper rings follow.
  const r1 = Math.max(150, (total * SPACING) / (2 * Math.PI * ((1 + STRETCH) / 2)))
  const radius = (depth: number): number => r1 + (depth - 1) * 105
  const nodes: RadialNode[] = []
  const placed = new Set<string>()
  const place = (id: string, depth: number, from: number, span: number): void => {
    let a = from
    const all = Math.max(1, leaves.get(id) ?? 1)
    for (const c of kids.get(id) ?? []) {
      if (placed.has(c)) continue
      placed.add(c)
      const w = (span * (leaves.get(c) ?? 1)) / all
      const m = a + w / 2
      const r = radius(depth)
      nodes.push({
        id: c,
        depth,
        parent: id,
        x: r * Math.cos(m) * STRETCH,
        y: r * Math.sin(m)
      })
      place(c, depth + 1, a, w)
      a += w
    }
  }
  place(YOU, 1, -Math.PI / 2 - Math.PI / Math.max(2, total), Math.PI * 2)
  // The box holds every dot and label; a small map keeps a panel-sized frame, so a few
  // dots stay dots instead of being blown up to fill it.
  const xs = [0, ...nodes.map((n) => n.x)]
  const ys = [0, ...nodes.map((n) => n.y)]
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const width = Math.max(MIN_WIDTH, x1 - x0 + MARGIN * 3.2)
  const height = Math.max(MIN_HEIGHT, y1 - y0 + MARGIN * 2)
  const box = { x: (x0 + x1) / 2 - width / 2, y: (y0 + y1) / 2 - height / 2, width, height }
  return { you: { x: 0, y: 0 }, nodes, box }
}

export interface QuestionFlow {
  /** The task that asked. */
  taskId: string
  /** The dots the question passes, from the asking task on. */
  path: string[]
  /** Held by an agent (its orchestrator, or one it was handed to): not yet with you. */
  held: boolean
}

/**
 * Where each open question travels: a held one to whoever holds it (its node, else the
 * asking task's controller), any other up the chain to You. `asks` are open asks with
 * the task id of who holds each (null: you).
 */
export function questionFlows(
  layout: RadialLayout,
  asks: ReadonlyArray<{ taskId: string; holderId: string | null }>
): QuestionFlow[] {
  const byId = new Map(layout.nodes.map((n) => [n.id, n]))
  const chain = (id: string): string[] => {
    const path = [id]
    const seen = new Set(path)
    let at = byId.get(id)?.parent ?? YOU
    while (at !== YOU && !seen.has(at)) {
      path.push(at)
      seen.add(at)
      at = byId.get(at)?.parent ?? YOU
    }
    path.push(YOU)
    return path
  }
  const flows: QuestionFlow[] = []
  for (const a of asks) {
    const node = byId.get(a.taskId)
    if (!node) continue
    if (a.holderId) {
      const to = byId.has(a.holderId) && a.holderId !== a.taskId ? a.holderId : node.parent
      flows.push({ taskId: a.taskId, path: [a.taskId, to], held: true })
    } else flows.push({ taskId: a.taskId, path: chain(a.taskId), held: false })
  }
  return flows
}

export interface ZoneNode extends MapPoint {
  id: string
}

export interface Zone {
  id: string
  title: string
  color?: string
  count: number
  x: number
  y: number
  width: number
  height: number
  nodes: ZoneNode[]
  /** Characters a dot's label may take in this zone. */
  labelChars: number
}

export interface ZonesLayout {
  zones: Zone[]
  box: MapBox
}

const ZONE_WIDTH = 1000
const ZONE_GAP = 16
const ZONE_HEAD = 44
const NODE_W = 96
const NODE_H = 64

/**
 * One zone per group, in a grid; each zone as tall as its dots need. Empty groups are
 * kept when `showEmpty`.
 */
export function layoutZones(
  groups: ReadonlyArray<{ id: string; title: string; color?: string; taskIds: readonly string[] }>,
  showEmpty: boolean
): ZonesLayout {
  const shown = groups.filter((g) => g.taskIds.length > 0 || showEmpty)
  if (shown.length === 0) return { zones: [], box: { x: 0, y: 0, width: ZONE_WIDTH, height: 400 } }
  const n = shown.length
  const cols = Math.min(n, Math.ceil(Math.sqrt(n * 1.6)))
  const zw = (ZONE_WIDTH - ZONE_GAP * (cols + 1)) / cols
  const perRow = Math.max(1, Math.floor(zw / NODE_W))
  const heightOf = (count: number): number =>
    Math.max(160, ZONE_HEAD + Math.ceil(Math.max(count, 1) / perRow) * NODE_H + 12)
  const zones: Zone[] = []
  let y = ZONE_GAP
  for (let row = 0; row * cols < n; row++) {
    const inRow = shown.slice(row * cols, row * cols + cols)
    const zh = Math.max(...inRow.map((g) => heightOf(g.taskIds.length)))
    inRow.forEach((g, i) => {
      const x = ZONE_GAP + i * (zw + ZONE_GAP)
      const per = Math.max(1, Math.min(g.taskIds.length, perRow))
      const sx = zw / per
      zones.push({
        id: g.id,
        title: g.title,
        color: g.color,
        count: g.taskIds.length,
        x,
        y,
        width: zw,
        height: zh,
        labelChars: Math.max(8, Math.floor(sx / 6.6)),
        nodes: g.taskIds.map((id, j) => ({
          id,
          x: x + sx * ((j % per) + 0.5),
          y: y + ZONE_HEAD + NODE_H * Math.floor(j / per) + 14
        }))
      })
    })
    y += zh + ZONE_GAP
  }
  return { zones, box: { x: 0, y: 0, width: ZONE_WIDTH, height: y } }
}
