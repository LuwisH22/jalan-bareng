import { readdirSync, readFileSync } from 'node:fs';
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

// Apps Script files share one global scope: every top-level function or var is visible to the others.
const appsScriptShared = Object.fromEntries(
  readdirSync('apps-script')
    .filter((f) => f.endsWith('.js'))
    .flatMap((f) => [...readFileSync(`apps-script/${f}`, 'utf8').matchAll(/^(?:function|var) (\w+)/gm)].map((m) => [m[1], 'readonly'])),
);
const appsScriptServices = Object.fromEntries(
  ['UrlFetchApp', 'ScriptApp', 'PropertiesService', 'LockService', 'MailApp', 'Utilities', 'console'].map((g) => [g, 'readonly']),
);

export default tseslint.config(
  { ignores: ['dist', 'dist-offline-test', 'dev-dist', 'node_modules', '.superpowers'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: { ecmaVersion: 2023, globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    extends: [js.configs.recommended],
    files: ['apps-script/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'script', globals: { ...appsScriptServices, ...appsScriptShared } },
    rules: {
      // Entry points are called by triggers or from the editor, and helpers from other files.
      'no-unused-vars': 'off',
      'no-redeclare': 'off',
    },
  },
  {
    extends: [js.configs.recommended],
    files: ['scripts/*.mjs', 'tests/e2e/*.mjs'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node, ...globals.browser } },
  },
);
