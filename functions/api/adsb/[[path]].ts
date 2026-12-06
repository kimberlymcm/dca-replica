import { cachedProxy, notFound } from "../../../server/proxy";

// Aircraft near DCA from adsb.lol: /api/adsb/v2/lat/<lat>/lon/<lon>/dist/<nm>. (adsb.fi, the first choice, refuses requests
// from Cloudflare's network with a 403 bot challenge; adsb.lol serves the same readsb format.)
const PATH = /^v2\/lat\/(-?\d{1,2}(?:\.\d+)?)\/lon\/(-?\d{1,3}(?:\.\d+)?)\/dist\/(\d{1,2})$/;

export const onRequestGet: PagesFunction = async ({ params, request, waitUntil }) => {
  const path = [params.path].flat().join("/");
  const m = PATH.exec(path);
  if (!m) return notFound();
  const [lat, lon, dist] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // Only the area around DCA, and no more than 25 nm, so this cannot be used to scan the world.
  if (Math.abs(lat - 38.85) > 1 || Math.abs(lon + 77.04) > 1 || dist > 25) return notFound();
  // One upstream request every 8 s at most (all visitors share it); keep serving the last answer for up to 90 s if adsb.lol
  // refuses, which it does often for requests coming from Cloudflare's shared addresses.
  return cachedProxy({ request, waitUntil }, `https://api.adsb.lol/v2/point/${m[1]}/${m[2]}/${m[3]}`, { freshSeconds: 8, staleSeconds: 90, backoffSeconds: 20 });
};
