import { KeyRound, Mail } from 'lucide-react'
import { useTabStore } from '@slayzone/tabs-state'
import { extensionPin, useBrowserExtensionCatalog } from '@slayzone/task-browser/client'
import { Button, Switch } from '@slayzone/ui'
import { CARD_CLASS } from './panels-settings/panels-settings.constants'

export function BrowserExtensionsSettings() {
  const { entries, busy, loading, error, retry, run } = useBrowserExtensionCatalog()
  const pins = useTabStore((state) => state.browserToolbarPins)
  const togglePin = useTabStore((state) => state.toggleBrowserToolbarPin)
  return (
    <section className={CARD_CLASS} aria-labelledby="browser-extensions-title">
      <div className="space-y-1">
        <h2 id="browser-extensions-title" className="text-base font-semibold">
          Extensions
        </h2>
        <p className="text-sm text-muted-foreground">
          Extensions can read and change website data in regular tabs on this device. Local agents
          can interact with signed-in tabs.
        </p>
      </div>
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
        <div className="divide-y">
          {entries.map(({ key, name, icon, version, managed }) => {
            const mail = key === 'superhuman'
            const Icon = mail ? Mail : KeyRound
            const pin = extensionPin(key)
            return (
              <div key={key} className="flex items-start gap-3 py-4 first:pt-0 last:pb-0">
                <div className="flex size-8 shrink-0 items-center justify-center">
                  {icon ? (
                    <img src={icon} alt="" className="size-5" />
                  ) : (
                    <Icon className="size-5" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 basis-64 space-y-1">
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
                          ? 'Open Mail in a browser tab. Push notifications are unavailable.'
                          : 'Fill passwords and use passkeys.'}
                      </p>
                    </div>
                    {version ? (
                      <div className="flex flex-wrap items-center gap-2">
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
    </section>
  )
}
