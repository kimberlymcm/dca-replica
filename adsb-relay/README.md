# Aircraft relay

A one-function Vercel project: `api/adsb.ts` fetches aircraft near DCA from adsb.lol and hands them to the site's Cloudflare
function, because adsb.lol rate-limits Cloudflare's shared addresses. Set `RELAY_KEY` in Vercel to a long random secret, and the
same value as `ADSB_RELAY_KEY` (with the relay's address as `ADSB_RELAY_URL`) on the Cloudflare Pages project.
