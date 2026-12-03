import type { OtxCatalog, OtxProcedureDefinition } from "./model.ts";
import { ISO_OTX_NAMESPACE, ODX_OTX_IMPORT_PROFILE } from "./model.ts";
import { parseSafeXml, readSafeXmlFile } from "./safe-xml.ts";
import {
  asArray,
  assertOnlyKeys,
  assertUnique,
  isRecord,
  requireRecord,
  requireString,
} from "./validation.ts";

const SUPPORTED_OTX_DOCUMENT_VERSION = "1.0.0";

function assertEmptyElement(value: unknown, path: string): void {
  if (value === "" || value === undefined) {
    return;
  }
  if (isRecord(value) && Object.keys(value).length === 0) {
    return;
  }
  throw new Error(`${path} contains executable OTX content not supported by metadata-only import`);
}

function parseProcedure(
  value: unknown,
  documentRef: string,
  path: string,
): OtxProcedureDefinition {
  const record = requireRecord(value, path);
  assertOnlyKeys(
    record,
    ["@name", "@visibility", "@id", "specification", "realisation"],
    path,
  );
  const visibility = requireString(record["@visibility"], `${path}.@visibility`);
  if (visibility !== "PUBLIC") {
    throw new Error(`${path}.@visibility must be 'PUBLIC'`);
  }
  assertEmptyElement(record.specification, `${path}.specification`);
  const realisation = requireRecord(record.realisation, `${path}.realisation`);
  assertOnlyKeys(realisation, ["flow"], `${path}.realisation`);
  assertEmptyElement(realisation.flow, `${path}.realisation.flow`);
  return {
    ref: requireString(record["@id"], `${path}.@id`),
    documentRef,
    name: requireString(record["@name"], `${path}.@name`),
    inputCount: 0,
    execution: "runtime-overlay",
  };
}

/**
 * Imports procedure metadata from a deliberately tiny ISO OTX-shaped profile.
 * It does not validate the full ISO 13209 schema and does not interpret OTX logic.
 */
export function parseOtxMetadata(
  source: string,
  sourceName = "OTX metadata document",
): OtxCatalog {
  const document = parseSafeXml(source, sourceName);
  assertOnlyKeys(document.root, ["otx"], sourceName);
  const root = requireRecord(document.root.otx, `${sourceName}.otx`);
  assertOnlyKeys(
    root,
    [
      "@xmlns",
      "@id",
      "@name",
      "@package",
      "@version",
      "@timestamp",
      "procedures",
    ],
    `${sourceName}.otx`,
  );
  const namespace = requireString(root["@xmlns"], `${sourceName}.otx.@xmlns`);
  if (namespace !== ISO_OTX_NAMESPACE) {
    throw new Error(`${sourceName} uses unsupported OTX namespace '${namespace}'`);
  }
  const documentVersion = requireString(root["@version"], `${sourceName}.otx.@version`);
  if (documentVersion !== SUPPORTED_OTX_DOCUMENT_VERSION) {
    throw new Error(
      `${sourceName} uses unsupported OTX document version '${documentVersion}'`,
    );
  }
  requireString(root["@timestamp"], `${sourceName}.otx.@timestamp`);
  const documentId = requireString(root["@id"], `${sourceName}.otx.@id`);
  const proceduresContainer = requireRecord(root.procedures, `${sourceName}.otx.procedures`);
  assertOnlyKeys(proceduresContainer, ["procedure"], `${sourceName}.otx.procedures`);
  const procedures = asArray(proceduresContainer.procedure).map((item, index) =>
    parseProcedure(item, documentId, `${sourceName}.otx.procedures.procedure[${index}]`),
  );
  if (procedures.length === 0) {
    throw new Error(`${sourceName} must define at least one metadata-only procedure`);
  }
  assertUnique(procedures, (item) => item.ref, `${sourceName}.otx.procedures`);
  return {
    profile: ODX_OTX_IMPORT_PROFILE,
    documentId,
    documentName: requireString(root["@name"], `${sourceName}.otx.@name`),
    packageName: requireString(root["@package"], `${sourceName}.otx.@package`),
    documentVersion,
    sha256: document.sha256,
    procedures,
  };
}

export async function loadOtxMetadata(path: string): Promise<OtxCatalog> {
  const document = await readSafeXmlFile(path);
  const catalog = parseOtxMetadata(document.source, path);
  if (catalog.sha256 !== document.sha256) {
    throw new Error(`${path} changed while it was being loaded`);
  }
  return catalog;
}
