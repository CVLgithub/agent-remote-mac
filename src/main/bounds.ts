export interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const MIN_WIDTH = 480;
export const MIN_HEIGHT = 400;
const GRIP = 80;

/**
 * Where the window was, or null for the default place. `workArea` returns the usable area of the
 * screen closest to a rectangle. The title bar always stays within reach.
 */
export function restoreBounds(raw: string | null, workArea: (bounds: Bounds) => Bounds): Bounds | null {
  let saved: Bounds;
  try {
    saved = JSON.parse(raw ?? "null") as Bounds;
    if (![saved.x, saved.y, saved.width, saved.height].every((value) => Number.isSafeInteger(value))) return null;
  } catch {
    return null;
  }
  const { x, y } = saved;
  if (saved.width < MIN_WIDTH || saved.height < MIN_HEIGHT || Math.abs(x) > 100_000 || Math.abs(y) > 100_000) return null;
  // Electron refuses sizes beyond 32 bits, and a window larger than the screen has its edges out of reach.
  const area = workArea({ x, y, width: Math.min(saved.width, 100_000), height: Math.min(saved.height, 100_000) });
  const width = Math.max(MIN_WIDTH, Math.min(saved.width, area.width));
  const height = Math.max(MIN_HEIGHT, Math.min(saved.height, area.height));
  const reachable =
    x + width >= area.x + GRIP && x <= area.x + area.width - GRIP && y >= area.y && y <= area.y + area.height - GRIP;
  return reachable ? { x, y, width, height } : null;
}
