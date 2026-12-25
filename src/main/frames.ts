/** Whether a frame inside the UI may show or load this address. `paired` holds the origins of the saved computers. */
export function mayLoadInFrame(url: string, paired: ReadonlySet<string>): boolean {
  return URL.canParse(url) && paired.has(new URL(url).origin.replace(/^ws/, "http"));
}

interface Request {
  readonly resourceType: string;
  readonly frame?: { readonly parent: unknown } | null | undefined;
}

/**
 * Whether a frame asks, or the UI asks for a frame. Electron names no frame for a request from a worker, which may
 * belong to a preview, so that counts as well.
 */
export function concernsFrame({ resourceType, frame }: Request): boolean {
  if (resourceType === "subFrame") return true;
  try {
    return frame == null || frame.parent !== null;
  } catch {
    // Electron throws once a frame is gone, and the UI's own frame outlives its requests.
    return true;
  }
}
