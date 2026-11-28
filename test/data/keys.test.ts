import { describe, expect, it } from 'vitest';
import { canonicalStationKey } from '../../src/data/keys';

describe('canonicalStationKey', () => {
  it('strips the leading K from a four-character NWS id', () => {
    expect(canonicalStationKey('nws', 'KDLH')).toBe('DLH');
    expect(canonicalStationKey('nws', 'KSUW')).toBe('SUW');
    expect(canonicalStationKey('nws', 'KDYT')).toBe('DYT');
  });

  it('matches NWS KDLH with IEM DLH', () => {
    expect(canonicalStationKey('nws', 'KDLH')).toBe(canonicalStationKey('iem', 'DLH'));
  });

  it('strips a COOP prefix from NWS ids', () => {
    expect(canonicalStationKey('nws', 'COOPCLQM5')).toBe('CLQM5');
    expect(canonicalStationKey('nws', 'COOPDLH')).toBe('DLH');
  });

  it('strips an NDBC prefix from NWS ids', () => {
    expect(canonicalStationKey('nws', 'NDBCDULM5')).toBe('DULM5');
    expect(canonicalStationKey('nws', 'NDBCPKBW3')).toBe('PKBW3');
  });

  it('leaves other NWS ids alone', () => {
    expect(canonicalStationKey('nws', 'DULM5')).toBe('DULM5');
    expect(canonicalStationKey('nws', 'MN046')).toBe('MN046');
    expect(canonicalStationKey('nws', 'AR992')).toBe('AR992');
    expect(canonicalStationKey('nws', '45217')).toBe('45217');
  });

  it('does not strip a K from a five-character id', () => {
    expect(canonicalStationKey('nws', 'K1234')).toBe('K1234');
  });

  it('does not strip anything from IEM ids, which are already canonical', () => {
    expect(canonicalStationKey('iem', 'DLH')).toBe('DLH');
    expect(canonicalStationKey('iem', 'KXYZ')).toBe('KXYZ');
    expect(canonicalStationKey('iem', 'COOPABC')).toBe('COOPABC');
    expect(canonicalStationKey('iem', 'MN046')).toBe('MN046');
  });

  it('maps the Duluth harbor gauge to its NWS location id', () => {
    expect(canonicalStationKey('coops', '9099064')).toBe('DULM5');
    expect(canonicalStationKey('coops', '9099064')).toBe(canonicalStationKey('nws', 'NDBCDULM5'));
  });

  it('keeps an unknown CO-OPS gauge in its own namespace', () => {
    expect(canonicalStationKey('coops', '9099018')).toBe('coops:9099018');
  });

  it('keeps Ambient and USGS ids in their own namespaces', () => {
    expect(canonicalStationKey('ambient', '5f29ee80f0ad0100011193b7')).toBe('ambient:5f29ee80f0ad0100011193b7');
    expect(canonicalStationKey('usgs', '04024000')).toBe('usgs:04024000');
  });
});
