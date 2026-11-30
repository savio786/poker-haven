/** The start of the next 15-minute slot after `now` (UTC), for the scheduler clock. */
export function nextQuarterHour(now: number): number {
  const q = 15 * 60_000;
  return Math.floor(now / q) * q + q;
}
