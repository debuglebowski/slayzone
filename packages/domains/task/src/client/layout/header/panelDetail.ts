import type { PanelInstance } from '@slayzone/task-contracts'
import {
  GIT_TAB_LABELS,
  gitTabsOf,
  isWebPageInstance,
  PRIMARY_INSTANCE_IDS,
  SETTINGS_CARD_LABELS,
  SETTINGS_CARDS,
  settingsCardsOf,
  webPageUrlOf,
  type GitTabId
} from '@slayzone/task-contracts'

export interface PanelDetailContext {
  webPanels: readonly { id: string; baseUrl: string }[]
  /** The task's agent's provider label (the primary agent's). */
  agentLabel: string | null
  /** The primary browser's tab count. */
  browserTabCount: number
  artifactCount: number
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

/**
 * A panel's detail line under its name in its menu: what it is set to (the agent's
 * provider, a web page's URL, a Git panel's tabs…), or null where there is nothing
 * to add.
 */
export function panelDetail(instance: PanelInstance, ctx: PanelDetailContext): string | null {
  switch (instance.kind) {
    case 'agent':
      return instance.id === PRIMARY_INSTANCE_IDS.agent ? ctx.agentLabel : null
    case 'browser':
      return instance.id === PRIMARY_INSTANCE_IDS.browser
        ? plural(ctx.browserTabCount, 'tab')
        : null
    case 'artifacts':
      return plural(ctx.artifactCount, 'file')
    case 'artifact':
      return 'Artifact'
    case 'git':
      return (gitTabsOf(instance) ?? (Object.keys(GIT_TAB_LABELS) as GitTabId[]))
        .map((t) => GIT_TAB_LABELS[t])
        .join(' · ')
    case 'settings':
      return (settingsCardsOf(instance) ?? SETTINGS_CARDS)
        .map((c) => SETTINGS_CARD_LABELS[c])
        .join(' · ')
    case 'web': {
      if (isWebPageInstance(instance)) return `Web page · ${webPageUrlOf(instance) ?? 'no URL yet'}`
      const webId =
        typeof instance.settings.panelId === 'string' ? instance.settings.panelId : instance.id
      const wp = ctx.webPanels.find((p) => p.id === webId)
      return wp ? `Web panel · ${hostOf(wp.baseUrl)}` : 'Web panel'
    }
    default:
      return null
  }
}
