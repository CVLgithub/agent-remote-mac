/** Small input checks for IPC. Every handler parses its payload before using it. */
export type Parser<T> = (value: unknown) => T;

export class InvalidInputError extends Error {
  constructor(expected: string) {
    // Never quotes the value: payloads can hold credentials.
    super(`Invalid IPC input: expected ${expected}.`);
    this.name = "InvalidInputError";
  }
}

export const nothing: Parser<undefined> = () => undefined;

export const string =
  (maxLength: number): Parser<string> =>
  (value) => {
    if (typeof value !== "string" || value.length > maxLength) {
      throw new InvalidInputError(`a string of at most ${maxLength} characters`);
    }
    return value;
  };

export const nullable =
  <T>(parser: Parser<T>): Parser<T | null> =>
  (value) =>
    value === null || value === undefined ? null : parser(value);

export const integer =
  (min: number, max: number): Parser<number> =>
  (value) => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      throw new InvalidInputError(`an integer from ${min} to ${max}`);
    }
    return value;
  };

export const oneOf =
  <const T extends string>(...allowed: readonly T[]): Parser<T> =>
  (value) => {
    const match = allowed.find((candidate) => candidate === value);
    if (match === undefined) throw new InvalidInputError(`one of ${allowed.join(", ")}`);
    return match;
  };

export const record: Parser<Record<string, unknown>> = (value) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InvalidInputError("an object");
  }
  return value as Record<string, unknown>;
};

export const object =
  <T extends Record<string, unknown>>(fields: { readonly [K in keyof T]: Parser<T[K]> }): Parser<T> =>
  (value) => {
    const input = record(value);
    const output: Record<string, unknown> = {};
    for (const key of Object.keys(fields)) output[key] = fields[key]!(input[key]);
    return output as T;
  };

export const bytes =
  (maxLength: number): Parser<Uint8Array> =>
  (value) => {
    if (!(value instanceof Uint8Array) || value.byteLength > maxLength) {
      throw new InvalidInputError(`at most ${maxLength} bytes`);
    }
    return value;
  };
