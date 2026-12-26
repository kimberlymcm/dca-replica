// What the site's /api/flights returns: flights recorded at DCA in the last 12 hours, boiled down from OpenSky's records.

export interface FlightRecord {
  /** The aircraft's unique transponder code, lower case. The same code ADS-B reports, so records match planes exactly. */
  icao24: string;
  callsign: string;
  /** Unix seconds: when the flight was first and last heard. */
  first: number;
  last: number;
  /** ICAO codes of the airports it left and reached, or null where OpenSky could not tell. DCA is KDCA. */
  from: string | null;
  to: string | null;
}

export interface Flights {
  /** Unix seconds when this was fetched from OpenSky. */
  generatedAt: number;
  arrivals: FlightRecord[];
  departures: FlightRecord[];
}
