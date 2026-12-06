// Tail/accent colour by airline, from the ICAO prefix of the callsign (e.g. "AAL1234" -> AAL).
// Regional carriers fly for a mainline partner and wear its colours, but the feed doesn't say which, so they get a neutral accent.
const ACCENT: Record<string, string> = {
  AAL: "#0078d2", // American
  UAL: "#1c4f9c", // United
  DAL: "#c01933", // Delta
  SWA: "#f9b612", // Southwest
  JBU: "#003876", // JetBlue
  ASA: "#00a5e0", // Alaska
  NKS: "#ffe600", // Spirit
  FFT: "#2e7d32", // Frontier
  AAY: "#ff6a13", // Allegiant
  ACA: "#d22630", // Air Canada
  BAW: "#075aaa", // British Airways
  DLH: "#05164d", // Lufthansa
  AFR: "#002157", // Air France
  FDX: "#4d148c", // FedEx
  UPS: "#5c3a1e", // UPS
};

export const DEFAULT_ACCENT = "#607d8b";

export function accentFor(callsign: string): string {
  return ACCENT[callsign.slice(0, 3).toUpperCase()] ?? DEFAULT_ACCENT;
}
