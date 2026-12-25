import { createRequire } from 'node:module';

import nx from '@nx/eslint-plugin';

// @nx/eslint-plugin's React config loads this plugin with `require`. Importing it here would create
// a second copy, and ESLint refuses two different objects under one plugin name.
const { default: importPlugin } = createRequire(import.meta.url)(
  'eslint-plugin-import-x',
);

export default [
  ...nx.configs['flat/base'],
  ...nx.configs['flat/typescript'],
  ...nx.configs['flat/javascript'],
  {
    ignores: ['**/dist', '**/out-tsc', '**/vitest.config.*.timestamp*'],
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.js', '**/*.jsx'],
    plugins: {
      'import-x': importPlugin,
    },
    rules: {
      'require-await': 'warn',
      'no-console': 'warn',
      '@typescript-eslint/no-unused-vars': 'off', // Covered by tsconfig 'noUnusedLocals' flag
      '@typescript-eslint/no-require-imports': 'off', // This is a modern code base, if you're using `require` you likely have no choice
      '@typescript-eslint/consistent-type-assertions': [
        'error',
        {
          assertionStyle: 'never',
        },
      ],
      'import-x/order': [
        'warn',
        {
          groups: [
            'external',
            'builtin',
            'internal',
            'parent',
            'sibling',
            'index',
          ],
          pathGroups: [
            {
              pattern: '@libs/**',
              group: 'internal',
            },
            {
              pattern: '@platform/**',
              group: 'internal',
            },
            {
              pattern: '@projects/**',
              group: 'internal',
            },
            {
              pattern: '@/**',
              group: 'parent',
              position: 'before',
            },
          ],
          pathGroupsExcludedImportTypes: ['internal'],
          'newlines-between': 'always',
          alphabetize: {
            order: 'asc',
            caseInsensitive: true,
          },
        },
      ],
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: true,
          allow: [
            '^.*/eslint(\\.base)?\\.config\\.[cm]?[jt]s$',
            '^.*/tools/webpack/.*$',
          ],
          depConstraints: [
            {
              sourceTag: 'scope:shared',
              onlyDependOnLibsWithTags: ['scope:shared'],
              notDependOnLibsWithTags: ['scope:private'],
            },
            {
              sourceTag: 'scope:server',
              onlyDependOnLibsWithTags: ['scope:shared', 'scope:server'],
              notDependOnLibsWithTags: ['scope:private'],
            },
            {
              sourceTag: 'scope:client',
              onlyDependOnLibsWithTags: ['scope:shared', 'scope:client'],
              notDependOnLibsWithTags: ['scope:private'],
            },
            {
              sourceTag: 'scope:hybrid',
              onlyDependOnLibsWithTags: [
                'scope:shared',
                'scope:client',
                'scope:server',
              ],
              notDependOnLibsWithTags: ['scope:private'],
            },
            {
              // Local tooling, such as dev stacks, may use anything; nothing shipped may use it.
              sourceTag: 'scope:private',
              onlyDependOnLibsWithTags: ['*'],
            },
          ],
        },
      ],
    },
  },
  {
    // Rules eslint-config-next turns on in the web apps. Off rules are ignored where the plugin
    // isn't loaded, so this is safe for every project.
    rules: {
      // Flags server components, which render once per request.
      'react-hooks/purity': 'off',
      // Flags reading browser-only state (localStorage, the clock) after hydration.
      'react-hooks/set-state-in-effect': 'off',
      // The apps' plain images are thumbnails and icons, already about the size they're shown at.
      '@next/next/no-img-element': 'off',
    },
  },
  {
    files: ['tools/**'],
    rules: {
      'no-console': 'off',
      '@typescript-eslint/no-empty-function': 'off',
    },
  },
];
