// Sends every `require('typescript')` made while ESLint runs to the TypeScript 5.9 that sits beside this file.
//
// Why it is needed: npm nests the 5.9 copy under this folder for the typescript-eslint packages, because their peer range excludes the
// project's TypeScript 7. One small helper, ts-api-utils, accepts any TypeScript at or above 4.8.4, so npm hoists it to the project root,
// where `require('typescript')` finds TypeScript 7, which has no JavaScript API ("Cannot read properties of undefined (reading 'Intrinsic')").
// The lint process never needs the compiler line of the project, so every request for `typescript` gets the nested copy.
//
// Remove this file and its import in index.mjs when typescript-eslint supports TypeScript 7.1 (its peer `@typescript/native` is that support).
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const own = pathToFileURL(createRequire(import.meta.url).resolve('typescript')).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'typescript') return { url: own, format: 'commonjs', shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
