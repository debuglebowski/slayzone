import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { BUILTIN_SKILLS } from '../shared/skill-marketplace-registry'

/**
 * This repo dogfoods its own built-in skills: `.claude/skills` and `.agents/skills` hold
 * the copies `slay init skills` writes. They must equal the library (BUILTIN_SKILLS),
 * or agents working on SlayZone read stale instructions — no slay-report, an old
 * slay-orchestrate. `SLZ_SYNC_SKILLS=1 npx vitest run <this file>` rewrites them.
 */
const REPO = path.resolve(__dirname, '../../../../..')
const DIRS = ['.claude/skills', '.agents/skills']
const sync = process.env.SLZ_SYNC_SKILLS === '1'

for (const dir of DIRS) {
  test(`${dir} holds every built-in skill as the library has it`, () => {
    const stale: string[] = []
    for (const skill of BUILTIN_SKILLS) {
      const file = path.join(REPO, dir, skill.slug, 'SKILL.md')
      const onDisk = fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : null
      if (onDisk === skill.content) continue
      if (sync) {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, skill.content, 'utf-8')
      } else stale.push(skill.slug)
    }
    expect(
      stale,
      `stale in ${dir}; run SLZ_SYNC_SKILLS=1 npx vitest run packages/domains/ai-config/src/client/repo-skills-in-sync.test.ts`
    ).toEqual([])
  })
}
