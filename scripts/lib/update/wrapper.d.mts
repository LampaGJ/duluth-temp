/** Types for scripts/lib/update/wrapper.mjs: the shared body of the thin capture scripts. */
export type WrapperArgs = { date: string; update: boolean; only: string[] } | { error: string };
export function parseWrapperArgs(argv: readonly string[], keys: readonly string[]): WrapperArgs;
export function updaterArgs(options: { date: string; keys: readonly string[]; update: boolean }): string[];
export function exitFor(status: number | null): 0 | 1 | 2;
export function runUpdater(options: { date: string; keys: readonly string[]; update: boolean }): 0 | 1 | 2;
export function runCapture(options: { argv: readonly string[]; usage: string; keys: readonly string[] }): 0 | 1 | 2;
