import { useRouter } from 'expo-router'
import { ViewsScreen } from '../../../../views/ViewsScreen'
import { viewHref } from '../../../../views/routes'

/** `/views` (the Views tab): the user's views marked "On the phone". */
export default function ViewsRoute() {
  const router = useRouter()
  return <ViewsScreen onOpen={(viewId) => router.push(viewHref(viewId))} />
}
