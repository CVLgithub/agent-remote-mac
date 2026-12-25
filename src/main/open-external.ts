import { shell } from "electron";
import { externalUrl } from "./links.ts";
import { rateLimit } from "./rate-limit.ts";

// A page in a preview frame can ask for new windows without a click. This keeps it from flooding the browser.
const allowed = rateLimit(10, 10_000);

/** Opens a web or mail link in the program the user chose for it. False when the link is refused. */
export async function openExternal(value: string): Promise<boolean> {
  const url = externalUrl(value);
  if (url === null || !allowed()) return false;
  await shell.openExternal(url);
  return true;
}
