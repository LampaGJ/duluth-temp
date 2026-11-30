// Re-exports typescript-eslint so `eslint.config.mjs` can import it from the project root. This file resolves the
// package from its own folder, where the TypeScript 5.9 that the parser needs sits beside it.
import './use-own-typescript.mjs';

export { default } from 'typescript-eslint';
