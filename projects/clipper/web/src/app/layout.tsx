import './globals.css';

import { cn } from 'cn';
import type { Metadata, Viewport } from 'next';
import { Geist } from 'next/font/google';

import { ConvexAuthClientProvider } from '@libs/web-auth';
import { ConvexAuthNextjsServerProvider } from '@libs/web-auth/server';

import { ClipperProviders } from '../modules/layout/clipper-providers';
import { SITE_NAME, THEME_COLOR } from '../modules/share/site';

const geist = Geist({ subsets: ['latin'], variable: '--font-geist' });

export const metadata: Metadata = {
  title: { default: 'Clips', template: '%s · Clips' },
  description: 'Clips cut by Clipper',
  applicationName: SITE_NAME,
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  // Discord colors the bar down the side of a link's preview with this.
  themeColor: THEME_COLOR,
  colorScheme: 'dark',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <ConvexAuthNextjsServerProvider>
      <html lang="en" className="dark">
        <body className={cn(geist.variable, 'min-h-svh')}>
          <ConvexAuthClientProvider>
            <ClipperProviders>{children}</ClipperProviders>
          </ConvexAuthClientProvider>
        </body>
      </html>
    </ConvexAuthNextjsServerProvider>
  );
}
