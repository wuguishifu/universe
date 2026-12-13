import nx from '@nx/eslint-plugin';
import baseConfig from '../../../eslint.config.mjs';

export default [
  ...nx.configs['flat/react'],
  ...baseConfig,
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    rules: {
      // expo-status-bar's `style` is a string, not a style object.
      'react/style-prop-object': ['error', { allow: ['StatusBar'] }],
    },
  },
  {
    ignores: ['.expo', 'dist', 'ios', '**/out-tsc'],
  },
];
