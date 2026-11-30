# What the Duluth temperature map does

**TL;DR.** This is one web page. It shows a 3D map of the land around Duluth, Minnesota, and pins the latest temperature from public weather stations onto it. Each pin sits at the station's real position, coloured from blue (cold) to red (hot), so you can see at a glance whether it is colder by the lake or up the hill. The page reports measurements, not forecasts, and it labels every estimate.

Last updated 2026-11-30

Related pages: [How we built it](how-we-built-it.md) · [The Claude Code setup behind it](claude-code-setup.md) · [Back to the README](../../README.md)

## Why it exists

Duluth climbs about 250 metres from the Lake Superior shore in under three kilometres, and the lake keeps the shore cooler in summer and milder in winter. One "temperature in Duluth" hides that, so this page shows every reading it can find.

## What you can do

- **Look at the land in 3D.** Drag to turn the map and scroll to zoom. A slider stretches the land's height from 1 to 10 times.
- **See every station at once.** Each station is a pin at its GPS position (GPS, the Global Positioning System, gives a latitude and longitude). The pin is the temperature, coloured by value. Stations reach about 60 kilometres out. An underlined value is a government station, a plain value is a private one, and `≈` marks a water temperature.
- **Read the details.** Click a pin for its reading, the time, its coordinates, its height and a link to the source.
- **Ask about a spot with no station.** Click bare ground. A weather model gives an estimate there, beside the three nearest real measurements.
- **See the coldest and warmest.** A bar at the top names the lowest and highest reading and where each is, for the central map and measured readings only.
- **Change the look.** The menu button opens the settings: °F or °C, light or dark, and layer switches. Snow, rain and fog are simulated.
- **See the land use.** Laser height scans (lidar, a survey from an aircraft) say where trees stand and how tall they are. The page itself plants simulated trees from that map, up to about 295,000 at once. A fixed rule means the same patch always grows the same tree. Close up, one tree stands for a patch about 13 metres wide. No tree stands in a building or on airport pavement. Far away, the ground itself is drawn as forest. Highways, railroads, bridges and buildings (plain boxes with estimated heights) are drawn too.
- **See the airport.** Duluth International, Sky Harbor and Richard I. Bong airports come from OpenStreetMap (a public map database). Runways, taxiways and aprons follow the roads switch, and twelve modelled buildings follow the buildings switch. Sky Harbor's runway sits on a sand bank drawn by the page.
- **See where you are.** A "My location" button asks your device for its position. If you allow it, a blue dot and a card name your area and the nearest reading. Your position is not sent or saved.
- **Read instead of orbit.** A table lists every reading. A Sources list shows what each feed gave.

### Areas

The Areas switch draws 84 named areas: 31 official Duluth neighborhoods, 15 unofficial districts (the airport and 14 places such as Canal Park), 9 neighborhoods of Superior, Wisconsin, and 29 towns and townships.

- **Colour and flag.** Each area is shaded with the average of the readings inside it. Its flag carries the name; the average stands above the pole.
- **Estimates.** An area with no station inside shows an estimate, written with a `~` (for example `~41°`): the weighted average of the 4 nearest stations.
- **Wind.** The flag streams downwind and flaps harder in stronger wind.
- **Outside the areas.** The land beyond every area is shaded too, with no hard edge, from a weather model pulled toward nearby stations.
- **Close up.** Zoomed in, the light and dark of the treetops show through an area's colour. From the start view the colours are unchanged.

## One example, start to finish

Say you wonder whether it is colder up the hill than by the lake. You click a pin near the water, then a pin high on the hill, and compare the two cards. Then you click bare ground halfway up and get a labelled model estimate. You now hold two measurements and one labelled guess.

## How the page treats the numbers

- **Old readings fade.** A reading over 90 minutes old is dimmed. One over 24 hours old is left out and counted.
- **Odd readings are flagged, not hidden.** The page compares each station with up to eight fresh neighbours within 10 kilometres, and it needs at least three. A value gets a `?` and loses its colour when it is more than 10 °C from their middle value (the median), or more than 5 °C away with fewer than two neighbours within 3 °C. A marked station stays on the map but counts toward no average or estimate.
- **One station, one pin.** If two feeds report the same station, one pin lists both readings. A feed that is down says so in the Sources list.
- **Values appear as each feed answers.** The page does not wait for all five feeds. The status line says, for example, "82 live so far · still reading 2 feeds". A later refresh keeps the full picture on screen until the new one is complete.
- **Model requests stay inside a free daily limit.** The weather-model provider (Open-Meteo) allows 10,000 points a day. One open page asks for the wide grid every 90 minutes and the Model layer every 60 minutes, at most 8,488 points in 24 hours. A counter stops a refresh that would pass 9,000 points, and the page keeps the last field with its own time.
- **The station list updates weekly.** A scheduled job re-reads which stations exist. It refuses a list that lost over a fifth of a network's stations.

## What it does not do

- **It is not a forecast.** It shows what instruments read recently.
- **Citizen readings are unverified, and can lag.** A sensor on a sunny wall reads high.
- **An estimate is not a measurement.** The click-anywhere number, the Model layer, the `~` area values and the shading outside the areas come from a weather model or a weighted average, not a thermometer.
- **Some networks are missing.** Tempest, Weather Underground, PurpleAir, Netatmo and Synoptic need a private key, and a public page cannot keep one secret.
- **The terrain is coarse.** One pixel covers about 50 metres, so small bumps and narrow ravines do not show.
- **Airport building sizes are mostly estimates**, not surveyed.
- **The towns around Duluth are one area each.** Hermantown, Proctor, Cloquet and the others have no neighborhood outlines. Three searches found no public ones, the last reading all 1,195 items in two catalogues. One Wisconsin catalogue refused automated search and stays unsearched.
- **Unofficial district outlines are a believable reading, not a survey.** They follow street crossings, because no public boundary exists. Confidence is low for Goat Hill and Miller Creek.
- **The aerial photo is sharper inside the inner map than outside**, so a faint change in sharpness can show at the edge. In the Snow effect, the thin wall at that edge takes no snow.
- **Phone speed was not measured.** Checks ran in a desktop browser at phone size and in a phone simulator. The maintainer confirmed on their own phone that trees show.
- **The model-request counter belongs to one browser tab.** A reload starts it again.
- **There is no server behind it.** Your browser asks each feed directly. Only your unit, theme and height choices are saved, in your own browser.

For where the data comes from, see the table in the [README](../../README.md). For how the page was made, read [How we built it](how-we-built-it.md).
