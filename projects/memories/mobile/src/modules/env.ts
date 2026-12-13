// Read with static `process.env.EXPO_PUBLIC_*` accesses, which is what Expo inlines into the bundle.
const convexUrl = process.env.EXPO_PUBLIC_CONVEX_URL;
if (!convexUrl) {
  throw new Error('Missing EXPO_PUBLIC_CONVEX_URL environment variable');
}

const memoriesServiceUrl = process.env.EXPO_PUBLIC_MEMORIES_SERVICE_URL;
if (!memoriesServiceUrl) {
  throw new Error(
    'Missing EXPO_PUBLIC_MEMORIES_SERVICE_URL environment variable',
  );
}

export const env = {
  convexUrl,
  memoriesServiceUrl: memoriesServiceUrl.replace(/\/+$/, ''),
};
