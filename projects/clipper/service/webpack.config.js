const { NxAppWebpackPlugin } = require('@nx/webpack/app-plugin');

const { join } = require('path');

const {
  BundleBuildableLibsPlugin,
} = require('../../../tools/webpack/bundle-buildable-libs-plugin');

module.exports = {
  output: {
    path: join(__dirname, '../../../dist/projects/clipper/service'),
  },
  plugins: [
    new NxAppWebpackPlugin({
      target: 'node',
      compiler: 'tsc',
      main: './src/main.ts',
      // Run locally with `nx describe-cuts clipper-service` (and so on); they ship in the image too.
      additionalEntryPoints: [
        {
          entryName: 'describe-cuts',
          entryPath: './src/scripts/describe-cuts.ts',
        },
        {
          entryName: 'backup-cuts',
          entryPath: './src/scripts/backup-cuts.ts',
        },
        { entryName: 'try-search', entryPath: './src/scripts/try-search.ts' },
        {
          entryName: 'thumbnail-originals',
          entryPath: './src/scripts/thumbnail-originals.ts',
        },
      ],
      tsConfig: './tsconfig.app.json',
      // The games list and its icons (nx fetch clipper-games, which the build depends on), served
      // by GET /api/games and POST /api/games/icons. Skipped when they couldn't be fetched: the
      // list answers 503, and there are no icons.
      assets: [
        { input: '../games', glob: 'games.json', output: '.' },
        { input: '../games', glob: 'icons.json', output: '.' },
      ],
      outputHashing: 'none',
      generatePackageJson: true,
    }),
    new BundleBuildableLibsPlugin(['@platform/convex-contracts']),
  ],
};
