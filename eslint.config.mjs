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
  // Tests, build scripts and config files run on Node.
  {
    files: ['tests/**/*.mjs', 'scripts/**/*.mjs', '*.config.js'],
    languageOptions: { globals: globals.node },
  },
  prettier,
];
