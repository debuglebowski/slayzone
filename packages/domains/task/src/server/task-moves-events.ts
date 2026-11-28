import { EventEmitter } from 'node:events'

/**
 * "A task move changed" — any write to the `task_moves` journal (begun, a step done,
 * paused, a runner asked for, finished…). Content-free: a client that runs or shows
 * moves reads them again (`taskMoves.list`), instead of polling every 2s for a move
 * handed to it from the CLI. Same process as every writer (the hub).
 */
const events = new EventEmitter()
events.setMaxListeners(0)

export function emitTaskMovesChanged(): void {
  events.emit('changed')
}

export function onTaskMovesChanged(listener: () => void): () => void {
  events.on('changed', listener)
  return () => {
    events.off('changed', listener)
  }
}
