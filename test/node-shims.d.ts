// Just enough typing for the tests that read the committed bake from disk (no @types/node in this project, and none is added).
declare module 'node:fs' {
  export function readFileSync(path: string): Uint8Array;
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function readdirSync(path: string): string[];
  export function readdirSync(path: string, options: { withFileTypes: true }): { name: string; isDirectory(): boolean }[];
  export function existsSync(path: string): boolean;
}
declare module 'node:child_process' {
  export function execFileSync(file: string, args: string[], options: { cwd: string; encoding: 'utf8'; stdio?: 'pipe' }): string;
}
declare module 'node:path' {
  export function join(...parts: string[]): string;
}
declare module 'node:crypto' {
  export function createHash(algorithm: 'sha256'): { update(data: Uint8Array): { digest(encoding: 'hex'): string } };
}
declare module 'node:zlib' {
  export function deflateRawSync(data: Uint8Array): Uint8Array;
  export function crc32(data: Uint8Array | string, value?: number): number;
}
declare module 'pngjs' {
  export const PNG: { sync: { read(bytes: Uint8Array): { width: number; height: number; data: Uint8Array } } };
}
declare const __dirname: string;
