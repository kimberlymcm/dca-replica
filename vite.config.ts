import { defineConfig, loadEnv } from "vite";

// adsb.fi and aviationweather.gov send no CORS headers, so the browser can't call them directly.
// Dev and preview proxy these paths; production needs an equivalent serverless proxy.
const adsb = {
  "/api/adsb": {
    target: "https://opendata.adsb.fi",
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api\/adsb/, "/api"),
  },
  "/api/wx": {
    target: "https://aviationweather.gov",
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api\/wx/, "/api/data"),
  },
};

export default defineConfig(({ mode }) => {
  // WMATA needs an API key. It is added here, server-side, so it never ends up in the browser bundle.
  const key = loadEnv(mode, process.cwd(), "").WMATA_KEY;
  const proxy = {
    ...adsb,
    "/api/wmata": {
      target: "https://api.wmata.com",
      changeOrigin: true,
      rewrite: (path: string) => path.replace(/^\/api\/wmata/, ""),
      headers: { api_key: key ?? "" },
    },
  };
  return { server: { proxy }, preview: { proxy } };
});
