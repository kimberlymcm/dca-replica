// Reagan National Airport Metro station (WMATA code C10), served by the Blue and Yellow lines.
export const DCA_STATION = { code: "C10", lat: 38.85344, lon: -77.04396 };

export interface Arrival {
  line: string;
  destination: string;
  /** Minutes until arrival, or "ARR" / "BRD" when the train is at the platform. */
  min: string;
}

interface Prediction {
  Line: string;
  DestinationName: string;
  Min: string;
}

export const LINE_NAME: Record<string, string> = {
  BL: "Blue",
  YL: "Yellow",
  OR: "Orange",
  SV: "Silver",
  GR: "Green",
  RD: "Red",
};

// Next trains at the station from the WMATA API (via the /api/wmata proxy, see vite.config.ts).
export async function fetchArrivals(): Promise<Arrival[]> {
  const res = await fetch(`/api/wmata/StationPrediction.svc/json/GetPrediction/${DCA_STATION.code}`);
  if (!res.ok) throw new Error(`wmata ${res.status}`);
  const data = (await res.json()) as { Trains?: Prediction[] };
  return (data.Trains ?? [])
    // Entries with no line or destination are placeholders (e.g. "No Passenger").
    .filter((t) => LINE_NAME[t.Line] && t.DestinationName)
    .map((t) => ({ line: t.Line, destination: t.DestinationName, min: t.Min }));
}
