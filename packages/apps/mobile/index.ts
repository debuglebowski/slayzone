// The app's entry. Background work first: a push may start the bundle headless
// (`src/push/background.ts`), then Expo Router renders the app (`src/app/`).
import './src/push/background'
import 'expo-router/entry'
