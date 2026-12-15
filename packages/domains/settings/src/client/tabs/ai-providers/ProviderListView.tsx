import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Copy,
  Dices,
  MessageSquare,
  MoreHorizontal,
  Plus,
  RefreshCw,
  SquareTerminal
} from 'lucide-react'
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch
} from '@slayzone/ui'
import { groupAgents } from '@slayzone/terminal'
import { DETECTION_ENGINES, isChatSupported } from '@slayzone/terminal-contracts'
import { parseDefaultAgent } from '@slayzone/settings-core/default-agent'
import type {
  AgentId,
  AgentDefinition,
  UpdateAgentDefinitionInput
} from '@slayzone/terminal-contracts'
import type { AiProviderForm } from './useAiProviderForm'

interface ProviderListViewProps {
  modes: AgentDefinition[]
  navigateTo: (tab: string) => void
  updateMode: (id: string, updates: UpdateAgentDefinitionInput) => Promise<AgentDefinition | null>
  restoreDefaults: () => Promise<void>
  resetToDefaultState: () => Promise<void>
  defaultAgentId: AgentId
  form: AiProviderForm
}

export function ProviderListView({
  modes,
  navigateTo,
  updateMode,
  restoreDefaults,
  resetToDefaultState,
  defaultAgentId,
  form
}: ProviderListViewProps) {
  const {
    showAddForm,
    setShowAddForm,
    newModeLabel,
    setNewModeLabel,
    newInitialCommand,
    setNewInitialCommand,
    newResumeCommand,
    setNewResumeCommand,
    newDefaultFlags,
    setNewDefaultFlags,
    newDetectionEngine,
    setNewDetectionEngine,
    newPatternWorking,
    setNewPatternWorking,
    newPatternError,
    setNewPatternError,
    duplicateMode,
    handleTest,
    submitNewMode,
    testResults,
    setTestResults,
    testingId
  } = form

  const { builtin, custom: nonBuiltin } = groupAgents(modes)
  const sections = [
    { key: 'builtin', title: 'Built-in', modes: builtin },
    { key: 'ccs', title: 'CCS profiles', modes: nonBuiltin.filter((m) => m.source === 'ccs') },
    { key: 'custom', title: 'Custom', modes: nonBuiltin.filter((m) => m.source == null) }
  ].filter((section) => section.modes.length > 0)
  const setting = parseDefaultAgent(defaultAgentId)
  const duplicable = modes.filter((m) => m.id !== 'terminal')

  return (
    <div className="space-y-6">
      <div className="overflow-hidden rounded-lg border" data-testid="provider-list">
        {sections.map((section) => (
          <div key={section.key} className="border-t first:border-t-0">
            <h4 className="border-b bg-surface-1 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {section.title}
            </h4>
            {section.modes.map((mode) => (
              <ProviderRow
                key={mode.id}
                mode={mode}
                tag={
                  setting.kind === 'agent'
                    ? setting.agentId === mode.id
                      ? 'default'
                      : null
                    : mode.enabled && setting.pool.includes(mode.id)
                      ? 'pool'
                      : null
                }
                onOpen={() => navigateTo(`ai-providers/${mode.id}`)}
                onEnabledChange={(checked) => updateMode(mode.id, { enabled: checked })}
              />
            ))}
          </div>
        ))}
        <div className="flex items-center border-t">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-10 flex-1 justify-start rounded-none px-4 text-muted-foreground"
                data-testid="provider-add"
              >
                <Plus className="size-3.5" />
                Add provider
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem
                onClick={() => setShowAddForm(true)}
                data-testid="provider-add-custom"
              >
                <Plus className="size-3.5" />
                Custom provider
              </DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger data-testid="provider-duplicate">
                  <Copy className="size-3.5" />
                  Duplicate
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  {duplicable.map((mode) => (
                    <DropdownMenuItem key={mode.id} onClick={() => duplicateMode(mode)}>
                      {mode.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                variant="ghost"
                size="icon-sm"
                className="mr-2"
                aria-label="More"
                data-testid="provider-more"
              >
                <MoreHorizontal className="size-4" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={restoreDefaults}>Restore defaults</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={resetToDefaultState}>
                Reset all
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {showAddForm && (
        <div className="p-4 rounded-lg border border-dashed space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold">Add Custom Provider</h4>
            <Button variant="ghost" size="sm" onClick={() => setShowAddForm(false)}>
              Cancel
            </Button>
          </div>
          <div className="space-y-2">
            <Label className="text-xs uppercase text-muted-foreground">Label</Label>
            <Input
              placeholder="My AI"
              value={newModeLabel}
              onChange={(e) => setNewModeLabel(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label className="text-xs uppercase text-muted-foreground">Initial Command</Label>
            <div className="flex items-center gap-2">
              <Input
                className="font-mono text-xs flex-1"
                placeholder="e.g. my-cli {flags}"
                value={newInitialCommand}
                onChange={(e) => {
                  setNewInitialCommand(e.target.value)
                  if (testResults['__new__'])
                    setTestResults((prev) => {
                      const n = { ...prev }
                      delete n['__new__']
                      return n
                    })
                }}
              />
              <Button
                variant="outline"
                size="sm"
                className="h-9"
                disabled={testingId === '__new__'}
                onClick={() => handleTest('__new__', newInitialCommand.split(/\s+/)[0] || '')}
              >
                {testingId === '__new__' ? (
                  <RefreshCw className="size-3.5 mr-1.5 animate-spin" />
                ) : testResults['__new__']?.ok ? (
                  <CheckCircle2 className="size-3.5 mr-1.5 text-green-500" />
                ) : testResults['__new__']?.error ? (
                  <AlertCircle className="size-3.5 mr-1.5 text-destructive" />
                ) : (
                  <RefreshCw className="size-3.5 mr-1.5" />
                )}
                Test
              </Button>
            </div>
            <p className="text-[10px] text-muted-foreground">
              Use <code className="px-1 bg-muted rounded">{'{flags}'}</code> for task flags and{' '}
              <code className="px-1 bg-muted rounded">{'{id}'}</code> for session ID.
            </p>
          </div>

          <div className="space-y-2">
            <Label className="text-xs uppercase text-muted-foreground">Resume Command</Label>
            <Input
              className="font-mono text-xs"
              placeholder="e.g. my-cli {flags} --resume {id}"
              value={newResumeCommand}
              onChange={(e) => setNewResumeCommand(e.target.value)}
            />
            <p className="text-[10px] text-muted-foreground">
              Optional. Template for resuming sessions. Same variables as above.
            </p>
          </div>

          <div className="space-y-2">
            <Label className="text-xs uppercase text-muted-foreground">Default Flags</Label>
            <Input
              className="font-mono text-xs"
              placeholder="--json --verbose"
              value={newDefaultFlags}
              onChange={(e) => setNewDefaultFlags(e.target.value)}
            />
            <p className="text-[10px] text-muted-foreground">
              Default value for <code className="px-1 bg-muted rounded">{'{flags}'}</code>. Editable
              per task.
            </p>
          </div>

          <div className="pt-2 border-t border-dashed border-border dark:border-border space-y-3">
            <h5 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Status Detection
            </h5>
            <div className="space-y-2">
              <Label className="text-[10px] uppercase text-muted-foreground">
                Detection Engine
              </Label>
              <Select value={newDetectionEngine} onValueChange={setNewDetectionEngine}>
                <SelectTrigger size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DETECTION_ENGINES.map((e) => (
                    <SelectItem key={e.type} value={e.type}>
                      {e.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {newDetectionEngine === 'terminal' && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-[10px] uppercase text-muted-foreground">Working</Label>
                  <Input
                    className="h-8 text-xs font-mono"
                    placeholder="e.g. \.\.\."
                    value={newPatternWorking}
                    onChange={(e) => setNewPatternWorking(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px] uppercase text-muted-foreground">Error</Label>
                  <Input
                    className="h-8 text-xs font-mono"
                    placeholder="e.g. fail"
                    value={newPatternError}
                    onChange={(e) => setNewPatternError(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>

          <Button
            size="sm"
            className="w-full"
            disabled={!newModeLabel || !newInitialCommand}
            onClick={submitNewMode}
          >
            <Plus className="size-3.5 mr-1" />
            Add Provider
          </Button>
        </div>
      )}
    </div>
  )
}

function ProviderRow({
  mode,
  tag,
  onOpen,
  onEnabledChange
}: {
  mode: AgentDefinition
  /** The default agent, or one in the Random pool. */
  tag: 'default' | 'pool' | null
  onOpen: () => void
  onEnabledChange: (checked: boolean) => void
}) {
  const chat = isChatSupported(mode.id) || isChatSupported(mode.type)
  const shell = mode.id === 'terminal'
  return (
    <div
      className={cn(
        'relative flex h-12 items-center gap-3 border-b px-4 transition-colors last:border-0 hover:bg-accent/30',
        !mode.enabled && 'text-muted-foreground'
      )}
      data-testid={`provider-row-${mode.id}`}
    >
      {/* The whole row opens the provider; the switch sits above this button. */}
      <button
        type="button"
        className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        aria-label={`Open ${mode.label}`}
        onClick={onOpen}
      />
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-surface-3 text-xs font-semibold text-foreground">
        {mode.label.charAt(0).toUpperCase()}
      </span>
      <span className={cn('truncate text-sm font-medium', mode.enabled && 'text-foreground')}>
        {mode.label}
      </span>
      {!shell && (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted-foreground">
          {chat ? <MessageSquare className="size-3" /> : <SquareTerminal className="size-3" />}
          {chat ? 'Chat' : 'Terminal'}
        </span>
      )}
      {tag === 'default' && (
        <span
          className="shrink-0 rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-medium text-primary-foreground"
          data-testid={`provider-default-${mode.id}`}
        >
          Default
        </span>
      )}
      {tag === 'pool' && (
        <span
          className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
          data-testid={`provider-pool-${mode.id}`}
        >
          <Dices className="size-3.5" />
          In pool
        </span>
      )}
      <span className="flex-1" />
      {mode.initialCommand && (
        <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
          {mode.initialCommand}
        </span>
      )}
      <Switch
        id={`list-enable-${mode.id}`}
        className="relative"
        aria-label={`Enable ${mode.label}`}
        checked={mode.enabled}
        onCheckedChange={onEnabledChange}
      />
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
    </div>
  )
}
