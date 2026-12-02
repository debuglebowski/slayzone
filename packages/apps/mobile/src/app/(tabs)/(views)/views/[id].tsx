import { useLocalSearchParams, useRouter } from 'expo-router'
import { taskHref } from '../../../../routes'
import { VIEWS } from '../../../../views/routes'
import { ViewScreen } from '../../../../views/ViewScreen'

/**
 * `/views/<view id>` (deep link `slayzone://views/<id>`): one view's open questions, one
 * card at a time, and its answered ones. A question's task opens in this tab, above the
 * view.
 */
export default function ViewRoute() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  return (
    <ViewScreen
      viewId={id}
      onBack={() => (router.canGoBack() ? router.back() : router.replace(VIEWS))}
      onOpenTask={(hubLabel, taskId) => router.push(taskHref(hubLabel, taskId))}
    />
  )
}
