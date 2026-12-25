/** Serialize identical idempotency keys within one server process.
 * The database response cache remains the durable source of replay results.
 */
const tails = new Map<string, Promise<void>>();

export async function withIdempotencyLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
  if (!key) return operation();
  const previous = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const tail = previous.then(() => gate);
  tails.set(key, tail);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (tails.get(key) === tail) tails.delete(key);
  }
}
