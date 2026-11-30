// The node functions the data updater tests use beyond test/node-shims.d.ts and test/node-shims-property-changes.d.ts (the project has no @types/node).
declare module 'node:fs' {
  export function mkdirSync(path: string, options: { recursive: true }): void;
  export function writeFileSync(path: string, data: string | Uint8Array): void;
}
declare module 'node:url' {
  export function pathToFileURL(path: string): { href: string };
}
