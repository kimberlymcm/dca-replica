import { notFound, proxy } from "../../../server/proxy";

// The KDCA METAR from aviationweather.gov: /api/wx/metar. The request is fixed here; nothing from the client is passed on.
export const onRequestGet: PagesFunction = async ({ params }) => {
  if ([params.path].flat().join("/") !== "metar") return notFound();
  return proxy("https://aviationweather.gov/api/data/metar?ids=KDCA&format=json", 120);
};
