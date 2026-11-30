/** Types for scripts/lib/contract-seams.mjs, so the unit test can import it. Only the parts the test reads are described. */
export const SEAM_KINDS: readonly string[];
export const STATUSES: readonly string[];

export interface SeamLink {
  id: string;
  source: string;
  target: string;
  seam: string;
  status: string;
  direction: 'input' | 'output';
  citation: string;
  schemaName?: string;
  parseSite?: string;
  failureBranch?: string;
  volume: { observed: boolean; reason?: string };
}

export interface SeamManifest {
  schemaVersion: number;
  generatedAt: string;
  sourceSet: { algorithm: string; hash: string; fileCount: number; files: string[] };
  nodes: { kind: string; id: string; module: string; citation?: string; replay?: { status: string }; hazards?: { construct: string; citation: string }[] }[];
  links: SeamLink[];
  seams: { seam: string; disposition: string }[];
  rankedGaps: { linkId: string; rank: number }[];
  rollup: { totalLinks: number; nonGatedNonDerived: number; byStatus: Record<string, number>; gated: number; derived: number };
  sankey: { linkIds: string[]; nodeIds: string[]; excludedLinkIds: string[]; splitNodes: number };
}

export function buildContractSeams(root: string): { manifest: SeamManifest; json: string; html: string };
