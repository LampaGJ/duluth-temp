/** Types for scripts/lib/city-capture.mjs: the offline `--verify-only` half of the three city portal capture scripts. */

/** What `--verify-only` needs to know of one portal source (see VERIFY_SPECS). */
export interface VerifySpec {
  /** The cache file the script verifies, relative to the repository root. */
  cacheRel: string;
  /** The manifest the script pins it in, relative to the repository root. */
  manifestRel: string;
  /** The OLD per-capture manifest form `--verify-only` writes. */
  format: string;
  credit: string;
  licence: string;
  /** What one record is called in the script's messages: `rental licence`, `inspection`, `permit`. */
  label: string;
  /** What the "different bytes" message calls the file: `the roster` or `the records`. */
  what: string;
  parse(raw: unknown): { CaseId: string }[];
  keep(rec: { CaseType: string | null }): boolean;
  unique(rows: { CaseId: string }[]): number;
  notKept(count: number, rel: string): string;
  manifest(input: { provenance: string; date: string; rows: { CaseId: string }[]; bytes: Uint8Array; sha: string; spec: VerifySpec }): Record<string, unknown>;
}

export const VERIFY_SPECS: {
  'rental-licences-city': VerifySpec;
  'inspections-city': VerifySpec;
  'demolition-permits-city': VerifySpec;
};

export function verifyCachedRecords(options: { root?: string; date: string; update: boolean; spec: VerifySpec; log?: (message: string) => void; error?: (message: string) => void }): 0 | 1;
export function verifyPortalCache(key: keyof typeof VERIFY_SPECS, argv: readonly string[], usage: string): 0 | 1;
