import { readText, setAside, writeTextAtomic } from "./storage.ts";

export interface Cipher {
  readonly isAvailable: () => boolean;
  readonly encrypt: (text: string) => Buffer;
  readonly decrypt: (data: Buffer) => string;
}

/** Tells the user what is wrong. The catalog itself knows nothing about dialogs. */
export interface CatalogPrompts {
  /** No key: the keychain is locked or the user said no. The file stays as it is. */
  readonly locked: () => Promise<void>;
  /** Damaged, or encrypted with a key that is gone. True starts over with an empty list. */
  readonly unreadable: () => Promise<boolean>;
  /** The old file was kept under this name. */
  readonly kept: (name: string) => void;
}

interface Summary {
  readonly environments: ReadonlySet<string>;
  readonly removed: ReadonlySet<string>;
  readonly origins: ReadonlySet<string>;
}

const NOTHING: Summary = { environments: new Set(), removed: new Set(), origins: new Set() };

const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const text = (value: unknown, key: string): string | null => {
  const found = typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
  return typeof found === "string" ? found : null;
};

/** The few facts the main process needs. Null when the text is not a catalog, for example after a wrong key. */
export function summarize(catalog: string): Summary | null {
  let document: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(catalog);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    document = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const strings = (values: readonly (string | null)[]) => new Set(values.filter((value) => value !== null));
  return {
    environments: strings(list(document.targets).map((target) => text(target, "environmentId"))),
    removed: strings(list(document.removedEnvironmentIds).map((id) => (typeof id === "string" ? id : null))),
    origins: strings(
      list(document.profiles).map((profile) => {
        const url = text(profile, "httpBaseUrl");
        return url !== null && URL.canParse(url) ? new URL(url).origin : null;
      }),
    ),
  };
}

/** Whether every computer vanished although nobody removed one. The UI does that to a catalog it cannot read. */
const wiped = (before: Summary, after: Summary) =>
  before.environments.size > 0 &&
  after.environments.size === 0 &&
  ![...before.environments].some((id) => after.removed.has(id));

/**
 * Saved computers and their access tokens in one encrypted file. A file that cannot be read is never
 * overwritten: without a key it stays untouched, otherwise it is kept under another name.
 */
export function createCatalog(file: string, cipher: Cipher, prompts: CatalogPrompts) {
  let known = NOTHING;
  // The user went on without the keychain, or is about to quit: the file must not change in this run.
  let frozen = false;

  const decode = (raw: string): string | null => {
    try {
      const document = JSON.parse(raw) as { version?: unknown; encrypted?: unknown };
      if (document.version !== 1 || typeof document.encrypted !== "string") return null;
      return cipher.decrypt(Buffer.from(document.encrypted, "base64"));
    } catch {
      return null;
    }
  };

  return {
    /** Addresses of the saved computers. */
    origins: (): ReadonlySet<string> => known.origins,

    read: async (): Promise<string | null> => {
      if (frozen) return null;
      // Undefined: the file exists, but the system refuses to hand it over.
      const raw = await readText(file).catch(() => undefined);
      if (raw === null) {
        known = NOTHING;
        return null;
      }
      if (!cipher.isAvailable()) {
        frozen = true;
        await prompts.locked();
        return null;
      }
      const catalog = raw === undefined ? null : decode(raw);
      const summary = catalog === null ? null : summarize(catalog);
      if (catalog !== null && summary !== null) {
        known = summary;
        return catalog;
      }
      frozen = true;
      if (!(await prompts.unreadable())) return null;
      await setAside(file);
      frozen = false;
      known = NOTHING;
      return null;
    },

    /** False when nothing was saved. The UI then says so. */
    write: async (catalog: string): Promise<boolean> => {
      const summary = summarize(catalog);
      if (summary === null) throw new Error("The connection catalog is not valid.");
      if (frozen || !cipher.isAvailable()) {
        await prompts.locked();
        return false;
      }
      const encrypted = cipher.encrypt(catalog).toString("base64");
      if (wiped(known, summary)) prompts.kept(await setAside(file));
      await writeTextAtomic(file, `${JSON.stringify({ version: 1, encrypted })}\n`);
      known = summary;
      return true;
    },
  };
}
