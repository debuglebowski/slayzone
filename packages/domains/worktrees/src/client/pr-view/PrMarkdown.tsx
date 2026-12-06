import { GhMarkdown } from '@slayzone/markdown/client'

/** Headings no bigger than the PR title: a description's `## Why` is a section label here. */
const PR_HEADINGS =
  'prose-headings:font-semibold prose-headings:mt-4 prose-headings:mb-1.5 prose-h1:text-base prose-h2:text-sm prose-h3:text-sm prose-h4:text-sm'

/** GitHub markdown as the PR panel shows it (description, comments, threads). */
export function PrMarkdown({ children }: { children: string }) {
  return <GhMarkdown className={PR_HEADINGS}>{children}</GhMarkdown>
}
