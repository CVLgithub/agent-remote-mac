import * as fs from "node:fs/promises";
import * as path from "node:path";

export async function readText(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

let writes = 0;

/** Replaces the file in one step, so a crash leaves the old or the new content, never half of it. */
export async function writeTextAtomic(file: string, contents: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${writes++}.tmp`;
  try {
    await fs.writeFile(temporary, contents, { mode: 0o600 });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

/** Moves a file nobody can read out of the way and returns its new name. Nothing is ever deleted. */
export async function setAside(file: string, now = new Date()): Promise<string> {
  const { dir, name, ext } = path.parse(file);
  const stamp = now.toISOString().slice(0, 19).replaceAll(":", "-");
  for (let copy = 0; ; copy++) {
    const kept = `${name}.unreadable-${stamp}${copy === 0 ? "" : `-${copy}`}${ext}`;
    // `rename` would replace an earlier copy without a word.
    if (await fs.lstat(path.join(dir, kept)).then(() => true, () => false)) continue;
    await fs.rename(file, path.join(dir, kept));
    return kept;
  }
}

/** Runs tasks one after the other, so two saves cannot overtake each other. */
export function serialize(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (task) => {
    const next = tail.then(task, task);
    tail = next.catch(() => undefined);
    return next;
  };
}
