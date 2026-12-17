//@ts-check

/**
 * Where apps-directory-web is, which serves the update endpoint of the Tauri apps. Set here rather
 * than in an env var: without it, apps that still check this site could never update.
 */
const APPS_DIRECTORY_URL = 'https://apps.wuguishifu.dev';

/**
 * @type {import('next').NextConfig}
 **/
const nextConfig = {
  output: 'standalone',
  // Released apps have the update URL built in, and older ones have this site's. Proxied rather
  // than redirected, so it works whatever the app's HTTP client does with redirects.
  rewrites() {
    return Promise.resolve([
      {
        source: '/api/tauri/:identifier/update',
        destination: `${APPS_DIRECTORY_URL}/api/tauri/:identifier/update`,
      },
    ]);
  },
};
module.exports = nextConfig;
