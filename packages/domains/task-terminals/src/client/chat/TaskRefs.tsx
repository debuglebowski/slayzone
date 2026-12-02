import { createContext, use, type ComponentProps, type ReactNode } from 'react'
import type { MarkdownExtensions } from '@slayzone/markdown/client'
import { HighlightedText } from './HighlightedText'
import { remarkTaskRefs, splitTaskRefs, taskRefOfHref } from './task-refs'

/**
 * Task references in a chat render as chips (./task-refs.ts says what counts). The chat
 * knows no tasks: the page hosting it provides the chip (`TaskRefRendererContext`) —
 * the task page's resolves the reference against the board and shows the task's title
 * and state. No renderer, or a reference to no known task: the text stays as written.
 */
export interface TaskRefRendererProps {
  /** The id or id prefix the text names. */
  taskRef: string
  /** An explicit link's own label (`[label](slayzone://task/…)`); null for a bare reference. */
  label: ReactNode | null
  /** What shows when the reference names no known task: the text as written. */
  fallback: ReactNode
}

/** Renders one reference: returns the host's chip element (a stable component of its own). */
export type TaskRefRenderer = (props: TaskRefRendererProps) => ReactNode

export const TaskRefRendererContext = createContext<TaskRefRenderer | null>(null)

export function TaskRef(props: TaskRefRendererProps): React.JSX.Element {
  const render = use(TaskRefRendererContext)
  return <>{render ? render(props) : props.fallback}</>
}

/** react-markdown's props for an `a`: the anchor's, its hast `node`, our data attributes. */
type AnchorProps = ComponentProps<'a'> & {
  node?: unknown
  'data-task-ref'?: string
  'data-task-ref-bare'?: string
}

/**
 * Every link in a rendered message: a task link (or a reference `remarkTaskRefs` made
 * one) renders as a chip; anything else as the plain anchor it was.
 */
function MessageAnchor({ node: _node, ...props }: AnchorProps): React.JSX.Element {
  const ref = props['data-task-ref'] ?? taskRefOfHref(props.href)
  if (!ref) return <a {...props} />
  const bare = props['data-task-ref-bare'] === 'true'
  const { 'data-task-ref': _ref, 'data-task-ref-bare': _bare, ...anchor } = props
  return (
    <TaskRef
      taskRef={ref}
      label={bare ? null : props.children}
      fallback={bare ? <>{props.children}</> : <a {...anchor} />}
    />
  )
}

const MESSAGE_REMARK_PLUGINS = [remarkTaskRefs]
const MESSAGE_COMPONENTS = { a: MessageAnchor }

/** What an agent message's markdown adds for task references (stable objects). */
export const TASK_REF_MARKDOWN: MarkdownExtensions = {
  remarkPlugins: MESSAGE_REMARK_PLUGINS,
  components: MESSAGE_COMPONENTS
}

/**
 * Plain message text (a user's prompt) with its task references as chips and search
 * hits marked; code stays as written.
 */
export function TaskRefText({ text }: { text: string }): React.JSX.Element {
  const segments = splitTaskRefs(text)
  if (segments.length === 1 && typeof segments[0] === 'string')
    return <HighlightedText text={text} />
  return (
    <>
      {segments.map((s, i) =>
        typeof s === 'string' ? (
          <HighlightedText key={i} text={s} />
        ) : (
          <TaskRef
            key={i}
            taskRef={s.ref}
            label={null}
            fallback={<HighlightedText text={s.text} />}
          />
        )
      )}
    </>
  )
}
