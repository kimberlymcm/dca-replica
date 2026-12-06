import { accentFor } from "./airlines";

// A top-down narrow-body airliner, nose up: white fuselage, pale wings, grey engines and the airline's colour on the
// tail surfaces, wingtips and a stripe along the back.
export function aircraftSvg(callsign: string): string {
  const accent = accentFor(callsign);
  const edge = "#b0b8bf";
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
  <path d="M44 36 L4 63 L4 69 L44 57 Z M56 36 L96 63 L96 69 L56 57 Z" fill="#eceff1" stroke="${edge}" stroke-width="0.8" stroke-linejoin="round"/>
  <path d="M4 61 L8 59 L8 69 L4 69 Z M96 61 L92 59 L92 69 L96 69 Z" fill="${accent}"/>
  <ellipse cx="27" cy="55" rx="3.6" ry="7" fill="#90979e" stroke="#6d747a" stroke-width="0.6"/>
  <ellipse cx="73" cy="55" rx="3.6" ry="7" fill="#90979e" stroke="#6d747a" stroke-width="0.6"/>
  <path d="M45 80 L28 91 L28 95 L45 89 Z M55 80 L72 91 L72 95 L55 89 Z" fill="${accent}" stroke="${edge}" stroke-width="0.5" stroke-linejoin="round"/>
  <path d="M50 3 C54.5 3 57 11 57 22 L57 72 L55.5 88 L50 96 L44.5 88 L43 72 L43 22 C43 11 45.5 3 50 3 Z" fill="#fff" stroke="${edge}" stroke-width="0.9"/>
  <rect x="48.8" y="68" width="2.4" height="22" rx="1.2" fill="${accent}"/>
  <path d="M46.2 12.5 Q50 9.5 53.8 12.5 L53 16 L47 16 Z" fill="#455a64"/>
</svg>`;
}
