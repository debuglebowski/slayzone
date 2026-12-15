import { useState } from 'react'
import {
  Download,
  Ellipsis,
  Info,
  Keyboard,
  KeyRound,
  LoaderCircle,
  Mail,
  RefreshCw,
  Trash2
} from 'lucide-react'
import { ShortcutsDialog } from '@slayzone/sidebar/shortcuts'
import { useTabStore } from '@slayzone/tabs-state'
import { extensionPin, useBrowserExtensionCatalog } from '@slayzone/task-browser/client'
import type { BrowserExtensionEntry } from '@slayzone/task-browser/shared'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  KeyRecorder,
  Switch,
  cn
} from '@slayzone/ui'
import { CARD_CLASS } from './panels-settings/panels-settings.constants'

export function BrowserExtensionsSettings() {
  const { entries, busy, loading, error, retry, run } = useBrowserExtensionCatalog()
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  return (
    <section className={cn(CARD_CLASS, 'space-y-0')} aria-labelledby="browser-extensions-title">
      <div className="flex items-center justify-between gap-2">
        <h2 id="browser-extensions-title" className="text-base font-semibold">
          Extensions
        </h2>
        {!!entries.length && (
          <Button
            size="sm"
            variant="ghost"
            className="-mr-2 text-muted-foreground"
            onClick={() => setShortcutsOpen(true)}
          >
            <Keyboard /> Shortcuts
          </Button>
        )}
      </div>
      {loading ? (
        <p role="status" className="pt-4 text-sm text-muted-foreground">
          Loading extensions…
        </p>
      ) : error ? (
        <div role="alert" className="flex items-center gap-3 pt-4 text-sm">
          Couldn’t load browser extensions.
          <Button size="sm" variant="outline" onClick={() => void retry()}>
            Retry
          </Button>
        </div>
      ) : !entries.length ? (
        <p className="pt-4 text-sm text-muted-foreground">
          Extensions are unavailable in this environment.
        </p>
      ) : (
        <>
          <ul className="divide-y">
            {entries.map((entry) => (
              <ExtensionRow key={entry.key} entry={entry} busy={busy} run={run} />
            ))}
          </ul>
          <p className="flex items-start gap-2 border-t pt-3 text-xs leading-5 text-muted-foreground">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
            Extensions can read and change site data in regular tabs on this device. Local agents
            can interact with signed-in tabs.
          </p>
        </>
      )}
      <ShortcutsDialog
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
        keyRecorder={KeyRecorder}
        subset={{
          title: 'Extension shortcuts',
          ids: entries.map(({ key }) => 'browser-open-' + key)
        }}
      />
    </section>
  )
}

type ExtensionRowProps = Pick<ReturnType<typeof useBrowserExtensionCatalog>, 'busy' | 'run'> & {
  entry: BrowserExtensionEntry
}

function ExtensionRow({ entry, busy, run }: ExtensionRowProps) {
  const { key, name, icon, version, managed } = entry
  const pin = extensionPin(key)
  const pinned = useTabStore((state) => state.browserToolbarPins.includes(pin))
  const togglePin = useTabStore((state) => state.toggleBrowserToolbarPin)
  const mail = key === 'superhuman'
  const Icon = mail ? Mail : KeyRound
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
      <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
        {icon ? (
          <img src={icon} alt="" className="size-8 shrink-0 object-contain" />
        ) : (
          <div
            className={cn(
              'grid size-8 shrink-0 place-items-center rounded-lg',
              mail
                ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
                : 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
            )}
          >
            <Icon aria-hidden className="size-5" />
          </div>
        )}
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
            {name}
            {mail && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                Preview
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {mail
              ? 'Open your inbox in a browser tab. Push notifications are unavailable.'
              : 'Autofill passwords and sign in with passkeys.'}
          </p>
        </div>
      </div>
      {version ? (
        <div className="ml-auto flex items-center gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            Pin to toolbar
            <Switch
              checked={pinned}
              aria-label={'Pin ' + name + ' to toolbar'}
              onCheckedChange={() => togglePin(pin)}
            />
          </label>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={'Manage ' + name}
                disabled={!!busy}
              >
                {busy === key ? <LoaderCircle className="animate-spin" /> : <Ellipsis />}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                Version {version}
              </DropdownMenuLabel>
              {managed && (
                <DropdownMenuItem onSelect={() => void run(key, 'update')}>
                  <RefreshCw /> Check for updates
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => void run(key, 'remove')}>
                <Trash2 /> Remove
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : (
        <Button
          className="ml-auto"
          size="sm"
          variant="outline"
          disabled={!!busy}
          aria-label={'Install ' + name}
          onClick={() => void run(key, 'install')}
        >
          {busy === key ? <LoaderCircle className="animate-spin" /> : <Download />}
          {busy === key ? 'Installing…' : 'Install'}
        </Button>
      )}
    </li>
  )
}
