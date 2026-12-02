import { TabStack } from '../../../TabStack'

/** The Views tab's stack. It starts at `views/index` (the list), also under a deep link into the tab. */
export const unstable_settings = { anchor: 'views/index' }

export default function ViewsTabLayout() {
  return <TabStack tab="views" />
}
