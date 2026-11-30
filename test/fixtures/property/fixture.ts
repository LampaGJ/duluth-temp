/**
 * A small made-up property data set that satisfies `src/property/contract.ts`: 36 lots on a 6 x 6 block pattern, 8 owners with
 * invented names, and 40 buildings linked to them (four on no lot). Built in code, deterministically, so the tests need no
 * baked file; each builder checks its output with the contract's own schema (`safeParse`). Nothing here is a real record.
 */

import {
  NO_PARCEL,
  ParcelTableSchema,
  ParcelsJsonSchema,
  RENTAL_LICENSED,
  RENTAL_NONE,
  RENTAL_STAND_IN,
  type Owner,
  type ParcelTable,
  type ParcelsJson,
} from '../../../src/property/contract';
import type { BuildingRecords } from '../../../src/scene/buildingData';

export const FIXTURE_GRID = { zoom: 14, originPx: { x: 1000, y: 2000 }, width: 400, height: 300 };

const OWNER_NAMES = ['Lakeview Rentals LLC', 'Harbor Homes Inc', 'Pat Example', 'Hillside Holdings', 'North Shore Flats', 'Jo Sample', 'Ridge Partners', 'City Of Example'];

export function fixtureTable(): ParcelTable {
  const n = 36;
  const t: ParcelTable = {
    pin: [], addr: [], owner: [], emvTotal: [], emvLand: [], emvBldg: [], yearBuilt: [], units: [], useClass: [], homestead: [],
    saleYear: [], saleValue: [], finSqFt: [], rental: [], cx: [], cy: [], hw: [], hh: [], useClasses: ['Residential', 'Apartment', 'Commercial'], owners: [],
  };
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / 6);
    const col = i % 6;
    const owner = i % OWNER_NAMES.length;
    const rental = owner < 2 ? RENTAL_LICENSED : owner === 4 ? RENTAL_STAND_IN : RENTAL_NONE;
    t.pin.push(`010-${String(1000 + i)}-00${col}${row}0`);
    t.addr.push(i === 5 ? '' : `${100 + i} Example St`);
    t.owner.push(owner);
    const land = 20000 + i * 1000;
    const bldg = i === 7 ? 0 : 100000 + i * 15000;
    t.emvLand.push(land);
    t.emvBldg.push(bldg);
    t.emvTotal.push(i === 9 ? 0 : land + bldg);
    t.yearBuilt.push(i === 3 ? 0 : 1900 + i * 3);
    t.units.push(owner === 1 ? 4 : 1);
    t.useClass.push(owner === 1 ? 1 : owner === 7 ? 2 : 0);
    t.homestead.push(rental === RENTAL_NONE && owner !== 7 ? 1 : 0);
    t.saleYear.push(i % 4 === 0 ? 0 : 2000 + i);
    t.saleValue.push(i % 4 === 0 ? 0 : 90000 + i * 5000);
    t.finSqFt.push(1000 + i * 20);
    t.rental.push(rental);
    t.cx.push((40 + col * 50) * 8);
    t.cy.push((40 + row * 40) * 8);
    t.hw.push(10 * 8);
    t.hh.push(8 * 8);
  }
  const owners: Owner[] = OWNER_NAMES.map((name, o) => {
    const lots: number[] = [];
    for (let i = 0; i < n; i++) if (t.owner[i] === o) lots.push(i);
    let units = 0, value = 0, rentalParcels = 0, rentalUnits = 0, rentalValue = 0;
    for (const i of lots) {
      units += t.units[i] ?? 0;
      value += t.emvTotal[i] ?? 0;
      if (t.rental[i] !== RENTAL_NONE) {
        rentalParcels++;
        rentalUnits += t.units[i] ?? 0;
        rentalValue += t.emvTotal[i] ?? 0;
      }
    }
    const aliases = o === 0 ? [name, 'Lakeview Rentals', 'Lake View Rentals LLC', 'Lakeview Rntls', 'Lakeview Rentals L L C', 'Lakeview Rentals Llc.', 'Lakeview R LLC'] : [name];
    return { name, aliases, mail: `${10 + o} Mailing Rd, Duluth MN 55802`, parcels: lots.length, units, value, rentalParcels, rentalUnits, rentalValue };
  });
  // The contract's order: rental lots, then rental units, then value, largest first; ties by the original index.
  const order = owners.map((_, i) => i);
  order.sort((a, b) => {
    const x = owners[a] as Owner;
    const y = owners[b] as Owner;
    return y.rentalParcels - x.rentalParcels || y.rentalUnits - x.rentalUnits || y.value - x.value || a - b;
  });
  const newIndex = new Map(order.map((old, i) => [old, i]));
  t.owners = order.map((i) => owners[i] as Owner);
  t.owner = t.owner.map((o) => newIndex.get(o) as number);
  const checked = ParcelTableSchema.safeParse(t);
  if (!checked.success) throw new Error(`the property fixture table is not valid: ${checked.error.message}`);
  return checked.data;
}

/** 40 buildings: one at the centre of each lot (36), and four more out in the open with no lot. */
export function fixtureBuildings(): BuildingRecords {
  const n = 40;
  const r: BuildingRecords = {
    count: n,
    x: new Float32Array(n), y: new Float32Array(n), widthM: new Float32Array(n), depthM: new Float32Array(n), angleDeg: new Float32Array(n), heightM: new Float32Array(n),
  };
  for (let i = 0; i < n; i++) {
    const col = i < 36 ? i % 6 : 6;
    const row = i < 36 ? Math.floor(i / 6) : i - 36;
    r.x[i] = 40 + col * 50;
    r.y[i] = 40 + row * 40;
    r.widthM[i] = 12;
    r.depthM[i] = 9;
    r.angleDeg[i] = 0;
    r.heightM[i] = 7;
  }
  return r;
}

export function fixtureLink(): Uint32Array {
  const link = new Uint32Array(40);
  for (let i = 0; i < 40; i++) link[i] = i < 36 ? i : NO_PARCEL;
  return link;
}

export function fixtureSidecar(table: ParcelTable, linkBytes: number, basis: 'roster' | 'stand-in' = 'stand-in'): ParcelsJson {
  let licensed = 0;
  let standIn = 0;
  for (const v of table.rental) {
    if (v === RENTAL_LICENSED) licensed++;
    if (v === RENTAL_STAND_IN) standIn++;
  }
  const sidecar = {
    format: 'duluth-parcels',
    version: 1,
    capturedOn: '2026-11-30',
    grid: FIXTURE_GRID,
    quantum: 8,
    rentalBasis: basis,
    counts: { parcels: table.pin.length, owners: table.owners.length, buildings: linkBytes / 4, buildingsLinked: 36, rentalLicensed: licensed, rentalStandIn: standIn },
    table: { file: 'parcels-table.json', bytes: 1000, sha256: 'a'.repeat(64) },
    buildings: { file: 'building-parcels.bin', bytes: linkBytes, sha256: 'b'.repeat(64) },
    credits: ['Made-up test data.'],
  };
  const checked = ParcelsJsonSchema.safeParse(sidecar);
  if (!checked.success) throw new Error(`the property fixture sidecar is not valid: ${checked.error.message}`);
  return checked.data;
}
