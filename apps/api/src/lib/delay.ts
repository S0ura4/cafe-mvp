/** How late an unfinished ticket is: 0 on time, 1 past the outlet's limit, 2 past twice the limit.
 *  A ticket already marked ready is the waiter's to collect, so it is "uncollected" after 5 minutes instead. */
export function delayLevel(status: string, ageMin: number, readyMin: number | null, lateAfter: number): 0 | 1 | 2 {
  const over = status === "ready" ? (readyMin ?? 0) / 5 : ageMin / lateAfter;
  return over >= 2 ? 2 : over >= 1 ? 1 : 0;
}
