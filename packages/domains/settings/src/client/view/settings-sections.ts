import type { SettingsRoute } from '../settings-route'

/** A page of this client's own settings, as the nav lists it and search finds it. */
export interface FixedPage {
  route: SettingsRoute
  label: string
  testId: string
  /** Words a search should find it by (besides its label and section title). */
  keywords: string
  /** Lit for every route this returns true for (a page and its sub-pages); default: the same route. */
  match?: (current: SettingsRoute) => boolean
}

export interface FixedSection {
  title: string
  pages: FixedPage[]
}

const prefs = (page: string): SettingsRoute => ({ kind: 'prefs', page })
const app = (page: string): SettingsRoute => ({ kind: 'app', page })

/**
 * The nav's sections above the hubs, in order. One list for the nav and search, so a
 * page's section reads the same in both. A section groups by what the user is doing,
 * not by route kind (Privacy is a `prefs` route, listed under App).
 */
export const FIXED_SECTIONS: FixedSection[] = [
  {
    title: 'Interface',
    pages: [
      {
        route: prefs('appearance'),
        label: 'Appearance',
        testId: 'settings-nav-appearance',
        keywords: 'theme color dark light font size reduce motion tint badge icon'
      },
      {
        route: prefs('layout'),
        label: 'Layout',
        testId: 'settings-nav-layout',
        keywords: 'sidebar tabs tree view chat width project scoped'
      },
      {
        route: prefs('voice'),
        label: 'Voice',
        testId: 'settings-nav-voice',
        keywords:
          'voice conversation mode speech microphone mic talk models download stt tts parakeet pocket kokoro supertonic elevenlabs key'
      }
    ]
  },
  {
    title: 'Workflow',
    pages: [
      {
        route: prefs('tasks'),
        label: 'Tasks',
        testId: 'settings-nav-tasks',
        keywords: 'complete done subtasks sub-tasks ask default mark finish pinned unpin enter'
      },
      {
        route: prefs('views'),
        label: 'Views',
        testId: 'settings-nav-views',
        keywords:
          'view views use views enable turn on off experimental configure projects tasks filters needs me running review bugs badge count notify notifications phone mobile duplicate delete new icon'
      },
      {
        route: prefs('spaces'),
        label: 'Spaces',
        testId: 'settings-nav-spaces',
        keywords:
          'space use spaces experimental lens sidebar blocks builder tasks projects views heading divider switcher tree preset group agent status recent dense filter display needs you'
      },
      {
        route: prefs('superslay'),
        label: 'SuperSlay',
        testId: 'settings-nav-superslay',
        keywords:
          'superslay super slay focus queue waiting needs you asks questions next task advance countdown session pomodoro timer length slain done order oldest newest orchestrated'
      }
    ]
  },
  {
    title: 'Panels',
    pages: [
      {
        route: prefs('panels'),
        label: 'General',
        testId: 'settings-nav-panels',
        keywords: 'panel web panels shortcut',
        match: (r) =>
          r.kind === 'prefs' && (r.page === 'panels' || r.page.startsWith('panels/web:'))
      },
      {
        route: prefs('panels/terminal'),
        label: 'Terminal',
        testId: 'settings-nav-panels-terminal',
        keywords: 'terminal font family scrollback option meta'
      },
      {
        route: prefs('panels/editor'),
        label: 'Editor',
        testId: 'settings-nav-panels-editor',
        keywords: 'editor'
      },
      {
        route: prefs('panels/git'),
        label: 'Git & diff',
        testId: 'settings-nav-panels-git',
        keywords: 'git diff word wrap whitespace commit graph'
      },
      {
        route: prefs('panels/browser'),
        label: 'Browser',
        testId: 'settings-nav-panels-browser',
        keywords: 'browser web'
      }
    ]
  },
  {
    title: 'App',
    pages: [
      {
        route: app('about'),
        label: 'About',
        testId: 'settings-nav-about',
        keywords:
          'version database path diagnostics logs logging verbose export bundle sidecar local hub process'
      },
      {
        route: app('cli'),
        label: 'CLI',
        testId: 'settings-nav-cli',
        keywords: 'slay command line terminal install'
      },
      {
        route: prefs('telemetry'),
        label: 'Privacy & telemetry',
        testId: 'settings-nav-telemetry',
        keywords: 'telemetry privacy analytics usage data'
      },
      {
        route: app('labs'),
        label: 'Labs',
        testId: 'settings-nav-labs',
        keywords: 'experimental loop tests panel'
      }
    ]
  }
]
