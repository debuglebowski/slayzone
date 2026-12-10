import { parseTaskPayload, planTray, summaryContent, type TrayTask } from './tray'

const task = (taskId: string, fields: Partial<TrayTask> = {}): TrayTask => ({
  hubRef: 'home.example',
  taskId,
  state: 'ready',
  title: `Task ${taskId}`,
  ...fields
})
const each = (id: string, t: TrayTask) => ({
  id,
  data: { kind: 'attention', style: 'each', redacted: false, projectId: 'p', ...t }
})
const summary = (id: string, tasks: TrayTask[]) => ({
  id,
  data: { kind: 'attention', style: 'summary', redacted: false, ...tasks[0], tasks }
})

test('summary text: one task reads like its own notification; several are listed', () => {
  expect(summaryContent([task('a')])).toEqual({ title: 'Task a', body: 'Ready for review' })
  expect(summaryContent([task('a', { state: 'error' })])).toEqual({
    title: 'Task a',
    body: 'Error'
  })
  expect(summaryContent([task('a'), task('b'), task('c')])).toEqual({
    title: '3 agents waiting',
    body: 'Task a · Task b · Task c'
  })
  expect(summaryContent([task('a'), task('b', { title: undefined })])).toEqual({
    title: '2 agents waiting',
    body: 'Tap to see them'
  })
  expect(summaryContent([task('a', { title: undefined })])).toEqual({
    title: 'SlayZone',
    body: 'An agent is ready for review'
  })
})

test('summary text: a blocker keeps saying it needs your input', () => {
  expect(summaryContent([task('a', { asks: true })])).toEqual({
    title: 'Task a',
    body: 'Needs your input'
  })
  expect(summaryContent([task('a', { asks: true, title: undefined })])).toEqual({
    title: 'SlayZone',
    body: 'An agent needs your input'
  })
})

test('payload: the asks mark survives parsing into a tray task', () => {
  const plan = planTray([each('n1', task('a', { asks: true }))], () => true)
  expect(plan.badge).toBe(1)
  // A summary loses task b: it is rewritten for task a alone, still asking.
  const kept = planTray(
    [summary('s', [task('a', { asks: true }), task('b')])],
    (t) => t.taskId !== 'b'
  )
  expect(kept.present).not.toBeNull()
  expect(kept.present!.body).toBe('Needs your input')
  expect((kept.present!.data.tasks as TrayTask[])[0].asks).toBe(true)
})

test('each style: drops the cleared, keeps the rest and the unknown; badge counts tasks', () => {
  const plan = planTray(
    [each('n1', task('a')), each('n2', task('b')), each('n3', task('c')), each('n4', task('a'))],
    (t) => (t.taskId === 'b' ? false : t.taskId === 'c' ? 'unknown' : true)
  )
  expect(plan).toEqual({ dismiss: ['n2'], present: null, badge: 2 })
})

test('summary style: a cleared task rewrites the summary, quietly', () => {
  const plan = planTray([summary('s1', [task('a'), task('b'), task('c')])], (t) => t.taskId !== 'b')
  expect(plan.dismiss).toEqual(['s1'])
  expect(plan.badge).toBe(2)
  expect(plan.present).toEqual({
    title: '2 agents waiting',
    body: 'Task a · Task c',
    data: {
      kind: 'attention',
      style: 'summary',
      quiet: true,
      redacted: false,
      ...task('a'),
      tasks: [task('a'), task('c')]
    }
  })
  expect(planTray([summary('s1', [task('a')])], () => false)).toEqual({
    dismiss: ['s1'],
    present: null,
    badge: 0
  })
  expect(planTray([summary('s1', [task('a'), task('b')])], () => true)).toEqual({
    dismiss: [],
    present: null,
    badge: 2
  })
})

test('notifications that are not ours are left alone and not counted', () => {
  expect(
    planTray(
      [
        { id: 'x', data: { kind: 'other' } },
        { id: 'y', data: null }
      ],
      () => false
    )
  ).toEqual({
    dismiss: [],
    present: null,
    badge: 0
  })
})

test('a background push payload is read whatever shape iOS hands it in', () => {
  const cleared = { kind: 'attention-cleared', taskId: 't', hubRef: 'h' }
  expect(parseTaskPayload({ data: { body: cleared } })).toEqual(cleared)
  expect(parseTaskPayload({ data: { body: JSON.stringify(cleared) } })).toEqual(cleared)
  expect(parseTaskPayload({ data: { dataString: JSON.stringify(cleared) } })).toEqual(cleared)
  expect(parseTaskPayload({ data: cleared })).toEqual(cleared)
  expect(parseTaskPayload({ data: { dataString: '{bad' } })).toBeNull()
  expect(parseTaskPayload(null)).toBeNull()
})
