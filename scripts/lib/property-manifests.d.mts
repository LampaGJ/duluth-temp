/** Types for scripts/lib/property-manifests.mjs: the one reader of the seven property source manifests, old form or updater form. */
import type { Registry, Source } from './update/schema.mjs';

export const PROPERTY_OLD_FORMS: Readonly<{
  'county-lots': 'duluth-parcels-inputs';
  'rental-licences-city': 'duluth-rental-licences-inputs';
  'inspections-city': 'duluth-inspections-inputs';
  'demolition-permits-city': 'duluth-demolition-permits-inputs';
  'tax-forfeit-county': 'duluth-tax-forfeit-inputs';
  'liquor-council-list': 'duluth-liquor-licences-inputs';
  'places-osm': 'duluth-places-inputs';
}>;

export function propertySources(registry?: Registry): Source[];

export interface PropertyPin {
  form: 'old' | 'updater';
  /** The pinned cache file's repository path. */
  file: string;
  capturedOn: string;
  sha256: string;
  bytes: number;
  /** Rows, licences or places for the old form, `records` for the updater form; null for the old tax manifest. */
  records: number | null;
  credit: string;
  /** The old manifest's licence, or the registry's `terms` for the updater form. */
  licence: string;
  /** The old manifest's `source` description; null for the updater form. */
  sourceText: string | null;
}
export function readPropertyPin(text: string, sourceKey: string, options?: { registry?: Registry; what?: string }): PropertyPin;
