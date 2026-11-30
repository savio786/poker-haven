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
  seat: { cx: 50, cy: 58, rx: 44, ry: 33 },
  bet: { cx: 50, cy: 58.5, rx: 29, ry: 16.5 },
  felt: { left: 9, right: 9, top: 31, bottom: 10 },
  board: { x: 50, y: 57 },
  pot: { x: 50, y: 44 },
  message: { x: 50, y: 70 },
};

export const PORTRAIT: Layout = {
  portrait: true,
  unitsWide: 58,
  aspect: 10 / 16,
  seat: { cx: 50, cy: 58, rx: 39, ry: 33 },
  bet: { cx: 50, cy: 58, rx: 24, ry: 22 },
  felt: { left: 12, right: 12, top: 27, bottom: 9 },
  board: { x: 50, y: 57 },
  pot: { x: 50, y: 48 },
  message: { x: 50, y: 65 },
};

const rad = (d: number) => (d * Math.PI) / 180;

/** Slot 0 is bottom centre (the viewer); slots go clockwise around the table. */
export function slotAngle(slot: number, n: number): number {
  return 90 + (slot * 360) / n;
}

export function onEllipse(e: Layout['seat'], angle: number): Pt {
  return { x: e.cx + e.rx * Math.cos(rad(angle)), y: e.cy + e.ry * Math.sin(rad(angle)) };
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

/** Where the dealer stands: top centre, or off to the left when a seat is already at top centre. */
export function dealerPoint(n: number): number {
  const topSlotTaken = n % 2 === 0;
  return topSlotTaken ? 30 : 50;
}
