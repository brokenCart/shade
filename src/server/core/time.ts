/** "YYYY-MM-DD" in UTC. */
export function utcDateISO(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Season id is the calendar month of the day's date, e.g. "2026-12". */
export function seasonOf(dateISO: string): string {
  return dateISO.slice(0, 7);
}

/** True in the last two minutes before 00:00 UTC. */
export function nearMidnightUTC(d: Date): boolean {
  return d.getUTCHours() === 23 && d.getUTCMinutes() >= 58;
}
