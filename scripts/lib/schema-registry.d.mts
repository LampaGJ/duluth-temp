/** Types for scripts/lib/schema-registry.mjs, so the unit test can import it. Only the parts the test reads are described. */
export const TAGS: readonly ['displayName', 'strategicPurpose', 'tacticalObjective'];
export const KINDS: readonly string[];
export const OUTPUT: { json: string; markdown: string };

export interface Reference {
  ref: string;
  via: string[];
}

export interface RegistryEntry {
  id: string;
  kind: string;
  name: string;
  exported: boolean;
  path: string;
  line: number;
  annotated: boolean;
  /** Schema entries only. */
  displayName?: string | null;
  strategicPurpose?: string | null;
  tacticalObjective?: string | null;
  description?: string | null;
  files?: string[];
  producedBy?: Reference[];
  consumedBy?: Reference[];
  /** Manipulation nodes only. */
  in?: string | null;
  out?: string | null;
  effect?: string | null;
  effectKind?: string | null;
  reads?: string[];
  writes?: string[];
  imports?: string[];
  producesSchemas?: string[];
  consumesSchemas?: string[];
}

export interface RegistryGap {
  id: string;
  kind: string;
  path: string;
  line: number;
  reason: string;
}

export interface RegistryManifest {
  schemaVersion: number;
  coverage: {
    total: number;
    annotated: number;
    gaps: number;
    percent: number;
    buildingBlocks: number;
    byKind: Record<string, { total: number; annotated: number; gaps: number }>;
  };
  gaps: RegistryGap[];
  pinnedCodeFiles: { file: string; sidecars: string[] }[];
  buildingBlocks: { id: string; path: string; line: number; name: string; partOf: string[] }[];
  flow: { file: string; schemas: string[]; writtenBy: string[]; readBy: string[] }[];
  entries: RegistryEntry[];
}

export function buildSchemaRegistry(root: string): { manifest: RegistryManifest; json: string; markdown: string };
