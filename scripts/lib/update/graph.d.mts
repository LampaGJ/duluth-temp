/** Types for scripts/lib/update/graph.mjs: sources to bakes to artifacts. */
import type { Registry } from './schema.mjs';

export interface BakeNode {
  inputs: string[];
  outputs: string[];
  /** Registry sources this bake reads, writes (a derived source) or downloads (a manual source it captures). */
  sources: string[];
  /** True for a bake that downloads inside itself (it is the capture of a manual source). */
  manual: boolean;
}

export interface Graph {
  bakes: Record<string, BakeNode>;
  edges: Record<string, string[]>;
  sourceBakes: Record<string, string[]>;
}

export const GENERATORS: readonly { script: string; outputs: string[] }[];
export function pathsReadByBake(sourceText: string): string[];
export function readBakeSources(rootDir: string): Record<string, string>;
export function buildGraph(registry: Registry, bakeSources: Record<string, string>): Graph;
export function topologicalOrder(graph: Graph, scripts: readonly string[]): string[];
export function bakesFor(graph: Graph, changedKeys: readonly string[]): { bakes: string[]; skippedManual: string[]; documents: string[]; generators: string[] };
