import { cachedProxy, notFound } from "../../../server/proxy";

// The KDCA METAR from aviationweather.gov: /api/wx/metar. The request is fixed here; nothing from the client is passed on.
export const onRequestGet: PagesFunction = async ({ params, request, waitUntil }) => {
  if ([params.path].flat().join("/") !== "metar") return notFound();
  return cachedProxy({ request, waitUntil }, "https://aviationweather.gov/api/data/metar?ids=KDCA&format=json", { freshSeconds: 120, staleSeconds: 3600, backoffSeconds: 30 });
};
