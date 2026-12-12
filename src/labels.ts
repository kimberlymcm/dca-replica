// Keeps flight-number labels from covering each other. Each label tries a few spots around its plane (above, below, to the
// right, to the left) and takes the first that is clear of the labels already placed; if none is, it is hidden until there
// is room. Planes are placed in priority order (the selected plane, then those in the air, then taxiing, then parked), and
// a label stays in its last spot while that is still free, so labels do not jump about as planes move.

export interface LabelInput {
  id: string;
  /** Where the plane is on screen (px). */
  x: number;
  y: number;
  /** How far the plane is drawn above that point (px), from its altitude. */
  liftPx: number;
  /** The label's size (px). */
  w: number;
  h: number;
  /** Lower places first. 0 is always shown. */
  rank: number;
  /** The spot it had last time, or -1. */
  previous: number;
}

export interface LabelPlacement {
  /** Index into the spots, or -1 if the label is hidden. */
  slot: number;
  /** Offsets from the default position (centred above the plane), in px. */
  dx: number;
  dy: number;
}

const GAP = 3;
const SLOT_COUNT = 6;

/** Offsets of each spot from the default one (centred just above the plane's top edge). */
function offsets(slot: number, w: number, h: number, size: number): [number, number] {
  switch (slot) {
    case 0: return [0, 0]; // above
    case 1: return [0, size + h + 1]; // below
    case 2: return [size / 2 + GAP + w / 2, size / 2 + h / 2]; // right
    case 3: return [-(size / 2 + GAP + w / 2), size / 2 + h / 2]; // left
    case 4: return [0, -(h + 1)]; // higher above
    default: return [0, size + 2 * h + 2]; // lower below
  }
}

interface Rect { l: number; t: number; r: number; b: number }

function rectFor(i: LabelInput, dx: number, dy: number, size: number): Rect {
  // The default box is centred on the plane and its bottom edge sits on the plane's top edge.
  const l = i.x + dx - i.w / 2;
  const t = i.y - i.liftPx - size / 2 - i.h + dy;
  return { l, t, r: l + i.w, b: t + i.h };
}

const overlaps = (a: Rect, b: Rect) => a.l < b.r + 2 && b.l < a.r + 2 && a.t < b.b + 1 && b.t < a.b + 1;

export function layoutLabels(items: LabelInput[], size: number): Map<string, LabelPlacement> {
  const result = new Map<string, LabelPlacement>();
  const placed: Rect[] = [];
  const order = [...items].sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1));

  for (const item of order) {
    // Its last spot first, so it stays put while that is still free.
    const tryOrder = [...(item.previous >= 0 ? [item.previous] : []), ...Array.from({ length: SLOT_COUNT }, (_, s) => s).filter((s) => s !== item.previous)];
    let chosen = -1;
    let rect: Rect | undefined;
    for (const slot of tryOrder) {
      const [dx, dy] = offsets(slot, item.w, item.h, size);
      const r = rectFor(item, dx, dy, size);
      if (!placed.some((p) => overlaps(r, p))) {
        chosen = slot;
        rect = r;
        break;
      }
    }
    // A rank-0 label (the selected plane) is always shown, even if it has to sit over another.
    if (chosen < 0 && item.rank === 0) {
      chosen = 0;
      const [dx, dy] = offsets(0, item.w, item.h, size);
      rect = rectFor(item, dx, dy, size);
    }
    if (rect) placed.push(rect);
    const [dx, dy] = chosen >= 0 ? offsets(chosen, item.w, item.h, size) : [0, 0];
    result.set(item.id, { slot: chosen, dx, dy });
  }
  return result;
}
