# What the Duluth temperature map does

**TL;DR.** This is one web page. It shows a 3D map of the land around Duluth, Minnesota, and pins the latest temperature from public weather stations onto that land. Each pin sits at the station's real position, and its colour runs from blue (cold) to red (hot). You can see at a glance whether it is colder by the lake or up the hill. The page reports measurements, not forecasts, and it labels any number that is a model estimate.

Last updated 2026-11-28

Related pages: [How we built it](how-we-built-it.md) · [The Claude Code setup behind it](claude-code-setup.md) · [Back to the README](../../README.md)

## Why it exists

Duluth sits on a steep hill beside Lake Superior. The ground climbs about 250 metres from the shore to the top of the hill in under three kilometres. The lake keeps the shore cooler in summer and milder in winter. A single "temperature in Duluth" hides all of that. This page shows every reading it can find, and where each one was taken.

## What you can do

- **Look at the land in 3D.** Drag to turn the map. Scroll to zoom in and out.
- **See every station at once.** Each station is a pin placed at its GPS position. GPS stands for Global Positioning System, the satellite system that gives a latitude and longitude. A pin here is simply the temperature itself, printed in bold at that position. Its colour follows the temperature, from blue for cold to red for hot. Where pins would overlap, some hide until you zoom in; the table still lists every reading.
- **Tell the kinds of station apart.** An underlined value marks a station run by a government agency. A plain value marks a privately owned station, such as a weather kit in someone's backyard. A value that starts with a wave-like mark (`≈`) shows a water temperature, not an air temperature.
- **Read the details.** Click a pin to open a card. It shows the reading, when it was taken, the GPS coordinates, the station's height above sea level as its source reports it, the height of the ground on the page's own map, and a link back to the place the number came from. If the station reports wind, the card also says it in words, such as "Wind: 13 mph from the north-west, gusts 20 mph (moderate breeze)". The table of readings and the table of neighborhoods have a Wind column too.
- **Ask about a spot with no station.** Click bare ground. The page asks a weather model for an estimate at that exact point. It shows the three nearest real measurements next to it, so you can compare.
- **See the coldest and warmest.** A bar at the top shows the lowest and highest reading and the place each is in. Press one to show that station on the map.
- **Switch units and theme.** The menu button opens the settings panel. Two switches there pick °F or °C, and a light or dark look. The page starts in °F and light, and remembers both in your own browser.
- **Read the key.** Under the switches, a colour bar shows the scale from cold to warm, with marks at the coldest and warmest readings. A short key explains the styles of the numbers on the map.
- **Try simulated weather.** Snow, rain and fog each have four settings: Off, Min, Med and Max. They change the look of the map only; they are not the real weather and are not remembered.
- **Change the view.** You can hide the agency, citizen or water pins. A slider stretches the height of the land. An optional layer colours the ground by the weather model's estimate. It is off until you switch it on.
- **See the forest.** Where laser height scans of the ground say there are trees (USGS 3DEP lidar, a survey that measures the land and treetops from an aircraft), the ground itself is drawn as forest, with treetops lit from one side, ragged edges and short shadows. Close to you, single tree shapes stand on top of it. A "Tree cover" switch turns both off.
- **See the neighborhoods.** Each Duluth neighborhood is shaded with the colour of the average of the readings inside it, and a faint grey when it has none. Each neighborhood has a flag on a pole showing its name and that average. The flag streams downwind and flaps harder as the wind measured near it gets stronger, and hangs lower when the air is calm. A few home stations give a made-up position, such as the centre of Duluth, because their owners never set one. The page spots these, draws them with a dashed frame, and leaves them out of the neighborhood averages, so they cannot colour the wrong neighborhood.
- **See the roads, railroads and bridges.** Highways are pale bands with dark edges and railroads are dark bands with cross ties, so the two differ by pattern, not only by colour. The bridges over the harbour stand up on piers, and the five famous ones (the Aerial Lift, Blatnik, Bong, Oliver and Grassy Point bridges) are drawn as small models of their real shapes; a "Roads and rail" switch turns them all off.
- **See the buildings.** Every building in a public map dataset for Duluth and Superior is drawn as a plain box in a muted roof and wall colour, and the tall ones stand out downtown and along the harbour. The heights are estimates, not surveys, and the boxes are stretched upward less than the hills so a tower does not become a needle; a "Buildings" switch turns them off.
- **See where you are.** A round "My location" button under the compass asks your device for its position. If you allow it, a blue dot and a ring (as wide as the device's accuracy) appear on the map, and a card says which neighborhood or town you are in, how high the ground is there, and which reading is nearest. "Nearest" counts height as well as distance: 100 m of height counts like 2 km of distance, because on Duluth's steep hillside a station far above you is often in different weather than one beside you. Your position stays inside the page: it is not sent anywhere, put in a link or saved, and tapping the button again (or the card's close button) stops it. If your phone refuses without ever asking (for example because Location Services is off for Safari), the card says so and lists the settings to check.
- **Read instead of orbit.** A table lists every reading for people who prefer text.
- **Check the sources.** A Sources list in the settings panel lists each data feed. For each one it shows how many readings it returned, how many stations had no temperature, how many could not be reached, and how many were too old to use.

## One example, start to finish

Say you are wondering whether it is colder up the hill than down by the lake.

1. You open the page. The land appears in 3D, with the lake on one side and the hill rising on the other. Pins are scattered across it.
2. You turn the map until you can see both the shoreline and the ridge. The pin colours already hint at a difference, because colour follows temperature.
3. You click a pin near the water. A card opens. It names the station, shows its temperature and the time of the reading, and gives its GPS coordinates and height. You note its height.
4. You click a pin high on the hill. You compare its card with the first one: the temperature, the height, and the time each was measured.
5. You wonder about a spot halfway up where there is no pin. You click the bare ground. The page shows a model estimate for that point, clearly labelled as an estimate, plus the three nearest real stations.

You now have two real measurements and one labelled guess, each with its position. That is enough to answer the question for that moment.

## How the page treats the numbers

- **Old readings fade.** A label whose reading is older than 90 minutes is drawn dimmed. A reading older than 24 hours is left out and counted.
- **Odd readings are flagged, not hidden.** The page compares each station with up to eight fresh neighbours within 10 kilometres. It needs at least three of them. If the station differs by more than 10 degrees Celsius from their middle value (the median), its value gets a `?` and loses its colour. It gets the same treatment when it differs by more than 5 degrees and fewer than two of those neighbours read within 3 degrees of it, because a station that stands alone like that is probably faulty. A station on one side of a real cold shore breeze has neighbours that agree with it, so it keeps its colour. It stays on the map but does not affect the colour scale or the low and high figures.
- **One station, one pin.** If two feeds report the same physical station, the page shows one pin that lists both readings.
- **Failures are visible.** A feed that is down says so in the Sources list. It never looks like a feed that found nothing.

## What it does not do

- **It is not a forecast.** It shows what instruments read recently. It does not say what will happen next.
- **Citizen readings are unverified.** Nobody checks a backyard sensor. One on a sunny wall reads high.
- **An estimate is not a measurement.** The click-anywhere number comes from a weather model. It is a good guess, not a thermometer.
- **Some networks are missing.** Tempest, Weather Underground, PurpleAir, Netatmo and Synoptic refuse requests that do not carry a private key. A public page cannot keep a key secret, so these are left out. The README links to the open decision about them.
- **Readings can lag.** Each station reports on its own schedule, so the newest number may be older than you expect. Check the time on the card.
- **The terrain is coarse.** One pixel of the elevation map covers about 50 metres on the ground. Small bumps and narrow ravines do not show.
- **There is no server behind it.** Your browser asks each feed directly, and the site keeps no database. The only things saved are your choices of unit, theme and land height, in your own browser. If a feed is down when you visit, you see it listed as failed.

For where the data comes from, see the table in the [README](../../README.md). For how the page was made, read [How we built it](how-we-built-it.md).
