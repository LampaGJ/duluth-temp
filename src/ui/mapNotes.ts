/**
 * The plain-words notes for map parts that failed to load and have no switch of their own: the land outside the inner map, the
 * airports, and the outer Ambient box. Each one is shown in the settings sheet (the legend) and in the Sources list, so a failure
 * is never left to a console warning. Pure.
 */

import type { AppState } from './state';

const MAX_REASON = 160;

/** One line of reason: line breaks and runs of spaces collapsed, cut short with an ellipsis. */
function oneLine(reason: string): string {
  const text = reason.replace(/\s+/g, ' ').trim();
  return text.length > MAX_REASON ? `${text.slice(0, MAX_REASON - 1)}…` : text;
}

/** The land outside the inner map (the outer elevation disc) could not be loaded or checked. */
export const outerTerrainNote = (reason: string): string =>
  `The land outside the inner map could not be drawn (${oneLine(reason)}). Only the inner map is shown; stations beyond it are listed only in the readings table.`;

/** The airports (runways with the roads, modelled buildings with the buildings) could not be loaded or drawn. */
export const airportNote = (reason: string): string =>
  `The airports could not be drawn (${oneLine(reason)}). The rest of the map is not affected.`;

/** The outer Ambient box (devices outside the inner map) failed: its request, or an answer of a shape this page does not read. */
export const outerAmbientNote = (reason: string): string =>
  `Ambient Weather Network, outer area: ${oneLine(reason)} Stations outside the inner map are not updated; the inner map is not affected.`;

/** The notes for the map parts that failed, in the order they are shown. Empty while all of them work. */
export function mapNotes(s: Pick<AppState, 'outerTerrainNote' | 'airportNote'>): string[] {
  const notes: string[] = [];
  if (s.outerTerrainNote) notes.push(s.outerTerrainNote);
  if (s.airportNote) notes.push(s.airportNote);
  return notes;
}
