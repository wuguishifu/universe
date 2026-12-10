import { Navigate, createHashRouter } from 'react-router';

import { App } from './app';
import { HomeScreen } from './modules/capture/components/home-screen';
import { ClipScreen } from './modules/library/components/clip-screen';
import { LibraryScreen } from './modules/library/components/library-screen';
import { OriginalScreen } from './modules/library/components/original-screen';
import { OriginalsScreen } from './modules/library/components/originals-screen';
import { AccountSettings } from './modules/settings/components/account-settings';
import { AudioSettings } from './modules/settings/components/audio-settings';
import { CloudSettings } from './modules/settings/components/cloud-settings';
import { GamesSettings } from './modules/settings/components/games-settings';
import { GeneralSettings } from './modules/settings/components/general-settings';
import { SettingsScreen } from './modules/settings/components/settings-screen';
import { VideoSettings } from './modules/settings/components/video-settings';

// Hash routing: the webview loads index.html directly, so a path the asset server doesn't know
// (on a reload in /settings, say) would never reach the app.
export const router = createHashRouter([
  {
    path: '/',
    element: <App />,
    children: [
      { index: true, element: <HomeScreen /> },
      { path: 'library', element: <LibraryScreen /> },
      { path: 'library/:cutId', element: <ClipScreen /> },
      { path: 'library/local/:cutId', element: <ClipScreen local /> },
      { path: 'originals', element: <OriginalsScreen /> },
      { path: 'originals/:clipId', element: <OriginalScreen /> },
      {
        // An ID here, not clipper-service's: see local-source.ts.
        path: 'originals/local/:clipId',
        element: <OriginalScreen local />,
      },
      {
        path: 'settings',
        element: <SettingsScreen />,
        children: [
          { index: true, element: <Navigate to="general" replace /> },
          { path: 'general', element: <GeneralSettings /> },
          { path: 'games', element: <GamesSettings /> },
          { path: 'video', element: <VideoSettings /> },
          { path: 'audio', element: <AudioSettings /> },
          { path: 'account', element: <AccountSettings /> },
          { path: 'cloud', element: <CloudSettings /> },
        ],
      },
    ],
  },
]);
