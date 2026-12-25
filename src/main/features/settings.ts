import * as path from "node:path";
import { Invoke } from "../../shared/channels.ts";
import type { Feature } from "../context.ts";
import { readText, serialize, setAside, writeTextAtomic } from "../storage.ts";
import { nothing, record } from "../validate.ts";

const MAX_SETTINGS_LENGTH = 4 * 1024 * 1024;

/**
 * What applies until the UI saves its settings for the first time. Upstream starts in English and without
 * notifications; this client uses the system's language and tells when a thread needs its user.
 */
const FIRST_START = { language: "system", notificationMode: "notifications" };

/** UI preferences. They hold no credentials; the UI fills in defaults for missing keys. */
export const settings: Feature = ({ handle, userDataPath }) => {
  const file = path.join(userDataPath, "settings.json");
  const inOrder = serialize();

  handle(Invoke.getClientSettings, nothing, () =>
    inOrder(async () => {
      try {
        const raw = await readText(file);
        return raw === null ? FIRST_START : record(JSON.parse(raw));
      } catch {
        // Preferences are not worth a failed start. The damaged file is kept for a look by hand.
        const kept = await setAside(file).catch(() => null);
        console.warn(`settings.json could not be read. ${kept === null ? "It stays in place" : `Kept as ${kept}`}.`);
        return FIRST_START;
      }
    }),
  );

  handle(Invoke.setClientSettings, record, (value) =>
    inOrder(async () => {
      const raw = JSON.stringify(value);
      if (raw.length > MAX_SETTINGS_LENGTH) throw new Error("The settings are too large.");
      await writeTextAtomic(file, `${raw}\n`);
    }),
  );
};
