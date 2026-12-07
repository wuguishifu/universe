import { ImageResponse } from 'next/og';

import { SITE_NAME, THEME_COLOR } from '../../modules/share/site';

// Made once at build: it never changes.
export const dynamic = 'force-static';

/** The preview image of a cut that's private (or doesn't exist): what Discord shows instead. */
export function GET() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 32,
        background: '#0a0a0a',
        color: '#fafafa',
        fontFamily: 'sans-serif',
      }}
    >
      <svg
        width="120"
        height="120"
        viewBox="0 0 24 24"
        fill="none"
        stroke={THEME_COLOR}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
      <div style={{ fontSize: 72, fontWeight: 700 }}>This clip is private</div>
      <div style={{ fontSize: 32, color: '#a3a3a3' }}>{SITE_NAME}</div>
    </div>,
    { width: 1200, height: 630 },
  );
}
