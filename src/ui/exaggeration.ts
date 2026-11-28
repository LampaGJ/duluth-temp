/**
 * The vertical exaggeration setting: how many times taller than life the terrain is drawn.
 * Duluth's hill is about 250 m high over a 46 km wide map, so at 1x it reads as almost flat.
 */
import { z } from 'zod';

export const EXAGGERATION_MIN = 1;
export const EXAGGERATION_MAX = 10;
export const EXAGGERATION_STEP = 0.5;
export const EXAGGERATION_DEFAULT = 5;

const KEY = 'duluth-temp:exaggeration';

/**
 * @displayName Stored vertical exaggeration
 * @strategicPurpose Keep the reader's chosen terrain height between visits without trusting what the browser stored.
 * @tacticalObjective Parse the localStorage string into a number inside the slider's range, or the default.
 */
const StoredExaggeration = z.coerce.number().min(EXAGGERATION_MIN).max(EXAGGERATION_MAX).catch(EXAGGERATION_DEFAULT);

/** A stored or typed value as a valid slider position; anything unusable gives the default. */
export function parseExaggeration(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return EXAGGERATION_DEFAULT;
  const value = StoredExaggeration.parse(raw);
  const snapped = Math.round(value / EXAGGERATION_STEP) * EXAGGERATION_STEP;
  return Math.min(EXAGGERATION_MAX, Math.max(EXAGGERATION_MIN, snapped));
}

export function loadExaggeration(): number {
  try {
    return parseExaggeration(localStorage.getItem(KEY));
  } catch {
    return EXAGGERATION_DEFAULT;
  }
}

export function saveExaggeration(value: number): void {
  try {
    localStorage.setItem(KEY, String(value));
  } catch {
    /* private mode: the choice just is not remembered */
  }
}
