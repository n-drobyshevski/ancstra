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
are drawn as one.

Rejected: coordinates on `events`. The same village would be placed again for
every event, and a GEDCOM import would add more to place.

### MapLibre GL and OpenFreeMap

`maplibre-gl` is used directly, without a React wrapper. The background is
OpenFreeMap's "positron" style: OpenStreetMap data, no key, commercial use
allowed, no uptime promise. `NEXT_PUBLIC_MAP_STYLE` switches to another provider
or a self-hosted copy. If the background or WebGL 2 is missing, the list beside
the map still works.

The map is light in the dark theme too. Its container has the class `light`,
which gives everything inside it the light tokens.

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

`tree:view` shows the map. `event:edit` places pins.

## Consequences

- Old names (Вильна, Менск) are found only if GeoNames lists them as alternate
  names, and old borders don't match today's regions. Those places need a person.
  The World Historical Gazetteer could be a second source later.
- A pin set by one editor reaches others when they next open the page.
- Renaming a place in an event leaves the old text's pin behind, unused.
