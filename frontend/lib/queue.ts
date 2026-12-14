export const maxFiles = 20;
export const maxInFlight = 2;

/** Calls task(i) for each index with at most `limit` running at once. A failed task does not stop the others. */
export async function runLimited(count: number, limit: number, task: (index: number) => Promise<unknown>): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < count) await task(next++).catch(() => undefined);
  };
  await Promise.all(Array.from({ length: Math.min(limit, count) }, lane));
}
