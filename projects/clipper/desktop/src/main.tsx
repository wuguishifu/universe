import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { RouterProvider } from 'react-router';
import { PersistGate } from 'redux-persist/integration/react';

import { queryClient } from './modules/library/lib/query-client';
import { persistor, store } from './modules/store';
import { router } from './router';

import './styles.css';

// Follow the webview's theme, including changes while the app is open: the one picked in settings,
// which Rust sets on the app (`Theme` in src-tauri/src/settings.rs), or else Windows'.
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () =>
  document.documentElement.classList.toggle('dark', darkQuery.matches);
applyTheme();
darkQuery.addEventListener('change', applyTheme);

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <Provider store={store}>
          {/* Settings load from disk quickly; nothing's shown until they have. */}
          <PersistGate loading={null} persistor={persistor}>
            <RouterProvider router={router} />
          </PersistGate>
        </Provider>
      </QueryClientProvider>
    </StrictMode>,
  );
}
