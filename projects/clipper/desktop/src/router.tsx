import { createHashRouter } from 'react-router';

import { App } from './app';
import { HomeScreen } from './modules/capture/components/home-screen';
import { ClipScreen } from './modules/library/components/clip-screen';
import { LibraryScreen } from './modules/library/components/library-screen';
import { OriginalScreen } from './modules/library/components/original-screen';
import { OriginalsScreen } from './modules/library/components/originals-screen';

// Hash routing: the webview loads index.html directly, so a path the asset server doesn't know
// (on a reload in /library, say) would never reach the app.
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
      // Signing in as the dev user. Vite makes `import.meta.env.DEV` false in production, which
      // drops the route and the screen's chunk from the bundle.
      ...(import.meta.env.DEV
        ? [
            {
              path: 'dev',
              lazy: async () => ({
                Component: (await import('./modules/dev/components/dev-screen'))
                  .DevScreen,
              }),
            },
          ]
        : []),
    ],
  },
]);
