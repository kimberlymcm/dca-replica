// Time of day: where the sun is, and how that tints the map.

const J2000_MS = 946_728_000_000; // 2000-01-01 12:00 UTC
const rad = (deg: number) => (deg * Math.PI) / 180;
const mod = (n: number, m: number) => ((n % m) + m) % m;

/** Sun elevation above the horizon in degrees (negative at night), from a standard low-precision solar position formula. */
export function sunElevation(date: Date, lat: number, lon: number): number {
  const d = (date.getTime() - J2000_MS) / 86_400_000;
  const meanLon = mod(280.46 + 0.9856474 * d, 360);
  const anomaly = rad(mod(357.528 + 0.9856003 * d, 360));
  const eclipticLon = rad(meanLon + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly));
  const tilt = rad(23.439 - 0.0000004 * d);
  const declination = Math.asin(Math.sin(tilt) * Math.sin(eclipticLon));
  const rightAscension = Math.atan2(Math.cos(tilt) * Math.sin(eclipticLon), Math.cos(eclipticLon));
  const siderealDeg = mod(18.697374558 + 24.06570982441908 * d, 24) * 15 + lon;
  const hourAngle = rad(siderealDeg) - rightAscension;
  return (Math.asin(Math.sin(rad(lat)) * Math.sin(declination) + Math.cos(rad(lat)) * Math.cos(declination) * Math.cos(hourAngle)) * 180) / Math.PI;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export interface SkyTint {
  /** CSS colour and opacity of a "multiply" layer over the map: warm at golden hour, deep blue at night, nothing by day. */
  color: string;
  opacity: number;
  /** 0 by day, 1 once the sun is well below the horizon: used to light the aircraft up and to switch on their lights. */
  night: number;
}

const WARM: [number, number, number] = [255, 196, 140];
const COOL: [number, number, number] = [46, 64, 128];

/** How the map is tinted for a given sun elevation (degrees). */
export function skyTint(elevation: number): SkyTint {
  const night = clamp01((-elevation + 1) / 13);
  // Warm light peaks while the sun is near the horizon, either side of it.
  const warm = clamp01((12 - elevation) / 12) * clamp01((elevation + 6) / 6);
  const [r, g, b] = WARM.map((w, i) => lerp(w, COOL[i], night));
  const opacity = lerp(0.36 * warm, 0.82, night);
  return { color: `rgb(${r.toFixed(0)} ${g.toFixed(0)} ${b.toFixed(0)})`, opacity: +opacity.toFixed(3), night: +night.toFixed(3) };
}
