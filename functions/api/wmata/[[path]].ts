import { cachedProxy, notFound } from "../../../server/proxy";

interface Env {
  /** WMATA API key, set as a secret in Cloudflare so it never reaches the browser. */
  WMATA_KEY: string;
}

// Next trains at Reagan National (station C10): /api/wmata/StationPrediction.svc/json/GetPrediction/C10
const ALLOWED = "StationPrediction.svc/json/GetPrediction/C10";

export const onRequestGet: PagesFunction<Env> = async ({ params, env, request, waitUntil }) => {
  const path = [params.path].flat().join("/");
  if (path !== ALLOWED) return notFound();
  if (!env.WMATA_KEY) return new Response("WMATA_KEY is not set", { status: 500 });
  return cachedProxy({ request, waitUntil }, `https://api.wmata.com/${ALLOWED}`, { freshSeconds: 15, staleSeconds: 300, backoffSeconds: 15, headers: { api_key: env.WMATA_KEY } });
};
