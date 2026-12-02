/** What a panel shows on a hub older than its feature (`useHubHasFeature` false). */
export function HubTooOld({ what }: { what: string }): React.JSX.Element {
  return (
    <div
      data-testid="hub-too-old"
      className="flex h-full flex-1 items-center justify-center p-4 text-center text-xs text-muted-foreground"
    >
      {what} needs a newer hub. Update the hub to see them here.
    </div>
  )
}
