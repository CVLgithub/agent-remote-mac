/** Links the app may hand to the system browser or mail program. */
export function externalUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol === "mailto:") return url.toString();
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  // `https://bank.example@evil.example` reads like the first host but opens the second.
  if (url.username !== "" || url.password !== "") return null;
  return url.toString();
}
