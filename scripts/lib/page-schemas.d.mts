/**
 * Types for scripts/lib/page-schemas.mjs. Each export is typed as the page's own declaration, so there is no second copy of any shape here.
 */
export const TerrainJsonSchema: typeof import('../../src/scene/terrain').TerrainJsonSchema;
export const OuterTerrainJsonSchema: typeof import('../../src/scene/terrain').OuterTerrainJsonSchema;
export const NeighborhoodsJsonSchema: typeof import('../../src/scene/neighborhoodData').NeighborhoodsJsonSchema;
export const LinesJsonSchema: typeof import('../../src/scene/lineData').LinesJsonSchema;
export const BuildingsJsonSchema: typeof import('../../src/scene/buildingData').BuildingsJsonSchema;
export const decodeBuildings: typeof import('../../src/scene/buildingData').decodeBuildings;
export const AirportsJsonSchema: typeof import('../../src/scene/airportData').AirportsJsonSchema;
export const CanopyMapJsonSchema: typeof import('../../src/scene/forest').CanopyMapJsonSchema;
export const PhotoJsonSchema: typeof import('../../src/scene/photo').PhotoJsonSchema;
export const WaysJsonSchema: typeof import('../../src/scene/extraLineData').WaysJsonSchema;
export const TrailsJsonSchema: typeof import('../../src/scene/extraLineData').TrailsJsonSchema;
export const StreamsJsonSchema: typeof import('../../src/scene/extraLineData').StreamsJsonSchema;
export const StreetsJsonSchema: typeof import('../../src/scene/extraLineData').StreetsJsonSchema;
