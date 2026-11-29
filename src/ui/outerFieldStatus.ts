/** The one honest line about the continuous temperature field under the area fills. Pure. */

import type { AppState } from './state';

type Input = Pick<AppState, 'outerFieldStatus' | 'outerFieldError' | 'outerFieldStations' | 'outerField'> & { hoodsOn: boolean };

/** `Outer shading: forecast model corrected by 149 stations`, `... unavailable (why)`, `... loading ...`; null with Areas off. */
export function outerFieldLine(s: Input): string | null {
  if (!s.hoodsOn) return null;
  if (s.outerFieldStatus === 'error') return `Outer shading: unavailable (${s.outerFieldError ?? 'the forecast model could not be loaded'})`;
  if (s.outerFieldStatus === 'loading' || (s.outerFieldStatus === 'ready' && s.outerFieldStations === null)) {
    return 'Outer shading: loading the forecast model';
  }
  if (s.outerFieldStatus === 'ready' && s.outerFieldStations !== null) {
    const n = s.outerFieldStations;
    return `Outer shading: forecast model corrected by ${n} station${n === 1 ? '' : 's'}`;
  }
  return null;
}
