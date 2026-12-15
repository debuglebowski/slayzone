import { z } from 'zod'
import {
  PINNED_MESSAGE_EXCERPT_MAX,
  PINNED_MESSAGE_KEY_MAX,
  SIDE_QUESTION_MAX_CHARS,
  chatHistoryDisplaySchema,
  chatToolDetailInputSchema,
  isChatSupported,
  type ChatSupportedMode
} from '@slayzone/terminal-contracts'

const id = z.string().min(1).max(500),
  text = z.string().max(1_000_000)
/** A chat mode: a base one or a CCS profile's (`isChatSupported`). */
const chatModeSchema = z
  .string()
  .max(200)
  .refine((m): m is ChatSupportedMode => isChatSupported(m), 'not a chat mode')
export const chatIdentitySchema = z.object({
  id,
  taskId: id,
  tabId: id,
  // Historical storage can outlive a supported provider/backend. Execution
  // schemas below still constrain which modes may start an agent.
  mode: z.string().min(1).max(200),
  epoch: z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
})
export const chatRouteSchema = z.object({
  id,
  epoch: z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
})
/** Process control ACK is transient provider/physical acknowledgement, never a
 * durable command receipt. Normal invoke retains its acceptance/receipt fence. */
export const chatProcessControlSchema = z
  .object({
    kind: z.literal('control'),
    identity: chatIdentitySchema.strict(),
    spawnId: id,
    action: z.enum(['interrupt', 'kill'])
  })
  .strict()
export type ChatProcessControl = z.infer<typeof chatProcessControlSchema>
/** Uncommitted request lease, matching the existing 30-second RPC horizon. */
export const CHAT_CONTROL_PREPARATION_LEASE_MS = 30_000
export const chatControlPreparationSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('control.prepare'),
      token: z.string().uuid().optional(),
      identity: chatIdentitySchema.strict(),
      value: z.unknown()
    })
    .strict(),
  z
    .object({
      kind: z.literal('control.renew'),
      identity: chatIdentitySchema.strict(),
      token: z.string().uuid()
    })
    .strict(),
  z
    .object({
      kind: z.literal('control.cancel'),
      identity: chatIdentitySchema.strict(),
      token: z.string().uuid()
    })
    .strict()
])
export const chatPreparedControlSchema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(false) }).strict(),
  z
    .object({
      available: z.literal(true),
      token: z.string().uuid(),
      spawnId: id,
      acknowledged: z.boolean(),
      pendingDurability: z.literal(true)
    })
    .strict()
])
export const chatTabTransitionSchema = z
  .object({
    id: z.string().uuid(),
    from: chatIdentitySchema,
    to: chatIdentitySchema,
    next: chatIdentitySchema.extend({ mode: chatModeSchema })
  })
  .refine(
    ({ from, to, next }) =>
      from.id === to.id &&
      from.taskId === to.taskId &&
      from.mode === to.mode &&
      from.tabId !== to.tabId &&
      to.epoch === from.epoch + 1 &&
      next.id !== from.id &&
      next.taskId === from.taskId &&
      next.tabId === from.tabId &&
      next.mode !== from.mode &&
      next.epoch === 1,
    'Invalid provider transition'
  )
const tabStateScope = z
  .object({
    expectedMode: z.string().min(1).max(200).optional(),
    expectedOwnership: chatRouteSchema.optional()
  })
  .strict()
export const chatAttachmentSchema = z
  .object({
    artifactId: id,
    contentHash: z.string().max(128).optional(),
    name: z.string().min(1).max(512),
    kind: z.enum(['image', 'pdf', 'text']),
    mediaType: z.enum([
      'image/png',
      'image/jpeg',
      'image/gif',
      'image/webp',
      'application/pdf',
      'text/plain'
    ]),
    size: z.number().int().nonnegative()
  })
  .strict()
export const chatContentSchema = z
  .array(
    z.discriminatedUnion('type', [
      z.object({ type: z.literal('text'), text }),
      z.object({ type: z.literal('attachment'), attachment: chatAttachmentSchema })
    ])
  )
  .max(200)
export const chatDraftSchema = z.object({
  text,
  attachments: z.array(chatAttachmentSchema).max(100)
})
const create = z.object({
  tabId: id,
  taskId: id,
  mode: chatModeSchema,
  cwd: z.string().max(10000),
  providerFlagsOverride: z.string().nullish()
})
const rewind = create.extend({ messageId: id, scope: z.enum(['before', 'after']) })
const pinnedMessage = z
  .object({
    conversationId: id,
    key: z.string().min(1).max(PINNED_MESSAGE_KEY_MAX),
    target: z.enum(['user', 'answer']),
    messageId: id,
    row: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    excerpt: z.string().max(PINNED_MESSAGE_EXCERPT_MAX)
  })
  .strict()
const permissions = z.object({
  requestId: id,
  optionId: id.optional(),
  decision: z.discriminatedUnion('behavior', [
    z.object({
      behavior: z.literal('allow'),
      updatedInput: z.record(z.string(), z.unknown()).optional(),
      updatedPermissions: z.array(z.unknown()).optional(),
      scope: z.literal('session').optional(),
      amendment: z
        .discriminatedUnion('kind', [
          z.object({ kind: z.literal('execpolicy'), command: z.array(z.string()) }),
          z.object({
            kind: z.literal('network'),
            host: z.string(),
            action: z.enum(['allow', 'deny'])
          })
        ])
        .optional()
    }),
    z.object({
      behavior: z.literal('deny'),
      message: z.string().optional(),
      interrupt: z.boolean().optional()
    })
  ])
})
/** A history page budget (`ChatHistoryPageBudget`); the computer clamps it to its maxima. */
const pageBudget = z
  .object({
    maxBytes: z.number().int().positive().optional(),
    maxEvents: z.number().int().positive().optional()
  })
  .strict()
const tab = z.tuple([id]),
  /** A queued message's id and the tab holding it. */
  queueItem = z.tuple([id, id]),
  taskMode = z.tuple([id, z.string()]),
  createTuple = z.tuple([create])
export const chatOperationSchemas = {
  refuseStart: createTuple,
  releaseConversation: z.tuple([id, id]),
  askSideQuestion: z.tuple([
    create.extend({
      requestId: id,
      question: z.string().trim().min(1).max(SIDE_QUESTION_MAX_CHARS),
      history: z
        .array(
          z.object({
            question: z.string().max(SIDE_QUESTION_MAX_CHARS),
            answer: z.string().max(200_000)
          })
        )
        .max(50)
    })
  ]),
  cancelSideQuestion: z.tuple([z.object({ tabId: id, requestId: id })]),
  supports: z.tuple([z.string()]),
  testSetWatchdogTimings: z.tuple([
    z
      .object({
        startingBoundMs: z.number().positive(),
        runningStallMs: z.number().positive(),
        killGraceMs: z.number().positive(),
        spawnReplyBoundMs: z.number().positive().optional()
      })
      .nullable()
  ]),
  hydrate: z.tuple([create.extend({ timelineVersion: z.string().min(1).max(256).optional() })]),
  start: z.tuple([create.extend({ reason: z.enum(['user', 'restore']).optional() })]),
  restart: createTuple,
  interrupt: createTuple,
  abortAndPop: createTuple,
  reset: createTuple,
  send: z.tuple([id, z.object({ id, content: chatContentSchema.min(1) })]),
  sendToolResult: z.tuple([
    id,
    z.object({ toolUseId: id, content: z.string(), isError: z.boolean().optional() })
  ]),
  respondPermission: z.tuple([id, permissions]),
  rewindPreview: z.tuple([rewind]),
  rewind: z.tuple([rewind.extend({ conversation: z.boolean(), files: z.boolean() })]),
  fork: z.tuple([create.extend({ messageId: id })]),
  listThreads: z.tuple([create.extend({ conversationId: z.string().nullish() })]),
  createThread: z.tuple([
    create.extend({
      messageId: id,
      answerId: id,
      title: z.string().trim().min(1).max(120),
      text: text.min(1)
    })
  ]),
  /** Close (resolve) or reopen a thread of this tab. An older computer refuses the method. */
  setThreadClosed: z.tuple([create.extend({ threadId: id, closed: z.boolean() })]),
  listPinnedMessages: createTuple,
  pinMessage: z.tuple([create.extend({ pin: pinnedMessage })]),
  unpinMessage: z.tuple([
    create.extend({ conversationId: id, key: z.string().min(1).max(PINNED_MESSAGE_KEY_MAX) })
  ]),
  switchConversation: z.tuple([
    create.extend({ conversationId: z.string().uuid(), sourceMode: z.string() })
  ]),
  continueInTerminal: createTuple,
  continueInChat: createTuple,
  takeOver: createTuple,
  kill: tab,
  /** Pause: hibernate now (resumes on open or send). An older computer refuses the method. */
  hibernate: tab,
  /** A folder move waits for running work: move now (stops it). An older computer refuses the method. */
  moveNow: tab,
  remove: tab,
  getReplay: z.tuple([id, z.number().int()]),
  conversationPreview: z.tuple([id, id, id]),
  /** One chunk of an out-of-line event payload the tab's conversation pins (`chat-blobs`). */
  readBlob: z.tuple([id, z.string().regex(/^[a-f0-9]{64}$/), z.number().int().nonnegative()]),
  getBufferSince: z.tuple([id, z.number().int()]),
  /**
   * One bounded page of `getReplay` / `getBufferSince` (`ChatReplayPage` /
   * `ChatEventPage`). Only a computer that advertised `chatHistoryPages` knows them.
   */
  getReplayPage: z.tuple([id, z.number().int(), pageBudget.optional()]),
  getEventPage: z.tuple([id, z.number().int(), pageBudget.optional()]),
  getInfo: z.tuple([id, z.string().optional()]),
  getTurnStatus: tab,
  openTimeline: z.tuple([id, z.string()]),
  /**
   * Optional 5th: `startRow` (absolute row: answered by row slices within the byte
   * budget, `next` names where to go on). Only a computer that advertised
   * `chatTimelineRowSlices` takes it; an older one refuses a 5-tuple.
   */
  timelinePages: z.tuple([
    id,
    z.array(z.number().int().nonnegative()).max(512),
    z.number().int(),
    z.number().int(),
    z.number().int().nonnegative().optional(),
    z.union([z.boolean(), chatHistoryDisplaySchema]).optional()
  ]),
  toolDetail: z.tuple([
    id,
    chatToolDetailInputSchema.shape.detail,
    chatToolDetailInputSchema.shape.offset,
    chatToolDetailInputSchema.shape.revision
  ]),
  searchTimeline: z.tuple([id, z.string().max(1000), z.boolean().optional()]),
  commandTaskOutput: z.tuple([id, id]),
  stopCommandTask: z.tuple([id, id]),
  backgroundCommandTask: z.tuple([id, id]),
  stopSubAgent: z.tuple([id, id]),
  getWorkspaceChanges: z.tuple([id, id]),
  getWorkspaceFileDiff: z.tuple([id, id, z.string().max(10000)]),
  inspectPermissions: taskMode,
  getMode: taskMode,
  getModel: taskMode,
  getEffort: taskMode,
  getCollaboration: taskMode,
  getFastMode: taskMode,
  getModels: taskMode,
  getCliSnapshot: taskMode,
  getCliCommandDetails: taskMode,
  getAutoEligibility: z.tuple([]),
  setMode: z.tuple([
    create.extend({ chatMode: z.string(), stopAndResume: z.boolean().optional() })
  ]),
  setModel: z.tuple([create.extend({ chatModel: z.string() })]),
  setEffort: z.tuple([create.extend({ chatEffort: z.string() })]),
  setCollaboration: z.tuple([create.extend({ chatCollaboration: z.string() })]),
  setFastMode: z.tuple([create.extend({ chatFastMode: z.boolean() })]),
  decidePlan: z.tuple([
    create.extend({
      planId: id,
      decision: z.enum(['implement', 'keep-planning']),
      messageId: id.optional()
    })
  ]),
  listSkills: z.tuple([z.string()]),
  listCommands: z.tuple([z.string(), z.object({ nested: z.boolean().optional() }).optional()]),
  listAgents: z.tuple([z.string()]),
  listFiles: z.tuple([z.string(), z.string(), z.number().positive().optional()]),
  bumpAutocompleteUsage: z.tuple([z.string(), z.string()]),
  getAutocompleteUsage: z.tuple([]),
  getTabState: z.tuple([id, tabStateScope.optional()]),
  saveTabDraft: z.tuple([id, chatDraftSchema, tabStateScope.optional()]),
  saveTabScroll: z.tuple([
    id,
    z.union([
      z.object({ atBottom: z.literal(true) }),
      z.object({
        atBottom: z.literal(false),
        key: id,
        offsetPx: z.number(),
        row: z.number().int().nonnegative().optional()
      })
    ]),
    tabStateScope.optional()
  ])
} as const
const queueOptions = z
  .object({
    id: id.optional(),
    content: chatContentSchema.optional(),
    admission: z.object({ key: id, token: id }).optional(),
    expectedConversationId: id.optional(),
    expectedMode: z.string().min(1).max(200).optional()
  })
  .optional()
export const chatQueueOperationSchemas = {
  list: tab,
  reserve: z.tuple([id, id, id, id.optional()]),
  renewReservation: z.tuple([id, z.object({ key: id, token: id })]),
  cancelReservation: z.tuple([id, z.object({ key: id, token: id })]),
  push: z.tuple([id, text, text, queueOptions]),
  // Item operations name the queued message AND its tab (robustness plan §9, v208):
  // the hub routes and authorizes by the tab; the computer refuses an item another
  // tab holds.
  update: z.tuple([id, z.object({ send: text, original: text, content: chatContentSchema }), id]),
  move: z.tuple([id, z.number().int().nonnegative(), id]),
  hold: queueItem,
  release: queueItem,
  /** Add a queued message to the running turn (by its id). */
  steer: queueItem,
  remove: queueItem,
  clear: tab
} as const
export type ChatOperation = keyof typeof chatOperationSchemas
export type ChatQueueOperation = keyof typeof chatQueueOperationSchemas
export const CHAT_READ_OPERATIONS = new Set<ChatOperation>([
  'supports',
  'getReplay',
  'readBlob',
  'getBufferSince',
  'conversationPreview',
  'getReplayPage',
  'getEventPage',
  'getInfo',
  'getTurnStatus',
  'openTimeline',
  'timelinePages',
  'toolDetail',
  'searchTimeline',
  'commandTaskOutput',
  'getWorkspaceChanges',
  'getWorkspaceFileDiff',
  'listThreads',
  'listPinnedMessages',
  'inspectPermissions',
  'getMode',
  'getModel',
  'getEffort',
  'getCollaboration',
  'getFastMode',
  'getModels',
  'getCliSnapshot',
  'getCliCommandDetails',
  'getAutoEligibility',
  'listSkills',
  'listCommands',
  'listAgents',
  'listFiles',
  'getAutocompleteUsage',
  'getTabState'
])
const envelope = z.object({
  route: chatRouteSchema,
  target: z.enum(['ops', 'queue']),
  method: z.string(),
  operationId: id.optional(),
  /** Private capability-gated continuation of an already acknowledged control. */
  controlToken: id.optional(),
  args: z.array(z.unknown()).max(16)
})
export function parseChatInvocation(input: unknown) {
  const request = envelope.parse(input)
  const schemas = request.target === 'ops' ? chatOperationSchemas : chatQueueOperationSchemas
  if (!Object.hasOwn(schemas, request.method)) throw new Error('Unknown chat operation')
  const schema = (schemas as Record<string, z.ZodType>)[request.method]
  const args = schema.parse(request.args) as unknown[]
  const read =
    request.target === 'queue'
      ? request.method === 'list'
      : CHAT_READ_OPERATIONS.has(request.method as ChatOperation)
  if (!read && !request.operationId) throw new Error('Chat command requires an operation id')
  return { ...request, args }
}
export type ChatInvocation = ReturnType<typeof parseChatInvocation>
export { COMPUTER_OWNED_CHAT_KEYS } from '@slayzone/terminal-contracts'

export const chatBootstrapSchema = z.object({
  identity: chatIdentitySchema,
  projectId: id.nullable(),
  cwd: z.string().max(10000),
  revision: z.number().int().nonnegative(),
  providerConfig: z.object({
    conversationId: z.string().nullish(),
    chatConversationId: z.string().nullish(),
    flags: z.string().nullish(),
    chatMode: z.string().nullish(),
    chatModel: z.string().nullish(),
    chatEffort: z.string().nullish(),
    chatCollaboration: z.enum(['default', 'plan']).nullish(),
    chatFastMode: z.boolean().optional()
  }),
  defaultFlags: z.string().nullable(),
  settings: z.record(z.string(), z.string().nullable()).optional(),
  terminalProviderConfig: z.record(z.string(), z.unknown()).optional(),
  env: z.record(z.string(), z.string())
})
export const chatTransferManifestSchema = z.object({
  header: z.object({
    format: z.literal('slayzone-chat'),
    version: z.literal(1),
    migrationId: z.string().min(1),
    identity: chatIdentitySchema,
    events: z.number().int().nonnegative(),
    records: z.number().int().nonnegative(),
    receipts: z.number().int().nonnegative(),
    move: z.literal(true).optional()
  }),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
})
