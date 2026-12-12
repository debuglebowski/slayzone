/**
 * Organising a task, from its hub's board: subtasks (open one, add one: same project,
 * the project's default status, as desktop's quick add), the project's tags (toggle;
 * `tags.setForTask` with the whole set, as desktop), blockers (`task.getBlockers`;
 * add/remove) and the blocked flag with its comment. Every write goes to the task's hub
 * (these render inside its scope).
 */
import { useSubscription } from '@slayzone/transport/client'
import { getDefaultStatus, getDoneStatus, isCompletedStatus } from '@slayzone/workflow'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import type { BoardData, BoardTask, TaskRow } from '../hub-board'
import { setTasksBlocked } from '../task/task-actions'
import { useTheme } from '../theme'
import { useTRPC, useTRPCClient } from '../trpc'
import {
  blockerCandidates,
  createLatestWriter,
  isBlocked,
  projectTags,
  subtasksOf,
  toggleTag
} from './organise'
import { makeStyles, PromptSheet, Section, Sheet } from './ui'
import type { TaskWrites } from './use-task-writes'

/**
 * The task's subtasks as a checklist (desktop's Sub-tasks card): the box ticks one done
 * (its project's first completed status) or opens it again (the default status); the
 * title opens it. "＋ Add sub-task": same project, the project's default status; the typed
 * title stays until the hub has created it (a refused create keeps it to try again).
 */
export function SubtasksSection({
  row,
  board,
  writes,
  onOpenTask
}: {
  row: TaskRow
  board: BoardData
  writes: TaskWrites
  /** A subtask's title was tapped. */
  onOpenTask: (taskId: string) => void
}) {
  const theme = useTheme()
  const styles = makeStyles(theme)
  const client = useTRPCClient()
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState('')
  const [saving, setSaving] = useState(false)
  const columns = row.project?.columns_config
  const subtasks = subtasksOf(board, row.task.id)
  const done = subtasks.filter((s) => isCompletedStatus(s.status, columns)).length

  const add = () => {
    const next = title.trim()
    if (!next || saving) return
    setSaving(true)
    void writes
      .run(() =>
        client.task.create.mutate({
          projectId: row.task.project_id,
          parentId: row.task.id,
          title: next,
          status: getDefaultStatus(columns)
        })
      )
      .then((created) => {
        setSaving(false)
        // Created: clear the field (unless the user typed on meanwhile). Refused: keep it.
        if (created !== undefined) setTitle((typed) => (typed.trim() === next ? '' : typed))
      })
  }
  const toggle = (sub: BoardTask) => {
    const status = isCompletedStatus(sub.status, columns)
      ? getDefaultStatus(columns)
      : getDoneStatus(columns)
    void writes.run(() => client.task.update.mutate({ id: sub.id, status }))
  }

  return (
    <Section title={subtasks.length > 0 ? `Sub-tasks · ${done}/${subtasks.length}` : 'Sub-tasks'}>
      {subtasks.map((sub) => {
        const checked = isCompletedStatus(sub.status, columns)
        return (
          <View key={sub.id} style={[styles.check, styles.checkRow]}>
            <Pressable
              testID={`subtask-check-${sub.id}`}
              accessibilityRole="checkbox"
              accessibilityState={{ checked }}
              accessibilityLabel={sub.title}
              onPress={() => toggle(sub)}
              style={styles.boxTarget}
            >
              <View style={[styles.box, checked && styles.boxChecked]}>
                {checked ? <Text style={styles.boxMark}>✓</Text> : null}
              </View>
            </Pressable>
            <Pressable
              testID={`subtask-${sub.id}`}
              accessibilityRole="button"
              onPress={() => onOpenTask(sub.id)}
              style={styles.checkText}
            >
              <Text style={[styles.rowText, checked && styles.struck]} numberOfLines={2}>
                {sub.title}
              </Text>
            </Pressable>
          </View>
        )
      })}
      {adding ? (
        <TextInput
          testID="new-subtask-title"
          value={title}
          onChangeText={setTitle}
          onSubmitEditing={add}
          onBlur={() => setAdding(false)}
          editable={!saving}
          submitBehavior="submit"
          returnKeyType="done"
          autoFocus
          placeholder="Sub-task title"
          placeholderTextColor={theme.mutedForeground}
          style={styles.input}
        />
      ) : (
        <Pressable
          accessibilityRole="button"
          testID="add-subtask"
          onPress={() => setAdding(true)}
          hitSlop={12}
        >
          <Text style={styles.muted}>＋ Add sub-task</Text>
        </Pressable>
      )}
    </Section>
  )
}

export function TagsSection({
  row,
  board,
  writes
}: {
  row: TaskRow
  board: BoardData
  writes: TaskWrites
}) {
  const styles = makeStyles(useTheme())
  const client = useTRPCClient()
  const [open, setOpen] = useState(false)
  const tags = projectTags(board, row.task.project_id)
  const saved = board.taskTags[row.task.id] ?? []
  // The set shown at once, until the board's reload carries the hub's (render-time sync).
  const [shown, setShown] = useState<readonly string[]>(saved)
  // Toggles reach the hub in order, one at a time (a late reply can't undo a newer set).
  const [writer] = useState(() => createLatestWriter<string[]>())
  const savedKey = saved.join('\n')
  const [syncedFrom, setSyncedFrom] = useState({ taskId: row.task.id, savedKey })
  if (syncedFrom.taskId !== row.task.id || syncedFrom.savedKey !== savedKey) {
    setSyncedFrom({ taskId: row.task.id, savedKey })
    setShown(saved)
  }

  const toggle = (tagId: string) => {
    const tagIds = toggleTag(shown, tagId)
    setShown(tagIds)
    const taskId = row.task.id
    void writer
      .push(tagIds, (ids) =>
        writes
          .run(() => client.tags.setForTask.mutate({ taskId, tagIds: ids }).then(() => true))
          .then((ok) => ok === true)
      )
      .then((ok) => {
        if (!ok) setShown(saved)
      })
  }

  const selected = tags.filter((t) => shown.includes(t.id))
  return (
    <Section
      title="Tags"
      action={
        tags.length > 0
          ? { label: 'Edit', onPress: () => setOpen(true), testID: 'edit-tags' }
          : undefined
      }
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {selected.map((t) => (
          <Text
            key={t.id}
            style={[styles.fieldText, tagStyle, { backgroundColor: t.color, color: t.text_color }]}
          >
            {t.name}
          </Text>
        ))}
        {selected.length === 0 ? (
          <Text style={styles.muted}>{tags.length > 0 ? 'None' : 'This project has no tags'}</Text>
        ) : null}
      </View>
      <Sheet
        visible={open}
        title="Tags"
        testID="tag-sheet"
        closeLabel="Done"
        onClose={() => setOpen(false)}
      >
        <ScrollView>
          {tags.map((t) => {
            const on = shown.includes(t.id)
            return (
              <Pressable
                key={t.id}
                testID={`tag-${t.id}`}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                onPress={() => toggle(t.id)}
                style={styles.row}
              >
                <Text style={styles.rowText}>{on ? '☑' : '☐'}</Text>
                <Text
                  style={[
                    styles.fieldText,
                    tagStyle,
                    { backgroundColor: t.color, color: t.text_color }
                  ]}
                >
                  {t.name}
                </Text>
                <View style={{ flex: 1 }} />
              </Pressable>
            )
          })}
        </ScrollView>
      </Sheet>
    </Section>
  )
}

const tagStyle = {
  paddingHorizontal: 8,
  paddingVertical: 4,
  borderRadius: 6,
  overflow: 'hidden'
} as const

export function BlockersSection({
  row,
  board,
  writes
}: {
  row: TaskRow
  board: BoardData
  writes: TaskWrites
}) {
  const theme = useTheme()
  const styles = makeStyles(theme)
  const trpc = useTRPC()
  const client = useTRPCClient()
  const queryClient = useQueryClient()
  const taskId = row.task.id
  const { task } = writes
  const blockersQ = useQuery(trpc.task.getBlockers.queryOptions({ taskId }))
  const reloadBlockers = () =>
    void queryClient.invalidateQueries(trpc.task.getBlockers.queryFilter({ taskId }))
  // Another client (un)blocked it: the hub says its tasks changed.
  useSubscription(
    trpc.notify.onTasksChanged.subscriptionOptions(undefined, { onData: reloadBlockers })
  )
  const [picking, setPicking] = useState(false)
  const [commenting, setCommenting] = useState(false)
  const [query, setQuery] = useState('')

  const blockers = blockersQ.data ?? []
  const blockerIds = blockers.map((b) => b.id)
  const blocked = task.is_blocked || isBlocked(board, taskId)

  const add = (blockerTaskId: string) => {
    setPicking(false)
    setQuery('')
    void writes
      .run(() => client.task.addBlocker.mutate({ taskId, blockerTaskId }))
      .then(reloadBlockers)
  }
  const remove = (blockerTaskId: string) =>
    void writes
      .run(() => client.task.removeBlocker.mutate({ taskId, blockerTaskId }))
      .then(reloadBlockers)

  return (
    <Section title="Blocked by" action={{ label: 'Add blocker', onPress: () => setPicking(true) }}>
      {blocked ? <Text style={styles.destructive}>Blocked</Text> : null}
      {task.blocked_comment ? (
        <View style={styles.row}>
          <Text style={styles.rowText}>{task.blocked_comment}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear the comment"
            hitSlop={8}
            onPress={() => void writes.update({ blocked_comment: null }, { blockedComment: null })}
          >
            <Text style={styles.muted}>✕</Text>
          </Pressable>
        </View>
      ) : null}
      {blockers.map((b) => (
        <View key={b.id} testID={`blocker-${b.id}`} style={styles.row}>
          <Text style={styles.rowText} numberOfLines={2}>
            {b.title}
          </Text>
          <Pressable
            testID={`remove-blocker-${b.id}`}
            accessibilityRole="button"
            accessibilityLabel={`Remove blocker ${b.title}`}
            hitSlop={8}
            onPress={() => remove(b.id)}
          >
            <Text style={styles.muted}>✕</Text>
          </Pressable>
        </View>
      ))}
      {blockersQ.error ? <Text style={styles.error}>{blockersQ.error.message}</Text> : null}
      {task.is_blocked ? (
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            void writes.updateWith({ is_blocked: false, blocked_comment: null }, () =>
              setTasksBlocked(client, [taskId], { blocked: false })
            )
          }
        >
          <Text style={styles.link}>Unblock</Text>
        </Pressable>
      ) : (
        <Pressable accessibilityRole="button" onPress={() => setCommenting(true)}>
          <Text style={styles.link}>Mark blocked</Text>
        </Pressable>
      )}
      {commenting ? (
        <PromptSheet
          visible
          title="Mark blocked"
          placeholder="Why? (optional)"
          submitLabel="Block"
          inputTestID="blocked-comment"
          onSubmit={(text) => {
            const comment = text.trim() || null
            void writes.updateWith({ is_blocked: true, blocked_comment: comment }, () =>
              setTasksBlocked(client, [taskId], { blocked: true, comment })
            )
          }}
          onClose={() => setCommenting(false)}
        />
      ) : null}
      <Sheet
        visible={picking}
        title="Add blocker"
        testID="blocker-sheet"
        onClose={() => setPicking(false)}
      >
        <View style={styles.prompt}>
          <TextInput
            testID="blocker-search"
            value={query}
            onChangeText={setQuery}
            placeholder="Search tasks"
            placeholderTextColor={theme.mutedForeground}
            style={styles.input}
            autoCorrect={false}
          />
        </View>
        <ScrollView keyboardShouldPersistTaps="handled">
          {picking
            ? blockerCandidates(board, taskId, blockerIds, query).map((t) => (
                <Pressable
                  key={t.id}
                  accessibilityRole="button"
                  onPress={() => add(t.id)}
                  style={styles.row}
                >
                  <Text style={styles.rowText} numberOfLines={2}>
                    {t.title}
                  </Text>
                </Pressable>
              ))
            : null}
        </ScrollView>
      </Sheet>
    </Section>
  )
}
