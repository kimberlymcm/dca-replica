// Builds public/airports.json from OurAirports (public domain, https://ourairports.com/data/): every airport with scheduled
// passenger service, as { ICAO: [IATA, city] }. The route display uses it to name airports, and to tell real airline airports from
// the small airfields OpenSky's guesses sometimes land on. Run with `npm run fetch-airport-names`.
import { writeFile } from "node:fs/promises";

const SOURCE = "https://davidmegginson.github.io/ourairports-data/airports.csv";
const res = await fetch(SOURCE);
if (!res.ok) throw new Error(`${SOURCE} -> ${res.status}`);
const text = await res.text();

// A small CSV reader: quoted fields may contain commas and doubled quotes.
function parseLine(line) {
  const out = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { out.push(field); field = ""; }
    else field += c;
  }
  out.push(field);
  return out;
}

const lines = text.split(/\r?\n/).filter(Boolean);
const header = parseLine(lines[0]);
const col = Object.fromEntries(header.map((h, i) => [h, i]));
const airports = {};
for (const line of lines.slice(1)) {
  const f = parseLine(line);
  const icao = f[col.icao_code] || f[col.ident];
  const iata = f[col.iata_code];
  if (f[col.scheduled_service] !== "yes" || !iata || !icao) continue;
  if (!["large_airport", "medium_airport", "small_airport"].includes(f[col.type])) continue;
  airports[icao] = [iata, f[col.municipality] || f[col.name]];
}
await writeFile("public/airports.json", JSON.stringify(airports));
console.log(`wrote ${Object.keys(airports).length} airports`);
