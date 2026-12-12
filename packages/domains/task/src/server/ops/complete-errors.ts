// `completeTasksOp`'s refusals, dependency-free so the transport `task` router can map
// them without importing the (injected) op.

/** Tasks with an agent mid-reply: completing them would stop that agent. */
export class CompletionRefusedError extends Error {
  override name = 'CompletionRefusedError'
  constructor(readonly busy: Array<{ taskId: string; sessionIds: string[] }>) {
    const n = busy.reduce((sum, b) => sum + b.sessionIds.length, 0)
    super(
      `${busy.length === 1 ? `Task ${busy[0].taskId.slice(0, 8)} has` : `${busy.length} tasks have`} ` +
        `${n === 1 ? 'an agent' : `${n} agents`} mid-reply; completing stops every agent.`
    )
  }
}

export class CompleteTaskNotFoundError extends Error {
  override name = 'CompleteTaskNotFoundError'
}
