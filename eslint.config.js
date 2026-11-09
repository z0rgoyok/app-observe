// ESLint flat config: type-aware для src (strict TS), базовый для тестов и примеров.
// Пороги complexity: cyclomatic <= 12, lines-per-function <= 90,
// params <= 5, depth <= 4, nested callbacks <= 3, max-lines <= 420.
import eslint from '@eslint/js';
import jsonc from 'eslint-plugin-jsonc';
import yml from 'eslint-plugin-yml';
import tseslint from 'typescript-eslint';
import globals from 'globals';

const strictTypeScriptRules = {
  // Complexity thresholds (явные, документированные).
  complexity: ['error', { max: 12 }],
  'max-lines': ['error', { max: 420, skipBlankLines: true, skipComments: true }],
  'max-lines-per-function': [
    'error',
    { max: 90, skipBlankLines: true, skipComments: true },
  ],
  'max-params': ['error', { max: 5 }],
  'max-depth': ['error', { max: 4 }],
  'max-nested-callbacks': ['error', { max: 3 }],
  // Запрет any/unsafe/потерянных promise/проигнорированных ошибок.
  '@typescript-eslint/no-explicit-any': 'error',
  '@typescript-eslint/no-unsafe-assignment': 'error',
  '@typescript-eslint/no-unsafe-member-access': 'error',
  '@typescript-eslint/no-unsafe-call': 'error',
  '@typescript-eslint/no-unsafe-argument': 'error',
  '@typescript-eslint/no-unsafe-return': 'error',
  '@typescript-eslint/no-floating-promises': 'error',
  '@typescript-eslint/no-misused-promises': 'error',
  '@typescript-eslint/restrict-template-expressions': [
    'error',
    { allowNumber: true, allowBoolean: true, allowNullish: true },
  ],
  // Только явные suppressions с объяснением; пустые запрещены lint-конфигом.
  'no-unused-vars': 'off',
  '@typescript-eslint/no-unused-vars': [
    'error',
    { argsIgnorePattern: '^_', caughtErrors: 'all', caughtErrorsIgnorePattern: '^_' },
  ],
  '@typescript-eslint/no-unnecessary-condition': 'error',
  '@typescript-eslint/no-confusing-void-expression': 'error',
};

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      '.artifacts/**',
      'coverage/**',
      'package-lock.json',
      'packages/**/.dart_tool/**',
      'packages/**/build/**',
      'packages/**/dist/**',
    ],
  },
  // --- JavaScript, ESM-скрипты, тесты и конфигурация -----------------------
  {
    files: ['**/*.{js,mjs,cjs}'],
    extends: [eslint.configs.recommended],
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['scripts/ios-device-gui-client.js'],
    languageOptions: {
      globals: globals.browser,
    },
  },
  // --- TypeScript source: type-aware strict rules ---------------------------
  {
    files: ['src/**/*.ts', 'packages/*/src/**/*.ts'],
    extends: [
      eslint.configs.recommended,
      ...tseslint.configs.recommendedTypeChecked,
      ...tseslint.configs.strictTypeChecked,
    ],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: globals.node,
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    rules: strictTypeScriptRules,
  },
  {
    files: ['test-vitest/**/*.ts', 'packages/*/test/**/*.ts', 'vitest.config.ts'],
    extends: [
      eslint.configs.recommended,
      ...tseslint.configs.recommendedTypeChecked,
      ...tseslint.configs.strictTypeChecked,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.vitest.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      globals: globals.node,
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    rules: strictTypeScriptRules,
  },
  {
    files: ['src/protocol/generated/**/*.ts'],
    rules: { 'max-lines': 'off' },
  },
  // --- JSON и YAML ---------------------------------------------------------
  ...jsonc.configs['flat/recommended-with-json'],
  ...yml.configs['flat/recommended'],
);
