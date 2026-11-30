# What the Duluth temperature map does

**TL;DR.** This is one web page. It shows a 3D map of the land around Duluth, Minnesota, and pins the latest temperature from public weather stations onto it. Each pin sits at the station's real position, coloured from blue (cold) to red (hot), so you can see at a glance whether it is colder by the lake or up the hill. The page reports measurements, not forecasts, and it labels every estimate.

Last updated 2026-11-29

Related pages: [How we built it](how-we-built-it.md) · [The Claude Code setup behind it](claude-code-setup.md) · [Back to the README](../../README.md)

## Why it exists

Duluth sits on a steep hill beside Lake Superior. The ground climbs about 250 metres from the shore in under three kilometres, and the lake keeps the shore cooler in summer and milder in winter. One "temperature in Duluth" hides that, so this page shows every reading it can find.

## What you can do

- **Look at the land in 3D.** Drag to turn the map and scroll to zoom. A slider stretches the land's height from 1 to 10 times.
- **See every station at once.** Each station is a pin at its GPS position (GPS, the Global Positioning System, gives a latitude and longitude). The pin is the temperature, printed in bold and coloured by value. Stations reach about 60 kilometres out. Where pins overlap, some hide until you zoom in. An underlined value is a government station, a plain value is a private one, and `≈` marks a water temperature.
- **Read the details.** Click a pin for its reading, the time, its coordinates, its height and a link to the source. Wind, if reported, is in words: "Wind: 13 mph from the north-west, gusts 20 mph (moderate breeze)".
- **Ask about a spot with no station.** Click bare ground. A weather model gives an estimate there, beside the three nearest real measurements.
- **See the coldest and warmest.** A bar at the top names the lowest and highest reading and where each is. They cover the central map only and use measured readings only.
- **Change the look.** The menu button opens the settings: °F or °C, a light or dark theme, a colour key and layer switches. Snow, rain and fog are simulated.
- **See the land use.** Laser height scans (lidar, a survey from an aircraft) say where trees stand, so the ground is drawn as forest. Highways, railroads and bridges are drawn. Every building in a public map dataset is a plain box with an estimated height.
- **See the airport.** Duluth International, Sky Harbor and Richard I. Bong airports come from OpenStreetMap (a public map database). Runways, taxiways and aprons follow the roads switch. Twelve modelled Duluth International buildings, such as the terminal and hangars, follow the buildings switch.
- **See where you are.** A "My location" button asks your device for its position. If you allow it, a blue dot and a card appear, naming your area and the nearest reading. "Nearest" counts height too: 100 metres of height counts like 2 kilometres. Your position is not sent or saved. If a phone refuses without asking, the card says so, shows the browser's own error text and names the phone's location switch.
- **Read instead of orbit.** A table lists every reading. A Sources list shows what each feed gave.

### Areas

The Areas switch draws 84 named areas: the 31 official Duluth neighborhoods, 15 unofficial districts (the airport and 14 places such as Canal Park), the 9 neighborhoods of Superior, Wisconsin, and 29 towns and townships. Unofficial districts have no public boundary, so their outlines are drawn between real street crossings.

- **Colour and flag.** Each area is shaded with the average of the readings inside it. Its flag carries only the name; the average stands above the pole. With Areas on, no individual station value draws except the one you selected.
- **Estimates.** An area with no station inside shows an estimate, written with a `~` (for example `~41°`) and marked "estimate" in the table: the weighted average of the 4 nearest stations, with height difference counting double.
- **Wind.** The flag streams downwind and flaps harder in stronger wind. An area with no wind station inside uses stations within 15 kilometres, then the weather model's wind, then the nearest stations at any distance.
- **Size and height.** A flag hides while its area is small on screen. Poles come in up to four heights so flags do not cut through each other, and each rises over the hills around it.
- **Outside the areas.** The land beyond every area is shaded too, with no hard edge. A weather model gives the shape, and stations within about 18 kilometres pull it toward their readings. It fades toward the rim of the map.

## One example, start to finish

Say you wonder whether it is colder up the hill than by the lake.

1. You open the page and turn the map until you see both the shoreline and the ridge. The colours already hint at a difference.
2. You click a pin near the water. A card gives its temperature, the time, its coordinates and its height.
3. You click a pin high on the hill and compare the two cards.
4. You click bare ground halfway up. The page shows a labelled model estimate plus the three nearest real stations.

You now hold two measurements and one labelled guess, each with its position.

## How the page treats the numbers

- **Old readings fade.** A reading over 90 minutes old is dimmed. One over 24 hours old is left out and counted.
- **Odd readings are flagged, not hidden.** The page compares each station with up to eight fresh neighbours within 10 kilometres, and it needs at least three. A value gets a `?` and loses its colour when it is more than 10 °C from the neighbours' middle value (the median). It also gets one when it is more than 5 °C away and fewer than two neighbours read within 3 °C of it: a lone, probably faulty station. A station at a real shore front keeps its colour, because its neighbours agree. A marked station stays on the map but counts toward no scale, average, estimate or low and high figure.
- **One station, one pin.** If two feeds report the same station, one pin lists both readings.
- **Failures are visible.** A feed that is down says so in the Sources list.

## What it does not do

- **It is not a forecast.** It shows what instruments read recently.
- **Citizen readings are unverified, and can lag.** A sensor on a sunny wall reads high. Check the time on the card.
- **An estimate is not a measurement.** The click-anywhere number, the `~` area values and the shading outside the areas come from a weather model or a weighted average, not a thermometer.
- **Some networks are missing.** Tempest, Weather Underground, PurpleAir, Netatmo and Synoptic need a private key, and a public page cannot keep one secret.
- **The terrain is coarse.** One pixel covers about 50 metres, so small bumps and narrow ravines do not show.
- **There is no server behind it.** Your browser asks each feed directly. Only your unit, theme and height choices are saved, in your own browser.

For where the data comes from, see the table in the [README](../../README.md). For how the page was made, read [How we built it](how-we-built-it.md).
