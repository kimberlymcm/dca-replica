// What each aircraft type looks like: its real length and wingspan, and its layout (where the engines are, what the tail is).
// Types come from the ICAO type code in the ADS-B feed (e.g. "A319", "E75L", "CRJ9").

export type EngineLayout = "wing2" | "wing4" | "rear2" | "prop2" | "piston1" | "heli";

export interface AircraftSpec {
  /** Stable key, so aircraft of one type share a model. */
  id: string;
  /** Metres, nose to tail. */
  length: number;
  /** Metres, wingtip to wingtip (the main rotor's diameter for a helicopter). */
  span: number;
  /** Fuselage radius (m). */
  radius: number;
  engines: EngineLayout;
  /** A T-tail has the stabilisers on top of the fin, as on rear-engined jets and many turboprops. */
  tail: "conventional" | "T";
  highWing: boolean;
  winglets: boolean;
  /** Leading-edge sweep of the wing, in degrees. */
  sweep: number;
  /** Engine cowl radius (m); for propeller aircraft, the propeller's radius. */
  engineRadius: number;
}

const base: Omit<AircraftSpec, "id" | "length" | "span"> = {
  radius: 1.97, engines: "wing2", tail: "conventional", highWing: false, winglets: true, sweep: 27, engineRadius: 1.1,
};

type Layout = Partial<Omit<AircraftSpec, "id" | "length" | "span">>;

const NARROW: Layout = {};
const A220: Layout = { radius: 1.8, engineRadius: 1.0, sweep: 26 };
const REGIONAL_WING: Layout = { radius: 1.5, engineRadius: 0.9, sweep: 24 }; // Embraer E-Jets
const REGIONAL_REAR: Layout = { radius: 1.32, engines: "rear2", tail: "T", engineRadius: 0.7, sweep: 26 }; // CRJ, ERJ-145
const REAR_TRIJET_LIKE: Layout = { radius: 1.97, engines: "rear2", tail: "T", engineRadius: 1.0, winglets: false, sweep: 25 }; // MD-80, 717
const WIDE: Layout = { radius: 3.0, engineRadius: 1.65, sweep: 32 };
const QUAD: Layout = { radius: 3.3, engines: "wing4", engineRadius: 1.5, sweep: 37 };
const BIZJET: Layout = { radius: 1.15, engines: "rear2", tail: "T", engineRadius: 0.5, winglets: false, sweep: 28 };
const TURBOPROP: Layout = { radius: 1.3, engines: "prop2", tail: "T", highWing: true, winglets: false, sweep: 0, engineRadius: 2.0 };
const PISTON: Layout = { radius: 0.62, engines: "piston1", winglets: false, sweep: 3, engineRadius: 0.95 };
const HELI: Layout = { radius: 1.0, engines: "heli", winglets: false, sweep: 0, engineRadius: 0.5 };

// type code -> [length, span, layout]
const TYPES: Record<string, [number, number, Layout]> = {
  // Airbus narrow-bodies
  A318: [31.4, 34.1, NARROW], A319: [33.8, 34.1, NARROW], A320: [37.6, 34.1, NARROW], A321: [44.5, 34.1, NARROW],
  A19N: [33.8, 35.8, NARROW], A20N: [37.6, 35.8, NARROW], A21N: [44.5, 35.8, NARROW],
  BCS1: [35.0, 35.1, A220], BCS3: [38.7, 35.1, A220],
  // Boeing narrow-bodies
  B731: [29.8, 28.4, NARROW], B732: [30.5, 28.4, NARROW], B733: [33.4, 28.9, NARROW], B734: [36.4, 28.9, NARROW], B735: [31.0, 28.9, NARROW],
  B736: [31.2, 34.3, NARROW], B737: [33.6, 34.3, NARROW], B738: [39.5, 35.8, NARROW], B739: [42.1, 35.8, NARROW],
  B37M: [35.6, 35.9, NARROW], B38M: [39.5, 35.9, NARROW], B39M: [42.2, 35.9, NARROW],
  B752: [47.3, 38.0, NARROW], B753: [54.4, 38.0, NARROW],
  MD82: [45.1, 32.9, REAR_TRIJET_LIKE], MD83: [45.1, 32.9, REAR_TRIJET_LIKE], MD88: [45.1, 32.9, REAR_TRIJET_LIKE], MD90: [46.5, 32.9, REAR_TRIJET_LIKE],
  B712: [37.8, 28.4, REAR_TRIJET_LIKE], DC93: [36.4, 28.5, REAR_TRIJET_LIKE], DC95: [40.7, 28.5, REAR_TRIJET_LIKE],
  // Regional jets
  E170: [29.9, 26.0, REGIONAL_WING], E75S: [31.7, 26.0, REGIONAL_WING], E75L: [31.7, 26.0, REGIONAL_WING],
  E190: [36.2, 28.7, REGIONAL_WING], E195: [38.7, 28.7, REGIONAL_WING],
  E290: [33.7, 33.7, { ...REGIONAL_WING, radius: 1.6 }], E295: [41.5, 35.1, { ...REGIONAL_WING, radius: 1.7 }],
  CRJ1: [26.8, 21.2, REGIONAL_REAR], CRJ2: [26.8, 21.2, REGIONAL_REAR], CRJ7: [32.3, 23.2, REGIONAL_REAR], CRJ9: [36.2, 24.9, REGIONAL_REAR], CRJX: [39.1, 26.2, REGIONAL_REAR],
  E135: [26.3, 20.0, { ...REGIONAL_REAR, radius: 1.2 }], E145: [29.9, 20.0, { ...REGIONAL_REAR, radius: 1.2 }], E45X: [29.9, 20.0, { ...REGIONAL_REAR, radius: 1.2 }], E140: [28.5, 20.0, { ...REGIONAL_REAR, radius: 1.2 }],
  // Wide-bodies
  B763: [48.5, 47.6, WIDE], B764: [61.4, 51.9, WIDE], B772: [63.7, 60.9, WIDE], B77L: [63.7, 64.8, WIDE], B77W: [73.9, 64.8, WIDE],
  B788: [56.7, 60.1, WIDE], B789: [62.8, 60.1, WIDE], B78X: [68.3, 60.1, WIDE],
  A306: [54.1, 44.8, WIDE], A310: [46.7, 43.9, WIDE], A332: [58.8, 60.3, WIDE], A333: [63.7, 60.3, WIDE], A338: [58.8, 64.0, WIDE], A339: [63.7, 64.0, WIDE],
  A359: [66.8, 64.8, WIDE], A35K: [73.8, 64.8, WIDE],
  B744: [70.6, 64.4, QUAD], B748: [76.3, 68.4, QUAD], A388: [72.7, 79.8, { ...QUAD, radius: 3.6 }],
  // Turboprops
  DH8A: [22.3, 25.9, TURBOPROP], DH8B: [22.3, 25.9, TURBOPROP], DH8C: [25.7, 27.4, TURBOPROP], DH8D: [32.8, 28.4, TURBOPROP],
  AT43: [22.7, 24.6, TURBOPROP], AT45: [22.7, 24.6, TURBOPROP], AT72: [27.2, 27.1, TURBOPROP], AT76: [27.2, 27.1, TURBOPROP], SF34: [19.7, 21.4, TURBOPROP], B190: [17.6, 16.6, { ...TURBOPROP, radius: 0.85, highWing: false }],
  // Business jets
  F2TH: [20.2, 19.3, BIZJET], F900: [20.2, 19.3, BIZJET], FA7X: [26.2, 26.2, { ...BIZJET, radius: 1.3 }], FA8X: [26.2, 26.3, { ...BIZJET, radius: 1.3 }], FA50: [18.5, 18.6, BIZJET],
  GLF2: [24.4, 20.9, BIZJET], GLF3: [25.3, 23.7, BIZJET], GLF4: [26.9, 23.7, BIZJET], GLF5: [29.4, 28.5, { ...BIZJET, radius: 1.2 }], GLF6: [30.4, 30.4, { ...BIZJET, radius: 1.25 }], GLEX: [30.3, 28.7, { ...BIZJET, radius: 1.3 }], G280: [20.3, 19.2, BIZJET],
  C25A: [12.9, 14.3, { ...BIZJET, radius: 0.75 }], C25B: [14.4, 15.8, { ...BIZJET, radius: 0.78 }], C25C: [16.2, 15.8, { ...BIZJET, radius: 0.78 }], C25M: [12.7, 14.3, { ...BIZJET, radius: 0.75 }],
  C500: [13.3, 14.4, { ...BIZJET, radius: 0.75 }], C510: [12.4, 13.2, { ...BIZJET, radius: 0.72 }], C525: [13.0, 14.3, { ...BIZJET, radius: 0.75 }],
  C550: [14.4, 15.8, { ...BIZJET, radius: 0.78 }], C560: [14.9, 15.9, { ...BIZJET, radius: 0.8 }], C56X: [19.0, 17.2, { ...BIZJET, radius: 0.9 }],
  C650: [16.9, 16.3, { ...BIZJET, radius: 0.95 }], C680: [19.4, 19.3, BIZJET], C700: [21.3, 19.4, BIZJET], C750: [22.0, 19.4, BIZJET],
  LJ35: [14.8, 12.0, { ...BIZJET, radius: 0.7 }], LJ45: [17.7, 14.6, { ...BIZJET, radius: 0.8 }], LJ60: [18.0, 13.4, { ...BIZJET, radius: 0.8 }],
  H25B: [15.6, 15.7, { ...BIZJET, radius: 0.85 }], E55P: [15.9, 12.8, { ...BIZJET, radius: 0.8 }], E50P: [12.8, 12.3, { ...BIZJET, radius: 0.75 }],
  CL60: [20.9, 19.6, BIZJET], CL30: [20.9, 19.6, BIZJET], GALX: [18.9, 17.7, BIZJET], PRM1: [14.0, 13.6, { ...BIZJET, radius: 0.75 }],
  // Piston and helicopters
  BE35: [8.0, 10.2, PISTON], BE33: [8.0, 10.2, PISTON], BE36: [8.4, 11.5, PISTON], C172: [8.3, 11.0, { ...PISTON, highWing: true }], C182: [8.8, 11.0, { ...PISTON, highWing: true }],
  PA28: [7.2, 10.7, PISTON], SR22: [7.9, 11.7, PISTON], SR20: [7.9, 11.7, PISTON], M20P: [7.3, 11.0, PISTON], P28A: [7.2, 10.7, PISTON],
  EC35: [10.2, 10.2, HELI], EC30: [10.7, 10.7, HELI], EC45: [13.0, 11.0, HELI], R44: [9.0, 10.1, HELI], R22: [8.7, 7.7, HELI], B06: [9.5, 10.2, HELI],
  H60: [19.8, 16.4, { ...HELI, radius: 1.3 }], S76: [16.0, 13.4, HELI], A109: [11.4, 10.8, HELI], A139: [16.7, 13.8, HELI], S92: [20.9, 17.2, HELI],
};

const spec = (id: string, length: number, span: number, layout: Layout): AircraftSpec => ({ ...base, ...layout, id, length, span });

const cache = new Map<string, AircraftSpec>();

/** The look of an aircraft type. Unknown types are guessed from the code, and fall back to an A320-sized narrow-body. */
export function specFor(typeCode: string): AircraftSpec {
  const code = typeCode.toUpperCase();
  let s = cache.get(code);
  if (s) return s;
  const known = TYPES[code];
  if (known) s = spec(code, known[0], known[1], known[2]);
  else if (/^(A33|A34|A35|A30|A31|B76|B77|B78)/.test(code)) s = spec("wide", 62, 60, WIDE);
  else if (/^(B74|A38)/.test(code)) s = spec("quad", 71, 65, QUAD);
  else if (/^(CRJ|E13|E14|E45)/.test(code)) s = spec("regional-rear", 33, 23.5, REGIONAL_REAR);
  else if (/^(E1|E2|E7)/.test(code)) s = spec("regional-wing", 32, 26, REGIONAL_WING);
  else if (/^(DH8|AT[4-7]|SF3|JS|B19|D328)/.test(code)) s = spec("turboprop", 26, 26, TURBOPROP);
  else if (/^(C[2-7]\d\d|C5|CL|GL|G[1-6]|LJ|FA|F2|F9|H25|E5|PC2|HDJT|PRM)/.test(code) && !/^C(17|18|20|21|15)/.test(code)) s = spec("bizjet", 17, 16, BIZJET);
  else if (/^(C1|C2|PA|BE[3-9]|SR2|M20|DA4|DA6|P28|AA5|RV|BL)/.test(code)) s = spec("piston", 8, 10.5, PISTON);
  else if (/^(EC|R[24]|B0|H[0-9]|S[6-9]|A1[0-4]|AS|MD5|MD6|BK)/.test(code)) s = spec("heli", 11, 10.5, HELI);
  else s = spec("narrow", 37.6, 34.1, NARROW);
  cache.set(code, s);
  return s;
}
