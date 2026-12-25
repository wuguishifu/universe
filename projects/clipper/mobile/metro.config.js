const { mergeConfig } = require('@expo/metro/metro-config');
const { withNxMetro } = require('@nx/expo');
// Expo SDK 55+ ships Metro via `@expo/metro`. `getDefaultConfig` and `mergeConfig` must come from
// the Expo-provided Metro instance.
const { getDefaultConfig } = require('expo/metro-config');

const defaultConfig = getDefaultConfig(__dirname);

// In development the bundle has the `.env*` files themselves, and their values win over the ones
// Metro was started with. EXPO_NO_DOTENV only stops Expo's CLI reading them, so hide them here too.
const noDotenv = ['1', 'true'].includes(process.env.EXPO_NO_DOTENV ?? '');

/** @type {import('metro-config').MetroConfig} */
const customConfig = {
  resolver: {
    blockList: [
      defaultConfig.resolver.blockList ?? [],
      noDotenv ? /[/\\]\.env(\.[^/\\]*)?$/ : [],
    ].flat(),
  },
};

module.exports = withNxMetro(mergeConfig(defaultConfig, customConfig), {
  debug: false,
  extensions: [],
  watchFolders: [],
});
