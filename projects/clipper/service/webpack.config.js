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
      // Run locally with `nx index-cuts clipper-service` (and so on); they ship in the image too.
      additionalEntryPoints: [
        { entryName: 'index-cuts', entryPath: './src/scripts/index-cuts.ts' },
        {
          entryName: 'thumbnail-originals',
          entryPath: './src/scripts/thumbnail-originals.ts',
        },
      ],
      tsConfig: './tsconfig.app.json',
      // The games list (nx fetch clipper-games, which the build depends on), served by
      // GET /api/games. Skipped when it couldn't be fetched, and the route answers 503.
      assets: [{ input: '../games', glob: 'games.json', output: '.' }],
      outputHashing: 'none',
      generatePackageJson: true,
    }),
    new BundleBuildableLibsPlugin(['@platform/convex-contracts']),
  ],
};
