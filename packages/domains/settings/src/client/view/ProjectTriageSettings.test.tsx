// @vitest-environment jsdom
/**
 * The project's triage setting: "New external tasks land in Triage", a hub setting the
 * project may override (`triage_external_tasks`, off unless switched on).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const rows: Array<Record<string, unknown>> = []
vi.mock('./ProjectOverrideRow', () => ({
  ON_OFF_OPTIONS: [
    { value: '1', label: 'On' },
    { value: '0', label: 'Off' }
  ],
  ProjectOverrideRow: (props: Record<string, unknown>) => {
    rows.push(props)
    return <div data-testid={`row-${String(props.settingKey)}`}>{String(props.label)}</div>
  }
}))

import { ProjectTriageSettings } from './ProjectTriageSettings'

afterEach(() => {
  cleanup()
  rows.length = 0
})

describe('ProjectTriageSettings', () => {
  it('offers the intake setting for the project, off by default', () => {
    render(<ProjectTriageSettings projectId="p1" />)
    expect(screen.getByTestId('row-triage_external_tasks').textContent).toBe(
      'New external tasks land in Triage'
    )
    expect(rows[0]).toMatchObject({ projectId: 'p1', fallback: '0' })
  })
})
