import { safeStorage } from "electron";
import * as path from "node:path";
import { Invoke } from "../../shared/channels.ts";
import type { Feature } from "../context.ts";
import { readText, serialize, writeTextAtomic } from "../storage.ts";
import { nothing, string } from "../validate.ts";

const MAX_CATALOG_LENGTH = 4 * 1024 * 1024;

/**
 * Saved servers and their access tokens. The file only ever holds ciphertext whose key is in the
 * macOS keychain. Without the keychain nothing is stored, and the UI says so.
 */
export const connections: Feature = ({ handle, userDataPath }) => {
  const file = path.join(userDataPath, "connections.json");
  const inOrder = serialize();

  handle(Invoke.getConnectionCatalog, nothing, () =>
    inOrder(async () => {
      const raw = await readText(file);
      if (raw === null) return null;
      if (!safeStorage.isEncryptionAvailable()) throw new Error("Secure storage is unavailable.");
      try {
        const document = JSON.parse(raw) as { version?: unknown; encrypted?: unknown };
        if (document.version !== 1 || typeof document.encrypted !== "string") throw new Error();
        return safeStorage.decryptString(Buffer.from(document.encrypted, "base64"));
      } catch {
        throw new Error("The saved connections could not be decrypted.");
      }
    }),
  );

  handle(Invoke.setConnectionCatalog, string(MAX_CATALOG_LENGTH), (catalog) =>
    inOrder(async () => {
      if (!safeStorage.isEncryptionAvailable()) return false;
      const encrypted = safeStorage.encryptString(catalog).toString("base64");
      await writeTextAtomic(file, `${JSON.stringify({ version: 1, encrypted })}\n`);
      return true;
    }),
  );
};
