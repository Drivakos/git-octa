import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier';

// Browser globals that are easy to mistake for local names.
// prettier-ignore
const CONFUSING_GLOBALS = [
  'addEventListener', 'blur', 'close', 'closed', 'confirm', 'defaultStatus', 'defaultstatus', 'event',
  'external', 'find', 'focus', 'frameElement', 'frames', 'history', 'innerHeight', 'innerWidth', 'length',
  'location', 'locationbar', 'menubar', 'moveBy', 'moveTo', 'name', 'onblur', 'onerror', 'onfocus', 'onload',
  'onresize', 'onunload', 'open', 'opener', 'opera', 'outerHeight', 'outerWidth', 'pageXOffset',
  'pageYOffset', 'parent', 'print', 'removeEventListener', 'resizeBy', 'resizeTo', 'screen', 'screenLeft',
  'screenTop', 'screenX', 'screenY', 'scroll', 'scrollbars', 'scrollBy', 'scrollTo', 'scrollX', 'scrollY',
  'self', 'status', 'statusbar', 'stop', 'toolbar', 'top',
];

export default [
  { ignores: ['dist/', 'release/', 'vendor/', 'tests/.out/'] },
  js.configs.recommended,
  // Electron's main process and the launcher: CommonJS on Node.
  {
    files: ['electron/**/*.js', 'bin/**/*.js'],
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
      // Browser globals that read like ordinary variables (window.status,
      // window.history…): a name missing from a ctx would silently resolve to one.
      'no-restricted-globals': ['error', ...CONFUSING_GLOBALS],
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
    files: ['tests/**/*.mjs', 'scripts/**/*.mjs', '*.config.js', '*.config.mjs'],
    languageOptions: { globals: globals.node },
  },
  prettier,
];
