// The airport's information broadcast (D-ATIS) for KDCA, as text, from atis.info. It allows requests straight from the browser.
// The broadcast is controller shorthand, so the useful parts (which runways are in use, which approaches to expect) are pulled
// out into plain words and the full text is kept for anyone who wants it.

export interface Atis {
  /** The broadcast's information letter (changes with each new version). */
  letter: string;
  /** When the broadcast was made. */
  at: Date | null;
  /** When it was last refreshed. */
  updated: Date | null;
  landing: string;
  departing: string;
  expect: string;
  /** Runways the broadcast says are closed. */
  closed: string[];
  notices: string[];
  raw: string;
}

interface AtisRecord {
  type: string;
  code: string;
  datis: string;
  time: string;
  updatedAt: string;
}

const SOURCE = "https://atis.info/api/KDCA";

/** Pull the plain-English parts out of a D-ATIS broadcast. Anything it cannot find comes back empty. */
export function parseAtis(record: AtisRecord): Atis {
  const raw = record.datis.replace(/\s+/g, " ").trim();
  const updated = record.updatedAt ? new Date(record.updatedAt) : null;

  // "2052Z" is a time of day in UTC; it is on the same day as the refresh, or the day before if that would be in the future.
  let at: Date | null = null;
  const hhmm = /^(\d{2})(\d{2})$/.exec(record.time);
  if (hhmm && updated) {
    at = new Date(Date.UTC(updated.getUTCFullYear(), updated.getUTCMonth(), updated.getUTCDate(), Number(hhmm[1]), Number(hhmm[2])));
    if (at.getTime() > updated.getTime() + 60 * 60 * 1000) at = new Date(at.getTime() - 24 * 60 * 60 * 1000);
  }

  const runways = (text: string) => text.replace(/\s+AND\s+/g, ", ").replace(/\s*,\s*/g, ", ").replace(/,\s*$/, "").trim();
  // Either "LNDG RWYS 1, 33, DEPG RWYS 1, 33, 4" (separate lists) or "LNDG AND DEPG RWYS 19, 15" (the same runways for both).
  const both = /LNDG AND DEPG RWYS?\s+([0-9LRCAND, ]+?)\./.exec(raw)?.[1];
  const landing = both ?? /LNDG RWYS?\s+([0-9LRCAND, ]+?)(?:,?\s*DEPG|\.)/.exec(raw)?.[1] ?? "";
  const departing = both ?? /DEPG RWYS?\s+([0-9LRCAND, ]+?)(?:\.|\s{2}|$)/.exec(raw)?.[1] ?? "";
  const closed = [...raw.matchAll(/RWY\s+([0-9]{1,2}[LRC]?)\s+CLSD/g)].map((m) => m[1]);
  const expect = /ARRIVALS EXPECT\s+([^.]+)\./.exec(raw)?.[1]?.trim() ?? "";

  const notice = /NOTICE TO AIRMEN\.\s*(.*?)(?:\.\.\.ADVS|$)/.exec(raw)?.[1] ?? "";
  const notices = notice
    .split(/\.\s+/)
    .map((n) => n.replace(/\.$/, "").trim())
    .filter(Boolean);

  return { letter: record.code, at, updated, landing: runways(landing), departing: runways(departing), expect, closed, notices, raw };
}

export async function fetchAtis(): Promise<Atis> {
  const res = await fetch(SOURCE);
  if (!res.ok) throw new Error(`atis ${res.status}`);
  const records = (await res.json()) as AtisRecord[];
  const record = records.find((r) => r.type === "combined") ?? records[0];
  if (!record?.datis) throw new Error("no ATIS broadcast");
  return parseAtis(record);
}
