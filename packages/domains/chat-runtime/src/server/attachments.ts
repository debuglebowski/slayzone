import { createHash, randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync
} from 'node:fs'
import {
  attachmentSizeError,
  CHAT_FILE,
  sniffAttachment,
  type ChatAttachment
} from '@slayzone/terminal-contracts'
import type { ChatAttachmentReader } from '@slayzone/terminal/runtime'
import { forEachIsolatedSync, isStorageFatal } from '@slayzone/platform/isolation'
import { assertPathSafeId, containedPath, isPathSafeId } from '@slayzone/platform/safe-path'
import type { ChatStorage } from './storage'
import { readFileRangePage, readVerifiedFirstRange } from './blob-store'
import { withPublicationFile } from '@slayzone/task-artifacts/publication-files'
import { BYTE_RANGE_MAX_CHUNK } from '@slayzone/platform/bounded-reads'
import type { ByteRangePage } from '@slayzone/platform/bounded-reads'
import type { createLocalChatData } from './local-data'

const hashOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
/** An `attachment` record value: the ref plus its owning task (storage-only scope). */
type StoredAttachment = ChatAttachment & { taskId?: string }
/** Storage record → wire ref. Explicit pick, so no storage-only field leaks onto the wire. */
function attachmentRef(stored: StoredAttachment): ChatAttachment {
  const { artifactId, contentHash, name, kind, mediaType, size } = stored
  return { artifactId, ...(contentHash ? { contentHash } : {}), name, kind, mediaType, size }
}

/** Generic files are opaque. Only native blocks interpret bytes as a particular format. */
function matchesFormat(ref: ChatAttachment, bytes: Uint8Array): boolean {
  if (ref.kind === 'file') return ref.mediaType === CHAT_FILE.mediaType
  const sniff = sniffAttachment(bytes, ref.name)
  return sniff.kind === ref.kind && sniff.mediaType === ref.mediaType
}

// Derive names from sealed identities, never a client-provided path. Preserve
// ordinary extensions for tools that use them to choose a file format.
function agentCopyName(ref: ChatAttachment): string {
  const key = createHash('sha256')
    .update(JSON.stringify([ref.artifactId, ref.contentHash]))
    .digest('hex')
  return `agent-${key}${/\.[a-z0-9]{1,16}$/i.exec(ref.name)?.[0] ?? ''}`
}

export function createLocalAttachments(
  store: ChatStorage,
  local: ReturnType<typeof createLocalChatData>
) {
  // The store's content-addressed blob dir (shared with event blobs).
  const { dir, readBlob, writeBlob, collectStaging, blobPath } = store.blobs
  // Repair pre-fix imported references before retention or GC can remove the
  // original conversation's last pin. New writes pin atomically in storage.
  store.repairAttachmentPins()
  collectStaging()
  const copiesRoot = join(store.dir, 'agent-files')
  function copyPath(taskId: string, ref: ChatAttachment): string {
    return containedPath(copiesRoot, assertPathSafeId(taskId, 'taskId'), agentCopyName(ref))
  }
  /** Resolve the saved version and owning conversation before reading any bytes. */
  function storedAttachment(ref: Pick<ChatAttachment, 'artifactId' | 'contentHash'>) {
    const matching = store
      .findRecords(
        'attachment',
        undefined,
        ref.contentHash ? { id: `${ref.artifactId}:${ref.contentHash}` } : {}
      )
      .filter(({ value }) => {
        const a = value as ChatAttachment
        return (
          a.artifactId === ref.artifactId && (!ref.contentHash || a.contentHash === ref.contentHash)
        )
      })
    if (
      !ref.contentHash &&
      new Set(matching.map(({ value }) => (value as ChatAttachment).contentHash)).size > 1
    )
      throw new Error('Attachment version is ambiguous; select an explicit saved version')
    const found = matching[0]
    const saved = found?.value as ChatAttachment | undefined
    if (!saved?.contentHash)
      throw new Error('Attachment artifact/version does not belong to this hub')
    return { conversationId: found.conversationId, saved, hash: saved.contentHash }
  }
  const reader = {
    read: async (ref) => readBlob(storedAttachment(ref).hash),
    async materialize(ref) {
      const { saved, hash, conversationId } = storedAttachment(ref)
      const taskId = store.conversation(conversationId)?.identity.taskId
      if (!taskId || saved.kind !== 'file') throw new Error('Invalid file attachment')
      const path = copyPath(taskId, saved)
      for (const folder of [copiesRoot, dirname(path)]) {
        mkdirSync(folder, { recursive: true, mode: 0o700 })
        if (!lstatSync(folder).isDirectory()) throw new Error('Invalid attachment directory')
      }
      // Never give an agent the mutable artifact or the shared immutable blob.
      // An atomic replacement also repairs a copy edited since the last send.
      const temp = join(dir, `.upload-${process.pid}-${randomUUID()}`)
      try {
        const source = blobPath(hash)
        if (!lstatSync(source).isFile()) throw new Error('Invalid attachment source')
        copyFileSync(source, temp, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
        renameSync(temp, path)
      } finally {
        rmSync(temp, { force: true })
      }
      const verified = await readVerifiedFirstRange(path, hash, 1)
      if (verified.etag !== hash) throw new Error('Attachment integrity check failed')
      return path
    }
  } satisfies ChatAttachmentReader
  /**
   * A hub's read of `ref` for conversation `route` (a session move): the
   * conversation must be live at that epoch and hold the attachment.
   */
  function checkHeld(route: { id: string; epoch: number }, ref: ChatAttachment): void {
    const owner = store.conversation(route.id)
    if (!owner || owner.identity.epoch !== route.epoch || owner.state === 'deleted')
      throw new Error('Attachment ownership mismatch')
    const held = store
      .records(route.id, 'attachment')
      .some(
        (row) =>
          row.kind === 'attachment' &&
          (row.value as { artifactId: string; contentHash: string }).artifactId ===
            ref.artifactId &&
          (!ref.contentHash ||
            (row.value as { contentHash: string }).contentHash === ref.contentHash)
      )
    if (!held) throw new Error('Attachment does not belong to this conversation')
  }
  function publicationReference(
    route: { id: string; epoch: number },
    ref: ChatAttachment,
    hash: string,
    size: number
  ) {
    const owner = store.conversation(route.id)
    if (
      !owner ||
      owner.identity.epoch !== route.epoch ||
      (owner.state !== 'active' && owner.state !== 'prepared')
    )
      throw new Error('Attachment ownership mismatch')
    if (owner.state === 'prepared') {
      const record = store.getRecord<ChatAttachment>(
        route.id,
        'attachment',
        `${ref.artifactId}:${ref.contentHash}`
      )
      if (
        !record ||
        !ref.contentHash ||
        record.contentHash !== ref.contentHash ||
        hash !== ref.contentHash
      )
        throw new Error('Migration attachment hash mismatch')
      if (
        record.size !== size ||
        ref.size !== record.size ||
        ref.name !== record.name ||
        ref.kind !== record.kind ||
        ref.mediaType !== record.mediaType
      )
        throw new Error('Migration attachment metadata does not match its saved bytes')
      return { ...ref }
    }
    if (store.taskLifecycle(owner.identity.taskId).state !== 'active')
      throw new Error('Attachment conversation is unavailable')
    if (ref.contentHash && ref.contentHash !== hash) throw new Error('Attachment hash mismatch')
    return { ...ref, contentHash: hash, size }
  }
  return {
    dir,
    reader,
    readBlob,
    // Worker-local preparation/commit ports. Never exposed by the closed async facade.
    publicationReference,
    async validatePublicationFile(
      route: { id: string; epoch: number },
      ref: ChatAttachment,
      path: string,
      hash: string,
      size: number,
      check: () => void
    ) {
      const sealed = publicationReference(route, ref, hash, size)
      const prefix = await withPublicationFile(path, 'r', check, async (file) => {
        const bytes = Buffer.alloc(Math.min(size, BYTE_RANGE_MAX_CHUNK))
        let offset = 0
        while (offset < bytes.length) {
          const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
          check()
          if (!bytesRead) throw new Error('Attachment prepared bytes are incomplete')
          offset += bytesRead
        }
        return bytes
      })
      if (!matchesFormat(ref, prefix))
        throw new Error(
          store.conversation(route.id)?.state === 'prepared'
            ? 'Migration attachment content does not match its saved type'
            : 'Attachment content does not match its type'
        )
      const limit = attachmentSizeError(ref.kind, ref.name, size)
      if (limit) throw new Error(limit)
      check()
      publicationReference(route, ref, hash, size)
      return sealed
    },
    commitPublication(
      route: { id: string; epoch: number },
      ref: ChatAttachment,
      hash: string,
      size: number
    ) {
      const sealed = publicationReference(route, ref, hash, size)
      const owner = store.conversation(route.id)!
      if (owner.state === 'active')
        store.putRecord(route.id, route.epoch, {
          kind: 'attachment',
          id: `${ref.artifactId}:${hash}`,
          value: { ...sealed, taskId: owner.identity.taskId },
          at: Date.now()
        })
      return sealed
    },
    /** `ref`'s bytes for conversation `route` (`attachment.read`). */
    readFor(route: { id: string; epoch: number }, ref: ChatAttachment): Promise<Uint8Array> {
      checkHeld(route, ref)
      return reader.read(ref)
    },
    /** One range of `ref` for conversation `route` (the reader verifies the hash = `etag`). */
    range(
      route: { id: string; epoch: number },
      ref: ChatAttachment,
      offset: number,
      length: number
    ): ByteRangePage {
      checkHeld(route, ref)
      // A ref naming its hash is proven by this conversation's own record (checkHeld);
      // only a ref without one is resolved over every stored record. A hub names the
      // first range's etag on the later ranges, so a read resolves it once.
      const hash = ref.contentHash ?? storedAttachment(ref).hash
      return readFileRangePage(blobPath(hash), offset, length, hash)
    },
    putPrepared(id: string, epoch: number, ref: ChatAttachment, bytes: Uint8Array): void {
      store.transaction(() => {
        const owner = store.conversation(id)
        if (!owner || owner.identity.epoch !== epoch || owner.state !== 'prepared')
          throw new Error('Migration attachment ownership mismatch')
        const record = store.getRecord<ChatAttachment>(
          id,
          'attachment',
          `${ref.artifactId}:${ref.contentHash}`
        )
        if (
          !record ||
          !ref.contentHash ||
          record.contentHash !== ref.contentHash ||
          hashOf(bytes) !== ref.contentHash
        )
          throw new Error('Migration attachment hash mismatch')
        if (
          record.size !== bytes.length ||
          ref.size !== record.size ||
          ref.name !== record.name ||
          ref.kind !== record.kind ||
          ref.mediaType !== record.mediaType
        )
          throw new Error('Migration attachment metadata does not match its saved bytes')
        if (!matchesFormat(record, bytes))
          throw new Error('Migration attachment content does not match its saved type')
        const limit = attachmentSizeError(ref.kind, ref.name, bytes.length)
        if (limit) throw new Error(limit)
        writeBlob(ref.contentHash, bytes)
      })
    },
    /** Wire refs (the hub sends each back as a strict `attachment.put` ref), not stored records. */
    missing(id: string): ChatAttachment[] {
      return store
        .records(id, 'attachment')
        .map((r) => attachmentRef(r.value as StoredAttachment))
        .filter((ref) => {
          try {
            return !ref.contentHash || readBlob(ref.contentHash).length !== ref.size
          } catch {
            return true
          }
        })
    },
    put(tabId: string, ref: ChatAttachment, bytes: Uint8Array): ChatAttachment {
      return store.transaction(() => {
        const owner = local.owner(tabId),
          hash = hashOf(bytes)
        if (ref.contentHash && ref.contentHash !== hash) throw new Error('Attachment hash mismatch')
        if (!matchesFormat(ref, bytes))
          throw new Error('Attachment content does not match its type')
        const limit = attachmentSizeError(ref.kind, ref.name, bytes.length)
        if (limit) throw new Error(limit)
        writeBlob(hash, bytes)
        const sealed = { ...ref, size: bytes.length, contentHash: hash }
        store.putRecord(owner.id, owner.epoch, {
          kind: 'attachment',
          id: `${ref.artifactId}:${hash}`,
          value: { ...sealed, taskId: owner.taskId },
          at: Date.now()
        })
        return sealed
      })
    },
    collectGarbage() {
      return store.transaction(() => {
        collectStaging()
        if (store.hasBlobLeases()) return { removed: 0 }
        // Alive while pinned: by an attachment (user upload) or an event blob
        // (out-of-line payload of a saved event), in a conversation not deleted.
        const pins = store.findRecords('attachment')
        if (existsSync(copiesRoot) && lstatSync(copiesRoot).isDirectory()) {
          const copies = new Set<string>()
          for (const { value, conversationId } of pins) {
            const file = value as ChatAttachment
            if (file.kind !== 'file') continue
            const taskId = store.conversation(conversationId)?.identity.taskId
            if (taskId) copies.add(copyPath(taskId, file))
          }
          // A copy or folder that cannot be removed is recorded and retried by a later
          // pass; the other copies and the blobs below are still collected.
          const pass = {
            pass: 'chat-agent-files',
            ledger: store.faults,
            isFatal: isStorageFatal
          }
          forEachIsolatedSync(
            readdirSync(copiesRoot, { withFileTypes: true }).filter(
              (task) => task.isDirectory() && isPathSafeId(task.name)
            ),
            { ...pass, key: (task) => task.name },
            (task) => {
              const folder = containedPath(copiesRoot, task.name)
              forEachIsolatedSync(
                readdirSync(folder, { withFileTypes: true }).filter(
                  (entry) =>
                    entry.isFile() &&
                    /^agent-[a-f0-9]{64}(?:\.[a-z0-9]{1,16})?$/i.test(entry.name) &&
                    !copies.has(containedPath(folder, entry.name))
                ),
                { ...pass, key: (entry) => `${task.name}/${entry.name}` },
                (entry) => unlinkSync(containedPath(folder, entry.name))
              )
            }
          )
        }
        const referenced = new Set([
          ...pins.map(({ value }) => (value as ChatAttachment).contentHash),
          ...store.eventBlobHashes()
        ])
        let removed = 0
        for (const name of store.blobs.list())
          if (!referenced.has(name)) {
            const path = store.blobs.blobPath(name)
            if (lstatSync(path).isFile()) {
              unlinkSync(path)
              removed++
            }
          }
        return { removed }
      })
    }
  }
}
