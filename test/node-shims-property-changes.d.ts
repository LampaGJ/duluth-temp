// More typing in the same style as node-shims.d.ts (no @types/node in this project), for test/property-changes-simulate.test.ts, which runs a script into a scratch folder.
declare module 'node:fs' {
  export function mkdtempSync(prefix: string): string;
  export function rmSync(path: string, options: { recursive: true; force: true }): void;
}
declare module 'node:os' {
  export function tmpdir(): string;
}
declare module 'node:child_process' {
  export function spawnSync(file: string, args: string[], options: { cwd: string; encoding: 'utf8' }): { status: number | null; stdout: string; stderr: string };
}
declare const process: { execPath: string };
