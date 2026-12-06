import { notFound, proxy } from "../../../server/proxy";

// Aircraft near DCA from adsb.fi: /api/adsb/v2/lat/<lat>/lon/<lon>/dist/<nm>
const PATH = /^v2\/lat\/(-?\d{1,2}(?:\.\d+)?)\/lon\/(-?\d{1,3}(?:\.\d+)?)\/dist\/(\d{1,2})$/;

export const onRequestGet: PagesFunction = async ({ params }) => {
  const path = [params.path].flat().join("/");
  const m = PATH.exec(path);
  if (!m) return notFound();
  const [lat, lon, dist] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // Only the area around DCA, and no more than 25 nm, so this cannot be used to scan the world.
  if (Math.abs(lat - 38.85) > 1 || Math.abs(lon + 77.04) > 1 || dist > 25) return notFound();
  return proxy(`https://opendata.adsb.fi/api/${path}`, 4);
};
