# Tiny DCA

A small, live, illustrated model of Ronald Reagan Washington National Airport (DCA), in the spirit of
[Tiny SFO](https://tinysfo.com). Aircraft, trains and weather are live; the map is drawn from OpenStreetMap data.

- **Aircraft:** live ADS-B positions from [adsb.lol](https://adsb.lol), snapped to the real runways, taxiways and stands.
  Parked planes sit nose-in at their stands. Click a plane for its airline, type, tail number, status and route.
  Only aircraft with their transponder on appear, so some gates are empty.
- **Metro:** next trains at the Reagan National station from the WMATA API.
- **Weather:** the KDCA METAR from aviationweather.gov, in plain English.
- **Look:** flat-colour map, 3D buildings, a cloud bank around the airport, and day/night lighting.

## Run it

```sh
npm install
cp .env.example .env        # then put your WMATA API key after WMATA_KEY=
npm run dev
```

A free WMATA key is available at <https://developer.wmata.com>. Without one, everything works except the Metro panel.

Handy URL options in development: `?lat=&lon=&zoom=&pitch=` (start somewhere else), `?time=22:30` (preview a time of day),
`?fog=0` (no cloud), `?debug=1` (show raw reported aircraft positions), `?style=satellite` or `?style=map` (other bases).

## Data

`public/airport.geojson` and `public/surroundings.geojson` are saved OpenStreetMap extracts, so the site never calls
Overpass at runtime. Refresh them with `npm run fetch-airport` and `npm run fetch-surroundings`.

`npm run screenshot -- out.png [zoomSteps]` takes a screenshot of the running dev server in headless Chromium
(`CLIP=x,y,w,h` and `DPR=2` crop and sharpen; `URL=` picks another page).

## Deploy (Cloudflare Pages)

Live at <https://dca-replica.pages.dev>. Deploys are manual for now (the commands below); connecting the GitHub repo in the
Cloudflare dashboard would make every push deploy automatically.

The browser can't call adsb.lol or aviationweather.gov directly (no CORS headers), and the WMATA key must stay secret, so
three small functions in `functions/api/` proxy those requests. Each allows one kind of request only and caches the answer
at the edge. `npm run dev` does the same job with a Vite proxy.

```sh
npm run build
npx wrangler login
npx wrangler pages deploy dist --project-name dca-replica
npx wrangler pages secret put WMATA_KEY --project-name dca-replica
```

Test the production setup locally with `npx wrangler pages dev dist`; it reads the key from `.dev.vars` (copy the
`WMATA_KEY` line from `.env`).

## Credits and terms

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL). Aircraft from adsb.lol (open data). Weather from
aviationweather.gov. Routes from [adsbdb](https://www.adsbdb.com) (looked up by callsign, so they can be out of date).
Metro data from WMATA. The `?style=satellite` option uses Esri World Imagery and `?style=map` uses OpenStreetMap's tile
server; both are disabled in production because their terms don't suit a public site.

Tiny DCA is an independent project inspired by Tiny SFO. It uses none of its code or art.
