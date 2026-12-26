# ADR-025: Map View

**Status:** Accepted
**Date:** 2026-12-26

## Context

Events carry a place as free text ("д. Осиновка, Борисовский уезд, Минская
губерния"). Nothing in the app said where that is, so nobody could see how a
family moved. Drawing it needs a map library, a background map, and a way to
turn place texts into coordinates.

## Decision

### Pins are a layer of their own

`place_locations` maps a normalized place text (`apps/web/lib/map/place-key.ts`)
to coordinates. All events with that text share the pin. Placing, moving or
removing a pin never changes an event, so it isn't a tree edit: it doesn't go
through `lib/live/changed.ts` and expires no caches.

Two spellings of one town are two rows. Pins within about 100 m of each other
are drawn as one. When another pin is within a kilometre, the panel of a pin asks
whether it is the same place and can move this pin there. It only asks: two
churches of one town are that close too.

Rejected: coordinates on `events`. The same village would be placed again for
every event, and a GEDCOM import would add more to place.

### Areas

Many records name a district or a parish, not a village. Editors can outline an
area (`map_areas`): a name, one of the tree group colors, and 3 to 500 corners.
Its panel lists what happened inside. An area can stand for one place text; that
place is then drawn in the middle of the area, unless it has a pin of its own.
Areas follow the same rules as pins: no tree edit, no caches.

Rejected: ready-made historical borders. There is no free set that covers the
uezds and parishes of this region, and a wrong border looks like a fact.

### Colors for pins

Pins can be colored by event type, branch, tree group or surname
(`apps/web/lib/map/coloring.ts`). Several colors in one pin or cluster make a
ring with a share for each. The legend also filters.

- Branches are the lines of the four grandparents of one person, by default the
  home person of the tree.
- Event types, branches and surnames use at most four hues and a gray for the
  rest. More hues can't be told apart on a map, where any two can be neighbors.
  The four pass the checks for color blindness and for contrast with the land
  for every pair. Tree groups keep the colors they have on the canvas.
- The map opens colored by surname, which needs nothing set up. The browser
  remembers another choice, and the person the branches are seen from; a link
  that names colors wins (`apps/web/lib/map/color-choice.ts`).
- A color belongs to a category, so a filter never repaints what stays.
- Events of unconfirmed people (ADR-024) are pale with an edge in the full color,
  in pins and in the bars. An event counts as confirmed as soon as one of its
  people is. A switch leaves only the unconfirmed ones.
- Editors can join spellings of one surname (`surname_spellings`), which then
  share a color. The app puts similar ones first but joins nothing by itself:
  similar surnames are often different families. Names in the tree don't change.

### Years as bars

The strip under the map shows how many events each decade has, and is the filter
by year. It replaced a slider that didn't say where the events are.

### MapLibre GL and OpenFreeMap

`maplibre-gl` is used directly, without a React wrapper. The background is
OpenFreeMap's "positron" style: OpenStreetMap data, no key, commercial use
allowed, no uptime promise. `NEXT_PUBLIC_MAP_STYLE` switches to another provider
or a self-hosted copy. If the background or WebGL 2 is missing, the list beside
the map still works.

The map follows the theme of the app. It was light in both at first, and a
bright panel in a dark page was tiring. `lib/map/basemap.ts` has the background's
colors for each theme and puts them into the style before it is drawn. When the
theme changes, the same map is repainted, so the view and the tiles stay. The
dark land is a step lighter than the page and its names stop short of white.
Pins have their own values in the dark theme (`--map-1` to `--map-4` in
`globals.css`), checked against the dark land.

Another provider's style isn't recolored, so it must be light. The map and the
strip under it then keep the class `always-light`, which gives them the light
tokens. It isn't called `light` because React Flow puts that class on every canvas.

Roads show only from zoom 12: today's motorways say nothing about 1890.

Names on the background map and the labels of its buttons follow the interface
language. OpenStreetMap has no Russian name for many small places; those keep
their local name. Pins always have the name the family wrote down.

### GeoNames for the lookup, and people for the doubt

With `GEONAMES_USERNAME` set, editors can look places up in GeoNames (CC BY 4.0,
results may be stored; the free account allows 10,000 credits a day and 1,000 an
hour). Without it, pins are placed by hand or by coordinates.

A match is saved by itself only when it leaves no doubt: the name is the same,
and either nothing else has it, or the regions in the text single it out, or it
is a city and its namesakes are tiny. Otherwise the editor chooses from up to
eight numbered candidates. Names repeat a lot here: Belarus alone has more than
thirty places called Осиновка.

Rejected: the public Nominatim server. Its
[usage policy](https://operations.osmfoundation.org/policies/nominatim/) allows
one request a second for the whole application and no autocomplete, restricts use
through AI coding tools, and wants the developer to decide on it deliberately. The public Photon server is for tests and demos.

### Privacy

- Only the settlement's name and the country go to GeoNames, from the server.
  Streets, houses, people and dates don't.
- Background tiles load from OpenFreeMap in the reader's browser, so it sees
  their IP address and the area they look at.
- Viewers get no events of people who may be living (ADR-009). A wedding with
  one such partner is left out too.
- Unconfirmed people without a link to the family are left out for everyone
  (ADR-024).

### Permissions

`tree:view` shows the map. `event:edit` places pins and outlines areas.

### Connector

Claude can read the map (`get_map`), look places up (`look_up_places`), place
pins (`set_map_pins`) and outline areas (`save_map_area`, `delete_map_area`).
The tools that write need the `tree:edit` scope (ADR-021) and the family role.
A pin isn't a tree edit, but everyone in the family sees it.

`set_map_pins` doesn't move a pin that exists unless it gets `move_existing`.
`get_map` leaves out places known only from people who may be living, so Claude
can't see every pin, and once overwrote two of them.

## Consequences

- Old names (Вильна, Менск) are found only if GeoNames lists them as alternate
  names, and old borders don't match today's regions. Those places need a person.
  The World Historical Gazetteer could be a second source later.
- A pin set by one editor reaches others when they next open the page.
- Renaming a place in an event leaves the old text's pin behind, unused.
