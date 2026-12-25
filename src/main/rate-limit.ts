/** Returns a function that says yes at most `limit` times within any `windowMs`. */
export function rateLimit(limit: number, windowMs: number, now: () => number = Date.now): () => boolean {
  let granted: number[] = [];
  return () => {
    const time = now();
    granted = granted.filter((at) => time - at < windowMs);
    if (granted.length >= limit) return false;
    granted.push(time);
    return true;
  };
}
