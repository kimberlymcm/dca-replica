// KDCA reference point (Ronald Reagan Washington National Airport).
export const DCA = { lat: 38.8512, lon: -77.0402 };
export const RADIUS_NM = 15;
/** The source refreshes each aircraft about every 1.6 s, so asking every 2 s gets nearly every update. */
export const POLL_MS = 2000;
export const WEATHER_POLL_MS = 5 * 60 * 1000;
export const METRO_POLL_MS = 30 * 1000;
/** The airport broadcast changes about hourly, so every few minutes is plenty. */
export const ATIS_POLL_MS = 5 * 60 * 1000;
/** Recorded flights change slowly (the server refreshes them every 30 minutes), so asking every few minutes is plenty. */
export const FLIGHTS_POLL_MS = 5 * 60 * 1000;
/** Icons never shrink below this many pixels, so aircraft stay visible when zoomed out. */
export const PLANE_MIN_PX = 20;
/** Flight-number labels appear from this zoom level. */
export const LABEL_MIN_ZOOM = 14.5;
/** How soon to retry the weather after a failed request. */
export const WEATHER_RETRY_MS = 30 * 1000;
