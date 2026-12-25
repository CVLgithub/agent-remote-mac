// Reads and writes XML property lists, enough for Info.plist. Plain Node, so packaging can be checked on Linux too.
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (text) =>
  text.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, name) =>
    name[0] === "#" ? String.fromCodePoint(Number(name[1] === "x" ? `0${name.slice(1)}` : name.slice(1))) : ENTITIES[name],
  );
const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function parsePlist(xml) {
  if (xml.startsWith("bplist")) throw new Error("Binary property lists are not supported.");
  const tokens = xml.replace(/<\?xml[^>]*>|<!DOCTYPE[^>]*>|<!--[\s\S]*?-->/g, "").match(/<[^>]+>|[^<]+/g) ?? [];
  let at = 0;
  const skip = () => {
    while (at < tokens.length && tokens[at].trim() === "") at++;
  };
  const next = () => {
    skip();
    if (at >= tokens.length) throw new Error("Unexpected end of property list.");
    return tokens[at++].trim();
  };
  const text = (tag) => {
    let value = "";
    while (tokens[at] !== undefined && !tokens[at].startsWith("<")) value += tokens[at++];
    if (tokens[at++] !== `</${tag}>`) throw new Error(`Unclosed <${tag}>.`);
    return unescape(value);
  };
  const value = (token) => {
    if (token === "<true/>") return true;
    if (token === "<false/>") return false;
    if (token === "<dict/>") return {};
    if (token === "<array/>") return [];
    if (token === "<string/>") return "";
    if (token === "<string>") return text("string");
    if (token === "<integer>") return Number(text("integer"));
    if (token === "<dict>") {
      const result = {};
      for (let key = next(); key !== "</dict>"; key = next()) {
        if (key !== "<key>") throw new Error(`Expected <key>, got ${key}.`);
        const name = text("key");
        result[name] = value(next());
      }
      return result;
    }
    if (token === "<array>") {
      const result = [];
      for (let item = next(); item !== "</array>"; item = next()) result.push(value(item));
      return result;
    }
    throw new Error(`Unsupported property list element ${token}.`);
  };
  if (!next().startsWith("<plist")) throw new Error("Not a property list.");
  return value(next());
}

export function buildPlist(root) {
  const lines = (value, indent) => {
    const pad = "\t".repeat(indent);
    if (typeof value === "boolean") return [`${pad}<${value}/>`];
    if (typeof value === "string") return [`${pad}<string>${escape(value)}</string>`];
    if (Number.isInteger(value)) return [`${pad}<integer>${value}</integer>`];
    if (Array.isArray(value)) return [`${pad}<array>`, ...value.flatMap((item) => lines(item, indent + 1)), `${pad}</array>`];
    if (value && typeof value === "object") {
      const entries = Object.entries(value).flatMap(([key, item]) => [`${pad}\t<key>${escape(key)}</key>`, ...lines(item, indent + 1)]);
      return [`${pad}<dict>`, ...entries, `${pad}</dict>`];
    }
    throw new Error(`Cannot write ${value} to a property list.`);
  };
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    ...lines(root, 0),
    "</plist>",
    "",
  ].join("\n");
}
