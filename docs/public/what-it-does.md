# What the Duluth temperature map does

**TL;DR.** This is one web page. It shows a 3D map of the land around Duluth, Minnesota, and pins the latest temperature from public weather stations onto it. Each pin sits at the station's real position, coloured from blue (cold) to red (hot), so you can see at a glance whether it is colder by the lake or up the hill. The page reports measurements, not forecasts, and it labels every estimate. A second switch, Property, colours buildings by public property records. It shows the project's reading of the records, not an official list.

Last updated 2026-11-30

Related pages: [How we built it](how-we-built-it.md) · [The Claude Code setup behind it](claude-code-setup.md) · [Back to the README](../../README.md)

## Why it exists

Duluth climbs about 250 metres from the Lake Superior shore in under three kilometres, and the lake cools the shore in summer and warms it in winter. One "temperature in Duluth" hides that.

## What you can do

- **Look at the land in 3D.** Drag to turn the map and scroll to zoom. A slider stretches the land's height from 1 to 10 times.
- **See every station at once.** Each station is a pin at its GPS position (GPS, the Global Positioning System, gives a latitude and longitude). The pin is the temperature, coloured by value. Click it for the time, the height and a link to the source. An underlined value is a government station, a plain value a private one, and `≈` marks a water temperature.
- **Ask about a spot with no station.** Click bare ground. A weather model gives an estimate there, beside the three nearest real measurements.
- **Change the look.** The menu button opens the settings: °F or °C, light or dark, and layer switches. A top bar names the coldest and warmest reading. Snow, rain and fog are simulated.
- **See the land use.** Laser height scans (lidar, a survey from an aircraft) say where trees stand and how tall they are. The page plants simulated trees from that map. Highways, railroads, bridges, airports (from OpenStreetMap, a public map database) and buildings (plain boxes with estimated heights) are drawn too.
- **See where you are.** A "My location" button shows a blue dot and the nearest reading, if you allow it. Your position is not sent or saved.
- **Read instead of orbit.** A table lists every reading, and a Sources list shows each feed.

### Areas

The Areas switch draws 84 named areas: 31 official Duluth neighborhoods, 15 unofficial districts, 9 neighborhoods of Superior, Wisconsin, and 29 towns and townships. Each is shaded with the average of its readings. An area with no station shows an estimate, written with a `~` (for example `~41°`).

## The Property layer

The Property switch colours buildings by public records of about 68,000 lots (a lot is one piece of land with its own county number). A lot with no building gets a small marker in some views. There are five views, and a click on a lot opens a record card.

- **Value.** The county's tax-roll value of each lot.
- **Rental.** Lots with an active city rental licence, about 3,800 of them.
- **Owner.** The county publishes no owner identifier, so the page groups lots by the mailing address the county has on record. A ranking lists the largest holders of licensed rentals, by lots, units or value.
- **Status.** One status per lot: demolished, condemned, vacant, county-held, rental, homestead or unknown. The first rule that matches wins. On 2026-11-30 the counts were 523 demolished, 51 condemned, 33 vacant and 3,703 county-held. Most lots are homestead (about 33,000) or unknown (about 27,000).
- **Licensed premises** (places with a liquor licence). The city council's liquor licence list, put on lots where a match is found: 91 of 176 licences. The page lists the ones it could not place.

A change feed compares each new table with the last one and lists lots that changed. Its first real comparisons come with a refresh on or after 2026-12-07, because same-day captures are not compared. While the layer is on, the page hides flags, labels and trees, so the buildings show.

**Where the records come from.** They are public records of St. Louis County and the City of Duluth, and they are not stored in the repository. A daily job fetches a source again only when its copy is 7 days old, and the site is built from the saved copy. The maintainer's reason: a courtesy to the public data sources, not a copy of their data. If a copy is past its date, the panel says so.

## Two examples, start to finish

**Temperature.** Say you wonder whether it is colder up the hill than by the lake. You click a pin near the water, then one high on the hill, and compare the cards. A click on bare ground halfway up gives a labelled model estimate. You now hold two measurements and one labelled guess.

**Property.** Say you wonder who holds the most licensed rentals. You switch Property on, choose Owner, and rank by lots. Each row is a group of lots that share a mailing address, with its count.

## How the page treats the numbers

- **Old readings fade.** A reading over 90 minutes old is dimmed. One over 24 hours old is left out and counted.
- **Odd readings are flagged, not hidden.** A value gets a `?` and loses its colour when it is far from its nearest neighbours. A marked station counts toward no average or estimate.
- **One station, one pin.** If two feeds report the same station, one pin lists both readings. A feed that is down says so in the Sources list.

## What it does not do

- **It is not a forecast.** It shows recent readings.
- **Citizen readings are unverified.** A sensor on a sunny wall reads high.
- **An estimate is not a measurement.** The click-anywhere number, the `~` area values and the shading outside the areas come from a weather model or a weighted average.
- **Some networks are missing.** Tempest, Weather Underground, PurpleAir, Netatmo and Synoptic need a private key, which a public page cannot keep secret.
- **A property status is not an official designation.** It is the project's reading of public records. "Condemned" means the latest city inspection result on record is a placard.
- **It shows only public records.** That includes the taxpayer names the county publishes. It shows no capacity rating for a licensed premises, because none is published.
- **Owner groups are a rule, not an identity.** One real owner can appear as several groups, and unrelated parties who share a mailing address fall into one.
- **Property records are not live.** They are refreshed about weekly.
- **The terrain is coarse.** One pixel covers about 50 metres. Building sizes are mostly estimates.
- **The towns around Duluth are one area each.** They have no public neighborhood outlines. Unofficial district outlines follow street crossings: a believable reading, not a survey.
- **Phone speed is unmeasured.**
- **There is no server behind it.** Your browser asks each feed. Only your unit, theme and height choices are saved.

For where the data comes from, see the table in the [README](../../README.md). For how the page was made, read [How we built it](how-we-built-it.md).
