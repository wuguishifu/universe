// Read with static `process.env.EXPO_PUBLIC_*` accesses, which is what Expo inlines into the bundle.
const convexUrl = process.env.EXPO_PUBLIC_CONVEX_URL;
if (!convexUrl) {
  throw new Error('Missing EXPO_PUBLIC_CONVEX_URL environment variable');
}

const clipperServiceUrl = process.env.EXPO_PUBLIC_CLIPPER_SERVICE_URL;
if (!clipperServiceUrl) {
  throw new Error(
    'Missing EXPO_PUBLIC_CLIPPER_SERVICE_URL environment variable',
  );
}

const clipperWebUrl = process.env.EXPO_PUBLIC_CLIPPER_WEB_URL;
if (!clipperWebUrl) {
  throw new Error('Missing EXPO_PUBLIC_CLIPPER_WEB_URL environment variable');
}

export const env = {
  convexUrl,
  clipperServiceUrl: clipperServiceUrl.replace(/\/+$/, ''),
  clipperWebUrl: clipperWebUrl.replace(/\/+$/, ''),
};
