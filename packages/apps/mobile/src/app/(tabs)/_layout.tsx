import { NativeTabs } from 'expo-router/native-tabs'
import { useDevLaunchLink } from '../../dev-launch'
import { OpenTasksProvider } from '../../home/OpenTasksProvider'
import { PushProvider } from '../../push/PushProvider'
import { TabBarHiding, useTabBarHiding } from '../../tab-bar'
import { useTheme, useThemeVariant } from '../../theme'
import { PhoneViewsProvider, useViewsBadge } from '../../views/PhoneViewsProvider'

/**
 * Signed in: the app's tabs — Board · Views · Search · Settings — iOS's own tab bar
 * (`UITabBarController`). Each tab is a stack (`(<tab>)/_layout.tsx`); detail screens
 * push inside the tab that opened them, so the tab bar stays. The detail routes live
 * once in `(board,search,views)/` and
 * Expo Router gives each of those tabs its own copy; a push resolves to the copy in
 * the tab it starts from, a link from outside the app to the tab `deep-links.ts` names.
 * Every tab is mounted from the start (native tabs keep them all), each screen in the
 * theme's background.
 *
 * iPad: the tab bar stays a tab bar — never a sidebar beside the board's own projects
 * rail. `sidebarAdaptable={false}` is explicit: left unset, expo-router uses UIKit's
 * `automatic` mode, which iPadOS may still show as a sidebar. The tasks open as tabs on
 * the board (`OpenTasksProvider`) are kept here, above every tab, and so are push
 * notifications (`PushProvider`: registering with each hub, opening a tapped one) and
 * the user's views with their questions (`PhoneViewsProvider`: the Views tab and its
 * badge, the open questions of the views on the phone).
 *
 * A screen can hide the bar while it is focused (`tab-bar.tsx`): the phone's task page
 * and its sheet, whose conversation takes the whole screen.
 *
 * Colours: the bar draws in the theme's variant (`colorScheme`), not the device's, so
 * the theme's foreground tint reads on it whichever the device uses; before iOS 26 its
 * background is the theme's (iOS 26 draws its own glass).
 */
export const unstable_settings = { anchor: '(board)' }

export default function TabsLayout() {
  useDevLaunchLink()
  return (
    <OpenTasksProvider>
      {/* Views first: push's tray reads the open asks they provide. */}
      <PhoneViewsProvider>
        <PushProvider>
          <Tabs />
        </PushProvider>
      </PhoneViewsProvider>
    </OpenTasksProvider>
  )
}

function Tabs() {
  const theme = useTheme()
  const variant = useThemeVariant()
  const content = { backgroundColor: theme.background }
  const tabBar = useTabBarHiding()
  const questions = useViewsBadge()
  return (
    <TabBarHiding value={tabBar}>
      <NativeTabs
        hidden={tabBar.hidden}
        sidebarAdaptable={false}
        tintColor={theme.foreground}
        backgroundColor={theme.background}
        unstable_nativeProps={{ colorScheme: variant }}
      >
        <NativeTabs.Trigger name="(board)" disableAutomaticContentInsets contentStyle={content}>
          <NativeTabs.Trigger.Icon sf="square.grid.3x2" />
          <NativeTabs.Trigger.Label>Board</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="(views)" disableAutomaticContentInsets contentStyle={content}>
          <NativeTabs.Trigger.Icon sf="tray.full" />
          <NativeTabs.Trigger.Label>Views</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Badge hidden={questions === 0}>
            {String(questions)}
          </NativeTabs.Trigger.Badge>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="(search)" disableAutomaticContentInsets contentStyle={content}>
          <NativeTabs.Trigger.Icon sf="magnifyingglass" />
          <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="(settings)" disableAutomaticContentInsets contentStyle={content}>
          <NativeTabs.Trigger.Icon sf="gearshape" />
          <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    </TabBarHiding>
  )
}
