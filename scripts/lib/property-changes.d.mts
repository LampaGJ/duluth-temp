/** Types for scripts/lib/property-changes.mjs, so the unit tests and the typed callers can import it. */
import type { ChangeKind, ChangeRecord, ChangesJson, HistoryLine, ParcelTable, RecentKind, RecentRecord } from '../../src/property/contract';

export type { HistoryLine };

export const CHANGE_KINDS: readonly ChangeKind[];
export const RECENT_KINDS: readonly RecentKind[];
export const VALUE_MIN_SHARE: 0.1;
export const VALUE_MIN_DOLLARS: 10000;
export const RECENT_WINDOW_DAYS: 90;
export const RECENT_CAP: 1000;
export const HISTORY_CAP: 2000;

/** Lot key to row index: the lot number, and for a repeated number `pin#1`, `pin#2` in row order; rows with no lot number are left out. */
export function keyLots(table: ParcelTable): Map<string, number>;
export function diffLotTables(previous: ParcelTable, next: ParcelTable, detectedOn: string): ChangeRecord[];

export function newestCapture(sources: readonly { name: string; capturedOn: string }[]): string;
export function capturesDiffer(a: readonly { name: string; capturedOn: string }[], b: readonly { name: string; capturedOn: string }[]): boolean;
export function runKeyOf(previousInputs: Record<string, string> | undefined, nextInputs: Record<string, string> | undefined): string;

export function planHistoryAppend(args: { existing: readonly HistoryLine[]; key: string; previousCapturedOn: string; capturedOn: string; records: readonly ChangeRecord[] }): HistoryLine[];
export function parseHistory(fileText: string, parseLine: (raw: unknown) => HistoryLine): HistoryLine[];
export function historyText(lines: readonly HistoryLine[], parseLine: (raw: unknown) => HistoryLine): string;

export interface RecentSelection {
  window: { from: string; to: string; days: number };
  counts: Record<RecentKind, number>;
  skipped: { noDate: number; unplaced: number; afterCapture: number };
  recent: RecentRecord[];
}
export function selectRecent(args: {
  capturedOn: string;
  lots: readonly { pin: string; addr?: string }[];
  inspections: readonly unknown[];
  permits: readonly unknown[];
  licences: readonly unknown[];
  windowDays?: number;
  cap?: number;
}): RecentSelection;

export function buildChangesJson(args: { history: readonly HistoryLine[]; capturedOn: string; selection: RecentSelection }): ChangesJson;

export function simulateSecondCapture(table: ParcelTable): { table: ParcelTable; planted: Record<ChangeKind, number> };
