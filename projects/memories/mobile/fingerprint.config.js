// The fingerprint decides whether a merge ships as an OTA update or needs a new native build (see
// local-build.json), so it has to change exactly when the native layer does.

/** @type {import('@expo/fingerprint').Config} */
module.exports = {
  // Packages are hashed by name and version, which patching one doesn't change.
  extraSources: [
    { type: 'dir', filePath: '../../../patches', reasons: ['pnpmPatches'] },
  ],
};
