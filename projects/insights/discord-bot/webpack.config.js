const { NxAppWebpackPlugin } = require('@nx/webpack/app-plugin');

const { join } = require('path');

module.exports = {
  output: {
    path: join(__dirname, '../../../dist/projects/insights/discord-bot'),
  },
  plugins: [
    new NxAppWebpackPlugin({
      target: 'node',
      compiler: 'tsc',
      main: './src/main.ts',
      // Run locally with `nx <name> insights-discord-bot`; they ship in the image too.
      additionalEntryPoints: [
        { entryName: 'backfill', entryPath: './src/scripts/backfill.ts' },
        { entryName: 'channels', entryPath: './src/scripts/channels.ts' },
        { entryName: 'search', entryPath: './src/scripts/search.ts' },
      ],
      tsConfig: './tsconfig.app.json',
      assets: [],
      outputHashing: 'none',
      generatePackageJson: true,
    }),
  ],
};
