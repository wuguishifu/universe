import { Navigate, createHashRouter } from 'react-router';

import { App } from './app';
import { HomeScreen } from './screens/home-screen';
import { AccountSettings } from './screens/settings/account-settings';
import { AudioSettings } from './screens/settings/audio-settings';
import { GeneralSettings } from './screens/settings/general-settings';
import { VideoSettings } from './screens/settings/video-settings';
import { SettingsScreen } from './screens/settings-screen';

// Hash routing: the webview loads index.html directly, so a path the asset server doesn't know
// (on a reload in /settings, say) would never reach the app.
export const router = createHashRouter([
  {
    path: '/',
    element: <App />,
    children: [
      { index: true, element: <HomeScreen /> },
      {
        path: 'settings',
        element: <SettingsScreen />,
        children: [
          { index: true, element: <Navigate to="general" replace /> },
          { path: 'general', element: <GeneralSettings /> },
          { path: 'video', element: <VideoSettings /> },
          { path: 'audio', element: <AudioSettings /> },
          { path: 'account', element: <AccountSettings /> },
        ],
      },
    ],
  },
]);
