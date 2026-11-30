import { describe, expect, it } from 'vitest';
import {
  NEAREST_LOT_METRES,
  addressKey,
  buildAddressIndex,
  councilMatterLots,
  looseAddressKey,
  lookupAddress,
  lotsAtAddress,
  matchPremises,
  nameKey,
  nameTokens,
  placeAddress,
  placeNameKeys,
  placeToLot,
  titleAddress,
} from '../scripts/lib/liquor-match.mjs';
import { buildLotIndex } from '../scripts/lib/property.mjs';
import type { Place } from '../scripts/lib/places.mjs';

// The rules that put a council liquor licence on a lot (issue #57), in the order they apply: the licence row's own address note, a named place of OpenStreetMap,
// a council matter that names the business and a street address. Pure: the lot lookups are injected, so these tests use a handful of invented lots.

const place = (over: Partial<Place> & { id: number; name: string }): Place => ({
  type: 'node',
  qualified: 'amenity=bar',
  altName: '',
  oldName: '',
  brand: '',
  housenumber: '',
  street: '',
  lat: 0,
  lon: 0,
  ...over,
});

describe('name keys', () => {
  it('upper-cases, drops apostrophes and punctuation, treats & and AND as one word, and drops the legal suffixes in every pass', () => {
    expect(nameKey("Grandma's Saloon & Grill, Inc.")).toBe('GRANDMAS SALOON AND GRILL');
    expect(nameKey('Grandma’s Saloon and Grill LLC')).toBe('GRANDMAS SALOON AND GRILL');
    expect(nameKey('Acme Co. Ltd')).toBe('ACME');
    expect(nameKey('Zeta Corp')).toBe('ZETA');
  });
  it('reads an accented letter as the plain letter', () => {
    expect(nameKey('Café Zed')).toBe(nameKey('Cafe Zed'));
    expect(nameKey('Pizza Lucé')).toBe('PIZZA LUCE');
  });
  it('keeps THE, BAR, GRILL, PUB, RESTAURANT, TAVERN, SALOON, LOUNGE, BREWING, BREWERY, COMPANY, CAFE and DULUTH in the strict key and drops them only in the loose one', () => {
    expect(nameKey('The Rustic Bar')).toBe('THE RUSTIC BAR');
    expect(nameKey('The Rustic Bar', { loose: true })).toBe('RUSTIC');
    expect(nameKey('Canal Park Brewing Company', { loose: true })).toBe('CANAL PARK');
    expect(nameKey('Duluth Grill', { loose: true })).toBe('');
    for (const w of ['THE', 'BAR', 'GRILL', 'PUB', 'RESTAURANT', 'TAVERN', 'SALOON', 'LOUNGE', 'BREWING', 'BREWERY', 'COMPANY', 'CAFE', 'DULUTH']) {
      expect(nameKey(`Zed ${w}`, { loose: true })).toBe('ZED');
    }
  });
  it('splits a name into tokens', () => {
    expect(nameTokens('Kwik Trip # 218', { loose: true })).toEqual(['KWIK', 'TRIP', '218']);
    expect(nameTokens('', { loose: true })).toEqual([]);
  });
  it('lists the names of a place: name, each alt_name part, old_name and brand', () => {
    expect(placeNameKeys(place({ id: 1, name: 'A One', altName: 'B Two; C Three', oldName: 'D Four', brand: 'E Five' }))).toEqual(['A ONE', 'B TWO', 'C THREE', 'D FOUR', 'E FIVE']);
  });
});

describe('address keys', () => {
  it('writes a street address one way: type and direction words standardised, city and ZIP and unit cut off', () => {
    expect(addressKey('925 Kenwood Avenue, Duluth, MN 55803')).toBe('925 KENWOOD AVE');
    expect(addressKey('2605 London Rd')).toBe('2605 LONDON RD');
    expect(addressKey('4507 E Superior Street Duluth, MN 55804')).toBe('4507 E SUPERIOR ST');
  });
  it('reads the county form with the direction before the number (E 2 EAST CENTRAL ENTR) as the number first, with one direction', () => {
    expect(addressKey('W 6 WEST CENTRAL ENTR')).toBe('6 W CENTRAL ENT');
    expect(addressKey('6 W Central Ent.')).toBe('6 W CENTRAL ENT');
    expect(addressKey('615 West Central Entrance')).toBe('615 W CENTRAL ENT');
  });
  it('reads the county abbreviations DRV and LA as drive and lane, and keeps Minnesota Avenue whole', () => {
    expect(addressKey('345 CANAL PARK DRV')).toBe(addressKey('345 Canal Park Drive'));
    expect(addressKey('12 ELM LA')).toBe(addressKey('12 Elm Lane'));
    expect(addressKey('3510 Minnesota Ave')).toBe('3510 MINNESOTA AVE');
  });
  it('is empty for text with no house number (a street name or a district)', () => {
    expect(addressKey('Woodland')).toBe('');
    expect(addressKey('')).toBe('');
  });
  it('has a loose form with the street type and a trailing direction cut off', () => {
    expect(looseAddressKey('321 N CENTRAL AVE')).toBe('321 N CENTRAL');
    expect(looseAddressKey('210 S 27TH AVE W')).toBe('210 S 27TH');
    expect(looseAddressKey('321 N CENTRAL')).toBe('321 N CENTRAL');
    expect(looseAddressKey('')).toBe('');
  });
});

describe('the lot address index', () => {
  const index = buildAddressIndex([
    { addr: '4507 EAST SUPERIOR STREET', lot: 10 },
    { addr: '321 NORTH CENTRAL AVENUE', lot: 11 },
    { addr: '508 E SUPERIOR ST', lot: 12 },
    { addr: '508 E SUPERIOR ST', lot: 13 },
    { addr: 'E 2 EAST CENTRAL ENTR', lot: 14 },
    { addr: '', lot: 15 },
  ]);
  it('finds the one lot that has an address, exactly', () => {
    expect(lookupAddress(index, '4507 E Superior Street Duluth, MN 55804')).toEqual({ lot: 10, how: 'exact' });
    expect(lookupAddress(index, '2 E Central Ent')).toEqual({ lot: 14, how: 'exact' });
  });
  it('falls back to the address without its street type, when the text left the type out and one lot has it', () => {
    expect(lookupAddress(index, '321 N Central')).toEqual({ lot: 11, how: 'loose' });
  });
  it('does not guess when two lots share the address, or none has it, or the text has no house number', () => {
    expect(lookupAddress(index, '508 E Superior St.')).toEqual({ lot: -1, how: 'shared' });
    expect(lookupAddress(index, '999 Nowhere Rd')).toEqual({ lot: -1, how: 'none' });
    expect(lookupAddress(index, 'Woodland')).toEqual({ lot: -1, how: 'none' });
  });
});

describe('lotsAtAddress', () => {
  const index = buildAddressIndex([
    { addr: '4215 GRAND AVE', lot: 1 },
    { addr: '4215 GRAND AVE', lot: 2 },
    { addr: '321 NORTH CENTRAL AVENUE', lot: 3 },
  ]);
  it('lists every lot that has the address, also when two share it', () => {
    expect(lotsAtAddress(index, '4215 Grand Ave')).toEqual([1, 2]);
    expect(lotsAtAddress(index, '321 N Central')).toEqual([3]);
  });
  it('is empty for an address no lot has, a typed address with another type, or text with no house number', () => {
    expect(lotsAtAddress(index, '9 Nowhere Rd')).toEqual([]);
    expect(lotsAtAddress(index, '321 N Central St')).toEqual([]);
    expect(lotsAtAddress(index, 'Grand')).toEqual([]);
  });
});

describe('titleAddress', () => {
  it('reads the street address just before the city in a council matter title', () => {
    expect(titleAddress('Liquor License Transfer Wick Inc. Liquor License Transfer 508 E Superior St. Duluth, MN 55802')).toBe('508 E Superior St.');
    expect(titleAddress('Theater Liquor License Transfer Alhambra Cocktail Lounge Theater Liquor License Transfer At, 321 N Central Duluth, MN 55807')).toBe('321 N Central');
    expect(titleAddress('Application for New On Sale Liquor License at 1608 Woodland Ave, Duluth, MN 55803')).toBe('1608 Woodland Ave');
    expect(titleAddress('Temporary On Sale Liquor On 6/6/2026, at 1215 Rice Lake Rd. Duluth, MN 55811')).toBe('1215 Rice Lake Rd.');
  });
  it('is empty when the title names no street address', () => {
    expect(titleAddress('RESOLUTION APPROVING THE ISSUANCE OF VARIOUS LIQUOR LICENSES')).toBe('');
    expect(titleAddress("GRANDMA'S MARATHON - DULUTH, INC. - TEMPORARY ON SALE LIQUOR LICENSE")).toBe('');
    expect(titleAddress('')).toBe('');
  });
});

/** Lots for the injected lookups: 1 and 2 are on their own street addresses; the rest are found by place. */
const lotsByAddress = (map: Record<string, number>) => {
  const index = buildAddressIndex(Object.entries(map).map(([addr, lot]) => ({ addr, lot })));
  return (raw: string) => lookupAddress(index, raw);
};
const noAddresses = lotsByAddress({});
/** A place is on the lot `lots[id]` (and flagged near when `near` has the id); a place that is not in the map is on no lot. */
const placesOn =
  (lots: Record<number, number>, near: number[] = []) =>
  (p: Place) =>
    lots[p.id] === undefined ? null : { lot: lots[p.id] as number, near: near.includes(p.id) };
const licence = (over: Record<string, unknown>) => ({ category: 'On Sale Intoxicating', licensee: 'Example Inc.', tradeName: 'Example', addressNote: '', row: 1, ...over });
const one = (l: ReturnType<typeof licence>, opts: Partial<Parameters<typeof matchPremises>[0]> = {}) =>
  matchPremises({ licences: [l], places: [], matters: [], lookupAddress: noAddresses, placeLot: placesOn({}), ...opts })[0]!;

describe('method address: the licence row carries a street address', () => {
  it('puts the licence on the one lot that has that address, whatever else is known', () => {
    const r = one(licence({ addressNote: '2605 London Rd' }), { lookupAddress: lotsByAddress({ '2605 LONDON ROAD': 7 }) });
    expect(r).toMatchObject({ method: 'address', lot: 7, near: false, place: null });
  });
  it('does not take an address note that two lots share or that no lot has, and goes on to the next method', () => {
    const shared = lotsByAddress({ '5 A ST': 1, '5 A STREET': 2 });
    expect(one(licence({ addressNote: '5 A St' }), { lookupAddress: shared }).method).toBe('unmatched');
    expect(one(licence({ addressNote: '9 Z St' }), { lookupAddress: shared }).method).toBe('unmatched');
  });
});

describe('method place-name: a named place of OpenStreetMap', () => {
  const places = [place({ id: 1, name: 'Alpine Bar & Lounge' }), place({ id: 2, name: 'Corktown Deli and Brews' }), place({ id: 3, name: 'Somewhere Else' })];
  const on = placesOn({ 1: 101, 2: 102, 3: 103 });

  it('matches the trade name to a place name exactly after normalising, and returns the place and its lot', () => {
    const r = one(licence({ tradeName: 'Alpine Bar & Lounge', licensee: 'Alpine Bar & Lounge Inc.' }), { places, placeLot: on });
    expect(r).toMatchObject({ method: 'place-name', lot: 101, near: false, place: { type: 'node', id: 1 }, pass: 'exact', via: 'trade name' });
  });
  it('tries the trade name first and then the licensee name', () => {
    const r = one(licence({ tradeName: 'Unknown Trade', licensee: 'Corktown Deli and Brews LLC' }), { places, placeLot: on });
    expect(r).toMatchObject({ method: 'place-name', lot: 102, via: 'licensee name', pass: 'exact' });
  });
  it('falls to the looser pass only when no exact match exists: the extra words THE, BAR, GRILL, DULUTH and the like are then ignored', () => {
    const p = [place({ id: 5, name: 'Rustic' })];
    const r = one(licence({ tradeName: 'The Rustic Bar', licensee: 'Rustic Bar Inc.' }), { places: p, placeLot: placesOn({ 5: 9 }) });
    expect(r).toMatchObject({ method: 'place-name', lot: 9, pass: 'loose' });
  });
  it('matches by token containment only with at least two shared distinctive tokens', () => {
    const p = [place({ id: 6, name: 'Super One Foods' })];
    const on6 = placesOn({ 6: 4 });
    expect(one(licence({ tradeName: 'Super One Foods #457', licensee: 'Miners' }), { places: p, placeLot: on6 })).toMatchObject({ method: 'place-name', lot: 4, pass: 'tokens' });
    // One shared token is not enough, and the rule is not an edit distance: "Holiday" does not match "Holiday Station Store # 2746293".
    const single = [place({ id: 7, name: 'Holiday' })];
    expect(one(licence({ tradeName: 'Holiday Station Store # 2746293', licensee: 'Holiday Station Stores LLC' }), { places: single, placeLot: placesOn({ 7: 4 }) }).method).toBe('unmatched');
  });
  it('does not match on geography words alone: Lake Superior Zoo is not Lake Superior Brewing, Canal Park Liquor is not Canal Park Brewing Company', () => {
    const p = [place({ id: 12, name: 'Lake Superior Brewing', qualified: 'amenity=restaurant' }), place({ id: 13, name: 'Canal Park Brewing Company', qualified: 'craft=brewery' })];
    const on = placesOn({ 12: 5, 13: 6 });
    expect(one(licence({ tradeName: 'Lake Superior Zoo', licensee: 'Arrowhead Zoological Society Inc' }), { places: p, placeLot: on }).method).toBe('unmatched');
    expect(one(licence({ tradeName: 'Great Lakes Aquarium', licensee: 'Lake Superior Center Authority' }), { places: p, placeLot: on }).method).toBe('unmatched');
    expect(one(licence({ tradeName: 'Canal Park Liquor', licensee: 'Canal Park Liquor LLC' }), { places: p, placeLot: on }).method).toBe('unmatched');
  });
  it('still matches by tokens when two words that are not geography are shared (Park Point Marina Inn)', () => {
    const p = [place({ id: 14, name: 'Park Point Marina Inn', qualified: 'tourism=hotel' })];
    expect(one(licence({ tradeName: 'Park Point Marina Inn & Suites LLC', licensee: 'Park Point Marina Inn & Suites LLC' }), { places: p, placeLot: placesOn({ 14: 2 }) })).toMatchObject({
      method: 'place-name',
      pass: 'tokens',
      lot: 2,
    });
  });
  it('does no fuzzy matching: a near spelling or a transposition is not a match', () => {
    const p = [place({ id: 8, name: 'Lakeside Liquors' })];
    expect(one(licence({ tradeName: 'Kakeside Liquors', licensee: 'Kakeside Liquors Inc' }), { places: p, placeLot: placesOn({ 8: 1 }) }).method).toBe('unmatched');
    expect(one(licence({ tradeName: 'Alpine Bar', licensee: 'Alpine Bar' }), { places: [place({ id: 9, name: 'Alpine Bra' })], placeLot: placesOn({ 9: 1 }) }).method).toBe('unmatched');
  });
  it('reads the alt_name, old_name and brand of a place as its names too', () => {
    const p = [place({ id: 10, name: 'Zeitgeist Teatro Zuccone', altName: 'Teatro Zinzanni', brand: 'Zeitgeist Arts' })];
    expect(one(licence({ tradeName: 'Teatro Zinzanni', licensee: 'Other LLC' }), { places: p, placeLot: placesOn({ 10: 3 }) })).toMatchObject({ method: 'place-name', lot: 3 });
    expect(one(licence({ tradeName: 'Nothing', licensee: 'Zeitgeist Arts LLC' }), { places: p, placeLot: placesOn({ 10: 3 }) })).toMatchObject({ method: 'place-name', lot: 3, via: 'licensee name' });
  });
  it('ignores a place that is on no lot (a place in Wisconsin, or off every lot by more than the nearest-lot distance)', () => {
    const p = [place({ id: 11, name: 'Alpine Bar & Lounge' })];
    expect(one(licence({ tradeName: 'Alpine Bar & Lounge' }), { places: p, placeLot: placesOn({}) }).method).toBe('unmatched');
  });
  it('reports a place that fell back to the nearest lot as near', () => {
    const r = one(licence({ tradeName: 'Alpine Bar & Lounge' }), { places, placeLot: placesOn({ 1: 55 }, [1]) });
    expect(r).toMatchObject({ method: 'place-name', lot: 55, near: true });
  });

  describe('an address note that contradicts the one place with that name', () => {
    const sammy = [place({ id: 50, name: "Sammy's Pizza", housenumber: '4631', street: 'East Superior Street' })];
    const on = placesOn({ 50: 3 });
    it('drops the place when the note names another street (the Woodland shop is not the Superior Street shop)', () => {
      expect(one(licence({ tradeName: "Sammy's Pizza", licensee: 'Sammy Inc', addressNote: 'Woodland' }), { places: sammy, placeLot: on }).method).toBe('unmatched');
      expect(one(licence({ tradeName: "Sammy's Pizza", licensee: 'Sammy Inc', addressNote: '1610 Woodland Ave' }), { places: sammy, placeLot: on }).method).toBe('unmatched');
    });
    it('keeps the place when the note names its street or its own address, and when the place has no address tag to contradict', () => {
      expect(one(licence({ tradeName: "Sammy's Pizza", licensee: 'Sammy Inc', addressNote: 'Superior' }), { places: sammy, placeLot: on }).method).toBe('place-name');
      expect(one(licence({ tradeName: "Sammy's Pizza", licensee: 'Sammy Inc', addressNote: '4631 E Superior St' }), { places: sammy, placeLot: on }).method).toBe('place-name');
      expect(
        one(licence({ tradeName: "Sammy's Pizza", licensee: 'Sammy Inc', addressNote: 'Woodland' }), { places: [place({ id: 51, name: "Sammy's Pizza" })], placeLot: placesOn({ 51: 3 }) }).method,
      ).toBe('place-name');
    });
  });

  describe('a name that matches several places (a chain)', () => {
    const chain = [
      place({ id: 20, name: 'Kwik Trip', brand: 'Kwik Trip', housenumber: '2715', street: 'West Michigan Street' }),
      place({ id: 21, name: 'Kwik Trip', brand: 'Kwik Trip', housenumber: '3516', street: 'Grand Avenue' }),
      place({ id: 22, name: 'Kwik Trip', brand: 'Kwik Trip' }),
    ];
    const on3 = placesOn({ 20: 1, 21: 2, 22: 3 });
    it('uses the licence row address note to choose the place whose own address matches', () => {
      const r = one(licence({ tradeName: 'Kwik Trip # 224', licensee: 'Other Holdings Inc.', addressNote: '2715 W Michigan' }), { places: chain, placeLot: on3 });
      expect(r).toMatchObject({ method: 'place-name', lot: 1, place: { id: 20 }, pass: 'tokens' });
    });
    it('uses a street name alone in the note to choose among places on that street', () => {
      const r = one(licence({ tradeName: 'Kwik Trip', licensee: 'Kwik Trip Inc.', addressNote: 'Grand' }), { places: chain, placeLot: on3 });
      expect(r).toMatchObject({ method: 'place-name', lot: 2, place: { id: 21 } });
    });
    it('is ambiguous, and assigns no lot, when there is no note to choose by', () => {
      const r = one(licence({ tradeName: 'Kwik Trip', licensee: 'Kwik Trip Inc.' }), { places: chain, placeLot: on3 });
      expect(r).toMatchObject({ method: 'ambiguous', lot: -1, candidates: 3 });
    });
    it('chooses by the lot when the address note belongs to two lots (no lot is placed by the address alone, but the place on one of them is the one)', () => {
      const index = buildAddressIndex([
        { addr: '2715 W MICHIGAN ST', lot: 1 },
        { addr: '2715 W MICHIGAN ST', lot: 99 },
      ]);
      const r = one(licence({ tradeName: 'Kwik Trip # 224', licensee: 'Other Holdings Inc.', addressNote: '2715 W Michigan St' }), {
        places: chain,
        placeLot: on3,
        lookupAddress: (t: string) => lookupAddress(index, t),
        lotsAt: (t: string) => lotsAtAddress(index, t),
      });
      expect(r).toMatchObject({ method: 'place-name', lot: 1, place: { id: 20 } });
    });
    it('is ambiguous when the note fits none of the places, or more than one', () => {
      expect(one(licence({ tradeName: 'Kwik Trip', licensee: 'Kwik Trip Inc.', addressNote: '1 Nowhere Rd' }), { places: chain, placeLot: on3 }).method).toBe('ambiguous');
    });
    it('is not ambiguous when every candidate is on the same lot (the same business mapped twice)', () => {
      const twice = [place({ id: 30, name: 'Alpine Bar & Lounge' }), place({ id: 31, type: 'way', name: 'Alpine Bar and Lounge' })];
      const r = one(licence({ tradeName: 'Alpine Bar & Lounge' }), { places: twice, placeLot: placesOn({ 30: 8, 31: 8 }) });
      expect(r).toMatchObject({ method: 'place-name', lot: 8 });
    });
    it('does not let a place in no lot make a chain ambiguous: only places on a lot are candidates', () => {
      const r = one(licence({ tradeName: 'Kwik Trip', licensee: 'Kwik Trip Inc.' }), { places: chain, placeLot: placesOn({ 22: 3 }) });
      expect(r).toMatchObject({ method: 'place-name', lot: 3 });
    });
  });
});

describe('method matter-address: a council matter that names the business and a street address', () => {
  const matter = (id: number, title: string, file = `AGT${id}`) => ({ id, file, date: '2026-06-24', title, type: 'AGT Item', status: 'Passed' });
  const lots = lotsByAddress({ '4507 EAST SUPERIOR STREET': 77, '508 EAST SUPERIOR STREET': 78 });
  const transfer = matter(1, 'Application for transfer of Off Sale Intoxicating Liquor License Lakeside Liquors to SHB Liquor Inc. At 4507 E Superior Street Duluth, MN 55804');

  it('places a licence whose licensee or trade name the title names, on the lot of the address in the title', () => {
    const r = one(licence({ category: 'Off Sale', tradeName: 'Kakeside Liquors', licensee: 'Lakeside Liquors Inc' }), { matters: [transfer], lookupAddress: lots });
    expect(r).toMatchObject({ method: 'matter-address', lot: 77, matter: { id: 1 }, via: 'licensee name' });
  });
  it('needs the whole name as a run of words in the title, not the start of a word', () => {
    expect(one(licence({ tradeName: 'Lake', licensee: 'Lake Inc' }), { matters: [transfer], lookupAddress: lots }).method).toBe('unmatched');
  });
  it('does not use a temporary licence (an event at an address is not where the business is)', () => {
    const temp = matter(2, 'Application for Temporary On Sale Liquor Girl Scouts At 4507 E Superior Street Duluth, MN 55804');
    expect(one(licence({ tradeName: 'Girl Scouts' }), { matters: [temp], lookupAddress: lots }).method).toBe('unmatched');
  });
  it('is ambiguous when the matters that name the business give two different lots', () => {
    const other = matter(3, 'Liquor License Transfer Lakeside Liquors Inc At 508 E Superior St Duluth, MN');
    const r = one(licence({ tradeName: 'Kakeside Liquors', licensee: 'Lakeside Liquors Inc' }), { matters: [transfer, other], lookupAddress: lots });
    expect(r).toMatchObject({ method: 'ambiguous', lot: -1 });
  });
  it('is tried after an ambiguous place-name match, and settles it when the matters name one lot', () => {
    const chain = [place({ id: 40, name: 'Lakeside Liquors' }), place({ id: 41, name: 'Lakeside Liquors' })];
    const r = one(licence({ category: 'Off Sale', tradeName: 'Lakeside Liquors', licensee: 'Lakeside Liquors Inc' }), {
      places: chain,
      placeLot: placesOn({ 40: 1, 41: 2 }),
      matters: [transfer],
      lookupAddress: lots,
    });
    expect(r).toMatchObject({ method: 'matter-address', lot: 77 });
  });
});

describe('the order of the methods, and what is left', () => {
  it('prefers the address note to a place name, and a place name to a matter', () => {
    const p = [place({ id: 1, name: 'Example' })];
    const lots = lotsByAddress({ '1 MAIN STREET': 5, '2 MAIN STREET': 6 });
    const m = [{ id: 1, file: 'AGT1', date: '2026-01-01', title: 'Liquor License Transfer Example Inc At 2 Main St Duluth, MN', type: 'AGT Item', status: 'Passed' }];
    expect(one(licence({ addressNote: '1 Main St' }), { places: p, placeLot: placesOn({ 1: 9 }), matters: m, lookupAddress: lots })).toMatchObject({ method: 'address', lot: 5 });
    expect(one(licence({}), { places: p, placeLot: placesOn({ 1: 9 }), matters: m, lookupAddress: lots })).toMatchObject({ method: 'place-name', lot: 9 });
    expect(one(licence({}), { places: [], matters: m, lookupAddress: lots })).toMatchObject({ method: 'matter-address', lot: 6 });
  });
  it('is unmatched when nothing fits, keeps the licence order, and returns one result per licence', () => {
    const rs = matchPremises({
      licences: [licence({ row: 1, tradeName: 'A' }), licence({ row: 2, tradeName: 'B' })],
      places: [],
      matters: [],
      lookupAddress: noAddresses,
      placeLot: placesOn({}),
    });
    expect(rs.map((r) => [r.row, r.method, r.lot])).toEqual([
      [1, 'unmatched', -1],
      [2, 'unmatched', -1],
    ]);
  });
  it('gives the same answer twice (no clock, no random)', () => {
    const args = { licences: [licence({ tradeName: 'Alpine Bar' })], places: [place({ id: 1, name: 'Alpine Bar' })], matters: [], lookupAddress: noAddresses, placeLot: placesOn({ 1: 3 }) };
    expect(JSON.stringify(matchPremises(args))).toBe(JSON.stringify(matchPremises(args)));
  });
});

describe('placeAddress', () => {
  it('is the house number and street of a place, or empty without both', () => {
    expect(placeAddress(place({ id: 1, name: 'A', housenumber: '1316', street: 'West Arrowhead Road' }))).toBe('1316 West Arrowhead Road');
    expect(placeAddress(place({ id: 1, name: 'A', street: 'Grand Avenue' }))).toBe('');
  });
});

describe('placeToLot: a place point on a lot', () => {
  // Three square lots in a row on a 10 by 10 pixel grid (the point is lon/lat read as pixel x/y here): A 0..10, B 12..22 (a 2 pixel street between), C 40..50.
  const sq = (x0: number, y0: number, s: number) => [
    [
      [x0, y0],
      [x0 + s, y0],
      [x0 + s, y0 + s],
      [x0, y0 + s],
      [x0, y0],
    ],
  ];
  const lots = [
    { rings: sq(0, 0, 10) as number[][][] },
    { rings: sq(12, 0, 10) as number[][][] },
    { rings: sq(40, 0, 10) as number[][][] },
    { rings: sq(0, 0, 10) as number[][][] }, // a further piece of lot 0, drawn over it
  ];
  const index = buildLotIndex(lots, 2);
  const primaryOf = Uint32Array.from([0, 1, 2, 0]);
  const project = (lon: number, lat: number): [number, number] => [lon, lat];
  const at = (lon: number, lat: number, opts = {}) => placeToLot(place({ id: 1, name: 'X', lon, lat }), { index, project, metresPerPixel: 1, primaryOf, eligible: () => true, ...opts });

  it('is the lot that holds the point, and is not near', () => {
    expect(at(5, 5)).toEqual({ lot: 0, near: false });
    expect(at(45, 5)).toEqual({ lot: 2, near: false });
  });
  it('names the PRIMARY row of a lot when the point is on a piece of it', () => {
    // 'primaryOf' maps row 3 to row 0; the smaller-area rule may pick either row, the result is the primary row.
    expect(at(5, 9)?.lot).toBe(0);
  });
  it('falls back to the nearest lot within 25 metres, flagged as near', () => {
    expect(NEAREST_LOT_METRES).toBe(25);
    expect(at(11, 5)).toEqual({ lot: 0, near: true }); // in the street, 1 m from A and 1 m from B: the nearer one, the first on a tie
    expect(at(30, 5)).toEqual({ lot: 1, near: true }); // 8 m from B
  });
  it('gives null for a point farther than 25 metres from every lot', () => {
    expect(at(90, 5)).toBeNull();
    expect(at(30, 5, { metresPerPixel: 5 })).toBeNull(); // the same point, 40 m from B at 5 m a pixel
  });
  it('gives null for a lot that is not eligible (not a City of Duluth lot)', () => {
    expect(at(5, 5, { eligible: (row: number) => row !== 0 })).toBeNull();
  });
});

describe('councilMatterLots: which recent council matters name a matched business', () => {
  const premises = [
    { tradeName: 'Pizza Luce', licensee: 'Pizza Luce III, Inc.', lot: 5 },
    { tradeName: 'Rustic Bar', licensee: 'Rustic Bar Inc.', lot: 6 },
    { tradeName: 'Unplaced Place', licensee: 'Unplaced Inc.', lot: -1 },
    { tradeName: 'Twin', licensee: 'Twin LLC', lot: 7 },
    { tradeName: 'Twin', licensee: 'Twin LLC', lot: 8 },
    { tradeName: 'Roscoes Pioneer Bar', licensee: 'MJ Enterprises of Duluth LLC', lot: 9 },
  ];
  const m = (id: number, title: string) => ({ id, file: `AGT${id}`, date: '2026-10-01', title, type: 'AGT Item', status: 'Passed' });
  it('gives the lot of a licence whose trade name the title names, and -1 for a title that names none', () => {
    const r = councilMatterLots([m(1, 'Temporary Liquor License for Pizza Luce'), m(2, 'RESOLUTION APPROVING THE ISSUANCE OF VARIOUS LIQUOR LICENSES')], premises);
    expect(r).toEqual([5, -1]);
  });
  it('leaves a matter unplaced when the name it holds belongs to a licence that is on no lot, or the name is on two different lots', () => {
    expect(councilMatterLots([m(1, 'Unplaced Place transfer'), m(2, 'Twin transfer')], premises)).toEqual([-1, -1]);
  });
  it('does not take the licensee name alone', () => {
    expect(councilMatterLots([m(1, 'MJ Enterprises of Duluth transfer')], premises)).toEqual([-1]);
  });
});
