import './globals.css';

import type { Metadata, Viewport } from 'next';
import { Fredoka, Nunito } from 'next/font/google';

import { ConvexAuthClientProvider } from '@libs/web-auth';
import { ConvexAuthNextjsServerProvider } from '@libs/web-auth/server';
import { cn } from '@libs/web-ui';

const display = Fredoka({ subsets: ['latin'], variable: '--font-display' });
const body = Nunito({ subsets: ['latin'], variable: '--font-body' });

export const metadata: Metadata = {
  title: 'Jank™',
  description: 'Jank™',
};

export const viewport: Viewport = {
  themeColor: '#102e44',
  colorScheme: 'dark',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <ConvexAuthNextjsServerProvider>
      {/* The brand is dark, so the shared UI's `dark:` styles always apply. */}
      <html lang="en" className="dark">
        <body className={cn(display.variable, body.variable, 'min-h-dvh')}>
          <ConvexAuthClientProvider>{children}</ConvexAuthClientProvider>
        </body>
      </html>
    </ConvexAuthNextjsServerProvider>
  );
}
