/**
 * Material Symbols (outlined, weight 400), bundled into the page as inline SVG.
 * The SVG text comes from the locally installed `@material-symbols/svg-400`
 * package (Apache-2.0) at build time; nothing loads from an icon host at run time.
 * Only the icons named here end up in the bundle.
 */
import accountBalance from '@material-symbols/svg-400/outlined/account_balance.svg?raw';
import air from '@material-symbols/svg-400/outlined/air.svg?raw';
import apartment from '@material-symbols/svg-400/outlined/apartment.svg?raw';
import altitude from '@material-symbols/svg-400/outlined/altitude.svg?raw';
import badge from '@material-symbols/svg-400/outlined/badge.svg?raw';
import checkCircle from '@material-symbols/svg-400/outlined/check_circle-fill.svg?raw';
import close from '@material-symbols/svg-400/outlined/close.svg?raw';
import cloudOff from '@material-symbols/svg-400/outlined/cloud_off.svg?raw';
import contentCopy from '@material-symbols/svg-400/outlined/content_copy.svg?raw';
import database from '@material-symbols/svg-400/outlined/database.svg?raw';
import forest from '@material-symbols/svg-400/outlined/forest.svg?raw';
import gridOn from '@material-symbols/svg-400/outlined/grid_on.svg?raw';
import height from '@material-symbols/svg-400/outlined/height.svg?raw';
import holidayVillage from '@material-symbols/svg-400/outlined/holiday_village.svg?raw';
import home from '@material-symbols/svg-400/outlined/home.svg?raw';
import landscape from '@material-symbols/svg-400/outlined/landscape.svg?raw';
import map from '@material-symbols/svg-400/outlined/map.svg?raw';
import locationSearching from '@material-symbols/svg-400/outlined/location_searching.svg?raw';
import menu from '@material-symbols/svg-400/outlined/menu.svg?raw';
import myLocation from '@material-symbols/svg-400/outlined/my_location.svg?raw';
import myLocationFill from '@material-symbols/svg-400/outlined/my_location-fill.svg?raw';
import nearMe from '@material-symbols/svg-400/outlined/near_me.svg?raw';
import openInNew from '@material-symbols/svg-400/outlined/open_in_new.svg?raw';
import pinDrop from '@material-symbols/svg-400/outlined/pin_drop.svg?raw';
import progressActivity from '@material-symbols/svg-400/outlined/progress_activity.svg?raw';
import road from '@material-symbols/svg-400/outlined/road.svg?raw';
import satelliteAlt from '@material-symbols/svg-400/outlined/satellite_alt.svg?raw';
import schedule from '@material-symbols/svg-400/outlined/schedule.svg?raw';
import tableChart from '@material-symbols/svg-400/outlined/table_chart.svg?raw';
import thermometer from '@material-symbols/svg-400/outlined/thermometer.svg?raw';
import tune from '@material-symbols/svg-400/outlined/tune.svg?raw';
import warning from '@material-symbols/svg-400/outlined/warning-fill.svg?raw';
import waterDrop from '@material-symbols/svg-400/outlined/water_drop.svg?raw';
import waves from '@material-symbols/svg-400/outlined/waves.svg?raw';

/** Icon name (the Material Symbols name) to its SVG source text. */
export const ICON_SVG = {
  account_balance: accountBalance,
  air,
  altitude,
  apartment,
  badge,
  check_circle: checkCircle,
  close,
  cloud_off: cloudOff,
  content_copy: contentCopy,
  database,
  forest,
  grid_on: gridOn,
  height,
  holiday_village: holidayVillage,
  home,
  landscape,
  map,
  location_searching: locationSearching,
  menu,
  my_location: myLocation,
  my_location_fill: myLocationFill,
  near_me: nearMe,
  open_in_new: openInNew,
  pin_drop: pinDrop,
  progress_activity: progressActivity,
  road,
  satellite_alt: satelliteAlt,
  schedule,
  table_chart: tableChart,
  thermometer,
  tune,
  warning,
  water_drop: waterDrop,
  waves,
} as const;

export type IconName = keyof typeof ICON_SVG;

export function isIconName(name: string): name is IconName {
  return Object.hasOwn(ICON_SVG, name);
}

/**
 * A decorative inline icon, sized by CSS (`.icon`) and drawn in the current
 * text colour. It is hidden from assistive technology: the text beside it, or
 * the `aria-label` on its button, carries the meaning.
 */
export function icon(name: IconName, extraClass?: string): SVGSVGElement {
  const parsed = new DOMParser().parseFromString(ICON_SVG[name], 'image/svg+xml');
  const svg = document.importNode(parsed.documentElement, true) as unknown as SVGSVGElement;
  svg.removeAttribute('width');
  svg.removeAttribute('height');
  svg.setAttribute('class', extraClass ? `icon ${extraClass}` : 'icon');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  return svg;
}

/** Replaces every `<span data-icon="name">` placeholder under `root` with its icon. */
export function hydrateIcons(root: ParentNode): void {
  for (const node of Array.from(root.querySelectorAll<HTMLElement>('[data-icon]'))) {
    const name = node.dataset.icon ?? '';
    if (isIconName(name)) node.replaceWith(icon(name));
  }
}
