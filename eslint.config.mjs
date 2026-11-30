// ESLint 9 flat config. `npm run lint` runs it over the whole repository with zero warnings allowed.
//
// TypeScript files are linted SYNTACTICALLY (no type-aware rules). The project compiles with TypeScript 7, which has no JavaScript API
// that typescript-eslint can use (its peer range is >=4.8.4 <6.1.0), so the parser runs on a lint-only TypeScript 5.9 that lives inside
// tools/lint-typescript. `tsc --noEmit` (TypeScript 7) stays the type checker.
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'lint-typescript';

const unusedVars = { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true };

export default defineConfig([
  // Not source: build output, installed packages, baked and captured data, vendored code, generated and design documents.
  globalIgnores(['dist/', 'node_modules/', 'public/', 'data/', 'reports/', 'scripts/vendor/', 'docs/', 'test/fixtures/', '.vitest/', '.claude/', 'tools/lint-typescript/node_modules/']),

  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    extends: [js.configs.recommended],
    rules: {
      eqeqeq: ['error', 'always'],
      'no-var': 'error',
      'prefer-const': 'error',
      'no-unused-vars': ['error', unusedVars],
    },
  },

  // TypeScript (src and test). tsc already reports an undefined name, and `no-undef` does not know types.
  // The repository marks a deliberately unused name with a leading underscore (`_arg`, `{ drop: _drop, ...rest }`); the rule honours that.
  {
    files: ['**/*.ts', '**/*.mts'],
    extends: [tseslint.configs.recommended],
    rules: {
      'no-undef': 'off',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': ['error', unusedVars],
    },
  },

  // A hand-written declaration file names the page's own schema type with `typeof import('...')`, which is erased and valid under
  // verbatimModuleSyntax; a type-only import per name would add a second copy of each path.
  {
    files: ['scripts/lib/*.d.mts'],
    rules: { '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports', disallowTypeAnnotations: false }] },
  },

  // The page runs in a browser. A stray console.log would ship; warn and error are the page's real reporting channels.
  {
    files: ['src/**/*.ts'],
    languageOptions: { globals: globals.browser },
    rules: { 'no-console': ['error', { allow: ['warn', 'error'] }] },
  },

  // Tests run under Vitest in node (every Vitest name is imported, so none is a global).
  {
    files: ['test/**/*.ts'],
    languageOptions: { globals: globals.node },
  },

  // Scripts and config files run in node.
  {
    files: ['scripts/**/*.mjs', '*.mjs', 'tools/**/*.mjs', 'vite.config.ts'],
    languageOptions: { globals: globals.node },
  },

  // The determinism hazards the data doctrine bans inside a bake: a clock, a random source, a locale-sensitive sort key.
  // A use that only times a run or writes a heartbeat line (never data) carries an inline disable with its reason.
  // `localeCompare` is flagged without a second (locale) argument, which is the sweep rule in docs/contract-seams.json; a call that pins
  // the locale sorts the same on every machine.
  {
    files: ['scripts/build-*.mjs', 'scripts/lib/**/*.mjs'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'A bake reads no clock: a heartbeat or log line may disable this rule with a reason.' },
        { object: 'Math', property: 'random', message: 'A bake reads no random source.' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: 'new Date() reads the clock: a bake reads no clock (a heartbeat or log line may disable this rule with a reason).',
        },
        {
          selector: "CallExpression[callee.property.name='localeCompare'][arguments.length<2]",
          message: 'localeCompare without a locale argument sorts differently on different machines: pin the locale, for example localeCompare(b, "en").',
        },
      ],
    },
  },

  // Last: switch off every rule that Prettier owns.
  prettier,
]);
