import { cachedProxy, notFound } from "../../../server/proxy";

// Aircraft near DCA from adsb.lol: /api/adsb/v2/lat/<lat>/lon/<lon>/dist/<nm>. (adsb.fi, the first choice, refuses requests
// from Cloudflare's network with a 403 bot challenge; adsb.lol serves the same readsb format.)
const PATH = /^v2\/lat\/(-?\d{1,2}(?:\.\d+)?)\/lon\/(-?\d{1,3}(?:\.\d+)?)\/dist\/(\d{1,2})$/;

interface Env {
  /** Where the aircraft relay lives (e.g. https://dca-adsb-relay.vercel.app), and the secret it expects. Optional: without them
   *  the function calls adsb.lol directly, which works until adsb.lol throttles Cloudflare's addresses. */
  ADSB_RELAY_URL?: string;
  ADSB_RELAY_KEY?: string;
}

export const onRequestGet: PagesFunction<Env> = async ({ params, request, waitUntil, env }) => {
  const path = [params.path].flat().join("/");
  const m = PATH.exec(path);
  if (!m) return notFound();
  const [lat, lon, dist] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // Only the area around DCA, and no more than 25 nm, so this cannot be used to scan the world.
  if (Math.abs(lat - 38.85) > 1 || Math.abs(lon + 77.04) > 1 || dist > 25) return notFound();
  // Aircraft move fast, so the answer is kept for only 2 s (the source itself refreshes about every 1.6 s) and the browser is not
  // allowed to reuse it; all visitors still share one upstream request per 2 s. If the source refuses, the last answer is kept
  // for up to 90 s.
  const options = { freshSeconds: 2, staleSeconds: 90, backoffSeconds: 20, browserSeconds: 0 };
  if (env.ADSB_RELAY_URL && env.ADSB_RELAY_KEY) {
    // `t` changes every 2 s, so the relay's own edge cache treats each 2 s window as a new request and cannot hand back an older answer.
    const window = Math.floor(Date.now() / 2000);
    const relay = `${env.ADSB_RELAY_URL.replace(/\/$/, "")}/api/adsb?lat=${m[1]}&lon=${m[2]}&dist=${m[3]}&t=${window}`;
    return cachedProxy({ request, waitUntil }, relay, { ...options, headers: { "x-relay-key": env.ADSB_RELAY_KEY } });
  }
  return cachedProxy({ request, waitUntil }, `https://api.adsb.lol/v2/point/${m[1]}/${m[2]}/${m[3]}`, options);
};
