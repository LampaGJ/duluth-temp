/** Types for scripts/lib/schema-registry-scan.mjs, so the unit test can import it. */
export interface Doc {
  startLine: number;
  endLine: number;
  description: string;
  tags: Record<string, string>;
}

export interface Declaration {
  name: string;
  exported: boolean;
  keyword: string;
  line: number;
  endLine: number;
  text: string;
  doc: Doc | null;
}

export interface ManipulationHeader {
  name: string;
  line: number;
  endLine: number;
  in: string | null;
  out: string | null;
  effect: string | null;
  effectKind: 'reduces' | 'preserves' | 'expands' | null;
}

export function byCodePoint(a: string, b: string): number;
export function squash(s: string): string;
export function docAbove(lines: string[], declLine: number): Doc | null;
export function scanDeclarations(source: string): Declaration[];
export function declaredNames(source: string): string[];
export function initializerOf(decl: Declaration): string;
export function rootIdentifier(expr: string): string | null;
export function findSchemas(declsByPath: Map<string, Declaration[]>): { schemas: Map<string, Set<string>>; builders: Map<string, Set<string>> };
export function splitBoundaries(
  decls: Declaration[],
  schemaNames: Set<string>,
): { boundaries: Declaration[]; blocks: { decl: Declaration; usedBy: string[] }[] };
export function blankComments(source: string): string;
export function parseManipulationHeader(source: string): ManipulationHeader | null;
export function pathsNamedIn(text: string): string[];
export function localImports(source: string): string[];
export function hostsIn(source: string): string[];
export function importBindings(source: string): { spec: string; names: { imported: string; local: string }[] }[];
