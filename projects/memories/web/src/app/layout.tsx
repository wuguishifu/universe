import './globals.css';

import { cn } from 'cn';
import type { Metadata, Viewport } from 'next';
import { Geist } from 'next/font/google';

import { ConvexAuthClientProvider } from '@libs/web-auth';
import { ConvexAuthNextjsServerProvider } from '@libs/web-auth/server';

const geist = Geist({ subsets: ['latin'], variable: '--font-geist' });

export const metadata: Metadata = {
  title: 'Memories',
  description: 'Memories',
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0a0a0a' },
  ],
  colorScheme: 'light dark',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <ConvexAuthNextjsServerProvider>
      <html lang="en">
        <body className={cn(geist.variable, 'min-h-dvh')}>
          <ConvexAuthClientProvider>{children}</ConvexAuthClientProvider>
        </body>
      </html>
    </ConvexAuthNextjsServerProvider>
  );
}
