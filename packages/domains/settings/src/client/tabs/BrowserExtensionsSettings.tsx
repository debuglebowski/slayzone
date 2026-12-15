import { KeyRound, Mail } from 'lucide-react'
import { useTabStore } from '@slayzone/tabs-state'
import { extensionPin, useBrowserExtensionCatalog } from '@slayzone/task-browser/client'
import { Button, Switch } from '@slayzone/ui'
import { SettingsTabIntro } from './SettingsTabIntro'

export function BrowserExtensionsSettings() {
  const { entries, busy, loading, error, retry, run } = useBrowserExtensionCatalog()
  const pins = useTabStore((state) => state.browserToolbarPins)
  const togglePin = useTabStore((state) => state.toggleBrowserToolbarPin)
  return (
    <div className="space-y-5">
      <SettingsTabIntro
        title="Browser Extensions"
        description="Install extensions for regular browser tabs on this device. Extensions can read and change website data. Local agents can interact with signed-in tabs."
      />
      {loading ? (
        <p role="status">Loading extensions…</p>
      ) : error ? (
        <div role="alert" className="flex items-center gap-3 text-sm">
          Couldn’t load browser extensions.
          <Button size="sm" variant="outline" onClick={() => void retry()}>
            Retry
          </Button>
        </div>
      ) : !entries.length ? (
        <p className="text-sm text-muted-foreground">
          Extensions are unavailable in this environment.
        </p>
      ) : (
        <div className="divide-y rounded-lg border bg-card">
          {entries.map(({ key, name, icon, version, managed }) => {
            const mail = key === 'superhuman'
            const Icon = mail ? Mail : KeyRound
            const pin = extensionPin(key)
            return (
              <div key={key} className="flex items-start gap-3 p-4">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-background">
                  {icon ? (
                    <img src={icon} alt="" className="size-6" />
                  ) : (
                    <Icon className="size-5" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {name}
                        {mail && (
                          <span className="rounded border px-1.5 text-xs text-muted-foreground">
                            Preview
                          </span>
                        )}
                        {version && (
                          <span className="text-xs font-normal text-muted-foreground">
                            {version}
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {mail
                          ? 'Open Mail in the Browser panel. Push notifications are unavailable.'
                          : 'Fill logins and use passkeys directly in browser tabs.'}
                      </p>
                    </div>
                    {version ? (
                      <div className="flex items-center gap-2">
                        {managed && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={!!busy}
                            aria-label={'Check for ' + name + ' updates'}
                            onClick={() => void run(key, 'update')}
                          >
                            Check for updates
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!!busy}
                          aria-label={'Remove ' + name}
                          onClick={() => void run(key, 'remove')}
                        >
                          Remove
                        </Button>
                      </div>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!!busy}
                        aria-label={'Install ' + name}
                        onClick={() => void run(key, 'install')}
                      >
                        {busy === key ? 'Installing…' : 'Install'}
                      </Button>
                    )}
                  </div>
                  {version && (
                    <label className="flex items-center gap-2 text-sm">
                      <Switch
                        checked={pins.includes(pin)}
                        aria-label={'Pin ' + name + ' to toolbar'}
                        onCheckedChange={() => togglePin(pin)}
                      />
                      Pin to browser toolbar
                    </label>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
      {!!entries.length && (
        <p className="text-sm text-muted-foreground">
          Assign shortcuts under Keyboard Shortcuts → Browser.
        </p>
      )}
    </div>
  )
}
