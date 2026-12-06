import type { ExpressionSpecification, FilterSpecification, Map } from "maplibre-gl";

// The illustrated map: flat colours drawn from OpenStreetMap data (public/airport.geojson and public/surroundings.geojson)
// instead of a photo or street-map tiles.
export const PALETTE = {
  land: "#efe6d4",
  built: "#e6dbc6",
  grass: "#a4be6c",
  wood: "#86a560",
  water: "#5aa5ab",
  shore: "#86c4c4",
  airfield: "#b0c777",
  apron: "#ebc9a3",
  hangar: "#cdb48f",
  terminal: "#f6f1e7",
  terminalEdge: "#a99d87",
  building: "#dcd1bd",
  buildingEdge: "#bfb29b",
  roadCasing: "#c9bda6",
  road: "#ffffff",
  highway: "#fbe3b0",
  rail: "#a39c8d",
  asphalt: "#5e656d",
  taxiEdge: "#8d949b",
  runway: "#4d535a",
  markWhite: "#f5f5f0",
  markYellow: "#f2c230",
  bridge: "#a5abb1",
} as const;

const SURROUNDINGS = "surroundings";
const AIRPORT = "airport";

const prop = (key: string): ExpressionSpecification => ["get", key];
const has = (key: string): ExpressionSpecification => ["has", key];
const eq = (key: string, value: string): ExpressionSpecification => ["==", prop(key), value];
const anyOf = (key: string, values: string[]): ExpressionSpecification => ["in", prop(key), ["literal", values]];
const all = (...f: ExpressionSpecification[]): ExpressionSpecification => ["all", ...f];
const either = (...f: ExpressionSpecification[]): ExpressionSpecification => ["any", ...f];
const areas: ExpressionSpecification = ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]];
const lines: ExpressionSpecification = ["==", ["geometry-type"], "LineString"];

// Widths grow with zoom (doubling each level) so features keep roughly true-to-scale proportions.
const width = (z12: number, z17: number): ExpressionSpecification => ["interpolate", ["exponential", 2], ["zoom"], 12, z12, 17, z17];

export function addToonLayers(map: Map) {
  map.addSource(SURROUNDINGS, { type: "geojson", data: "/surroundings.geojson" });
  map.addSource(AIRPORT, { type: "geojson", data: "/airport.geojson" });

  const fill = (id: string, source: string, filter: FilterSpecification, color: string, outline?: string) =>
    map.addLayer({ id, type: "fill", source, filter, paint: { "fill-color": color, ...(outline ? { "fill-outline-color": outline } : {}) } });

  const extrude = (id: string, filter: ExpressionSpecification, color: string, height: number) =>
    map.addLayer({ id, type: "fill-extrusion", source: AIRPORT, filter, paint: { "fill-extrusion-color": color, "fill-extrusion-height": height, "fill-extrusion-opacity": 1 } });

  // Land use, bottom to top.
  fill("built-up", SURROUNDINGS, all(areas, anyOf("landuse", ["residential", "commercial", "industrial", "retail"])), PALETTE.built);
  fill("green", SURROUNDINGS, all(areas, either(anyOf("landuse", ["grass", "meadow", "recreation_ground", "cemetery"]), anyOf("leisure", ["park", "garden", "golf_course", "pitch"]), anyOf("natural", ["grassland", "scrub", "wetland"]))), PALETTE.grass);
  fill("woods", SURROUNDINGS, all(areas, either(eq("natural", "wood"), eq("landuse", "forest"))), PALETTE.wood);
  fill("water", SURROUNDINGS, all(areas, either(eq("natural", "water"), eq("waterway", "riverbank"))), PALETTE.water);
  map.addLayer({ id: "shore", type: "line", source: SURROUNDINGS, filter: all(areas, either(eq("natural", "water"), eq("waterway", "riverbank"))), paint: { "line-color": PALETTE.shore, "line-width": width(0.6, 3) } });
  fill("airfield", SURROUNDINGS, eq("aeroway", "aerodrome"), PALETTE.airfield);

  // Roads and rail.
  const roadFilter = all(lines, has("highway"), ["!", anyOf("highway", ["service"])]);
  const serviceFilter = all(lines, eq("highway", "service"));
  const major = anyOf("highway", ["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link"]);
  map.addLayer({ id: "road-casing", type: "line", source: SURROUNDINGS, filter: roadFilter, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": PALETTE.roadCasing, "line-width": width(1.6, 22) } });
  map.addLayer({ id: "service-road", type: "line", source: SURROUNDINGS, filter: serviceFilter, minzoom: 14, layout: { "line-cap": "round" }, paint: { "line-color": "#f8f4ec", "line-width": width(0.3, 5) } });
  map.addLayer({ id: "road", type: "line", source: SURROUNDINGS, filter: roadFilter, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["case", major, PALETTE.highway, PALETTE.road], "line-width": width(0.9, 16) } });
  map.addLayer({ id: "rail", type: "line", source: SURROUNDINGS, filter: all(lines, has("railway")), paint: { "line-color": PALETTE.rail, "line-width": width(0.5, 3), "line-dasharray": [3, 2] } });

  // Buildings are extruded; they look flat from straight above and solid when the map is tilted. Height comes from the
  // OSM `height` tag, else floors * 3.3 m, else about three floors.
  map.addLayer({
    id: "buildings",
    type: "fill-extrusion",
    source: SURROUNDINGS,
    filter: all(areas, has("building")),
    paint: {
      "fill-extrusion-color": PALETTE.building,
      "fill-extrusion-height": ["to-number", prop("height"), ["*", ["to-number", prop("building:levels"), 3], 3.3]],
      "fill-extrusion-opacity": 1,
    },
  });

  // The airport itself.
  fill("apron", AIRPORT, eq("aeroway", "apron"), PALETTE.apron);
  extrude("hangar", eq("aeroway", "hangar"), PALETTE.hangar, 10);
  const taxi = anyOf("aeroway", ["taxiway", "taxilane"]);
  map.addLayer({ id: "taxiway-edge", type: "line", source: AIRPORT, filter: taxi, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": PALETTE.taxiEdge, "line-width": width(1.3, 26) } });
  map.addLayer({ id: "taxiway", type: "line", source: AIRPORT, filter: taxi, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": PALETTE.asphalt, "line-width": width(0.9, 21) } });
  map.addLayer({ id: "runway-edge", type: "line", source: AIRPORT, filter: anyOf("aeroway", ["runway", "stopway"]), paint: { "line-color": PALETTE.taxiEdge, "line-width": width(2.6, 46) } });
  map.addLayer({ id: "runway", type: "line", source: AIRPORT, filter: anyOf("aeroway", ["runway", "stopway"]), paint: { "line-color": PALETTE.runway, "line-width": width(2.2, 41) } });
  extrude("terminal", eq("aeroway", "terminal"), PALETTE.terminal, 14);
  map.addLayer({ id: "jet-bridge", type: "line", source: AIRPORT, filter: eq("aeroway", "jet_bridge"), paint: { "line-color": PALETTE.bridge, "line-width": width(0.5, 7) } });

  // Painted markings, only once zoomed in far enough to see them.
  map.addLayer({ id: "taxi-centreline", type: "line", source: AIRPORT, minzoom: 14.5, filter: eq("aeroway", "taxiway"), paint: { "line-color": PALETTE.markYellow, "line-width": width(0.1, 1.6) } });
  map.addLayer({ id: "stand-line", type: "line", source: AIRPORT, minzoom: 16, filter: eq("aeroway", "parking_position"), paint: { "line-color": PALETTE.markYellow, "line-width": width(0.05, 1.2), "line-opacity": 0.9 } });
  map.addLayer({ id: "runway-centreline", type: "line", source: AIRPORT, minzoom: 13.5, filter: eq("aeroway", "runway"), paint: { "line-color": PALETTE.markWhite, "line-width": width(0.25, 2.2), "line-dasharray": [6, 5] } });
}
