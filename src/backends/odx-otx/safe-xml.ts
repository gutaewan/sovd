import { createHash } from "node:crypto";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { requireRecord } from "./validation.ts";
import { readSafeTextFile } from "./safe-file.ts";

export const MAX_IMPORT_XML_BYTES = 256 * 1024;
const MAX_TREE_DEPTH = 32;
const MAX_TREE_NODES = 10_000;
const FORBIDDEN_DECLARATION = /<!\s*(?:DOCTYPE|ENTITY)\b/i;

export interface SafeXmlDocument {
  root: Record<string, unknown>;
  sha256: string;
  source: string;
}

function inspectTree(value: unknown, depth: number, counter: { value: number }): void {
  if (depth > MAX_TREE_DEPTH) {
    throw new Error(`XML exceeds the maximum supported depth of ${MAX_TREE_DEPTH}`);
  }
  counter.value += 1;
  if (counter.value > MAX_TREE_NODES) {
    throw new Error(`XML exceeds the maximum supported node count of ${MAX_TREE_NODES}`);
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      inspectTree(item, depth + 1, counter);
    }
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) {
      inspectTree(child, depth + 1, counter);
    }
  }
}

export function parseSafeXml(source: string, sourceName: string): SafeXmlDocument {
  const size = Buffer.byteLength(source, "utf8");
  if (size > MAX_IMPORT_XML_BYTES) {
    throw new Error(
      `${sourceName} exceeds the maximum XML size of ${MAX_IMPORT_XML_BYTES} bytes`,
    );
  }
  if (FORBIDDEN_DECLARATION.test(source)) {
    throw new Error(`${sourceName} contains a forbidden DOCTYPE or ENTITY declaration`);
  }
  const validation = XMLValidator.validate(source);
  if (validation !== true) {
    throw new Error(`${sourceName} is not well-formed XML: ${validation.err.msg}`);
  }
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@",
    parseAttributeValue: false,
    parseTagValue: false,
    trimValues: true,
    ignoreDeclaration: true,
    removeNSPrefix: false,
  });
  const parsed = requireRecord(parser.parse(source), sourceName);
  inspectTree(parsed, 0, { value: 0 });
  return {
    root: parsed,
    sha256: createHash("sha256").update(source, "utf8").digest("hex"),
    source,
  };
}

export async function readSafeXmlFile(path: string): Promise<SafeXmlDocument> {
  return parseSafeXml(
    await readSafeTextFile(path, MAX_IMPORT_XML_BYTES, "XML"),
    path,
  );
}
