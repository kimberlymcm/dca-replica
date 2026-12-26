// What the site's /api/schedule returns: DCA's flight board (arrivals and departures) boiled down from AeroDataBox.

export interface ScheduledFlight {
  kind: "arrival" | "departure";
  /** The flight number as sold, e.g. "AA 5555". */
  number: string;
  /** What the aircraft broadcasts, e.g. "JIA5555" (a regional carrier flying as American): the same text ADS-B shows. "" if unknown. */
  callSign: string;
  /** The aircraft's transponder code, lower case, when the board knows it. */
  modeS: string;
  airline: string;
  /** The airport at the other end. */
  other: { iata: string; city: string };
  /** Unix seconds. `revised` is the airline's latest estimate; `runway` is when the aircraft actually took off or landed. */
  scheduled: number;
  revised: number | null;
  runway: number | null;
  status: string;
}

export interface Schedule {
  /** Unix seconds when this was fetched. */
  generatedAt: number;
  flights: ScheduledFlight[];
}
