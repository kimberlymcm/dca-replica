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

/** A CSS filter for the map canvas: warm near sunrise/sunset, dark and a little blue at night, nothing in daylight. */
export function skyFilter(elevation: number): string {
  const warm = clamp01((12 - elevation) / 12) * clamp01((elevation + 6) / 6); // peaks near the horizon
  const dark = clamp01((-elevation + 2) / 14); // 0 by day, 1 once the sun is well below the horizon
  const brightness = 1 - 0.55 * dark - 0.06 * warm;
  const saturate = 1 + 0.15 * warm - 0.25 * dark;
  const sepia = 0.28 * warm;
  const hue = -16 * dark; // towards blue
  return `brightness(${brightness.toFixed(3)}) saturate(${saturate.toFixed(3)}) sepia(${sepia.toFixed(3)}) hue-rotate(${hue.toFixed(1)}deg)`;
}
