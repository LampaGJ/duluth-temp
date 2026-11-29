import { describe, expect, it } from 'vitest';
import { outerFieldLine } from '../../src/ui/outerFieldStatus';

const base = { outerFieldStatus: 'idle' as const, outerFieldError: null, outerFieldStations: null, outerField: null, hoodsOn: true };

describe('outerFieldLine', () => {
  it('names the stations that corrected the model', () => {
    expect(outerFieldLine({ ...base, outerFieldStatus: 'ready', outerFieldStations: 149 })).toBe(
      'Outer shading: forecast model corrected by 149 stations',
    );
    expect(outerFieldLine({ ...base, outerFieldStatus: 'ready', outerFieldStations: 1 })).toBe('Outer shading: forecast model corrected by 1 station');
  });

  it('says plainly when it is unavailable', () => {
    expect(outerFieldLine({ ...base, outerFieldStatus: 'error', outerFieldError: 'The request failed.' })).toBe(
      'Outer shading: unavailable (The request failed.)',
    );
  });

  it('says when it is loading, and nothing while the Areas layer is off', () => {
    expect(outerFieldLine({ ...base, outerFieldStatus: 'loading' })).toBe('Outer shading: loading the forecast model');
    expect(outerFieldLine({ ...base, outerFieldStatus: 'ready', outerFieldStations: 3, hoodsOn: false })).toBeNull();
  });
});
