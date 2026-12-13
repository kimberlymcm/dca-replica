// Airline colours for the top-down aircraft, chosen by the ICAO prefix of the callsign (e.g. "AAL1234" -> AAL).

export interface Livery {
  /** Top of the fuselage. */
  body: string;
  wing: string;
  /** Tail surfaces, wingtips and engine cowls. */
  tail: string;
  /** Cheat line along the windows. */
  stripe: string;
  /** Underside of the fuselage. */
  belly: string;
  /** Engine cowls, where they differ from the wing colour. */
  engine?: string;
  /** The fin painted in horizontal bands, bottom to top, instead of one colour. */
  finBands?: string[];
  /** A round emblem on each side of the fin (United's globe). */
  finDisc?: string;
}

const WHITE = "#ffffff";
const WING = "#e6e9ec";

const LIVERY: Record<string, Livery> = {
  AAL: { body: "#cfd5db", wing: "#b9c0c7", tail: "#0b6fb8", stripe: "#c8102e", belly: "#aeb5bc", finBands: ["#c8102e", "#f2f4f6", "#0b6fb8", "#0b6fb8"] }, // American: bare silver, red and blue
  UAL: { body: WHITE, wing: WING, tail: "#1b3c8c", stripe: "#1b3c8c", belly: "#1b3c8c", engine: "#1b3c8c", finDisc: "#e9eef7" }, // United: white, deep blue
  DAL: { body: WHITE, wing: WING, tail: "#c8102e", stripe: "#0a2e5c", belly: "#e6e9ec", engine: "#c8102e" }, // Delta: red tail and engines, navy stripe
  SWA: { body: "#2f4fb5", wing: "#c9d2ee", tail: "#e8272f", stripe: "#f9b612", belly: "#e9edf7", finBands: ["#304cb2", "#f9b612", "#e8272f", "#e8272f"] }, // Southwest: blue, red and yellow
  JBU: { body: WHITE, wing: WING, tail: "#0a5bc4", stripe: "#0a5bc4", belly: "#0a5bc4" }, // JetBlue
  ASA: { body: WHITE, wing: WING, tail: "#00596e", stripe: "#7fcf4a", belly: "#e6e9ec" }, // Alaska
  NKS: { body: "#ffe11a", wing: "#f1d313", tail: "#1b1b1b", stripe: "#1b1b1b", belly: "#e8c80f" }, // Spirit
  FFT: { body: WHITE, wing: WING, tail: "#2e8b57", stripe: "#2e8b57", belly: "#2e8b57" }, // Frontier
  AAY: { body: WHITE, wing: WING, tail: "#f07d00", stripe: "#0069b4", belly: "#e6e9ec" }, // Allegiant
  ACA: { body: WHITE, wing: WING, tail: "#d22630", stripe: "#d22630", belly: "#e6e9ec" }, // Air Canada
  BAW: { body: WHITE, wing: WING, tail: "#075aaa", stripe: "#c8102e", belly: "#e6e9ec" }, // British Airways
  FDX: { body: WHITE, wing: WING, tail: "#4d148c", stripe: "#ff6600", belly: "#e6e9ec" }, // FedEx
  UPS: { body: WHITE, wing: WING, tail: "#5c3a1e", stripe: "#5c3a1e", belly: "#e6e9ec" }, // UPS
};

/** Used for airlines with no entry above, and for regional carriers that fly for several airlines. */
const NEUTRAL: Livery = { body: WHITE, wing: WING, tail: "#607d8b", stripe: "#8fa3ad", belly: "#dde2e6" };

// Regional carriers that are wholly owned by one airline and fly only for it, so their planes can wear its colours.
// Carriers that fly for several airlines (Republic, SkyWest, Mesa, GoJet, ...) are left out on purpose: the callsign
// names the regional carrier, not the airline the flight is sold by, so any guess would often be wrong.
const FLIES_FOR: Record<string, { mainline: string; brand: string }> = {
  JIA: { mainline: "AAL", brand: "American Eagle" }, // PSA Airlines
  PDT: { mainline: "AAL", brand: "American Eagle" }, // Piedmont Airlines
  ENY: { mainline: "AAL", brand: "American Eagle" }, // Envoy Air
  EDV: { mainline: "DAL", brand: "Delta Connection" }, // Endeavor Air
};

const prefix = (callsign: string) => callsign.slice(0, 3).toUpperCase();

export function liveryFor(callsign: string): Livery {
  const p = prefix(callsign);
  return LIVERY[FLIES_FOR[p]?.mainline ?? p] ?? NEUTRAL;
}

/** The brand the flight is sold under, when the operator is a regional carrier that flies for just one airline. */
export function brandFor(callsign: string): string | undefined {
  return FLIES_FOR[prefix(callsign)]?.brand;
}

/** Which livery is in use, as a key: aircraft wearing the same one share a single 3D model. */
export function liveryKeyFor(callsign: string): string {
  const p = prefix(callsign);
  const key = FLIES_FOR[p]?.mainline ?? p;
  return LIVERY[key] ? key : "NEUTRAL";
}
