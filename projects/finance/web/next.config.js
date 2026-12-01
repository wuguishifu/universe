//@ts-check

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // Keep visited pages in the browser's router cache for 30 minutes, so moving between pages
    // doesn't reload from finance-service each time. The data only changes when finance-service
    // syncs (every 6 hours) or the user acts, and those server actions call `refresh()`, which
    // clears this cache. Signing out loads a new page (use-sign-out.ts), which drops it too.
    staleTimes: { dynamic: 1800 },
  },
};

module.exports = nextConfig;
