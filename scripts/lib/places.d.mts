/** Types for scripts/lib/places.mjs, so the unit tests and the typed callers can import it. */
import type { z } from 'zod';

export interface PlacesBox {
  west: number;
  east: number;
  south: number;
  north: number;
}
export const PLACES_BOX: Readonly<PlacesBox>;
export const PLACES_FORMAT: 'duluth-places-osm';
export const PLACE_QUALIFIERS: readonly { key: string; values: readonly string[] | null }[];
export const PLACE_TAG_KEYS: readonly ['name', 'alt_name', 'old_name', 'brand', 'addr:housenumber', 'addr:street'];
export function placesQuery(box?: PlacesBox): string;

/** One named OpenStreetMap place as the cache keeps it. */
export interface Place {
  type: 'node' | 'way';
  id: number;
  /** The tag that qualified it, `key=value` (for example `amenity=bar`). */
  qualified: string;
  name: string;
  altName: string;
  oldName: string;
  brand: string;
  housenumber: string;
  street: string;
  /** Degrees; a way's centre point. */
  lat: number;
  lon: number;
}
export interface PlacesFile {
  format: 'duluth-places-osm';
  version: 1;
  places: Place[];
}
export const PlaceSchema: z.ZodType<Place>;
export const PlacesFileSchema: z.ZodType<PlacesFile>;
export function pinOverpassPlaces(text: string): PlacesFile;
export function serialisePlaces(file: PlacesFile): string;
export function parsePlacesFile(text: string): PlacesFile;
/** The finish function of the `places-osm` registry source. */
export const finishPlaces: import('./update/assemble.mjs').FinishFunction;
