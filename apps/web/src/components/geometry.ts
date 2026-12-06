/** Positions on the table stage, in percent of its width (x) and height (y). */
export interface Pt {
  x: number;
  y: number;
}

export interface Layout {
  portrait: boolean;
  /** Stage width in table units (1u = stage width / unitsWide). */
  unitsWide: number;
  aspect: number; // width / height
  seat: { cx: number; cy: number; rx: number; ry: number };
  bet: { cx: number; cy: number; rx: number; ry: number };
  felt: { left: number; right: number; top: number; bottom: number };
  board: Pt;
  pot: Pt;
  message: Pt;
}

export const LANDSCAPE: Layout = {
  portrait: false,
  unitsWide: 100,
  aspect: 16 / 9,
  // A wide, low table with room above it for the dealer.
  seat: { cx: 50, cy: 57.5, rx: 45.5, ry: 31 },
  bet: { cx: 50, cy: 58, rx: 31, ry: 16.5 },
  felt: { left: 6, right: 6, top: 32, bottom: 11 },
  board: { x: 50, y: 58 },
  pot: { x: 50, y: 45.5 },
  message: { x: 50, y: 71 },
};

export const PORTRAIT: Layout = {
  portrait: true,
  unitsWide: 58,
  aspect: 10 / 16,
  seat: { cx: 50, cy: 57, rx: 41.5, ry: 33 },
  bet: { cx: 50, cy: 57, rx: 26, ry: 22 },
  felt: { left: 9, right: 9, top: 27, bottom: 10 },
  board: { x: 50, y: 57 },
  pot: { x: 50, y: 48 },
  message: { x: 50, y: 65 },
};

const rad = (d: number) => (d * Math.PI) / 180;

/**
 * Slot 0 is bottom centre (the viewer); slots go clockwise around the table.
 * Tables with an even number of seats (4, 6, 8) are spaced as if they had one seat more, so no seat
 * lands at top centre: that spot is kept for the dealer. Heads-up keeps the player facing you.
 */
export function slotAngle(slot: number, n: number): number {
  const ring = n % 2 === 0 && n > 2 ? n + 1 : n;
  return 90 + (slot * 360) / ring;
}

/**
 * A point on a rounded rectangle (a "squircle"), matching the table's long, straight-sided shape:
 * seats spread along the straight sides instead of bunching at the ends like on an oval.
 */
export function onEllipse(e: Layout['seat'], angle: number): Pt {
  const n = 3.2;
  const c = Math.cos(rad(angle));
  const s = Math.sin(rad(angle));
  const f = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / n);
  return { x: e.cx + e.rx * f(c), y: e.cy + e.ry * f(s) };
}

/** Which slot a seat number sits in, so that `anchor` (your seat) is at the bottom. */
export function slotOf(seat: number, anchor: number, n: number): number {
  return (((seat - anchor) % n) + n) % n;
}

export function seatPoint(L: Layout, seat: number, anchor: number, n: number): Pt {
  return onEllipse(L.seat, slotAngle(slotOf(seat, anchor, n), n));
}

export function betPoint(L: Layout, seat: number, anchor: number, n: number): Pt {
  return onEllipse(L.bet, slotAngle(slotOf(seat, anchor, n), n));
}

/** Dealer button: between the seat and its bet, nudged sideways so it doesn't cover the chips. */
export function buttonPoint(L: Layout, seat: number, anchor: number, n: number): Pt {
  const a = slotAngle(slotOf(seat, anchor, n), n);
  // Between the seat and its bet, a little clockwise of the line joining them.
  return onEllipse({ ...L.bet, rx: L.bet.rx + 4, ry: L.bet.ry + 3 }, a + 17);
}

/** Where the dealer stands: top centre, or off to the left at heads-up, where the other player sits at top centre. */
export function dealerPoint(n: number): number {
  return n === 2 ? 30 : 50;
}
