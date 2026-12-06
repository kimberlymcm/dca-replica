// KDCA reference point (Ronald Reagan Washington National Airport).
export const DCA = { lat: 38.8512, lon: -77.0402 };
export const RADIUS_NM = 15;
export const POLL_MS = 5000;
export const WEATHER_POLL_MS = 5 * 60 * 1000;
export const METRO_POLL_MS = 30 * 1000;
/** Wingspan and length of a typical narrow-body (A320 / 737), in metres; the plane icon is drawn at this size. */
export const PLANE_SIZE_M = 36;
/** Icons never shrink below this many pixels, so aircraft stay visible when zoomed out. */
export const PLANE_MIN_PX = 12;
/** Flight-number labels appear from this zoom level. */
export const LABEL_MIN_ZOOM = 14.5;
/** How soon to retry the weather after a failed request. */
export const WEATHER_RETRY_MS = 30 * 1000;
