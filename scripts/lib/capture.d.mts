/** Types for scripts/lib/capture.mjs, so the unit tests can import it. */
export const USER_AGENT: string;
export function sha256(bytes: Uint8Array): string;
export function captureArgs(argv: string[], usage: string): { date: string; update: boolean };
export function fetchBytes(url: string, options?: { method?: string; body?: string; timeoutMs?: number }): Promise<Uint8Array>;
export function comparePinned(path: string, bytes: Uint8Array): { state: 'new' | 'same' | 'differs'; committedSha256: string | null };
