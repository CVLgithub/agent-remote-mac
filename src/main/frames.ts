/** Whether a frame inside the UI may show this address. `paired` holds the origins of the saved computers. */
export function mayLoadInFrame(url: string, paired: ReadonlySet<string>): boolean {
  return URL.canParse(url) && paired.has(new URL(url).origin);
}
