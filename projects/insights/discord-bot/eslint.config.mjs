import baseConfig from '../../../eslint.config.mjs';

export default [
  ...baseConfig,
  {
    // The scripts print their results.
    files: ['src/scripts/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
];
