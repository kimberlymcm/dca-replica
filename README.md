# Tiny DCA

A small, live, illustrated model of Ronald Reagan Washington National Airport (DCA), in the spirit of
[Tiny SFO](https://tinysfo.com). Aircraft, trains and weather are live; the map is drawn from OpenStreetMap data.

- **Aircraft:** live ADS-B positions from [adsb.lol](https://adsb.lol), snapped to the real runways, taxiways and stands.
  Parked planes sit nose-in at their stands. Click a plane for its airline, type, tail number, status and route.
  Only aircraft with their transponder on appear, so some gates are empty.
- **Metro:** next trains at the Reagan National station from the WMATA API.
- **Weather:** the KDCA METAR from aviationweather.gov, in plain English.
- **Look:** flat-colour map and 3D buildings, tinted for the time of day (warm at golden hour, deep blue at night).
  Aircraft are 3D models built in code with [three.js](https://threejs.org): each type has its real length, span and layout
  (rear engines and T-tails on CRJs, turboprops, wide-bodies, business jets, helicopters), they wear their airline's colours,
  rise above their shadows as they climb, and show red/green wingtip lights and a white strobe after dark.

## Run it

```sh
npm install
cp .env.example .env        # then put your WMATA API key after WMATA_KEY=
npm run dev
```

A free WMATA key is available at <https://developer.wmata.com>. Without one, everything works except the Metro panel.

Handy URL options in development: `?lat=&lon=&zoom=&pitch=` (start somewhere else), `?time=22:30` (preview a time of day),
`?debug=1` (show raw reported aircraft positions), `?style=satellite` or `?style=map` (other bases). The dev server
also serves `/model.html`, which shows the aircraft models side by side.

## Data

`public/airport.geojson` and `public/surroundings.geojson` are saved OpenStreetMap extracts, so the site never calls
Overpass at runtime. Refresh them with `npm run fetch-airport` and `npm run fetch-surroundings`.

`npm run screenshot -- out.png [zoomSteps]` takes a screenshot of the running dev server in headless Chromium
(`CLIP=x,y,w,h` and `DPR=2` crop and sharpen; `URL=` picks another page).

## Deploy (Cloudflare Pages)

Live at <https://dca-replica.pages.dev>. Every push to `main` builds and deploys it through
`.github/workflows/deploy.yml`; pull requests only build and type-check.

The aircraft come from adsb.lol and adsb.fi, which throttle the shared addresses Cloudflare's servers use, so the aircraft
function asks a small relay (`adsb-relay/`, a one-function project on Vercel, address `dca-adsb-relay.vercel.app`) that goes
out from different addresses and tries the two sources in turn. The Cloudflare function finds the relay through the secrets
`ADSB_RELAY_URL` and `ADSB_RELAY_KEY` (the relay checks the same key as `RELAY_KEY`); without them it calls adsb.lol directly.
The airport broadcast (ATIS) is fetched by the browser straight from atis.info, which allows that.

The browser can't call adsb.lol or aviationweather.gov directly (no CORS headers), and the WMATA key must stay secret, so
three small functions in `functions/api/` proxy those requests. Each allows one kind of request only and caches the answer
at the edge. `npm run dev` does the same job with a Vite proxy.

One-time setup, if you are recreating this elsewhere:

```sh
npx wrangler login
npx wrangler pages project create dca-replica --production-branch main
npx wrangler pages secret put WMATA_KEY --project-name dca-replica
```

then add two GitHub repository secrets, `CLOUDFLARE_API_TOKEN` (a token with *Account > Cloudflare Pages > Edit*) and
`CLOUDFLARE_ACCOUNT_ID`. To deploy by hand instead: `npm run build && npx wrangler pages deploy dist --project-name dca-replica`.

Test the production setup locally with `npx wrangler pages dev dist`; it reads the key from `.dev.vars` (copy the
`WMATA_KEY` line from `.env`).

## Credits and terms

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL). Aircraft from adsb.lol (open data). Weather from
aviationweather.gov. Routes from [adsbdb](https://www.adsbdb.com) (looked up by callsign, so they can be out of date).
Metro data from WMATA. DCA's flight board (which airport each aircraft came from or goes to next) is from [AeroDataBox](https://aerodatabox.com) via RapidAPI, fetched server-side every 4 hours to stay inside the free plan (set `AERODATABOX_KEY` as a Pages secret; optional `SCHEDULE_KV` namespace shares it across locations). The `?style=satellite` option uses Esri World Imagery and `?style=map` uses OpenStreetMap's tile
server; both are disabled in production because their terms don't suit a public site.

Tiny DCA is an independent project inspired by Tiny SFO. It uses none of its code or art.
