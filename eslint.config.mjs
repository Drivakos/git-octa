import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier';

export default [
  { ignores: ['dist/', 'release/', 'vendor/', 'tests/.out/'] },
  js.configs.recommended,
  // Electron's main process: CommonJS on Node.
  {
    files: ['electron/**/*.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
  // The renderer, bundled by Vite.
  {
    files: ['src/**/*.{js,jsx}'],
    ignores: ['src/actions/**', 'src/menus/**'],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  // App actions get everything through `ctx`. Browser globals such as
  // `status` and `history` would hide a name missing from it, so only
  // `window` is allowed.
  {
    files: ['src/actions/**/*.{js,jsx}', 'src/menus/**/*.{js,jsx}'],
    languageOptions: {
      globals: { window: 'readonly' },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  // Tests, build scripts and config files run on Node.
  {
    files: ['tests/**/*.mjs', 'scripts/**/*.mjs', '*.config.js'],
    languageOptions: { globals: globals.node },
  },
  prettier,
];
